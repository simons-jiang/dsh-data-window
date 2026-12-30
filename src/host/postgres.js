/**
 * PostgreSQL 只读网关实现。
 *
 * 连接池用 `pg`；每个连接同时在启动参数与连接池 `verify` 钩子里打开
 * `default_transaction_read_only`，因此即使前三层 SQL 校验漏掉什么，服务端也会拒绝写入。所有执行都强制走扩展
 * 查询协议（`queryMode: 'extended'`），一次只允许服务端解析一条语句——这是
 * 单语句规则之外的又一道保险。
 *
 * 元数据查询全部使用参数绑定。这里不保存密码：目标与凭据仍由 DataGateway
 * 维护，浏览器拿到的只有结果与列信息。
 */
import pg from 'pg'
import { assertReadOnly, cellValue, quoteIdentifier, sqlString, withRowLimit, MAX_LIMIT, DEFAULT_LIMIT } from './sql.js'

const { Pool, types: defaultTypes } = pg

/** 默认按文本返回的时间类型 OID：避免 Host 时区把墙钟时间改掉。 */
const TEXT_TIME_OIDS = new Set([1082, 1083, 1114, 1184, 1266, 1186])

/** 每个连接池使用的类型解析器；只覆盖时间字段，其余沿用 pg 默认。 */
const poolTypes = {
  getTypeParser(oid, format) {
    if (format === 'text' && TEXT_TIME_OIDS.has(Number(oid))) return (value) => value
    return defaultTypes.getTypeParser(oid, format)
  },
}

/** 列类型/注释缓存的有效期。 */
const COLUMN_CACHE_TTL_MS = 5 * 60 * 1000

/** 把目标上的 SSL 配置翻译成 pg 的连接参数。 */
function sslOptionOf(target) {
  const raw = target?.sslMode ?? target?.sslmode
  if (raw === true) return { rejectUnauthorized: false }
  if (raw === false) return undefined
  const mode = String(raw ?? '').trim().toLowerCase()
  if (mode === '' || mode === 'disable' || mode === 'false' || mode === 'off') return undefined
  if (mode === 'verify-ca' || mode === 'verify-full') return { rejectUnauthorized: true }
  if (mode === 'require' || mode === 'true' || mode === '1') return { rejectUnauthorized: false }
  // prefer / allow 在 JDBC 里是「能加密就加密」，这里不擅自升级为强制 TLS；
  // 真要加密请用 require 或 verify-*。
  return undefined
}

/** 为 PostgreSQL 目标建立一个只读连接池。 */
export function createPostgresPool(target, config = {}) {
  const timeout = Number(config.statementTimeoutMs ?? 60000)
  const hasTimeout = Number.isFinite(timeout) && timeout > 0
  const searchSchemas = String(target.searchPath ?? '')
    .split(',')
    .map((schema) => schema.trim())
    .filter((schema) => schema !== '')
  const sessionStatements = ['SET default_transaction_read_only = on']
  if (hasTimeout) sessionStatements.push(`SET statement_timeout = ${Math.floor(timeout)}`)
  if (searchSchemas.length > 0) {
    sessionStatements.push(`SET search_path TO ${searchSchemas.map((schema) => quoteIdentifier(schema, 'postgres')).join(', ')}`)
  }
  const pool = new Pool({
    host: target.host,
    port: Number(target.port) || 5432,
    user: target.user,
    password: target.password,
    // 手动填实例时可以不指定库；PostgreSQL 建连必须有一个库名，先用默认的
    // `postgres` 作为维护库，之后用户仍可列出并选择实例上的其它库。
    database: target.database === undefined || target.database === '' ? 'postgres' : target.database,
    max: Math.max(1, Number(config.connectionLimit ?? 4)),
    connectionTimeoutMillis: Math.max(2000, Number(config.connectTimeoutMs ?? 8000)),
    idleTimeoutMillis: 30000,
    application_name: 'dsh-data-window',
    // 启动参数先于任何用户语句生效；即便连接中设置失败，服务端仍从只读开始。
    options: '-c default_transaction_read_only=on',
    ...(hasTimeout ? { statement_timeout: Math.floor(timeout) } : {}),
    types: poolTypes,
    ...(sslOptionOf(target) === undefined ? {} : { ssl: sslOptionOf(target) }),
    // 有些代理会丢掉启动参数 options；每次取出新连接、交给调用方之前再设置一次。
    verify: (client, callback) => {
      const run = (index) => {
        if (index >= sessionStatements.length) {
          callback()
          return
        }
        client.query(sessionStatements[index], (error) => {
          if (error) {
            callback(error)
            return
          }
          run(index + 1)
        })
      }
      run(0)
    },
  })
  pool.on('error', () => undefined)
  return pool
}

