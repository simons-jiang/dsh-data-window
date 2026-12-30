/**
 * The read-only database gateway (MySQL and PostgreSQL).
 *
 * Two promises are kept here and nowhere else:
 *
 *  1. A statement the viewer sends cannot modify data. SQL validation lives in
 *     `sql.js` per dialect; every MySQL socket opens with READ ONLY and every
 *     PostgreSQL connection starts with `default_transaction_read_only=on`.
 *  2. Credentials stay in the Host process. The browser names a target id; the
 *     password never leaves this module.
 *
 * MySQL targets keep the original mysql2 pool behavior. PostgreSQL targets are
 * delegated to `postgres.js`, which owns its pool, metadata queries and DDL.
 */
import { createPool } from 'mysql2/promise'
import { SYSTEM_SCHEMAS } from './discovery.js'
import {
  assertReadOnly,
  buildCountStatement,
  cellValue,
  DEFAULT_LIMIT,
  MAX_LIMIT,
  normalizeDriver,
  quoteIdentifier,
  ReadOnlyViolation,
  significantSql,
  splitStatements,
  sqlString,
  stripTrailingLimit,
  withRowLimit,
} from './sql.js'
import {
  clearColumnMetadata as clearPostgresColumnMetadata,
  createPostgresPool,
  describeColumns as describePostgresColumns,
  postgresHasTable,
  postgresListColumns,
  postgresListDatabases,
  postgresListTables,
  postgresPing,
  postgresResolveTableName,
  postgresSchemaMap,
  postgresShowCreate,
  runPostgres,
} from './postgres.js'

export {
  assertReadOnly,
  buildCountStatement,
  cellValue,
  normalizeDriver,
  quoteIdentifier,
  ReadOnlyViolation,
  significantSql,
  splitStatements,
  sqlString,
  stripTrailingLimit,
  withRowLimit,
}

/** 查询结果列的类型与备注按表缓存 5 分钟，与 PostgreSQL 通道保持一致。 */
const DECLARED_TYPE_TTL_MS = 5 * 60 * 1000

/** Normalize one driver row into a plain array of cells. */
function rowValues(row, columns) {
  if (Array.isArray(row)) return row.map((value) => cellValue(value, 'mysql'))
  return columns.map((column) => cellValue(row[column], 'mysql'))
}

/** Key a pool by everything that changes its identity, including the engine. */
function poolKey(target) {
  return `${normalizeDriver(target.driver)}|${target.host}:${target.port}|${target.user}|${target.database ?? ''}`
}

/** The engine of one target; cached targets from older versions default to MySQL. */
function driverOf(target) {
  return normalizeDriver(target?.driver)
}

/** 按实例与库限定列元数据缓存键，不同环境的同名表互不影响。 */
function declaredCachePrefix(target, schema = '') {
  const base = `${String(target?.host ?? '')}\u0000${String(target?.port ?? '')}\u0000`
  return schema === '' ? base : `${base}${schema}\u0000`
}

export class DataGateway {
  constructor(config = {}) {
    this.config = config
    this.targets = new Map()
    this.pools = new Map()
    /**
     * Declared `COLUMN_TYPE` per `${schema}\0${table}`, so a result header can
     * spell `varchar(32)` rather than the bare type code the wire carries.
     */
    this.declaredTypes = new Map()
    /** Round-trip counters, surfaced in the panel's log line. */
    this.statementCount = 0
  }

  /** Replace the addressable targets; new ids win, old pools are dropped lazily. */
  setTargets(targets) {
    this.targets = targets instanceof Map ? targets : new Map(Object.entries(targets ?? {}))
    for (const [key, pool] of this.pools) {
      const stillUsed = [...this.targets.values()].some((target) => poolKey(target) === key)
      if (stillUsed) continue
      this.pools.delete(key)
      pool.end().catch(() => undefined)
    }
  }

