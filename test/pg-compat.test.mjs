/**
 * 回归测试：方言校验、配置发现、手动连接与客户端的 PostgreSQL 兼容。
 *
 * 这些测试不建立数据库连接，`node --test test/*.test.mjs` 即可运行；真实连接由
 * 开发时的嵌入式 PostgreSQL 集成脚本另行验证。
 */
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { datasourceEntries, discoverProject, parseJdbcUrl } from '../src/host/discovery.js'
import { manualEnvironments, manualInstanceId, normalizeManualEntry } from '../src/host/manual.js'
import { DataGateway } from '../src/host/mysql.js'
import { clearColumnMetadata as clearPostgresColumnMetadata } from '../src/host/postgres.js'
import {
  assertReadOnly,
  buildCountStatement,
  splitStatements,
  stripTrailingLimit,
  withRowLimit,
} from '../src/host/sql.js'
import {
  dwFormatSql,
  dwIsPrimaryKey,
  dwSqlLex,
  dwSqlPage,
  dwSqlQuoteName,
  dwSqlTableReference,
  dwSqlTargetTable,
  dwSqlUpdate,
} from '../src/client/25-sql.js'

test('MySQL 只读校验不受字符串里的写关键字影响', () => {
  assert.equal(assertReadOnly("SELECT replace(name, 'a', 'b') FROM t"), "SELECT replace(name, 'a', 'b') FROM t")
  assert.equal(assertReadOnly("SELECT 'drop' AS x"), "SELECT 'drop' AS x")
  assert.throws(() => assertReadOnly('SELECT 1; DROP TABLE t'), { message: 'multiple-statements' })
  assert.throws(() => assertReadOnly('WITH x AS (SELECT 1) DELETE FROM t'), { message: 'write-keyword' })
  assert.throws(() => assertReadOnly('SELECT * FROM t FOR UPDATE'), { message: 'locking-select' })
})

test('PostgreSQL 只读校验识别美元引号、# 运算符与嵌套注释', () => {
  assert.equal(assertReadOnly("SELECT replace(name, 'a', 'b') FROM t", 'postgres'), "SELECT replace(name, 'a', 'b') FROM t")
  assert.equal(assertReadOnly('SELECT $$a;b$$ AS x', 'postgres'), 'SELECT $$a;b$$ AS x')
  assert.equal(assertReadOnly("SELECT 1 #>> '{a}'", 'postgres'), "SELECT 1 #>> '{a}'")
  assert.equal(assertReadOnly('SELECT /* outer /* inner */ done */ 1', 'postgres').replace(/\s+/g, ' '), 'SELECT 1')
  assert.equal(assertReadOnly('SELECT $tag$drop table$tag$ AS x', 'postgres'), 'SELECT $tag$drop table$tag$ AS x')
  assert.throws(() => assertReadOnly('SELECT 1; DROP TABLE t', 'postgres'), { message: 'multiple-statements' })
  assert.throws(() => assertReadOnly('WITH x AS (DELETE FROM t RETURNING *) SELECT * FROM x', 'postgres'), { message: 'write-keyword' })
  assert.throws(() => assertReadOnly('EXPLAIN ANALYZE DELETE FROM t', 'postgres'), { message: 'explain-analyze' })
  assert.throws(() => assertReadOnly('SELECT * INTO new_t FROM t', 'postgres'), { message: 'write-keyword' })
  assert.throws(() => assertReadOnly("SELECT nextval('seq')", 'postgres'), { message: 'write-keyword' })
  assert.throws(() => assertReadOnly('SELECT * FROM t FOR SHARE', 'postgres'), { message: 'locking-select' })
  assert.equal(
    splitStatements('SELECT $$a;b$$; SELECT 2 /* ; */', 'postgres').length,
    2,
  )
})

