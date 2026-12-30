/**
 * Store, translator and Host RPC for the database window.
 *
 * One store instance is created in `apply` and shared by the panel and the sidebar
 * entry, so opening the panel from either place shows the same workspace. Every
 * read goes through `getSnapshot`, which keeps the React tree a pure function of
 * one plain object — the panel never keeps a second copy of the tree.
 *
 * Two rules the store owns, because no component can enforce them safely:
 *
 *  - the window follows the workspace the shell is showing, unless the user
 *    deliberately picked another directory;
 *  - a workbench that already holds the user's SQL is never overwritten by a tree
 *    action.
 */

/** Persisted manual workspace, so a reload reopens where the user left it. */
const DW_ROOT_KEY = 'dsh-data-window:root'

/** Locale namespace, shared with `locale/*.json`. */
const DW_NS = 'dsh-data-window'

/** Keyed main-panel id of the database window. */
const DW_PANEL_ID = 'dsh-data-window:database'

/** Rows kept in the run log before the oldest is dropped. */
const DW_LOG_LIMIT = 400

/** How many rows the panel asks for until the Host reports its configured default. */
const DW_DEFAULT_LIMIT = 200

/** Monotonic suffix for second and later consoles of one database. */
let dwStatementSequence = 0

/** The bytes that read like a statement, so "is this the user's SQL" is decidable. */
const DW_SQL_EMPTY = /^\s*(?:--[^\n]*\n?)*\s*$/

/**
 * Build the plugin's translator.
 *
 * The framework's `t` echoes the key back for a locale the bundle has no
 * dictionary for, and a raw key in the UI is never acceptable, so the bundle's own
 * dictionaries are the guaranteed last resort.
 */
function dwMakeTranslator(ctx, boundT) {
  const localeId = () => {
    try {
      const snapshot = ctx?.locale?.getSnapshot?.()
      if (typeof snapshot?.active === 'string' && snapshot.active !== '') return snapshot.active
    } catch (error) {
      void error
    }
    if (typeof document !== 'undefined' && typeof document.documentElement?.lang === 'string') {
      return document.documentElement.lang
    }
    return typeof navigator !== 'undefined' && typeof navigator.language === 'string' ? navigator.language : ''
  }
  const dictionary = () => (/^zh/i.test(localeId()) ? DW_TEXT_ZH : DW_TEXT_EN)
  const translate = (key, values) => {
    let template
    if (typeof boundT === 'function') {
      const value = boundT(key)
      if (typeof value === 'string' && value !== '' && value !== key) template = value
    }
    if (template === undefined) {
      const table = dictionary()
      const value = table[key]
      template = typeof value === 'string' ? value : key
    }
    if (values === undefined) return template
    return template.replace(/\{(\w+)\}/g, (match, name) => {
      const replacement = values[name]
      return replacement === undefined || replacement === null ? match : String(replacement)
    })
  }
  translate.localeId = localeId
  return translate
}

/** Call the Host route once. */
async function dwRpc(action, payload = {}) {
  const base = typeof document !== 'undefined' && typeof document.baseURI === 'string' ? document.baseURI : 'http://dsh.internal/'
  const response = await fetch(new URL('dsh-data/rpc', base).href, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action, ...payload }),
  })
  let body
  try {
    body = await response.json()
  } catch (error) {
    void error
    throw new Error(`${action}: HTTP ${response.status}`)
  }
  if (body?.ok !== true) {
    const failure = new Error(body?.error?.message ?? `${action} failed`)
    failure.code = body?.error?.code ?? 'request-failed'
    throw failure
  }
  return body.value
}

/** The instance behind a database id; a schema found through "all databases" is `<instance>~<name>`. */
function dwInstanceIdOf(dbId) {
  const text = String(dbId ?? '')
  const separator = text.indexOf('~')
  return separator > 0 && text.startsWith('i:') ? text.slice(0, separator) : ''
}

/** Compose one tree-node key; every level of the tree is addressable. */
function dwNodeKey(kind, ...parts) {
  return [kind, ...parts].join(':')
}

/**
 * 环境在界面上的名字；环境表里没有这一项时返回空串。
 *
 * 内部键只该出现在 RPC 与快照里：规则解析出来的环境键恰好就是 nacos 租户名
 * （`dev1`），看着还像人话；手动添加的环境却把用户起的名字哈希成
 * `manual:<id>` 当键，直接贴到标签上就是一串乱码。所以凡是给人看的都走这里。
 */
function dwEnvironmentLabel(state, env) {
  const key = String(env ?? '')
  if (key === '') return ''
  const environments = Array.isArray(state?.environments) ? state.environments : []
  const found = environments.find((environment) => String(environment?.env ?? '') === key)
  return String(found?.label ?? '')
}

/** 标签角标的环境名：先问当前环境表，环境已不在树里时才用打开时记下的名字。 */
function dwTabEnvironmentName(state, tab) {
  const key = String(tab?.env ?? '')
  if (key === '') return ''
  return dwEnvironmentLabel(state, key) || String(tab?.envLabel ?? '') || key
}

/** 「环境 · 实例」这一行；环境显示名字，实例显示别名。 */
function dwTabSubtitle(state, tab) {
  const parts = [dwTabEnvironmentName(state, tab), String(tab?.instanceLabel ?? '')].filter((part) => part !== '')
  return parts.length > 0 ? parts.join(' · ') : String(tab?.subtitle ?? '')
}

/** 打开控制台时记下的「环境 · 实例」，环境优先用显示名而不是内部键。 */
function dwConsoleSubtitle(envLabel, env, instanceLabel) {
  const name = String(envLabel ?? '') || String(env ?? '')
  return [name, instanceLabel].filter((part) => typeof part === 'string' && part !== '').join(' · ')
}

/** 按库 id 从当前资源树里找引擎；旧控制台快照没有 driver 时用它补齐。 */
function dwDatabaseDriver(state, dbId) {
  for (const environment of Array.isArray(state?.environments) ? state.environments : []) {
    for (const instance of Array.isArray(environment?.instances) ? environment.instances : []) {
      for (const database of Array.isArray(instance?.databases) ? instance.databases : []) {
        if (database?.id !== dbId) continue
        return String(database.driver ?? instance.driver ?? environment.driver ?? 'mysql')
      }
    }
  }
  return ''
}

/**
 * 手挑的环境色板，按 HSL 三值写，深浅主题下都能读。
 *
 * 顺序有讲究：相邻两格的颜色在色相上尽量隔开，因为环境是按位次取色的——
 * dev1 / qa2 / uat3 / pims-prod 这样的四个环境正好拿到蓝、橙、绿、紫，一眼分得开。
 */
const DW_ENV_TONES = [
  'hsl(214 78% 58%)', // 蓝
  'hsl(32 88% 54%)',  // 橙
  'hsl(152 52% 44%)', // 绿
  'hsl(274 62% 64%)', // 紫
  'hsl(348 68% 58%)', // 红
  'hsl(188 72% 44%)', // 青
  'hsl(96 42% 44%)',  // 橄榄
  'hsl(250 60% 68%)', // 淡靛
]

/** 一个字符串的稳定整数哈希（FNV-1a），环境不在当前环境表里时用来挑色。 */
function dwStableHash(text) {
  let hash = 0x811c9dc5
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash
}

/**
 * 一个环境在标签上的颜色；空环境返回空串（标签保持宿主的中性配色）。
 *
 * 颜色按环境**名字排序后的位次**取，而不是按哈希取：哈希撞车或落在相邻两格
 * 时两个环境会长得很像，而位次能让当前这几个环境一定分到不同的颜色。代价是
 * 环境集合变了（删掉一个、或新加一个排在前面的）时，排在它后面的环境会换色。
 * 已经不在环境表里的旧标签退回哈希，颜色固定下来不再抖动。
 */
