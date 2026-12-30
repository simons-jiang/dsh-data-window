/**
 * Cross-plugin bridge: the code workspace asks for a table or a statement.
 *
 * The code workspace (`dsh-ide-window`) is a separate client bundle, so the two
 * plugins cannot import each other. They share events instead — the same style as
 * the `dsh-theme` contract:
 *
 * - capability marker `window.__DSH_DATA_WINDOW_BRIDGE__ = { v: 1 }`, set while
 *   this plugin is active, so the code workspace can enable/disable its menus;
 * - request `dsh-data-window:request` with `{ v, id, action, root, ... }`;
 * - response `dsh-data-window:response` with `{ v, id, action, ok, reason, ... }`.
 *
 * Requests are serialized: a workspace switch and its discovery must not race a
 * second request. The data window never trusts the payload for anything but UI
 * text — table lookups and queries still go through the read-only Host gateway.
 */

const DW_BRIDGE_REQUEST = 'dsh-data-window:request'
const DW_BRIDGE_RESPONSE = 'dsh-data-window:response'
const DW_BRIDGE_CAPABILITY = '__DSH_DATA_WINDOW_BRIDGE__'
const DW_BRIDGE_VERSION = 1
const DW_BRIDGE_TIMEOUT_MS = 20000

function dwBridgeRespond(id, action, payload) {
  try {
    globalThis.dispatchEvent(new CustomEvent(DW_BRIDGE_RESPONSE, {
      detail: { v: DW_BRIDGE_VERSION, id, action, ...payload },
    }))
  } catch (error) {
    void error
  }
}

/** Every configured database of the loaded workspace, in tree order. */
function dwBridgeDatabases(state) {
  const databases = []
  for (const environment of Array.isArray(state.environments) ? state.environments : []) {
    for (const instance of Array.isArray(environment.instances) ? environment.instances : []) {
      for (const database of Array.isArray(instance.databases) ? instance.databases : []) {
        databases.push({
          dbId: database.id,
          database: String(database.name ?? ''),
          env: environment.env,
          envLabel: environment.label ?? environment.env,
          instanceLabel: instance.label ?? '',
          driver: database.driver ?? instance.driver ?? environment.driver ?? 'mysql',
          // 资源树是全机共享的，同一个实例下会挂着别的项目的库；只有本项目发现出来的
          // 库才带这个标记，`openSql` 靠它选库。
          inWorkspace: database.inWorkspace === true,
        })
      }
    }
  }
  return databases
}

/** Wait until a workspace is the current root and discovery has settled. */
function dwBridgeWaitForRoot(store, root, deadline) {
  return new Promise((resolve, reject) => {
    const tick = () => {
      const state = store.getState()
      if (state.root === root && (state.phase === 'ready' || state.phase === 'empty' || state.phase === 'error')) {
        resolve(state)
        return
      }
      if (Date.now() > deadline) {
        reject(new Error(state.phase === 'error' ? 'discovery-failed' : 'workspace-timeout'))
        return
      }
      setTimeout(tick, 100)
    }
    tick()
  })
}

async function dwBridgeEnsureRoot(store, root, deadline) {
  if (store.getState().root !== root) {
    // Permanent switch, matching the workspace chip: the user came here to work
    // in this workspace, and the next request for the same root is instant.
    store.setManualRoot(root)
  }
  return await dwBridgeWaitForRoot(store, root, deadline)
}