/**
 * 用扩展协议执行一条元数据或业务查询，返回数组行。
 *
 * 每条查询都包在显式只读事务里：即使某个函数把会话默认改成可写，事务级
 * `READ ONLY` 仍然由服务端强制；扩展协议也保证一次只解析一条语句。
 */
async function rawQuery(gateway, target, text, params = []) {
  const pool = gateway.poolFor(target)
  const client = await pool.connect()
  let releaseError
  try {
    let result
    try {
      await client.query('BEGIN TRANSACTION READ ONLY')
      result = await client.query({
        text,
        values: params,
        rowMode: 'array',
        queryMode: 'extended',
      })
      await client.query('COMMIT')
    } catch (error) {
      try {
        await client.query('ROLLBACK')
      } catch (rollbackError) {
        releaseError = rollbackError
      }
      throw error
    }
    return result
  } finally {
    if (releaseError === undefined) client.release()
    else client.release(releaseError)
  }
}

/** 元数据查询：把行值也归一成可 JSON 的值。 */
async function queryRows(gateway, target, text, params = []) {
  const result = await rawQuery(gateway, target, text, params)
  return {
    rows: (result.rows ?? []).map((row) => row.map((value) => cellValue(value, 'postgres'))),
    fields: result.fields ?? [],
  }
}

/** 执行工作台查询，返回与 MySQL 通道同形的结果。 */
export async function runPostgres(gateway, id, target, sql, options = {}) {
  const statement = assertReadOnly(sql, 'postgres')
  const limit = Math.min(MAX_LIMIT, Math.max(1, Number(options.limit ?? DEFAULT_LIMIT)))
  const prepared = withRowLimit(statement, limit + 1, 'postgres')
  const startedAt = Date.now()
  gateway.statementCount += 1
  try {
    const result = await rawQuery(gateway, target, prepared)
    const elapsedMs = Date.now() - startedAt
    const fields = result.fields ?? []
    const names = fields.length > 0
      ? fields.map((field) => field.name)
      : Object.keys(result.rows?.[0] ?? {})
    const allValues = (result.rows ?? []).map((row) => row.map((value) => cellValue(value, 'postgres')))
    const truncated = allValues.length > limit
    const values = truncated ? allValues.slice(0, limit) : allValues
    const described = await describeColumns(gateway, id, target, fields).catch(() => new Map())
    const typeInfo = await resolveTypeInfo(gateway, target, fields).catch(() => new Map())
    const columns = names.map((name, index) => {
      const field = fields[index]
      const declared = described.get(index)
      const info = typeInfo.get(Number(field?.dataTypeID))
      return {
        name,
        type: info?.name ?? '',
        flags: declared?.primaryKey === true ? 2 : 0,
        charset: 0,
        declaredType: declared?.type ?? info?.name ?? '',
        declaredComment: declared?.comment ?? '',
        primaryKey: declared?.primaryKey === true,
        numeric: declared?.numeric === true || info?.numeric === true,
      }
    })
    return {
      kind: 'rows',
      sql: statement,
      elapsedMs,
      columns,
      rows: values,
      rowCount: values.length,
      truncated,
      limit,
      driver: 'postgres',
    }
  } catch (error) {
    const wrapped = new Error(error?.message ?? String(error))
    wrapped.code = error?.code ?? 'query-failed'
    wrapped.elapsedMs = Date.now() - startedAt
    wrapped.sql = prepared
    throw wrapped
  }
}