  /**
   * Register extra targets without dropping the pools the current tree uses.
   *
   * The AI fallback resolves an address the configuration scan never saw, and its
   * connection must be usable by the tab that later opens it; a full `setTargets`
   * replacement would close the pools behind every already-open console.
   */
  addTargets(entries) {
    if (entries === null || entries === undefined || typeof entries !== 'object') return
    for (const [id, target] of entries instanceof Map ? entries : Object.entries(entries)) {
      if (typeof id !== 'string' || id === '' || target === null || typeof target !== 'object') continue
      this.targets.set(id, target)
    }
  }

  /** Drop targets and the pools only they used (removed manual connections). */
  removeTargets(ids) {
    const pools = new Set()
    for (const id of Array.isArray(ids) ? ids : []) {
      const target = this.targets.get(String(id))
      if (target === undefined) continue
      pools.add(poolKey(target))
      this.targets.delete(String(id))
    }
    for (const key of pools) {
      const stillUsed = [...this.targets.values()].some((target) => poolKey(target) === key)
      if (stillUsed) continue
      const pool = this.pools.get(key)
      if (pool === undefined) continue
      this.pools.delete(key)
      pool.end().catch(() => undefined)
    }
  }

  targetOf(id) {
    const key = String(id ?? '')
    const direct = this.targets.get(key)
    if (direct !== undefined) return direct
    // A schema revealed by "全部库" was never configured, so its id is the
    // instance id plus the schema name. Resolving it on demand keeps an open tab
    // usable across a rediscovery that replaced the whole target map.
    const separator = key.indexOf('~')
    if (separator > 0) {
      const instance = this.targets.get(key.slice(0, separator))
      if (instance !== undefined) {
        const derived = { ...instance, id: key, database: key.slice(separator + 1) }
        this.targets.set(key, derived)
        return derived
      }
    }
    const error = new Error('unknown-target')
    error.code = 'unknown-target'
    throw error
  }

  poolFor(target) {
    const key = poolKey(target)
    const existing = this.pools.get(key)
    if (existing !== undefined) return existing
    if (driverOf(target) === 'postgres') {
      const pool = createPostgresPool(target, this.config)
      this.pools.set(key, pool)
      return pool
    }
    const pool = createPool({
      host: target.host,
      port: target.port,
      user: target.user,
      password: target.password,
      database: target.database,
      connectTimeout: Math.max(2000, Number(this.config.connectTimeoutMs ?? 8000)),
      connectionLimit: Math.max(1, Number(this.config.connectionLimit ?? 4)),
      charset: 'utf8mb4',
      // MySQL 8 authenticates as `caching_sha2_password` by default: the first password
      // exchange on a socket with no TLS needs the server's RSA public key, and mysql2
      // 3.26 stopped asking for it on its own (PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED), which
      // fails every connection to an 8.x server that has TLS off. Fetching the key is
      // what makes that first login possible, so it stays on unless the user turns it
      // off; a server behind TLS or with a pinned key is unaffected either way.
      allowPublicKeyRetrieval: this.config.allowPublicKeyRetrieval !== false,
      // A BIGINT is 64 bits wide and a double is not: letting the driver hand one
      // back as a number rounds the last digits away (`…595501` becomes `…595500`),
      // and an id that reads wrong is worse than one that reads as text.
      supportBigNumbers: true,
      bigNumberStrings: true,
      // DATE, DATETIME, TIME and TIMESTAMP travel as the server's own wall-clock
      // text: a DATE then reads `2026-10-26` instead of `2026-10-26 00:00:00`, and
      // nothing is shifted by the Host's timezone on the way to the grid.
      dateStrings: true,
      // Every new socket starts read-only, before any statement the viewer sends.
      connectAttributes: { program_name: 'dsh-data-window' },
    })
    pool.on('connection', (connection) => {
      connection.query('SET SESSION TRANSACTION READ ONLY', () => undefined)
      const timeout = Number(this.config.statementTimeoutMs ?? 60000)
      if (Number.isFinite(timeout) && timeout > 0) {
        connection.query(`SET SESSION max_execution_time = ${Math.floor(timeout)}`, () => undefined)
      }
    })
    this.pools.set(key, pool)
    return pool
  }