function dwEnvironmentTone(state, env) {
  const key = String(env ?? '')
  if (key === '') return ''
  const environments = Array.isArray(state?.environments) ? state.environments : []
  const known = [...new Set(environments.map((environment) => String(environment?.env ?? '')).filter((each) => each !== ''))]
    .sort((left, right) => (dwEnvironmentLabel(state, left) || left).localeCompare(dwEnvironmentLabel(state, right) || right))
  const at = known.indexOf(key)
  return DW_ENV_TONES[(at >= 0 ? at : dwStableHash(key)) % DW_ENV_TONES.length]
}

/** Format a duration for the log and the result bar. */
function dwDuration(milliseconds) {
  const value = Number(milliseconds)
  if (!Number.isFinite(value)) return ''
  if (value < 1000) return `${Math.round(value)} ms`
  return `${(value / 1000).toFixed(2)} s`
}

/** Format a row count the way a SQL client does. */
function dwRowCount(count) {
  const value = Number(count)
  if (!Number.isFinite(value)) return '0'
  if (value < 10000) return String(value)
  if (value < 1000000) return `${(value / 1000).toFixed(1)}k`
  return `${(value / 1000000).toFixed(2)}M`
}

/** 计数后面那个英文复数后缀；中文文案里没有 `{s}`，传了也不会出现。 */
function dwPluralSuffix(count) {
  return Number(count) === 1 ? '' : 's'
}

/** One line for the run log. */
function dwLogEntry(level, text) {
  return { id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, at: new Date(), level, text }
}

/**
 * Whether a key event belongs to an input-method composition.
 *
 * The Enter/Escape that picks or cancels a Chinese or Japanese candidate belongs
 * to the IME, not to this window: it must never submit a dialog, blur a cell or
 * pick a suggestion. Chromium marks those events with `isComposing` and the legacy
 * 229 keyCode; React's synthetic keyboard event does not expose `isComposing`, so
 * the native event is what is checked.
 */
function dwImeComposing(event) {
  const native = event?.nativeEvent ?? event
  return native?.isComposing === true || (native?.keyCode ?? event?.keyCode) === 229
}

/**
 * Turn a Host failure into a sentence.
 *
 * The read-only gate answers with codes such as `write-keyword`, and a user who is
 * stopped by the one rule this window enforces deserves an explanation rather than
 * an enum.
 */
function dwExplainFailure(translate, error) {
  const code = String(error?.code ?? '')
  const detail = String(error?.message ?? '')
  // 只读网关把多种拒绝都归在 read-only-violation 里，message 才是具体原因。
  // 多条语句、语句太长、锁定读都不是写操作，不能一律说成“写操作已被拦截”。
  if (code === 'read-only-violation') {
    const reasonKeys = {
      'multiple-statements': 'error.multipleStatements',
      'locking-select': 'error.lockingSelect',
      'sql-too-large': 'error.sqlTooLarge',
      'unrecognized-sql': 'error.unrecognizedSql',
      'empty-sql': 'error.emptySql',
      'explain-analyze': 'error.explainAnalyze',
    }
    const reasonKey = reasonKeys[detail]
    if (reasonKey !== undefined) return translate(reasonKey)
  }
  const known = {
    'read-only-violation': 'error.readOnly',
    'unknown-target': 'error.hostRestarted',
    'database-required': 'error.databaseRequired',
    'ER_NO_SUCH_TABLE': 'error.noSuchTable',
    'ER_BAD_FIELD_ERROR': 'error.badField',
    'ER_ACCESS_DENIED_ERROR': 'error.accessDenied',
    'PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED': 'error.publicKeyRetrieval',
    'ETIMEDOUT': 'error.timeout',
    'ECONNREFUSED': 'error.refused',
    'ENOTFOUND': 'error.unresolved',
    'ER_QUERY_INTERRUPTED': 'error.interrupted',
    '42P01': 'error.noSuchTable',
    '42703': 'error.badField',
    '28P01': 'error.accessDenied',
    '28000': 'error.accessDenied',
    '3D000': 'error.noSuchDatabase',
    '57014': 'error.timeout',
    'manual-connect-failed': 'error.manualConnectFailed',
    'saved-connection-missing': 'error.savedConnectionMissing',
    'duplicate-favorite': 'error.duplicateFavorite',
    'yearning-not-configured': 'error.yearningNotConfigured',
    'yearning-login-failed': 'error.yearningLoginFailed',
    'yearning-unreachable': 'error.yearningUnreachable',
    'yearning-query-failed': 'error.yearningQueryFailed',
    'yearning-query-audit': 'error.yearningQueryAudit',
    'yearning-query-pending': 'error.yearningQueryPending',
    'yearning-query-expired': 'error.yearningQueryExpired',
    'yearning-timeout': 'error.yearningTimeout',
  }
  const key = known[code]
  if (key !== undefined) {
    const text = translate(key)
    if (text !== key) return `${text}${detail === '' ? '' : `（${detail}）`}`
  }
  return detail === '' ? code : `${code}: ${detail}`
}

/**
 * Merge AI-resolved environments into the rule-based ones.
 *
 * The two sources may describe the same host; instances and databases are merged
 * by identity so a workspace never shows the same database twice.
 */
function dwMergeEnvironments(existing, added) {
  const output = (Array.isArray(existing) ? existing : []).map((environment) => ({
    ...environment,
    instances: [...(Array.isArray(environment?.instances) ? environment.instances : [])],
  }))
  for (const environment of Array.isArray(added) ? added : []) {
    if (environment === null || typeof environment !== 'object') continue
    const incoming = Array.isArray(environment.instances) ? environment.instances : []
    const current = output.find((entry) => entry.env === environment.env)
    if (current === undefined) {
      output.push({ ...environment, instances: [...incoming] })
      continue
    }
    for (const instance of incoming) {
      const known = current.instances.find((entry) => entry.id === instance.id)
      if (known === undefined) {
        current.instances.push(instance)
        continue
      }
      if (!Array.isArray(known.databases)) known.databases = []
      for (const database of Array.isArray(instance.databases) ? instance.databases : []) {
        if (known.databases.some((entry) => entry.name === database.name)) continue
        known.databases.push(database)
      }
    }
    current.databaseCount = current.instances.reduce((total, instance) => total + (Array.isArray(instance.databases) ? instance.databases.length : 0), 0)
  }
  return output
}

/** Read the persisted manual workspace, tolerating a blocked storage. */
function dwStoredRoot() {
  try {
    return globalThis.localStorage?.getItem(DW_ROOT_KEY) ?? ''
  } catch (error) {
    void error
    return ''
  }
}

/** Persist (or clear) the manual workspace. */
function dwPersistRoot(root) {
  try {
    if (root === '') globalThis.localStorage?.removeItem(DW_ROOT_KEY)
    else globalThis.localStorage?.setItem(DW_ROOT_KEY, root)
  } catch (error) {
    void error
  }
}

/** Legacy local-storage prefix, read once to migrate consoles to the Host. */
const DW_CONSOLE_KEY = 'dsh-data-window:consoles'

/** Client-side preferences edited in the plugin's settings section. */
const DW_PREFS_KEY = 'dsh-data-window:prefs'

/** Which side-panel tab was last shown: the database tree or the favorites list. */
const DW_TREE_TAB_KEY = 'dsh-data-window:tree-tab'

/** The remembered side-panel tab; unknown or blocked storage means the tree. */
function dwReadTreeTab() {
  try {
    return globalThis.localStorage?.getItem(DW_TREE_TAB_KEY) === 'favorites' ? 'favorites' : 'databases'
  } catch (error) {
    void error
    return 'databases'
  }
}