/** 解析表达式结果列的类型名与是否数值。 */
async function resolveTypeInfo(gateway, target, fields) {
  const oids = [...new Set(fields.map((field) => Number(field?.dataTypeID)).filter((oid) => Number.isInteger(oid) && oid > 0))]
  const info = new Map()
  if (oids.length === 0) return info
  const cacheKey = `${target.host}:${target.port}`
  const cache = gateway.pgTypeCache ?? (gateway.pgTypeCache = new Map())
  let known = cache.get(cacheKey)
  if (known === undefined) {
    known = new Map()
    cache.set(cacheKey, known)
  }
  const missing = oids.filter((oid) => !known.has(oid))
  if (missing.length > 0) {
    const result = await queryRows(
      gateway,
      target,
      `SELECT oid, format_type(oid, NULL), typcategory, typbasetype
         FROM pg_type
        WHERE oid = ANY($1::oid[])`,
      [missing],
    )
    for (const row of result.rows) {
      known.set(Number(row[0]), { name: String(row[1] ?? ''), numeric: String(row[2] ?? '') === 'N', base: Number(row[3] ?? 0) })
    }
    // 域类型按基类型判断数值属性；一次递归补齐基类型名称。
    const bases = [...new Set([...known.values()].map((entry) => entry.base).filter((oid) => oid > 0 && !known.has(oid)))]
    if (bases.length > 0) {
      const baseResult = await queryRows(
        gateway,
        target,
        `SELECT oid, format_type(oid, NULL), typcategory, typbasetype
           FROM pg_type
          WHERE oid = ANY($1::oid[])`,
        [bases],
      )
      for (const row of baseResult.rows) {
        known.set(Number(row[0]), { name: String(row[1] ?? ''), numeric: String(row[2] ?? '') === 'N', base: Number(row[3] ?? 0) })
      }
      for (const entry of known.values()) {
        if (entry.base > 0 && known.has(entry.base) && known.get(entry.base).numeric === true) entry.numeric = true
      }
    }
  }
  for (const oid of oids) {
    const entry = known.get(oid)
    if (entry !== undefined) info.set(oid, { name: entry.name, numeric: entry.numeric })
  }
  return info
}

/** 读取结果列来源表的类型、注释与主键标记。 */
export async function describeColumns(gateway, id, target, fields) {
  const wanted = []
  fields.forEach((field, index) => {
    const tableId = Number(field?.tableID ?? 0)
    const columnId = Number(field?.columnID ?? 0)
    if (!Number.isInteger(tableId) || tableId <= 0 || !Number.isInteger(columnId) || columnId <= 0) return
    wanted.push({ index, tableId, columnId })
  })
  if (wanted.length === 0) return new Map()
  const database = String(target.database ?? '')
  const cache = gateway.pgColumnCache ?? (gateway.pgColumnCache = new Map())
  const now = Date.now()
  const missingTables = new Set()
  wanted.forEach(({ tableId }) => {
    const key = `${target.host}:${target.port}:${database}:${tableId}`
    const cached = cache.get(key)
    if (cached === undefined || now - cached.at >= COLUMN_CACHE_TTL_MS) missingTables.add(tableId)
  })
  if (missingTables.size > 0) {
    const ids = [...missingTables]
    const result = await queryRows(
      gateway,
      target,
      `SELECT a.attrelid::int AS table_id,
              a.attnum,
              format_type(a.atttypid, a.atttypmod) AS column_type,
              COALESCE(col_description(a.attrelid, a.attnum), '') AS column_comment,
              t.typcategory,
              EXISTS (
                SELECT 1
                  FROM pg_index i
                 WHERE i.indrelid = a.attrelid
                   AND i.indisprimary
                   AND a.attnum = ANY(i.indkey)
              ) AS is_primary
         FROM pg_attribute a
         JOIN pg_type t ON t.oid = a.atttypid
        WHERE a.attrelid = ANY($1::oid[])
          AND a.attnum > 0
          AND NOT a.attisdropped`,
      [ids],
    )
    const fresh = new Map()
    ids.forEach((tableId) => {
      fresh.set(`${target.host}:${target.port}:${database}:${tableId}`, { at: now, columns: new Map() })
    })
    for (const row of result.rows) {
      const tableId = Number(row[0])
      const entry = fresh.get(`${target.host}:${target.port}:${database}:${tableId}`)
      if (entry === undefined) continue
      entry.columns.set(Number(row[1]), {
        type: String(row[2] ?? ''),
        comment: String(row[3] ?? ''),
        numeric: String(row[4] ?? '') === 'N',
        primaryKey: row[5] === true || String(row[5]) === 't',
      })
    }
    fresh.forEach((value, key) => cache.set(key, value))
  }
  const described = new Map()
  wanted.forEach(({ index, tableId, columnId }) => {
    const entry = cache.get(`${target.host}:${target.port}:${database}:${tableId}`)
    const column = entry?.columns.get(columnId)
    if (column !== undefined) described.set(index, column)
  })
  return described
}