/** Resolve one request; always answers exactly once. */
async function dwBridgeHandle(detail, deps) {
  const id = typeof detail?.id === 'string' ? detail.id : ''
  if (id === '') return
  const action = typeof detail?.action === 'string' ? detail.action : ''
  if (detail?.v !== DW_BRIDGE_VERSION) {
    dwBridgeRespond(id, action, { ok: false, reason: 'unsupported-version' })
    return
  }
  const root = typeof detail?.root === 'string' ? detail.root.trim() : ''
  if (root === '') {
    dwBridgeRespond(id, action, { ok: false, reason: 'invalid-root' })
    return
  }
  const { store, layout } = deps
  const deadline = Date.now() + DW_BRIDGE_TIMEOUT_MS
  try {
    if (action === 'environments') {
      // 只报这个工作区发现到的环境：调用方先看有几套，一套就直接开，多套就让用户选。
      // 和 openTable 一样会切到该工作区，否则报的是另一个项目的环境。
      const state = await dwBridgeEnsureRoot(store, root, deadline)
      const environments = (Array.isArray(state.environments) ? state.environments : []).map((environment) => ({
        env: String(environment.env ?? ''),
        label: String(environment.label ?? environment.env ?? ''),
        databaseCount: Number(environment.databaseCount ?? 0),
        default: String(environment.env ?? '') === String(state.defaultEnv ?? ''),
      })).filter((environment) => environment.env !== '')
      dwBridgeRespond(id, action, {
        ok: true,
        root,
        environments,
        defaultEnv: String(state.defaultEnv ?? ''),
      })
      return
    }
    if (action === 'openTable') {
      const table = String(detail.table ?? '').trim()
      if (table === '') throw new Error('invalid-table')
      const schema = typeof detail.schema === 'string' ? detail.schema.trim() : ''
      await dwBridgeEnsureRoot(store, root, deadline)
      const found = await dwRpc('findTable', { root, table, schema })
      const candidates = Array.isArray(found?.candidates) ? found.candidates : []
      if (candidates.length === 0) {
        dwBridgeRespond(id, action, { ok: false, reason: 'table-not-found', table })
        return
      }
      // 用户先选了环境：点名了就只在这个环境里找；找不到就说清楚，别悄悄换到别的环境打开。
      const wantedEnv = typeof detail.env === 'string' ? detail.env.trim() : ''
      const scoped = wantedEnv === '' ? candidates : candidates.filter((candidate) => candidate.env === wantedEnv)
      if (scoped.length === 0) {
        dwBridgeRespond(id, action, { ok: false, reason: 'env-not-found', table, env: wantedEnv, candidates })
        return
      }
      // Phase one: the first environment wins, the response carries the rest so the
      // caller can tell the user another database also has this table.
      const target = scoped[0]
      layout()?.selectPanel?.(DW_PANEL_ID)
      const tableName = String(target.table ?? table)
      const driver = String(target.driver ?? 'mysql')
      const sql = `SELECT *\nFROM ${dwSqlTableReference(target.database, tableName, driver)}\nLIMIT 100`
      store.seedStatement({
        dbId: target.dbId,
        database: target.database,
        env: target.env,
        instanceLabel: target.instanceLabel ?? '',
        table: tableName,
        driver,
      }, sql)
      await store.runActiveTab(sql)
      const state = store.getState()
      const tab = state.tabs.find((entry) => entry.id === `sql:${target.dbId}:tbl:${tableName}`)
      if (tab?.error !== undefined && tab.error !== '') {
        dwBridgeRespond(id, action, {
          ok: false,
          reason: 'query-failed',
          error: tab.error,
          database: target.database,
          env: target.env,
          candidates,
        })
        return
      }
      dwBridgeRespond(id, action, {
        ok: true,
        database: target.database,
        env: target.env,
        instanceLabel: target.instanceLabel ?? '',
        tabId: tab?.id ?? '',
        candidates,
      })
      return
    }
    if (action === 'openSql') {
      const sql = typeof detail.sql === 'string' ? detail.sql.trim() : ''
      if (sql === '') throw new Error('empty-sql')
      const title = String(detail.title ?? '').trim() || 'SQL'
      // 调用方给的是一行式 SQL（MyBatis 展开后常常几百个字符一行），直接贴进
      // 编辑器根本读不动：展示前统一按编辑器那个「格式化」按钮的规则过一遍。
      // 格式化返回空（例如只有注释）就原样用，绝不把调用方的 SQL 弄丢。
      const formatted = dwFormatSql(sql)
      const body = formatted === '' ? sql : formatted
      await dwBridgeEnsureRoot(store, root, deadline)
      const state = store.getState()
      const allDatabases = dwBridgeDatabases(state)
      if (allDatabases.length === 0) {
        dwBridgeRespond(id, action, { ok: false, reason: 'no-datasource' })
        return
      }
      // 点名了环境就只在这个环境里挑库；空着表示整条资源树都能挑（老行为）。
      const wantedEnv = typeof detail.env === 'string' ? detail.env.trim() : ''
      const databases = wantedEnv === '' ? allDatabases : allDatabases.filter((entry) => entry.env === wantedEnv)
      if (databases.length === 0) {
        dwBridgeRespond(id, action, { ok: false, reason: 'env-not-found', env: wantedEnv })
        return
      }
      const schema = typeof detail.schema === 'string' ? detail.schema.trim() : ''
      // 库的定位：显式 schema 优先；没有就只在本项目发现出来的库里挑。
      // 以前直接取 databases[0]，共享资源树里第一个常常是别的项目的库
      // （bluewhale-order-service 的 Mapper 被打开在 tiangong_tk_order 下）。
      const own = databases.filter((entry) => entry.inWorkspace === true)
      const pool = own.length > 0 ? own : databases
      const target = (schema === '' ? null : databases.find((entry) => entry.database === schema))
        ?? pool[0]
      layout()?.selectPanel?.(DW_PANEL_ID)
      // Paste only: Mapper SQL usually carries #{...} parameters and dynamic
      // fragments, so running it automatically would just produce an error.
      const tab = store.openSqlConsole({ ...target, sql: body, title })
      dwBridgeRespond(id, action, {
        ok: true,
        database: target.database,
        env: target.env,
        instanceLabel: target.instanceLabel ?? '',
        tabId: tab?.id ?? '',
      })
      return
    }
    dwBridgeRespond(id, action, { ok: false, reason: 'unknown-action' })
  } catch (error) {
    dwBridgeRespond(id, action, { ok: false, reason: String(error?.message ?? error) })
  }
}

/** Install the bridge; returns the disposer used by the plugin effect. */
function dwInstallBridge(deps) {
  const capability = Object.freeze({ v: DW_BRIDGE_VERSION })
  globalThis[DW_BRIDGE_CAPABILITY] = capability
  let queue = Promise.resolve()
  const bus = globalThis.window ?? globalThis
  const onRequest = (event) => {
    const detail = event?.detail
    if (detail === null || typeof detail !== 'object') return
    queue = queue.then(() => dwBridgeHandle(detail, deps)).catch(() => undefined)
  }
  bus.addEventListener(DW_BRIDGE_REQUEST, onRequest)
  return () => {
    bus.removeEventListener(DW_BRIDGE_REQUEST, onRequest)
    if (globalThis[DW_BRIDGE_CAPABILITY] === capability) delete globalThis[DW_BRIDGE_CAPABILITY]
  }
}