test('PostgreSQL 行数限制与总数改写', () => {
  assert.equal(stripTrailingLimit('SELECT * FROM t ORDER BY a LIMIT 10 OFFSET 20', 'postgres'), 'SELECT * FROM t ORDER BY a')
  assert.equal(stripTrailingLimit('SELECT * FROM t OFFSET 5 ROWS FETCH NEXT 10 ROWS ONLY', 'postgres'), 'SELECT * FROM t')
  assert.equal(stripTrailingLimit('SELECT * FROM t FETCH FIRST 10 ROWS ONLY OFFSET 20', 'postgres'), 'SELECT * FROM t')
  assert.equal(
    stripTrailingLimit('SELECT * FROM (SELECT * FROM t LIMIT 5) AS x', 'postgres'),
    'SELECT * FROM (SELECT * FROM t LIMIT 5) AS x',
  )
  assert.equal(withRowLimit('SELECT * FROM t', 201, 'postgres'), 'SELECT * FROM t LIMIT 201')
  assert.equal(withRowLimit('SELECT * FROM t LIMIT 10 OFFSET 5', 201, 'postgres'), 'SELECT * FROM t LIMIT 10 OFFSET 5')
  assert.equal(withRowLimit('SELECT * FROM t FETCH FIRST 10 ROWS ONLY', 201, 'postgres'), 'SELECT * FROM t FETCH FIRST 10 ROWS ONLY')
  assert.equal(
    buildCountStatement('SELECT a FROM t WHERE x = 1 ORDER BY a LIMIT 5', 'postgres'),
    'SELECT COUNT(*) AS total FROM t WHERE x = 1',
  )
  assert.equal(buildCountStatement('SELECT count(*) FROM t', 'postgres'), null)
  assert.equal(buildCountStatement('SELECT DISTINCT a FROM t', 'postgres'), null)
  assert.equal(buildCountStatement('SELECT a, sum(b) FROM t GROUP BY a', 'postgres'), null)
  assert.equal(buildCountStatement('SELECT a FROM t WHERE x IN (SELECT x FROM u LIMIT 1)', 'postgres'), 'SELECT COUNT(*) AS total FROM t WHERE x IN (SELECT x FROM u LIMIT 1)')
})

test('JDBC / R2DBC / URI 解析出引擎与默认端口', () => {
  assert.deepEqual(parseJdbcUrl('jdbc:mysql://db-a:3306/demo?useSSL=false'), {
    driver: 'mysql', host: 'db-a', port: 3306, schema: 'demo', user: '', password: '',
  })
  assert.deepEqual(parseJdbcUrl('jdbc:postgresql://pg.internal/shop?sslmode=require'), {
    driver: 'postgres', host: 'pg.internal', port: 5432, schema: 'shop', user: '', password: '', sslMode: 'require',
  })
  assert.equal(parseJdbcUrl('jdbc:postgres://pg2/orders').driver, 'postgres')
  assert.equal(parseJdbcUrl('r2dbc:postgresql://pg3:5432/orders').port, 5432)
  assert.equal(parseJdbcUrl('jdbc:postgresql://pg/db?currentSchema=app%2Cpublic').searchPath, 'app,public')
  const raw = parseJdbcUrl('postgresql://app:secret@[::1]:5433/mydb?sslmode=disable')
  assert.equal(raw.host, '::1')
  assert.equal(raw.port, 5433)
  assert.equal(raw.user, 'app')
  assert.equal(raw.password, 'secret')
  const entries = datasourceEntries([
    'spring:',
    '  datasource:',
    '    url: jdbc:postgresql://${pg.host}:5432/${pg.db}',
    '    username: ${pg.user}',
    '    password: ${pg.pass}',
    'other:',
    '  datasource:',
    '    url: jdbc:mysql://mysql.example.com:3306/demo',
    '',
  ].join('\n'))
  assert.deepEqual(entries.map((entry) => entry.driver), ['postgres', 'mysql'])
})