/**
 * 丢弃 PostgreSQL 的字段类型与备注缓存，返回清掉的表数量。
 *
 * 不传表名时清掉整个库；目标没有指定库时清掉该实例上的全部库。
 */
export async function clearColumnMetadata(gateway, target, table = '') {
  const cache = gateway.pgColumnCache
  if (!(cache instanceof Map)) return 0
  const database = typeof target.database === 'string' ? target.database : ''
  const base = `${target.host}:${target.port}:`
  const prefix = database === '' ? base : `${base}${database}:`
  const name = String(table ?? '').trim()
  if (name === '') {
    let removed = 0
    for (const key of [...cache.keys()]) {
      if (!key.startsWith(prefix)) continue
      cache.delete(key)
      removed += 1
    }
    return removed
  }
  if (database === '') return 0
  const regclass = regclassName(name)
  if (regclass === undefined) return 0
  let tableId = 0
  try {
    const result = await queryRows(gateway, target, 'SELECT to_regclass($1)::oid::int', [regclass])
    tableId = Number(result.rows[0]?.[0] ?? 0)
  } catch (error) {
    return 0
  }
  if (!Number.isInteger(tableId) || tableId <= 0) return 0
  return cache.delete(`${base}${database}:${tableId}`) ? 1 : 0
}

/** 列出一个实例上可连接的数据库（排除模板库）。 */
export async function postgresListDatabases(gateway, id, target) {
  const result = await gateway.run(
    id,
    'SELECT datname FROM pg_database WHERE datallowconn AND NOT datistemplate ORDER BY datname',
    { limit: MAX_LIMIT },
  )
  const databases = []
  for (const row of result.rows) {
    const name = String(row[0] ?? '')
    if (name === '') continue
    const derivedId = `${target.id}~${name}`
    gateway.targets.set(derivedId, { ...target, id: derivedId, database: name })
    databases.push({ name, id: derivedId })
  }
  return { databases, total: result.rowCount, scanned: result.elapsedMs }
}

/** 列出一个数据库里的表/视图；表名一律带上 schema，避免 search_path 歧义。 */
export async function postgresListTables(gateway, id, target) {
  if (typeof target.database !== 'string' || target.database === '') {
    const error = new Error('database-required')
    error.code = 'database-required'
    throw error
  }
  const result = await gateway.run(
    id,
    `SELECT n.nspname,
            c.relname,
            CASE WHEN c.relkind IN ('v', 'm') THEN 'VIEW' ELSE 'TABLE' END,
            COALESCE(obj_description(c.oid, 'pg_class'), ''),
            GREATEST(c.reltuples, 0)::bigint,
            c.relkind::text
       FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE c.relkind IN ('r', 'p', 'v', 'm', 'f')
        AND n.nspname NOT IN ('pg_catalog', 'information_schema')
        AND n.nspname NOT LIKE 'pg_toast%'
        AND n.nspname NOT LIKE 'pg_temp%'
      ORDER BY n.nspname, c.relname`,
    { limit: MAX_LIMIT },
  )
  return {
    tables: result.rows.map((row) => ({
      name: `${String(row[0] ?? '')}.${String(row[1] ?? '')}`,
      kind: String(row[2] ?? '').toUpperCase() === 'VIEW' ? 'view' : 'table',
      comment: String(row[3] ?? ''),
      rows: Number(row[4] ?? 0),
      engine: 'PostgreSQL',
    })),
    elapsedMs: result.elapsedMs,
  }
}