/** Read the display preferences, tolerating a blocked storage. */
function dwReadPrefs() {
  const fallback = { autoHideSidebar: true, defaultLimit: 0, shortcutOpen: null, aiModel: null }
  try {
    const parsed = JSON.parse(globalThis.localStorage?.getItem(DW_PREFS_KEY) ?? '{}')
    const limit = Number(parsed?.defaultLimit)
    const raw = parsed?.shortcutOpen
    const shortcutOpen = raw !== null && raw !== undefined && typeof raw.code === 'string' && raw.code !== ''
      ? {
        code: raw.code,
        modifiers: (Array.isArray(raw.modifiers) ? raw.modifiers : []).filter((name) => ['meta', 'ctrl', 'alt', 'shift'].includes(name)),
      }
      : null
    const rawModel = parsed?.aiModel
    const aiModel = rawModel !== null && rawModel !== undefined
      && typeof rawModel.provider === 'string' && rawModel.provider !== ''
      && typeof rawModel.model === 'string' && rawModel.model !== ''
      ? {
        provider: rawModel.provider,
        model: rawModel.model,
        name: typeof rawModel.name === 'string' && rawModel.name !== '' ? rawModel.name : rawModel.model,
      }
      : null
    return {
      autoHideSidebar: parsed?.autoHideSidebar !== false,
      defaultLimit: Number.isFinite(limit) && limit > 0 ? limit : 0,
      shortcutOpen,
      aiModel,
    }
  } catch (error) {
    return fallback
  }
}

/** Merge and persist display preferences. */
function dwWritePrefs(changes) {
  const next = { ...dwReadPrefs(), ...changes }
  try {
    globalThis.localStorage?.setItem(DW_PREFS_KEY, JSON.stringify(next))
  } catch (error) {
    void error
  }
  return next
}

/** Restore the SQL consoles saved for one workspace. */
function dwReadConsoles(root) {
  const empty = { tabs: [], activeTab: '' }
  if (typeof root !== 'string' || root === '') return empty
  try {
    const raw = globalThis.localStorage?.getItem(`${DW_CONSOLE_KEY}:${root}`)
    if (raw === null || raw === undefined) return empty
    const parsed = JSON.parse(raw)
    const tabs = (Array.isArray(parsed?.tabs) ? parsed.tabs : [])
      .filter((tab) => tab !== null && typeof tab === 'object' && typeof tab.id === 'string' && typeof tab.dbId === 'string')
      .map((tab) => ({
        id: tab.id,
        kind: 'sql',
        title: String(tab.title ?? tab.database ?? ''),
        env: String(tab.env ?? ''),
        envLabel: String(tab.envLabel ?? ''),
        subtitle: String(tab.subtitle ?? ''),
        dbId: tab.dbId,
        database: String(tab.database ?? ''),
        instanceLabel: String(tab.instanceLabel ?? ''),
        driver: String(tab.driver ?? ''),
        sql: String(tab.sql ?? ''),
        result: undefined,
        error: '',
        running: false,
      }))
    const activeTab = tabs.some((tab) => tab.id === parsed?.activeTab) ? parsed.activeTab : (tabs[0]?.id ?? '')
    return { tabs, activeTab }
  } catch (error) {
    return empty
  }
}