test('配置发现为 PostgreSQL 生成 driver 与 sslMode', () => {
  const base = mkdtempSync(join(tmpdir(), 'dw-pg-'))
  try {
    const root = join(base, 'project')
    const home = join(base, 'nacos-home')
    const workspace = join(root, 'src', 'main', 'resources')
    const group = join(home, 'config', 'fixed-nacos-test.example.com_nacos', 'snapshot-tenant', 'dev1', 'DEFAULT')
    mkdirSync(workspace, { recursive: true })
    mkdirSync(group, { recursive: true })
    writeFileSync(join(workspace, 'bootstrap.yml'), [
      'spring:',
      '  application:',
      '    name: demo-svc',
      '  cloud:',
      '    nacos:',
      '      config:',
      '        server-addr: nacos-test.example.com:8848',
      '',
    ].join('\n'))
    writeFileSync(join(group, 'demo-svc'), [
      'spring:',
      '  datasource:',
      '    url: jdbc:postgresql://${pg.host}:5432/${pg.db}?sslmode=require',
      '    username: ${pg.user}',
      '    password: ${pg.pass}',
      '    driver-class-name: org.postgresql.Driver',
      '',
    ].join('\n'))
    writeFileSync(join(group, 'ops-db.yml'), [
      'pg:',
      '  host: pg.internal.example.com',
      '  db: shop',
      '  user: shop_reader',
      '  pass: secret',
      '',
    ].join('\n'))
    const result = discoverProject(root, { home })
    assert.equal(result.environments.length, 1)
    const environment = result.environments[0]
    assert.equal(environment.driver, 'postgres')
    const instance = environment.instances[0]
    assert.equal(instance.driver, 'postgres')
    assert.equal(instance.host, 'pg.internal.example.com')
    assert.equal(instance.port, 5432)
    assert.equal(instance.databases[0].name, 'shop')
    assert.equal(instance.databases[0].driver, 'postgres')
    const target = result.targets.get(instance.databases[0].id)
    assert.equal(target.driver, 'postgres')
    assert.equal(target.sslMode, 'require')
    assert.equal(target.user, 'shop_reader')
    assert.equal(target.password, 'secret')
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('手动连接支持 PostgreSQL 且保持 MySQL 旧 id 公式', () => {
  const legacy = normalizeManualEntry({ host: 'h', port: 3306, user: 'u', password: 'p', database: 'd' })
  assert.equal(legacy.kind, 'mysql')
  const pg = normalizeManualEntry({ kind: 'postgres', label: '本地', host: '127.0.0.1', port: '', user: 'postgres', password: 'x', database: 'postgres' })
  assert.equal(pg.kind, 'postgres')
  assert.equal(pg.port, 5432)
  assert.notEqual(pg.id, legacy.id)
  const { environments, targets } = manualEnvironments([pg])
  assert.equal(environments[0].driver, 'postgres')
  assert.equal(environments[0].instances[0].driver, 'postgres')
  const instanceId = manualInstanceId(environments[0].env, pg.host, pg.port, pg.user, 'postgres')
  assert.equal(environments[0].instances[0].id, instanceId)
  assert.equal([...targets.values()].every((target) => target.driver === 'postgres'), true)
  // 同一环境标签可以同时挂 MySQL 与 PostgreSQL，环境标成 mixed。
  const mixed = manualEnvironments([{ ...legacy, label: '本地' }, { ...pg, label: '本地', id: `${pg.id}m` }])
  assert.equal(mixed.environments.find((environment) => environment.label === '本地').driver, 'mixed')
})

test('客户端按方言生成表引用与 UPDATE', () => {
  assert.equal(dwSqlTableReference('shop', 'public.users', 'postgres'), '"public"."users"')
  assert.equal(dwSqlTableReference('shop', 'users', 'mysql'), '`shop`.`users`')
  assert.equal(dwSqlQuoteName('a"b', 'postgres'), '"a""b"')
  assert.deepEqual(dwSqlTargetTable('SELECT * FROM "public"."users" LIMIT 10', 'postgres'), { database: 'public', table: 'users' })
  assert.equal(
    dwSqlUpdate(
      { database: 'public', table: 'users' },
      [{ column: 'name', value: "O'Brien", numeric: false }],
      [{ column: 'id', value: 1, numeric: true }],
      'postgres',
    ),
    'UPDATE "public"."users"\nSET "name" = \'O\'\'Brien\'\nWHERE "id" = 1;',
  )
  assert.equal(dwIsPrimaryKey({ primaryKey: true }), true)
  assert.equal(dwIsPrimaryKey({ flags: 2 }), true)
  assert.equal(dwIsPrimaryKey({ flags: 0 }), false)
  assert.deepEqual(dwSqlPage('SELECT * FROM t LIMIT 10 OFFSET 20', 'postgres'), { base: 'SELECT * FROM t', size: 10, offset: 20 })
  const lexed = dwSqlLex("SELECT 1 #>> '{a}', $$x;y$$", 'postgres')
  assert.equal(lexed.some((token) => token.type === 'comment'), false)
  assert.equal(lexed.some((token) => token.value === '$$x;y$$'), true)
  assert.equal(dwFormatSql('SELECT $$hello   world$$', 'postgres'), 'SELECT $$hello   world$$')
})

test('MySQL 查询列元数据第二次命中缓存仍返回字段备注', async () => {
  const gateway = new DataGateway({})
  let calls = 0
  const rows = [
    ['bw_order', 'after_sale_order', 'after_sale_id', 'bigint', '售后单ID'],
    ['bw_order', 'after_sale_order', 'after_sale_no', 'varchar(64)', '售后单号'],
  ]
  gateway.targetOf = () => ({ driver: 'mysql' })
  gateway.run = async () => {
    calls += 1
    return { rows, rowCount: rows.length, elapsedMs: 1 }
  }
  const fields = [
    { db: 'bw_order', orgTable: 'after_sale_order', orgName: 'after_sale_id' },
    { db: 'bw_order', orgTable: 'after_sale_order', orgName: 'after_sale_no' },
  ]
  const first = await gateway.describeColumns('d:test', fields)
  const second = await gateway.describeColumns('d:test', fields)
  assert.deepEqual(first.get(0), { type: 'bigint', comment: '售后单ID' })
  assert.deepEqual(second.get(1), { type: 'varchar(64)', comment: '售后单号' })
  assert.equal(calls, 1)
})

test('刷新结构按表、库和实例清理 MySQL 列元数据缓存', async () => {
  const gateway = new DataGateway({})
  let calls = 0
  const rows = [
    ['shop', 'orders', 'id', 'bigint', '订单ID'],
    ['shop', 'items', 'id', 'bigint', '明细ID'],
    ['other', 'orders', 'id', 'bigint', '其它订单ID'],
  ]
  gateway.targetOf = (id) => {
    if (id === 'i:host-a') return { driver: 'mysql', host: 'db-a', port: 3306 }
    if (id === 'i:host-b') return { driver: 'mysql', host: 'db-b', port: 3306 }
    if (id === 'd:host-b') return { driver: 'mysql', host: 'db-b', port: 3306, database: 'shop' }
    return { driver: 'mysql', host: 'db-a', port: 3306, database: 'shop' }
  }
  gateway.run = async () => {
    calls += 1
    return { rows, rowCount: rows.length, elapsedMs: 1 }
  }
  const fields = [
    { db: 'shop', orgTable: 'orders', orgName: 'id' },
    { db: 'shop', orgTable: 'items', orgName: 'id' },
    { db: 'other', orgTable: 'orders', orgName: 'id' },
  ]
  await gateway.describeColumns('d:host-a', fields)
  await gateway.describeColumns('d:host-b', fields)
  assert.equal(gateway.declaredTypes.size, 6)
  // 刷新表只清所在实例、所在库的那张表；另一个实例的同名表保留。
  assert.equal(await gateway.clearColumnMetadata('d:host-a', 'orders'), 1)
  assert.equal(gateway.declaredTypes.size, 5)
  // 刷新库清掉该库的全部表。
  assert.equal(await gateway.clearColumnMetadata('d:host-a', ''), 1)
  assert.equal(gateway.declaredTypes.size, 4)
  // 清除后的下一次查询重新查 information_schema；另一个实例仍命中缓存。
  const before = calls
  await gateway.describeColumns('d:host-a', fields)
  assert.equal(calls, before + 1)
  await gateway.describeColumns('d:host-b', fields)
  assert.equal(calls, before + 1)
  // 刷新实例清掉该实例上的全部库，不影响另一个实例。
  assert.equal(await gateway.clearColumnMetadata('i:host-a', ''), 3)
  assert.equal(gateway.declaredTypes.size, 3)
  assert.equal(await gateway.clearColumnMetadata('d:host-b', ''), 2)
  assert.equal(gateway.declaredTypes.size, 1)
  assert.equal(await gateway.clearColumnMetadata('i:host-b', ''), 1)
  assert.equal(gateway.declaredTypes.size, 0)
})

test('PostgreSQL 按连接与库清理列元数据缓存', async () => {
  const cache = new Map([
    ['pg-a:5432:shop:101', { at: 1, columns: new Map() }],
    ['pg-a:5432:shop:102', { at: 1, columns: new Map() }],
    ['pg-a:5432:other:101', { at: 1, columns: new Map() }],
    ['pg-b:5432:shop:101', { at: 1, columns: new Map() }],
  ])
  const gateway = { pgColumnCache: cache }
  const removed = await clearPostgresColumnMetadata(gateway, { host: 'pg-a', port: 5432, database: 'shop' }, '')
  assert.equal(removed, 2)
  assert.deepEqual([...cache.keys()], ['pg-a:5432:other:101', 'pg-b:5432:shop:101'])
  const all = await clearPostgresColumnMetadata(gateway, { host: 'pg-a', port: 5432 }, '')
  assert.equal(all, 1)
  assert.deepEqual([...cache.keys()], ['pg-b:5432:shop:101'])
})