/** 把 `schema.table` / `"schema"."table"` 拆成 schema 与表名。 */
export function parsePgTableName(value) {
  const text = String(value ?? '').trim()
  if (text === '') return undefined
  const parts = []
  let current = ''
  let quoted = false
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]
    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          current += '"'
          index += 1
        } else {
          quoted = false
        }
      } else {
        current += char
      }
      continue
    }
    if (char === '"') {
      quoted = true
      continue
    }
    if (char === '.') {
      parts.push(current)
      current = ''
      continue
    }
    current += char
  }
  parts.push(current)
  const clean = parts.map((part) => part.trim()).filter((part) => part !== '')
  if (clean.length === 0) return undefined
  if (clean.length === 1) return { schema: undefined, table: clean[0] }
  return { schema: clean[clean.length - 2], table: clean[clean.length - 1] }
}

/** 生成 `to_regclass` 可用的标识符文本。 */
function regclassName(value) {
  const parsed = parsePgTableName(value)
  if (parsed === undefined) return undefined
  const table = quoteIdentifier(parsed.table, 'postgres')
  return parsed.schema === undefined ? table : `${quoteIdentifier(parsed.schema, 'postgres')}.${table}`
}

/** 一列的完整元数据；与 MySQL 通道返回同形的列信息。 */
export async function postgresListColumns(gateway, id, target, table) {
  const regclass = regclassName(table)
  if (regclass === undefined) return { columns: [] }
  const result = await queryRows(
    gateway,
    target,
    `SELECT a.attname,
            format_type(a.atttypid, a.atttypmod),
            CASE WHEN a.attnotnull THEN 'NO' ELSE 'YES' END,
            CASE WHEN EXISTS (
              SELECT 1
                FROM pg_index i
               WHERE i.indrelid = a.attrelid
                 AND i.indisprimary
                 AND a.attnum = ANY(i.indkey)
            ) THEN 'PRI' ELSE '' END,
            pg_get_expr(ad.adbin, ad.adrelid),
            CASE WHEN a.attidentity <> '' THEN 'identity' WHEN a.attgenerated = 's' THEN 'stored' ELSE '' END,
            COALESCE(col_description(a.attrelid, a.attnum), '')
       FROM pg_attribute a
       JOIN pg_class c ON c.oid = a.attrelid
       LEFT JOIN pg_attrdef ad ON ad.adrelid = a.attrelid AND ad.adnum = a.attnum
      WHERE a.attrelid = to_regclass($1)
        AND a.attnum > 0
        AND NOT a.attisdropped
      ORDER BY a.attnum`,
    [regclass],
  )
  return {
    columns: result.rows.map((row) => ({
      name: String(row[0] ?? ''),
      type: String(row[1] ?? ''),
      nullable: String(row[2] ?? '').toUpperCase() === 'YES',
      key: String(row[3] ?? ''),
      defaultValue: row[4] === null || row[4] === undefined ? null : String(row[4]),
      extra: String(row[5] ?? ''),
      comment: String(row[6] ?? ''),
      primaryKey: String(row[3] ?? '') === 'PRI',
    })),
  }
}

/** 一个数据库里所有表与字段的补全映射。 */
export async function postgresSchemaMap(gateway, id, target) {
  if (typeof target.database !== 'string' || target.database === '') {
    const error = new Error('database-required')
    error.code = 'database-required'
    throw error
  }
  const result = await gateway.run(
    id,
    `SELECT n.nspname || '.' || c.relname AS table_name,
            a.attname,
            format_type(a.atttypid, a.atttypmod)
       FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
       JOIN pg_attribute a ON a.attrelid = c.oid
      WHERE c.relkind IN ('r', 'p', 'v', 'm', 'f')
        AND a.attnum > 0
        AND NOT a.attisdropped
        AND n.nspname NOT IN ('pg_catalog', 'information_schema')
        AND n.nspname NOT LIKE 'pg_toast%'
        AND n.nspname NOT LIKE 'pg_temp%'
      ORDER BY n.nspname, c.relname, a.attnum`,
    { limit: MAX_LIMIT },
  )
  const tables = new Map()
  for (const row of result.rows) {
    const name = String(row[0] ?? '')
    if (name === '') continue
    let table = tables.get(name)
    if (table === undefined) {
      table = { name, columns: [] }
      tables.set(name, table)
    }
    table.columns.push({ name: String(row[1] ?? ''), type: String(row[2] ?? '') })
  }
  return {
    database: target.database,
    tables: [...tables.values()],
    truncated: result.truncated,
    elapsedMs: result.elapsedMs,
  }
}