  /** Run one statement and return table-shaped rows. */
  async run(id, sql, options = {}) {
    const target = this.targetOf(id)
    if (driverOf(target) === 'postgres') return runPostgres(this, id, target, sql, options)
    const statement = assertReadOnly(sql, 'mysql')
    const limit = Math.min(MAX_LIMIT, Math.max(1, Number(options.limit ?? DEFAULT_LIMIT)))
    // One row past the ceiling is how the response knows it was truncated: an exact
    // `limit` rows may be the whole table, and claiming a truncation that did not
    // happen is worse than asking for one extra row.
    const prepared = withRowLimit(statement, limit + 1, 'mysql')
    const pool = this.poolFor(target)
    const startedAt = Date.now()
    this.statementCount += 1
    try {
      const [rows, fields] = await pool.query({ sql: prepared, timeout: Number(this.config.statementTimeoutMs ?? 60000) })
      const elapsedMs = Date.now() - startedAt
      if (!Array.isArray(rows)) {
        // DML-shaped metadata (an affected-row count) can only come from a statement
        // the whitelist let through; report it instead of pretending it is a table.
        return { kind: 'ok', sql: prepared, elapsedMs, affectedRows: Number(rows?.affectedRows ?? 0), columns: [], rows: [], rowCount: 0, driver: 'mysql' }
      }
      const columns = (fields ?? []).map((field) => ({
        name: field.name,
        type: String(field.columnType ?? ''),
        flags: Number(field.flags ?? 0),
        // The protocol reports TEXT and BLOB under one type code; the character set
        // is what separates them (63 is the binary collation).
        charset: Number(field.characterSet ?? 0),
      }))
      // A header label needs the length and the scale, which the wire does not
      // carry; failing to look them up must never fail the query itself.
      const declared = await this.describeColumns(id, fields ?? []).catch(() => new Map())
      const names = columns.length > 0 ? columns.map((column) => column.name) : Object.keys(rows[0] ?? {})
      const allValues = rows.map((row) => rowValues(row, names))
      const truncated = allValues.length > limit
      const values = truncated ? allValues.slice(0, limit) : allValues
      return {
        kind: 'rows',
        sql: statement,
        elapsedMs,
        columns: names.map((name, index) => ({
          name,
          type: columns[index]?.type ?? '',
          flags: columns[index]?.flags ?? 0,
          charset: columns[index]?.charset ?? 0,
          declaredType: declared.get(index)?.type ?? '',
          // The column comment readers label the header with; a computed column
          // has none.
          declaredComment: declared.get(index)?.comment ?? '',
          primaryKey: (Number(columns[index]?.flags ?? 0) & 2) === 2,
        })),
        rows: values,
        rowCount: values.length,
        truncated,
        limit,
        driver: 'mysql',
      }
    } catch (error) {
      const wrapped = new Error(error?.message ?? String(error))
      wrapped.code = error?.code ?? 'query-failed'
      wrapped.elapsedMs = Date.now() - startedAt
      wrapped.sql = prepared
      throw wrapped
    }
  }