function dwCreateStore(translate) {
  const t = typeof translate === 'function' ? translate : (key) => key

  let state = {
    // workspace
    root: '',
    detected: '',
    manual: false,
    // Loaded once, so a workspace picked by hand wins from the first paint instead
    // of losing a race against the shell's own detection.
    preferred: dwStoredRoot(),
    phase: 'idle',
    refreshing: false,
    project: null,
    environments: [],
    /** 发现结果给「默认环境」的名字；桥接列环境时用它标出默认项。 */
    defaultEnv: '',
    warnings: [],
    discoveryError: '',
    discoveryMs: 0,
    fromCache: false,
    settings: null,
    /** True while an AI fallback scan is running; the dialog owns the result. */
    aiRunning: false,
    // tree
    filter: '',
    // The resource manager has two tabs: the configured tree and the saved
    // statements. Both read the same filter.
    treeTab: dwReadTreeTab(),
    expanded: new Set(),
    loadState: new Map(),
    children: new Map(),
    selected: '',
    selectedNode: null,
    // workbench
    tabs: [],
    activeTab: '',
    // Table/column maps for the editor's completion, one per database.
    schemas: new Map(),
    limit: DW_DEFAULT_LIMIT,
    // Saved statements (machine-wide, not per workspace) and the `@` index they
    // feed; the tree's favorites node is rendered from this list.
    favorites: [],
    favoritesLoading: false,
    favoritesError: '',
    // log
    logOpen: false,
    log: [dwLogEntry('info', t('log.ready'))],
  }

  const listeners = new Set()
  const getState = () => state
  const subscribe = (listener) => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  }
  const emit = () => {
    for (const listener of [...listeners]) listener()
  }
  const patch = (changes) => {
    state = { ...state, ...changes }
    emit()
  }


  const pushLog = (level, text) => {
    const next = [...state.log, dwLogEntry(level, text)]
    patch({ log: next.length > DW_LOG_LIMIT ? next.slice(next.length - DW_LOG_LIMIT) : next })
  }

  /** Run one Host call, retrying once after a rediscovery when the Host forgot us. */
  const call = async (action, payload) => {
    try {
      return await dwRpc(action, payload)
    } catch (error) {
      if (error?.code !== 'unknown-target' || state.root === '') throw error
      pushLog('warn', t('log.hostRestarted'))
      await store.loadDiscovery({ refresh: true, quiet: true })
      return await dwRpc(action, payload)
    }
  }

  /** 清掉结果列类型/备注缓存；失败只记日志，不阻止树结构本身的刷新。 */
  const forgetColumnMetadata = async (id, table = '') => {
    try {
      await call('clearColumnMetadata', { id, table })
    } catch (error) {
      pushLog('warn', t('log.clearMetadataFailed', { message: dwExplainFailure(t, error) }))
    }
  }

  // SQL is the user's work: the Host keeps one snapshot per workspace so switching
  // workspaces or restarting DSH does not throw the statement away. Writes are
  // debounced because they happen on every keystroke; results are never saved.
  const consoleSnapshot = () => ({
    activeTab: state.activeTab,
    tabs: state.tabs
      .filter((tab) => tab.kind === 'sql' && typeof tab.dbId === 'string')
      .map((tab) => ({
        id: tab.id,
        title: tab.title,
        env: tab.env,
        envLabel: tab.envLabel,
        subtitle: tab.subtitle,
        dbId: tab.dbId,
        database: tab.database,
        instanceLabel: tab.instanceLabel,
        driver: String(tab.driver ?? ''),
        sql: String(tab.sql ?? ''),
      })),
  })

  const saveConsoles = async () => {
    const root = state.root
    if (root === '') return
    try {
      await call('saveConsoles', { root, value: consoleSnapshot() })
    } catch (error) {
      void error
    }
  }

  let consoleTimer = null
  const scheduleConsoles = () => {
    if (consoleTimer !== null) clearTimeout(consoleTimer)
    consoleTimer = setTimeout(() => {
      consoleTimer = null
      void saveConsoles()
    }, 250)
  }
  const flushConsoles = () => {
    if (consoleTimer !== null) {
      clearTimeout(consoleTimer)
      consoleTimer = null
    }
    void saveConsoles()
  }

  /** Merge a saved snapshot into whatever is already open, never clobbering it. */
  const applyConsoles = (root, saved) => {
    if (state.root !== root) return
    const existing = new Set(state.tabs.map((tab) => tab.id))
    const restored = (Array.isArray(saved?.tabs) ? saved.tabs : [])
      .filter((tab) => tab !== null && typeof tab.id === 'string' && typeof tab.dbId === 'string' && tab.dbId !== '' && !existing.has(tab.id))
      .map((tab) => ({
        id: tab.id,
        kind: 'sql',
        title: String(tab.title ?? ''),
        env: String(tab.env ?? ''),
        envLabel: String(tab.envLabel ?? ''),
        subtitle: String(tab.subtitle ?? ''),
        dbId: tab.dbId,
        database: String(tab.database ?? ''),
        instanceLabel: String(tab.instanceLabel ?? ''),
        driver: String(tab.driver ?? ''),
        sql: String(tab.sql ?? ''),
        result: undefined,
        error: '',
        running: false,
      }))
    if (restored.length === 0) return
    const sequence = restored.reduce((max, tab) => {
      const match = /:(\d+)$/.exec(tab.id)
      return match === null ? max : Math.max(max, Number(match[1]))
    }, 0)
    if (sequence > dwStatementSequence) dwStatementSequence = sequence
    const tabs = [...restored, ...state.tabs]
    const activeTab = state.activeTab === '' && tabs.some((tab) => tab.id === saved.activeTab) ? saved.activeTab : state.activeTab
    patch({ tabs, activeTab })
  }

  const loadConsoles = async (root) => {
    const local = dwReadConsoles(root)
    let saved = null
    try {
      saved = await call('consoles', { root })
    } catch (error) {
      void error
    }
    if (saved !== null && Array.isArray(saved.tabs) && saved.tabs.length > 0) {
      applyConsoles(root, saved)
      return
    }
    // One-time migration: snapshots written by the localStorage build move to the
    // Host the first time their workspace opens.
    if (local.tabs.length === 0) return
    applyConsoles(root, local)
    try {
      await call('saveConsoles', { root, value: { activeTab: local.activeTab, tabs: local.tabs } })
      globalThis.localStorage?.removeItem(`${DW_CONSOLE_KEY}:${root}`)
    } catch (error) {
      void error
    }
  }

  const store = {
    getState,
    subscribe,
    patch,
    pushLog,
    call,
    t,

    /** What the overlay tracker last resolved, so a remount keeps the project. */
    detectedRoot() {
      return state.detected
    },

    /**
     * Record the workspace the shell is showing.
     *
     * The window follows it unless the user picked another directory, which is the
     * whole point of requirement 1: switching workspace switches the database
     * window, and the previous project's tree and tabs are not kept.
     */
    setDetectedRoot(root) {
      const next = typeof root === 'string' ? root : ''
      if (next === '') return
      if (state.detected !== next) patch({ detected: next })
      if (state.preferred !== '') {
        // A stored choice outlives a reload. It is applied as a manual pick, which
        // is what keeps the follow-workspace button meaningful.
        if (state.root !== state.preferred) {
          patch({ manual: true })
          store.setRoot(state.preferred)
        }
        return
      }
      if (state.root !== next) store.setRoot(next)
    },

    /** Drop a manual pick and follow the shell's workspace again. */
    followDetected() {
      dwPersistRoot('')
      patch({ manual: false, preferred: '' })
      if (state.detected !== '' && state.detected !== state.root) store.setRoot(state.detected)
    },

    /** Follow a workspace chosen by hand instead of the shell's. */
    setManualRoot(root) {
      const next = typeof root === 'string' ? root : ''
      if (next === '') return
      dwPersistRoot(next)
      patch({ manual: true, preferred: next })
      store.setRoot(next)
    },

    /** Show the panel with nothing loaded yet. */
    reset() {
      flushConsoles()
      patch({
        root: '',
        manual: false,
        phase: 'idle',
        refreshing: false,
        project: null,
        environments: [],
        warnings: [],
        discoveryError: '',
        filter: '',
        expanded: new Set(),
        loadState: new Map(),
        children: new Map(),
        selected: '',
        selectedNode: null,
        tabs: [],
        activeTab: '',
        schemas: new Map(),
      })
    },

    /**
     * Point the window at one workspace.
     *
     * A changed root resets the tree and the workbench: another project's databases
     * have nothing to do with this one.
     */
    setRoot(root) {
      const next = typeof root === 'string' ? root : ''
      if (next === state.root) return
      flushConsoles()
      if (next === '') {
        store.reset()
        return
      }
      patch({
        root: next,
        phase: 'loading',
        project: null,
        environments: [],
        warnings: [],
        discoveryError: '',
        filter: '',
        expanded: new Set(),
        loadState: new Map(),
        children: new Map(),
        selected: '',
        selectedNode: null,
        tabs: [],
        activeTab: '',
        schemas: new Map(),
      })
      void loadConsoles(next)
      void store.loadDiscovery({ refresh: false })
      void store.loadSettings()
    },

    /** One Host round trip for the tunables the panel mirrors. */
    async loadSettings() {
      try {
        const settings = await dwRpc('config')
        const configured = Number(settings?.defaultLimit)
        const preferred = dwReadPrefs().defaultLimit
        const limit = preferred > 0 ? preferred : (Number.isFinite(configured) && configured > 0 ? configured : state.limit)
        patch({ settings, limit })
      } catch (error) {
        void error
      }
    },

    /** Read the workspace's configuration through the Host. */
    async loadDiscovery(options = {}) {
      const root = state.root
      if (root === '') return
      const refreshing = options.refresh === true
      patch({
        phase: state.environments.length === 0 ? 'loading' : state.phase,
        refreshing,
        discoveryError: '',
      })
      const startedAt = Date.now()
      try {
        const discovery = await dwRpc('discover', { root, refresh: refreshing })
        if (state.root !== root) return
        const environments = Array.isArray(discovery.environments) ? discovery.environments : []
        const defaultEnv = discovery.defaultEnv ?? environments[0]?.env
        const focus = Array.isArray(discovery.focus?.envs) ? discovery.focus.envs : []
        const focusInstances = Array.isArray(discovery.focus?.instances) ? discovery.focus.instances : []
        const base = refreshing ? new Set() : new Set(state.expanded)
        for (const environment of environments) {
          // Manual environments are the ones the user just created, so they open
          // expanded; the shared tree also opens the environments this workspace
          // contributes (or its default one when the Host reports no focus).
          if (environment.env === defaultEnv || environment.manual === true) base.add(dwNodeKey('env', environment.env))
        }
        for (const env of focus) {
          if (typeof env === 'string' && env !== '') base.add(dwNodeKey('env', env))
        }
        // Expanding the environment alone still hides the database behind a closed
        // instance row; the workspace's own instances open too, so its databases are
        // visible the moment the window appears.
        for (const instanceId of focusInstances) {
          if (typeof instanceId === 'string' && instanceId !== '') base.add(dwNodeKey('inst', instanceId))
        }
        patch({
          phase: environments.length === 0 ? 'empty' : 'ready',
          refreshing: false,
          project: discovery.project ?? null,
          environments,
          defaultEnv,
          warnings: Array.isArray(discovery.warnings) ? discovery.warnings : [],
          discoveryMs: Date.now() - startedAt,
          fromCache: discovery.cached === true,
          expanded: base,
          // A reload replaces the metadata too: keeping a cached table list after
          // the user asked for a reload is exactly the stale tree they asked about.
          children: refreshing ? new Map() : state.children,
          loadState: refreshing ? new Map() : state.loadState,
        })
        if (options.quiet !== true) {
          const databases = environments.reduce((total, environment) => total + (environment.databaseCount ?? 0), 0)
          pushLog('info', t('log.discovered', {
            envs: environments.length,
            databases,
            cached: discovery.cached === true ? t('log.cachedSuffix') : '',
          }))
        }
      } catch (error) {
        if (state.root !== root) return
        patch({ phase: 'error', refreshing: false, discoveryError: dwExplainFailure(t, error) })
        pushLog('error', t('log.discoverFailed', { message: dwExplainFailure(t, error) }))
      }
    },

    /**
     * Ask the Host to read the workspace with one model.
     *
     * The Host resolves the credential from the file the model cited and proves
     * the address with a real connection, so whatever comes back is already safe
     * to render; anything unproven stays a warning.
     */
    async runAiDiscovery(selection) {
      const root = state.root
      if (root === '') return { ok: false, error: t('aiNoWorkspace') }
      const provider = String(selection?.provider ?? '')
      const model = String(selection?.model ?? '')
      if (provider === '' || model === '') return { ok: false, error: t('aiNeedModel') }
      if (state.aiRunning === true) return { ok: false, error: t('aiBusy') }
      patch({ aiRunning: true })
      pushLog('info', t('log.aiStart', { model: selection?.name ?? model }))
      const startedAt = Date.now()
      try {
        const value = await dwRpc('aiDiscover', { root, provider, model })
        if (state.root !== root) return { ok: false, error: '' }
        const environments = dwMergeEnvironments(state.environments, value?.environments)
        const expanded = new Set(state.expanded)
        for (const environment of Array.isArray(value?.environments) ? value.environments : []) {
          expanded.add(dwNodeKey('env', environment.env))
        }
        patch({
          aiRunning: false,
          environments,
          expanded,
          phase: environments.length === 0 ? 'empty' : 'ready',
          warnings: [...new Set([...state.warnings, ...(Array.isArray(value?.warnings) ? value.warnings : [])])],
        })
        pushLog('info', t('log.aiDone', {
          accepted: Number(value?.accepted ?? 0),
          candidates: Number(value?.candidates ?? 0),
          ms: dwDuration(Number(value?.elapsedMs ?? Date.now() - startedAt)),
        }))
        return { ok: true, value }
      } catch (error) {
        if (state.root !== root) return { ok: false, error: '' }
        patch({ aiRunning: false })
        const message = dwExplainFailure(t, error)
        pushLog('error', t('log.aiFailed', { message }))
        return { ok: false, error: message }
      }
    },

    /** Keep a database the user opened from an instance's full list. */
    async rememberDatabase(node) {
      const root = state.root
      const instanceId = dwInstanceIdOf(node?.dbId)
      const database = String(node?.database ?? '')
      if (root === '' || instanceId === '' || database === '') return
      try {
        const value = await dwRpc('rememberDatabase', { root, instanceId, database })
        if (value?.remembered === true) pushLog('info', t('log.remembered', { database }))
      } catch (error) {
        // Remembering is a convenience: a workspace that cannot write its store
        // still keeps the database open in this session.
        void error
      }
    },

    /** Drop a remembered database and re-read the tree without it. */
    async forgetDatabase(node) {
      const root = state.root
      const instanceId = dwInstanceIdOf(node?.dbId)
      const database = String(node?.database ?? '')
      if (root === '' || instanceId === '' || database === '') return
      try {
        await dwRpc('forgetDatabase', { root, instanceId, database })
        pushLog('info', t('log.forgotDatabase', { database }))
        await store.loadDiscovery({ quiet: true })
      } catch (error) {
        pushLog('error', t('log.forgetDatabaseFailed', { message: dwExplainFailure(t, error) }))
      }
    },

    /**
     * Read the saved statements.
     *
     * The list belongs to the machine, not to one workspace, so it is loaded when
     * the panel opens; saves and deletes patch it in place. No workspace is needed.
     */
    async loadFavorites(options = {}) {
      if (state.favoritesLoading === true && options.force !== true) return
      patch({ favoritesLoading: true })
      try {
        const value = await dwRpc('favorites')
        patch({
          favorites: Array.isArray(value?.favorites) ? value.favorites : [],
          favoritesLoading: false,
          favoritesError: '',
        })
      } catch (error) {
        patch({ favoritesLoading: false, favoritesError: dwExplainFailure(t, error) })
        if (options.quiet !== true) pushLog('warn', t('log.favoriteLoadFailed', { message: dwExplainFailure(t, error) }))
      }
    },

    /** Save one statement under its unique name, and open the favorites node. */
    async saveFavorite(input) {
      const value = await dwRpc('saveFavorite', { favorite: { ...input } })
      const favorite = value?.favorite
      if (favorite !== undefined && favorite !== null) {
        const favorites = [...state.favorites]
        const index = favorites.findIndex((entry) => entry.id === favorite.id)
        if (index >= 0) favorites[index] = favorite
        else favorites.push(favorite)
        patch({ favorites })
        pushLog('info', t('log.favoriteSaved', { name: favorite.name, database: favorite.database }))
        const tableKey = String(favorite.table ?? '').trim().toLowerCase()
        // The saved statement lives on the favorites tab now; switching there and
        // expanding its schema/table is the only visible acknowledgement that the
        // save landed, since the database tree cannot show it.
        store.setTreeTab('favorites')
        store.expand(
          dwNodeKey('favoriteDatabase', favorite.database),
          dwNodeKey('favoriteTable', favorite.database, tableKey),
        )
        const favoriteKey = dwNodeKey('favorite', favorite.id)
        store.select({ key: favoriteKey, kind: 'favorite', label: favorite.name, favorite })
      }
      return value
    },

    /** Delete one saved statement. */
    async removeFavorite(id) {
      const value = await dwRpc('removeFavorite', { id })
      if (value?.removed === true) {
        const favorite = state.favorites.find((entry) => entry.id === id)
        patch({ favorites: state.favorites.filter((entry) => entry.id !== id) })
        pushLog('info', t('log.favoriteRemoved', { name: favorite?.name ?? id }))
      }
      return value
    },

    /**
     * Open a saved statement in the workbench of the schema it was saved from.
     *
     * Opening by name is what keeps a favorite useful across workspaces: the
     * statement was written in `bw_order` in one project and is still a `bw_order`
     * statement in the next tree. When that schema is not in the tree at all, the
     * log says which one is missing instead of opening an unrelated console.
     */
    openFavorite(favorite) {
      if (favorite === null || favorite === undefined) return false
      const target = dwFindDatabaseTarget(state.environments, favorite.database, favorite.env)
      if (target === undefined) {
        pushLog('warn', t('log.favoriteNoDatabase', { database: favorite.database }))
        return false
      }
      const opened = store.openDatabase(target.node)
      const tabId = typeof opened?.id === 'string' ? opened.id : ''
      if (tabId === '') return false
      store.appendStatement(tabId, favorite.sql)
      pushLog('info', t('log.favoriteOpened', { name: favorite.name }))
      return true
    },

    /** Append a statement to one console without touching what is already typed. */
    appendStatement(tabId, sql) {
      const statement = String(sql ?? '').trim()
      const tab = state.tabs.find((entry) => entry.id === tabId)
      if (statement === '' || tab === undefined) return
      const current = String(tab.sql ?? '').replace(/\s+$/, '')
      if (current.includes(statement)) {
        store.setActiveTab(tabId)
        return
      }
      const next = current === '' ? statement : `${current}\n\n${statement}`
      patch({
        tabs: state.tabs.map((entry) => (entry.id === tabId
          ? { ...entry, sql: next, result: undefined, error: '' }
          : entry)),
        activeTab: tabId,
      })
      scheduleConsoles()
    },

    /** Delete a whole manually added environment, then re-read the tree. */
    async removeManualEnvironment(label) {
      const root = state.root
      const name = String(label ?? '').trim()
      if (root === '' || name === '') return
      try {
        await dwRpc('removeManualEnvironment', { root, from: name })
        pushLog('info', t('log.removedEnvironment', { name }))
        await store.loadDiscovery({ quiet: true })
      } catch (error) {
        pushLog('error', t('log.removeEnvironmentFailed', { message: dwExplainFailure(t, error) }))
      }
    },

    /** Remove one manually added connection, then re-read the tree. */
    async removeManual(entryId) {
      const root = state.root
      if (root === '' || typeof entryId !== 'string' || entryId === '') return
      try {
        await dwRpc('manualRemove', { root, id: entryId })
        pushLog('info', t('log.manualRemoved'))
        await store.loadDiscovery({ quiet: true })
      } catch (error) {
        pushLog('error', t('log.manualRemoveFailed', { message: dwExplainFailure(t, error) }))
      }
    },

    /** Expand or collapse one tree node, loading its children on first open. */
    async toggleNode(node) {
      if (node === null || node === undefined) return
      const expanded = new Set(state.expanded)
      if (expanded.has(node.key)) {
        expanded.delete(node.key)
        patch({ expanded })
        return
      }
      expanded.add(node.key)
      patch({ expanded })
      await store.ensureChildren(node)
    },

    /** Add keys to the expansion set without toggling them. */
    expand(...keys) {
      const expanded = new Set(state.expanded)
      for (const key of keys) if (typeof key === 'string' && key !== '') expanded.add(key)
      patch({ expanded })
    },

    /**
     * Re-read one node's structure from the server.
     *
     * Connection: the inventory comes from discovery, so the workspace scan runs
     * again. Database/table: drop the cached children, expand the row and fetch the
     * new list (tables or columns), so a structure changed outside the window shows
     * up without reloading the panel. An open DDL tab is refreshed too.
     */
    async refreshNode(node) {
      if (node === null || node === undefined) return
      if (node.kind === 'instance') {
        await forgetColumnMetadata(node.id)
        patch({ children: new Map(), loadState: new Map(), schemas: new Map() })
        pushLog('info', t('log.refreshingConnection', { name: node.label }))
        await store.loadDiscovery({ refresh: true })
        return
      }
      if (node.kind !== 'database' && node.kind !== 'table' && node.kind !== 'view') return
      // 树展开的是实时元数据，结果表头却读 Host 缓存；刷新结构时两者一起重新读取。
      await forgetColumnMetadata(node.dbId, node.kind === 'table' || node.kind === 'view' ? node.table : '')
      const children = new Map(state.children)
      children.delete(node.key)
      const loadState = new Map(state.loadState)
      loadState.delete(node.key)
      const expanded = new Set(state.expanded)
      expanded.add(node.key)
      patch({ children, loadState, expanded })
      // Completion is built from a per-database map that goes stale with the tables.
      const schemas = new Map(state.schemas ?? [])
      schemas.delete(node.dbId)
      patch({ schemas })
      void store.loadSchema(node.dbId)
      await store.ensureChildren(node)
      if (state.loadState.get(node.key) === 'error') return
      pushLog('info', t('log.refreshedStructure', { name: node.label }))
    },

    /** Forget one node's cached children so the next expand re-reads them. */
    retryNode(node) {
      if (node === null || node === undefined) return
      const children = new Map(state.children)
      children.delete(node.key)
      const loadState = new Map(state.loadState)
      loadState.delete(node.key)
      patch({ children, loadState })
      void store.ensureChildren(node)
    },

    /** Load the children a node needs, once. */
    async ensureChildren(node) {
      if (node === null || node === undefined) return
      if (node.kind === 'env') return
      // Databases are an explicit choice made in the schema picker, not a list the
      // tree fills in on expand: expanding an instance only reveals what was picked.
      if (node.kind === 'instance') return
      if (node.kind !== 'database' && node.kind !== 'table' && node.kind !== 'view') return
      if (Array.isArray(state.children.get(node.key))) return
      if (state.loadState.get(node.key) === 'loading') return
      const loadState = new Map(state.loadState)
      loadState.set(node.key, 'loading')
      patch({ loadState })
      try {
        if (node.kind === 'database') {
          const value = await call('tables', { id: node.dbId })
          const children = (value.tables ?? []).map((table) => ({
            key: dwNodeKey('tbl', node.dbId, table.name),
            kind: table.kind === 'view' ? 'view' : 'table',
            label: table.name,
            detail: table.comment !== '' ? table.comment : table.rows > 0 ? dwRowCount(table.rows) : '',
            dbId: node.dbId,
            database: node.database,
            driver: node.driver ?? '',
            env: node.env,
            envLabel: node.envLabel,
            instanceLabel: node.instanceLabel,
            table: table.name,
            info: table,
          }))
          const nextChildren = new Map(state.children)
          nextChildren.set(node.key, children)
          const nextState = new Map(state.loadState)
          nextState.set(node.key, 'ready')
          patch({ children: nextChildren, loadState: nextState })
          pushLog('info', t('log.tables', { database: node.database, count: children.length, ms: dwDuration(value.elapsedMs) }))
          return
        }
        const value = await call('columns', { id: node.dbId, table: node.table })
        const children = (value.columns ?? []).map((column) => ({
          key: dwNodeKey('col', node.dbId, node.table, column.name),
          kind: 'column',
          label: column.name,
          detail: column.type,
          column,
          dbId: node.dbId,
          database: node.database,
          driver: node.driver ?? '',
          env: node.env,
          envLabel: node.envLabel,
          instanceLabel: node.instanceLabel,
          table: node.table,
        }))
        const nextChildren = new Map(state.children)
        nextChildren.set(node.key, children)
        const nextState = new Map(state.loadState)
        nextState.set(node.key, 'ready')
        patch({ children: nextChildren, loadState: nextState })
      } catch (error) {
        // A failure stays a load state, not a fake child row: a child would make
        // every later expand a no-op and only a restart could clear it.
        const nextState = new Map(state.loadState)
        nextState.set(node.key, 'error')
        patch({ loadState: nextState })
        pushLog('error', t('log.loadFailed', { name: node.label, message: dwExplainFailure(t, error) }))
      }
    },

    /**
     * Reveal one table in the resource tree.
     *
     * The editor can name a table the tree has never expanded, so this walks
     * environment → instance → database, opens each level, loads the table list
     * when this database was never opened, and selects the row that matches.
     * Selection is what the tree highlight and the DDL shortcut read.
     *
     * @param {{ dbId?: string, env?: string, database?: string, table: string }} reference
     * @returns the table node, or null when the tree has no such table.
     */
    async revealTable(reference) {
      const wanted = String(reference?.table ?? '').toLowerCase()
      if (wanted === '') return null
      const dbId = String(reference?.dbId ?? '')
      const env = String(reference?.env ?? '')
      const database = String(reference?.database ?? '').toLowerCase()
      for (const environment of state.environments ?? []) {
        if (env !== '' && environment.env !== env) continue
        for (const instance of environment.instances ?? []) {
          for (const entry of instance.databases ?? []) {
            if (dbId !== '' && entry.id !== dbId) continue
            if (dbId === '' && String(entry.name).toLowerCase() !== database) continue
            const databaseNode = {
              key: dwNodeKey('db', entry.id),
              kind: 'database',
              label: entry.name,
              detail: '',
              dbId: entry.id,
              database: entry.name,
              env: environment.env,
              envLabel: environment.label,
              instanceLabel: instance.label,
              driver: entry.driver ?? instance.driver ?? environment.driver ?? 'mysql',
              configured: entry.discovered !== true,
              remembered: entry.remembered === true,
            }
            // Expanding is what makes the row exist: the tree renders only open
            // levels, so a selected node in a collapsed branch would be invisible.
            store.expand(dwNodeKey('env', environment.env), dwNodeKey('inst', instance.id), databaseNode.key)
            await store.ensureChildren(databaseNode)
            const children = state.children.get(databaseNode.key) ?? []
            const node = children.find((child) => {
              const name = String(child.table ?? '').toLowerCase()
              if (name === wanted) return true
              // PostgreSQL 的表名带 schema，编辑器里可能只写了表名。
              return child.driver === 'postgres' && name.endsWith(`.${wanted}`)
            })
            if (node === undefined) continue
            store.select(node)
            return node
          }
        }
      }
      return null
    },

    /**
     * Load the table/column map the editor completes against.
     *
     * Failure is silent: suggestions degrade to keywords instead of turning a
     * focus event into an error banner.
     */
    async loadSchema(dbId) {
      if (typeof dbId !== 'string' || dbId === '') return
      if (state.schemas?.has(dbId)) return
      try {
        const value = await call('schema', { id: dbId })
        const schemas = new Map(state.schemas ?? [])
        schemas.set(dbId, value)
        patch({ schemas })
      } catch (error) {
        void error
      }
    },

    /** Reveal every schema on one instance, not only the configured ones. */
    /** Select one row; a table also becomes the target of the DDL shortcut. */
    select(node) {
      patch({ selected: node?.key ?? '', selectedNode: node ?? null })
    },

    /** Switch the resource manager between the database tree and the favorites. */
    setTreeTab(tab) {
      const next = tab === 'favorites' ? 'favorites' : 'databases'
      if (next === state.treeTab) return
      try {
        globalThis.localStorage?.setItem(DW_TREE_TAB_KEY, next)
      } catch (error) {
        void error
      }
      patch({ treeTab: next })
    },

    /**
     * Open (or focus) the SQL workbench of one database.
     *
     * @returns the tab, so a caller may seed a statement only when the console is
     * still empty.
     */
    openDatabase(node) {
      if (node === null || node === undefined || node.dbId === undefined) return undefined
      const id = `sql:${node.dbId}`
      const existing = state.tabs.find((tab) => tab.id === id)
      if (existing !== undefined) {
        patch({ activeTab: id })
        scheduleConsoles()
        if (node.configured === false) void store.rememberDatabase(node)
        return existing
      }
      const tab = {
        id,
        kind: 'sql',
        title: node.database,
        env: node.env ?? '',
        envLabel: node.envLabel ?? '',
        subtitle: dwConsoleSubtitle(node.envLabel, node.env, node.instanceLabel),
        dbId: node.dbId,
        database: node.database,
        instanceLabel: node.instanceLabel ?? '',
        driver: String(node.driver ?? '') || dwDatabaseDriver(state, node.dbId) || 'mysql',
        // An empty console, so the placeholder explains what to do; a canned
        // statement would be overwritten by the user's first keystroke anyway.
        sql: '',
        result: undefined,
        error: '',
        running: false,
      }
      patch({ tabs: [...state.tabs, tab], activeTab: id })
      scheduleConsoles()
      // Opening a schema that is not part of the configuration makes it part of the
      // workspace: the next discovery lists it next to the configured databases.
      if (node.configured === false) void store.rememberDatabase(node)
      return tab
    },

    /**
     * Put a statement in a workbench without destroying what the user typed.
     *
     * A tree action ("open table data") must never cost the user an unsaved
     * query, so an occupied console gets a second tab instead.
     */
    /**
     * Open one table's own console and append its base query.
     *
     * Requirement: one window per table per workspace. Double-clicking the same
     * table again focuses that window and appends one more statement at the bottom
     * instead of stacking numbered consoles; the user's text is only ever extended,
     * never replaced.
     */
    seedStatement(node, sql) {
      if (node === null || node === undefined || node.dbId === undefined || node.table === undefined) return
      const statement = String(sql ?? '').trim()
      if (statement === '') return
      const id = `sql:${node.dbId}:tbl:${node.table}`
      const existing = state.tabs.find((tab) => tab.id === id)
      if (existing !== undefined) {
        const current = String(existing.sql ?? '').replace(/\s+$/, '')
        patch({
          tabs: state.tabs.map((tab) => (tab.id === id
            ? { ...tab, sql: current === '' ? statement : `${current}\n\n${statement}`, result: undefined, error: '' }
            : tab)),
        })
        store.setActiveTab(id)
        scheduleConsoles()
        return
      }
      const tab = {
        id,
        kind: 'sql',
        title: String(node.table),
        env: node.env ?? '',
        envLabel: node.envLabel ?? '',
        subtitle: dwConsoleSubtitle(node.envLabel, node.env, node.instanceLabel),
        dbId: node.dbId,
        database: node.database,
        instanceLabel: node.instanceLabel ?? '',
        driver: String(node.driver ?? '') || dwDatabaseDriver(state, node.dbId) || 'mysql',
        sql: statement,
        result: undefined,
        error: '',
      }
      patch({ tabs: [...state.tabs, tab], activeTab: id })
      scheduleConsoles()
    },

    /**
     * Open a console from the code workspace with a statement already pasted.
     *
     * Keyed by the caller's title, so jumping to the same mapper method twice
     * focuses the same tab. Only appends: the user's existing text is never
     * replaced, and the same block is not pasted twice.
     */
    openSqlConsole(input) {
      const sql = String(input?.sql ?? '').trim()
      if (sql === '' || typeof input?.dbId !== 'string' || input.dbId === '') return undefined
      const title = String(input.title ?? '').trim() || 'SQL'
      const id = `sql:${input.dbId}:code:${encodeURIComponent(title)}`
      const block = `-- ${title}\n${sql}`
      const existing = state.tabs.find((tab) => tab.id === id)
      if (existing !== undefined) {
        const current = String(existing.sql ?? '').replace(/\s+$/, '')
        const next = current === '' ? block : current.includes(block) ? current : `${current}\n\n${block}`
        patch({ tabs: state.tabs.map((tab) => (tab.id === id ? { ...tab, sql: next } : tab)) })
        store.setActiveTab(id)
        scheduleConsoles()
        return state.tabs.find((tab) => tab.id === id)
      }
      const tab = {
        id,
        kind: 'sql',
        title,
        env: input.env ?? '',
        envLabel: input.envLabel ?? '',
        subtitle: dwConsoleSubtitle(input.envLabel, input.env, input.instanceLabel),
        dbId: input.dbId,
        database: input.database ?? '',
        instanceLabel: input.instanceLabel ?? '',
        driver: String(input.driver ?? '') || dwDatabaseDriver(state, input.dbId) || 'mysql',
        sql: block,
        result: undefined,
        error: '',
      }
      patch({ tabs: [...state.tabs, tab], activeTab: id })
      scheduleConsoles()
      // Opening a schema that is not part of the configuration makes it part of the
      // workspace: the next discovery lists it next to the configured databases.
      if (node.configured === false) void store.rememberDatabase(node)
      return tab
    },

    /** Close one or more tabs and keep the active selection on a neighbour. */
    closeTabs(ids) {
      const removing = new Set(Array.isArray(ids) ? ids : [])
      if (removing.size === 0) return
      const tabs = state.tabs.filter((tab) => !removing.has(tab.id))
      let activeTab = state.activeTab
      if (removing.has(activeTab)) {
        const index = state.tabs.findIndex((tab) => tab.id === activeTab)
        const neighbour = state.tabs.slice(index + 1).find((tab) => !removing.has(tab.id))
          ?? state.tabs.slice(0, index).reverse().find((tab) => !removing.has(tab.id))
        activeTab = neighbour?.id ?? ''
      }
      patch({ tabs, activeTab })
      // Closing a console is deliberate: drop it from storage now, not later.
      flushConsoles()
    },

    closeTab(id) {
      store.closeTabs([id])
    },

    closeOtherTabs(id) {
      store.closeTabs(state.tabs.filter((tab) => tab.id !== id).map((tab) => tab.id))
    },

    closeAllTabs() {
      store.closeTabs(state.tabs.map((tab) => tab.id))
    },

    closeTabsToLeft(id) {
      const index = state.tabs.findIndex((tab) => tab.id === id)
      if (index <= 0) return
      store.closeTabs(state.tabs.slice(0, index).map((tab) => tab.id))
    },

    closeTabsToRight(id) {
      const index = state.tabs.findIndex((tab) => tab.id === id)
      if (index < 0) return
      store.closeTabs(state.tabs.slice(index + 1).map((tab) => tab.id))
    },

    setActiveTab(id) {
      patch({ activeTab: id })
      scheduleConsoles()
    },

    setTabSql(id, sql) {
      patch({ tabs: state.tabs.map((tab) => (tab.id === id ? { ...tab, sql } : tab)) })
      scheduleConsoles()
    },

    setLimit(limit) {
      patch({ limit })
    },

    setLogOpen(open) {
      patch({ logOpen: open })
    },

    /** Run the active tab's statement. */
    /**
     * Count every row of the statement that produced the current result.
     *
     * Deliberately on demand: COUNT(*) on a large table is a second full scan, so
     * it runs when the user presses the refresh button, not after every query.
     */
    async refreshTotal(id) {
      const tab = state.tabs.find((entry) => entry.id === id)
      if (tab === undefined || tab.kind !== 'sql' || tab.counting === true) return
      const sql = String(tab.lastStatement ?? tab.sql ?? '').trim()
      if (sql === '') return
      patch({ tabs: state.tabs.map((entry) => (entry.id === id ? { ...entry, counting: true, countError: '' } : entry)) })
      try {
        const value = await call('count', { id: tab.dbId, sql })
        if (typeof value.sql === 'string' && value.sql !== '') pushLog('sql', value.sql)
        pushLog('info', t('log.count', {
          rows: dwRowCount(value.total),
          s: dwPluralSuffix(value.total),
          ms: dwDuration(value.elapsedMs),
        }))
        patch({
          tabs: state.tabs.map((entry) => (entry.id === id
            ? { ...entry, counting: false, totalCount: Number(value.total ?? 0), countError: '' }
            : entry)),
        })
      } catch (error) {
        pushLog('error', dwExplainFailure(t, error))
        patch({
          tabs: state.tabs.map((entry) => (entry.id === id
            ? { ...entry, counting: false, countError: dwExplainFailure(t, error) }
            : entry)),
        })
      }
    },

    /**
     * Run the workbench statement, or just the text the user selected.
     *
     * A statement client runs the selection; running the whole buffer while the
     * user has a fragment selected sends several statements to MySQL, which
     * answers with a confusing ER_PARSE_ERROR at the second one.
     */
    async runActiveTab(statement) {
      const tab = state.tabs.find((entry) => entry.id === state.activeTab)
      if (tab === undefined || tab.kind !== 'sql' || tab.running === true) return
      const override = typeof statement === 'string' ? statement.trim() : ''
      const sql = override !== '' ? override : String(tab.sql ?? '').trim()
      if (DW_SQL_EMPTY.test(sql)) {
        pushLog('warn', t('log.noStatement'))
        return
      }
      // A trailing LIMIT makes the result a page: the pager re-runs the statement
      // with another OFFSET instead of asking the user to edit the SQL. Only
      // SELECT/WITH statements are paged — `SHOW … LIMIT` has no OFFSET form.
      const driver = String(tab.driver ?? '') || dwDatabaseDriver(state, tab.dbId) || 'mysql'
      const page = /^\s*(select|with)\b/i.test(sql) ? dwSqlPage(sql, driver) : undefined
      // Every executed statement goes to the run log, failures included: the log is
      // the console history, not just a success report.
      pushLog('sql', sql)
      patch({
        tabs: state.tabs.map((entry) => (entry.id === tab.id
          ? { ...entry, running: true, error: '', counting: false, totalCount: undefined, countError: '' }
          : entry)),
      })
      try {
        const value = await call('query', {
          id: tab.dbId,
          sql,
          // The statement's own LIMIT is the page capacity; the row cap must not cut
          // a page short, or "returned fewer rows" would be mistaken for the end.
          limit: page === undefined ? state.limit : Math.max(state.limit, page.size),
        })
        const returned = Array.isArray(value.rows) ? value.rows.length : Number(value.rowCount ?? 0)
        patch({
          tabs: state.tabs.map((entry) => (entry.id === tab.id
            ? {
              ...entry,
              running: false,
              result: value,
              error: '',
              lastStatement: sql,
              driver: value.driver ?? driver,
              // Cell edits belong to the rows on screen; a new result replaces them.
              edits: undefined,
              page: page === undefined ? undefined : { base: page.base, size: page.size, offset: page.offset, hasMore: returned >= page.size },
            }
            : entry)),
        })
        pushLog('info', t('log.query', {
          database: tab.database,
          rows: value.rowCount,
          s: dwPluralSuffix(value.rowCount),
          ms: dwDuration(value.elapsedMs),
          truncated: value.truncated === true ? t('log.truncatedSuffix', { limit: value.limit }) : '',
        }))
      } catch (error) {
        const message = dwExplainFailure(t, error)
        patch({
          tabs: state.tabs.map((entry) => (entry.id === tab.id ? { ...entry, running: false, error: message } : entry)),
        })
        pushLog('error', message)
      }
    },

    /**
     * Move one page inside the current statement's LIMIT.
     *
     * The editor's text is never rewritten: the page statement is derived from the
     * stored base and sent directly. A next page that comes back empty ends the
     * paging without replacing the page the user is reading, so only "previous"
     * remains possible.
     */
    async goToPage(direction) {
      const tab = state.tabs.find((entry) => entry.id === state.activeTab)
      if (tab === undefined || tab.kind !== 'sql' || tab.running === true || tab.page === undefined) return
      const { base, size, offset, hasMore } = tab.page
      const forward = direction === 'next'
      if (forward && hasMore !== true) return
      const target = forward ? offset + size : Math.max(0, offset - size)
      if (!forward && target === offset) return
      const sql = `${base}\nLIMIT ${size} OFFSET ${target}`
      // 翻页也是一次执行：日志里必须有真正发出去的那条语句（带 OFFSET），否则第
      // 2 页之后只剩「第 N 页 · 100 行」，事后分不清读的是哪一段。和 runActiveTab
      // 一样先记语句再发请求，失败的语句也留在日志里。
      pushLog('sql', sql)
      patch({
        tabs: state.tabs.map((entry) => (entry.id === tab.id ? { ...entry, running: true, error: '' } : entry)),
      })
      try {
        const value = await call('query', { id: tab.dbId, sql, limit: Math.max(state.limit, size) })
        const returned = Array.isArray(value.rows) ? value.rows.length : 0
        if (forward && returned === 0) {
          patch({
            tabs: state.tabs.map((entry) => (entry.id === tab.id
              ? { ...entry, running: false, page: { ...tab.page, hasMore: false } }
              : entry)),
          })
          pushLog('info', t('log.pageEnd'))
          return
        }
        patch({
          tabs: state.tabs.map((entry) => (entry.id === tab.id
            ? {
              ...entry,
              running: false,
              result: value,
              error: '',
              edits: undefined,
              page: { base, size, offset: target, hasMore: returned >= size },
            }
            : entry)),
        })
        pushLog('info', t('log.page', { page: Math.floor(target / size) + 1, rows: value.rowCount, s: dwPluralSuffix(value.rowCount), ms: dwDuration(value.elapsedMs) }))
      } catch (error) {
        const message = dwExplainFailure(t, error)
        patch({
          tabs: state.tabs.map((entry) => (entry.id === tab.id ? { ...entry, running: false, error: message } : entry)),
        })
        pushLog('error', message)
      }
    },

    /**
     * Record one edited cell.
     *
     * Edits are a local draft for building an UPDATE statement — nothing is sent to
     * the server, and the value is dropped as soon as the result changes.
     */
    setCellEdit(tabId, rowIndex, columnIndex, columnName, value) {
      const tab = state.tabs.find((entry) => entry.id === tabId)
      if (tab === undefined || tab.kind !== 'sql' || tab.result === undefined) return
      const row = (Array.isArray(tab.result.rows) ? tab.result.rows : [])[rowIndex]
      if (row === undefined) return
      const original = row[columnIndex]
      const edits = { ...(tab.edits ?? {}) }
      const rowEdits = { ...(edits[rowIndex] ?? {}) }
      const unchanged = original === null
        ? value === null || value === 'NULL'
        : String(original) === String(value)
      if (unchanged) delete rowEdits[columnName]
      else rowEdits[columnName] = value
      if (Object.keys(rowEdits).length === 0) delete edits[rowIndex]
      else edits[rowIndex] = rowEdits
      patch({
        tabs: state.tabs.map((entry) => (entry.id === tabId
          ? { ...entry, edits: Object.keys(edits).length === 0 ? undefined : edits }
          : entry)),
      })
    },

    /** Throw away the draft edits of one result. */
    clearCellEdits(tabId) {
      patch({
        tabs: state.tabs.map((entry) => (entry.id === tabId ? { ...entry, edits: undefined } : entry)),
      })
    },

    async nextPage() {
      await store.goToPage('next')
    },

    async prevPage() {
      await store.goToPage('prev')
    },
  }

  return store
}

export { DW_NS, DW_PANEL_ID, DW_DEFAULT_LIMIT, DW_ROOT_KEY, dwMakeTranslator, dwRpc, dwNodeKey, dwCreateStore, dwDuration, dwRowCount, dwExplainFailure, DW_SQL_EMPTY }