/** 当前数据库里是否存在某张表；供代码工作区跳转使用。 */
export async function postgresHasTable(gateway, id, target, schema, table) {
  const parsed = parsePgTableName(table)
  if (parsed === undefined) return false
  const params = [parsed.table]
  let schemaClause = ''
  if (parsed.schema !== undefined) {
    params.push(parsed.schema)
    schemaClause = 'AND n.nspname = $2'
  }
  const result = await queryRows(
    gateway,
    target,
    `SELECT 1
       FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE c.relname = $1
        AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
        AND n.nspname NOT IN ('pg_catalog', 'information_schema')
        AND n.nspname NOT LIKE 'pg_toast%'
        AND n.nspname NOT LIKE 'pg_temp%'
        ${schemaClause}
      LIMIT 1`,
    params,
  )
  return result.rows.length > 0
}

/** 找出桥接请求里那张表的完整 `schema.table` 名称；找不到时返回 undefined。 */
export async function postgresResolveTableName(gateway, id, target, table) {
  const parsed = parsePgTableName(table)
  if (parsed === undefined) return undefined
  if (parsed.schema !== undefined) return `${parsed.schema}.${parsed.table}`
  const result = await queryRows(
    gateway,
    target,
    `SELECT n.nspname, c.relname
       FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE c.relname = $1
        AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
        AND n.nspname NOT IN ('pg_catalog', 'information_schema')
        AND n.nspname NOT LIKE 'pg_toast%'
        AND n.nspname NOT LIKE 'pg_temp%'
      ORDER BY CASE WHEN n.nspname = 'public' THEN 0 ELSE 1 END, n.nspname
      LIMIT 1`,
    [parsed.table],
  )
  if (result.rows.length === 0) return undefined
  return `${String(result.rows[0][0] ?? '')}.${String(result.rows[0][1] ?? '')}`
}