  /**
   * What the table declares about every result column that came straight from it.
   *
   * The wire carries a type code, a byte length and a scale, which cannot be read
   * back as `varchar(32)` or `decimal(10,4)`: the byte length counts the widest
   * character of the column's charset, and the scale says nothing about the
   * precision. The column comment is not on the wire at all. information_schema is
   * the one place both are spelled out, so one query covers every table the
   * statement read, and each table's answer is kept for a few minutes after that.
   *
   * A computed column has no origin table and a system schema is never worth a
   * lookup — the second rule also keeps this query from describing itself.
   *
   * @returns Map of field index → `{ type, comment }`, for the fields that have one.
   */
  async describeColumns(id, fields) {
    const target = this.targetOf(id)
    if (driverOf(target) === 'postgres') return describePostgresColumns(this, id, target, fields)
    const wanted = []
    fields.forEach((field, index) => {
      const schema = String(field?.db ?? '')
      // `table` is the alias the statement used; `orgTable` is the table it names.
      const table = String(field?.orgTable ?? '')
      const column = String(field?.orgName ?? '')
      if (schema === '' || table === '' || column === '') return
      if (SYSTEM_SCHEMAS.has(schema.toLowerCase())) return
      wanted.push({ index, key: `${declaredCachePrefix(target, schema)}${table}`, schema, table, column })
    })
    if (wanted.length === 0) return new Map()
    const now = Date.now()
    const stale = new Map()
    wanted.forEach(({ key, schema, table }) => {
      const cached = this.declaredTypes.get(key)
      if (cached !== undefined && now - cached.at < DECLARED_TYPE_TTL_MS) return
      stale.set(key, { schema, table })
    })
    if (stale.size > 0) {
      const where = [...stale.values()]
        .map(({ schema, table }) => `(TABLE_SCHEMA = ${sqlString(schema)} AND TABLE_NAME = ${sqlString(table)})`)
        .join(' OR ')
      const result = await this.run(
        id,
        `SELECT TABLE_SCHEMA, TABLE_NAME, COLUMN_NAME, COLUMN_TYPE, COALESCE(COLUMN_COMMENT, '')
           FROM information_schema.COLUMNS
          WHERE ${where}
          ORDER BY TABLE_SCHEMA, TABLE_NAME, ORDINAL_POSITION`,
        { limit: MAX_LIMIT },
      )
      const fresh = new Map()
      stale.forEach(({ schema, table }) => {
        fresh.set(`${declaredCachePrefix(target, schema)}${table}`, { at: now, columns: new Map() })
      })
      result.rows.forEach((row) => {
        const entry = fresh.get(`${declaredCachePrefix(target, String(row[0] ?? ''))}${String(row[1] ?? '')}`)
        if (entry === undefined) return
        entry.columns.set(String(row[2] ?? ''), { type: String(row[3] ?? ''), comment: String(row[4] ?? '') })
      })
      // A table the schema no longer holds is remembered as empty, so a stale name
      // costs one lookup rather than one per statement.
      fresh.forEach((entry, key) => {
        this.declaredTypes.set(key, entry)
      })
    }
    const described = new Map()
    wanted.forEach(({ index, key, column }) => {
      const declared = this.declaredTypes.get(key)?.columns.get(column)
      if (declared === undefined) return
      if (declared.type === '' && declared.comment === '') return
      described.set(index, declared)
    })
    return described
  }

  /**
   * 丢弃指定实例、库或表的字段类型与备注缓存，返回清掉的表数量。
   *
   * 刷新结构时调用：表只清自己，库清掉入库的全部表，实例清掉该实例上的全部库。
   * 下一次查询会重新读取 information_schema，不必等待 5 分钟 TTL。
   */
  async clearColumnMetadata(id, table = '') {
    const target = this.targetOf(id)
    if (driverOf(target) === 'postgres') return clearPostgresColumnMetadata(this, target, table)
    const schema = typeof target.database === 'string' ? target.database : ''
    const name = String(table ?? '').trim()
    if (name !== '') {
      if (schema === '') return 0
      return this.declaredTypes.delete(`${declaredCachePrefix(target, schema)}${name}`) ? 1 : 0
    }
    const prefix = declaredCachePrefix(target, schema)
    let removed = 0
    for (const key of [...this.declaredTypes.keys()]) {
      if (!key.startsWith(prefix)) continue
      this.declaredTypes.delete(key)
      removed += 1
    }
    return removed
  }