/** 生成一张表/视图的建表语句：列、约束、索引与注释。 */
export async function postgresShowCreate(gateway, id, target, table) {
  const startedAt = Date.now()
  const regclass = regclassName(table)
  if (regclass === undefined) {
    const error = new Error('table name is required')
    error.code = 'unknown-table'
    throw error
  }
  const relation = await queryRows(
    gateway,
    target,
    `SELECT c.oid,
            n.nspname,
            c.relname,
            c.relkind::text,
            CASE WHEN c.relkind IN ('v', 'm') THEN pg_get_viewdef(c.oid, true) ELSE '' END,
            CASE WHEN c.relkind = 'p' THEN pg_get_partkeydef(c.oid) ELSE '' END
       FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE c.oid = to_regclass($1)`,
    [regclass],
  )
  if (relation.rows.length === 0) {
    const error = new Error('relation does not exist')
    error.code = 'unknown-table'
    throw error
  }
  const [oid, schema, name, relkind, viewdef, partkey] = relation.rows[0].map((value) => String(value ?? ''))
  const qualified = `${quoteIdentifier(schema, 'postgres')}.${quoteIdentifier(name, 'postgres')}`
  let ddl
  if (relkind === 'v') {
    ddl = `CREATE OR REPLACE VIEW ${qualified} AS\n${viewdef.trim().replace(/;+\s*$/, '')};`
  } else if (relkind === 'm') {
    ddl = `CREATE MATERIALIZED VIEW ${qualified} AS\n${viewdef.trim().replace(/;+\s*$/, '')};`
  } else {
    const columns = await queryRows(
      gateway,
      target,
      `SELECT a.attname,
              format_type(a.atttypid, a.atttypmod),
              a.attnotnull,
              pg_get_expr(ad.adbin, ad.adrelid),
              a.attidentity::text,
              a.attgenerated::text,
              COALESCE(col_description(a.attrelid, a.attnum), '')
         FROM pg_attribute a
         LEFT JOIN pg_attrdef ad ON ad.adrelid = a.attrelid AND ad.adnum = a.attnum
        WHERE a.attrelid = $1::oid
          AND a.attnum > 0
          AND NOT a.attisdropped
        ORDER BY a.attnum`,
      [oid],
    )
    const lines = columns.rows.map((row) => {
      const columnName = quoteIdentifier(String(row[0] ?? ''), 'postgres')
      const type = String(row[1] ?? '')
      const notNull = row[2] === true || String(row[2]) === 't'
      const defaultExpr = row[3] === null || row[3] === undefined ? null : String(row[3])
      const identity = String(row[4] ?? '')
      const generated = String(row[5] ?? '')
      let definition = `${columnName} ${type}`
      if (identity === 'a') definition += ' GENERATED ALWAYS AS IDENTITY'
      else if (identity === 'd') definition += ' GENERATED BY DEFAULT AS IDENTITY'
      else if (generated === 's' && defaultExpr !== null) definition += ` GENERATED ALWAYS AS (${defaultExpr}) STORED`
      else if (defaultExpr !== null) definition += ` DEFAULT ${defaultExpr}`
      if (notNull) definition += ' NOT NULL'
      return `  ${definition}`
    })
    const constraints = await queryRows(
      gateway,
      target,
      `SELECT conname, pg_get_constraintdef(oid, true)
         FROM pg_constraint
        WHERE conrelid = $1::oid
          AND contype IN ('p', 'u', 'f', 'c', 'x')
        ORDER BY conname`,
      [oid],
    )
    for (const row of constraints.rows) {
      lines.push(`  CONSTRAINT ${quoteIdentifier(String(row[0] ?? ''), 'postgres')} ${String(row[1] ?? '')}`)
    }
    ddl = `CREATE TABLE ${qualified} (\n${lines.join(',\n')}\n)`
    if (relkind === 'p' && partkey !== '') ddl += ` PARTITION BY ${partkey}`
    ddl += ';'
    const indexes = await queryRows(
      gateway,
      target,
      `SELECT ci.relname, pg_get_indexdef(i.indexrelid)
         FROM pg_index i
         JOIN pg_class ci ON ci.oid = i.indexrelid
        WHERE i.indrelid = $1::oid
          AND NOT EXISTS (
            SELECT 1 FROM pg_constraint con WHERE con.conindid = i.indexrelid
          )
        ORDER BY ci.relname`,
      [oid],
    )
    for (const row of indexes.rows) {
      const text = String(row[1] ?? '').trim()
      if (text !== '') ddl += `\n\n${text.replace(/;+\s*$/, '')};`
    }
    const comments = []
    const tableComment = await queryRows(
      gateway,
      target,
      `SELECT COALESCE(obj_description($1::oid, 'pg_class'), '')`,
      [oid],
    )
    const tableCommentText = String(tableComment.rows[0]?.[0] ?? '')
    if (tableCommentText !== '') comments.push(`COMMENT ON TABLE ${qualified} IS ${sqlString(tableCommentText, 'postgres')};`)
    for (const row of columns.rows) {
      const comment = String(row[6] ?? '')
      if (comment === '') continue
      comments.push(`COMMENT ON COLUMN ${qualified}.${quoteIdentifier(String(row[0] ?? ''), 'postgres')} IS ${sqlString(comment, 'postgres')};`)
    }
    if (comments.length > 0) ddl += `\n\n${comments.join('\n')}`
  }
  const columnList = await postgresListColumns(gateway, id, target, table).catch(() => ({ columns: [] }))
  return {
    table,
    database: target.database ?? '',
    ddl,
    statementTime: Date.now() - startedAt,
    columns: columnList.columns,
  }
}

/** 连接探活与版本信息。 */
export async function postgresPing(gateway, id, target) {
  const startedAt = Date.now()
  const result = await gateway.run(
    id,
    'SELECT version() AS server_version, current_database() AS database_name, current_user AS current_user_name',
    { limit: 1 },
  )
  const row = result.rows[0] ?? []
  return {
    driver: 'postgres',
    host: target.host,
    port: target.port,
    env: target.env,
    version: String(row[0] ?? ''),
    database: row[1] === null || row[1] === undefined ? null : String(row[1]),
    currentUser: String(row[2] ?? ''),
    elapsedMs: Date.now() - startedAt,
  }
}