  /**
   * Every schema on one instance, minus the ones nobody browses.
   *
   * Each schema comes back with the id the browser must use later, which is the
   * instance id plus the schema name: discovery only registers the schemas the
   * project's own configuration named.
   */
  async listDatabases(id) {
    const target = this.targetOf(id)
    if (driverOf(target) === 'postgres') return postgresListDatabases(this, id, target)
    const result = await this.run(id, 'SHOW DATABASES', { limit: MAX_LIMIT })
    const databases = []
    for (const row of result.rows) {
      const name = String(row[0] ?? '')
      if (name === '' || SYSTEM_SCHEMAS.has(name.toLowerCase())) continue
      const derivedId = `${target.id}~${name}`
      this.targets.set(derivedId, { ...target, id: derivedId, database: name })
      databases.push({ name, id: derivedId })
    }
    return { databases, total: result.rowCount, scanned: result.elapsedMs }
  }

  /** Tables and views of one schema with their comment and estimated size. */
  async listTables(id) {
    const target = this.targetOf(id)
    if (driverOf(target) === 'postgres') return postgresListTables(this, id, target)
    if (typeof target.database !== 'string') {
      const error = new Error('database-required')
      error.code = 'database-required'
      throw error
    }
    const result = await this.run(
      id,
      `SELECT TABLE_NAME, TABLE_TYPE, COALESCE(TABLE_COMMENT, ''), COALESCE(TABLE_ROWS, 0), COALESCE(ENGINE, '')
         FROM information_schema.TABLES
        WHERE TABLE_SCHEMA = ${sqlString(target.database)}
        ORDER BY TABLE_NAME`,
      { limit: MAX_LIMIT },
    )
    return {
      tables: result.rows.map((row) => ({
        name: String(row[0] ?? ''),
        kind: String(row[1] ?? '').toUpperCase() === 'VIEW' ? 'view' : 'table',
        comment: String(row[2] ?? ''),
        rows: Number(row[3] ?? 0),
        engine: String(row[4] ?? ''),
      })),
      elapsedMs: result.elapsedMs,
    }
  }

  /** Columns of one table, in declaration order. */
  async listColumns(id, table) {
    const target = this.targetOf(id)
    if (driverOf(target) === 'postgres') return postgresListColumns(this, id, target, table)
    const result = await this.run(
      id,
      `SELECT COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COALESCE(COLUMN_KEY, ''), COLUMN_DEFAULT, COALESCE(EXTRA, ''), COALESCE(COLUMN_COMMENT, '')
         FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = ${sqlString(target.database)} AND TABLE_NAME = ${sqlString(table)}
        ORDER BY ORDINAL_POSITION`,
      { limit: MAX_LIMIT },
    )
    return {
      columns: result.rows.map((row) => ({
        name: String(row[0] ?? ''),
        type: String(row[1] ?? ''),
        nullable: String(row[2] ?? '').toUpperCase() === 'YES',
        key: String(row[3] ?? ''),
        defaultValue: row[4] === null ? null : String(row[4]),
        extra: String(row[5] ?? ''),
        comment: String(row[6] ?? ''),
      })),
    }
  }

  /** Whether one schema contains a table; used by the code-workspace bridge. */
  async hasTable(id, schema, table) {
    const target = this.targetOf(id)
    if (driverOf(target) === 'postgres') return postgresHasTable(this, id, target, schema, table)
    const result = await this.run(
      id,
      `SELECT 1 FROM information_schema.TABLES
        WHERE TABLE_SCHEMA = ${sqlString(schema)} AND TABLE_NAME = ${sqlString(table)}
        LIMIT 1`,
      { limit: 1 },
    )
    return result.rowCount > 0
  }

  /** 桥接用的表名解析：PostgreSQL 需要 schema 前缀，MySQL 原样返回。 */
  async resolveTableName(id, table) {
    const target = this.targetOf(id)
    if (driverOf(target) === 'postgres') return postgresResolveTableName(this, id, target, table)
    return String(table ?? '')
  }

  /**
   * Count the rows of one statement without touching its filters.
   *
   * The statement is wrapped, so WHERE/GROUP BY/LIMIT inside it still apply. SHOW
   * and EXPLAIN cannot live in a derived table and are refused as unsupported.
   */
  async countRows(id, sql) {
    const target = this.targetOf(id)
    const driver = driverOf(target)
    const statement = assertReadOnly(sql, driver)
    // A trailing LIMIT belongs to the preview, not to the data set: counting the
    // wrapped statement with LIMIT would just return the limit back.
    const normalized = stripTrailingLimit(statement.trim().replace(/;+\s*$/, ''), driver)
    if (!/^(select|with)\b/i.test(normalized)) {
      const error = new Error('count-unsupported')
      error.code = 'count-unsupported'
      throw error
    }
    const result = await this.run(id, buildCountStatement(normalized, driver) ?? `SELECT COUNT(*) AS total FROM (${normalized}) AS dw_count`, { limit: 1 })
    return {
      total: Number(result.rows?.[0]?.[0] ?? 0),
      elapsedMs: result.elapsedMs,
      sql: result.sql,
    }
  }

  /**
   * Every table and column of one schema in one round trip.
   *
   * The SQL editor suggests table and column names; one map call per database
   * beats a `columns` call per referenced table, and it is what lets the editor
   * suggest columns of tables the tree has never expanded.
   */
  async schemaMap(id) {
    const target = this.targetOf(id)
    if (driverOf(target) === 'postgres') return postgresSchemaMap(this, id, target)
    if (typeof target.database !== 'string') {
      const error = new Error('database-required')
      error.code = 'database-required'
      throw error
    }
    const result = await this.run(
      id,
      `SELECT TABLE_NAME, COLUMN_NAME, COLUMN_TYPE
         FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = ${sqlString(target.database)}
        ORDER BY TABLE_NAME, ORDINAL_POSITION`,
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

  /** The DDL of one table, plus its indexes. */
  async showCreate(id, table) {
    const target = this.targetOf(id)
    if (driverOf(target) === 'postgres') return postgresShowCreate(this, id, target, table)
    const schema = typeof target.database === 'string' ? target.database : undefined
    const qualified = `${schema === undefined ? '' : `${quoteIdentifier(schema)}.`}${quoteIdentifier(table)}`
    const create = await this.run(id, `SHOW CREATE TABLE ${qualified}`, { limit: 10 })
    const ddl = String(create.rows[0]?.[1] ?? '')
    const columns = await this.listColumns(id, table).catch(() => ({ columns: [] }))
    return {
      table,
      database: schema ?? '',
      ddl,
      statementTime: create.elapsedMs,
      // `SHOW CREATE TABLE` already embeds indexes, so no second round trip is
      // needed; the column list is what the panel shows above the DDL.
      columns: columns.columns,
    }
  }

  /** Cheap liveness check for one instance. */
  async ping(id) {
    const target = this.targetOf(id)
    if (driverOf(target) === 'postgres') return postgresPing(this, id, target)
    const startedAt = Date.now()
    const result = await this.run(id, 'SELECT VERSION() AS server_version, DATABASE() AS database_name, CURRENT_USER() AS current_user_name', { limit: 1 })
    const row = result.rows[0] ?? []
    return {
      driver: 'mysql',
      host: target.host,
      port: target.port,
      env: target.env,
      version: String(row[0] ?? ''),
      database: row[1] === null ? null : String(row[1]),
      currentUser: String(row[2] ?? ''),
      elapsedMs: Date.now() - startedAt,
    }
  }

  /** Tell the driver to stop serving this target. */
  async forget(id) {
    const target = this.targets.get(String(id ?? ''))
    if (target === undefined) return false
    const key = poolKey(target)
    const pool = this.pools.get(key)
    this.pools.delete(key)
    if (pool !== undefined) await pool.end().catch(() => undefined)
    return true
  }

  async close() {
    const pools = [...this.pools.values()]
    this.pools.clear()
    await Promise.all(pools.map((pool) => pool.end().catch(() => undefined)))
  }
}
