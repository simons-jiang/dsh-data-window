/**
 * Panel and workspace binding.
 *
 * Requirement 1 is "opening a workspace loads its own configuration". A global main
 * panel is not a conversation, so the panel cannot read the Session on screen at
 * paint time; a headless tracker in the frame's overlay layer remembers the Session
 * — and therefore the Workspace — while the Conversation still holds the column,
 * and the store follows whatever that tracker last saw.
 */

/** Bounds for the editor/document split, in pixels. */
const DW_EDITOR_MIN = 88
const DW_EDITOR_MAX = 620

/** Bounds for the explorer column, in pixels. */
const DW_SIDE_MIN = 200
const DW_SIDE_MAX = 720
const DW_SIDE_DEFAULT = 268
const DW_SIDE_KEY = 'dsh-data-window:side-width'

/** Bounds for the run log at the bottom of the panel, in pixels. */
const DW_LOG_MIN = 72
const DW_LOG_DEFAULT = 132
const DW_LOG_MAX = 560
const DW_LOG_KEY = 'dsh-data-window:log-height'

/** Stored run-log height, clamped so a bad value cannot hide the workbench. */
function dwReadLogHeight() {
  const raw = Number(globalThis.localStorage?.getItem(DW_LOG_KEY))
  if (!Number.isFinite(raw) || raw <= 0) return DW_LOG_DEFAULT
  return Math.min(DW_LOG_MAX, Math.max(DW_LOG_MIN, raw))
}

/** Wide layouts collapse the navigation column; below this the toggle is a drawer. */
const DW_WIDE_LAYOUT = 1024

/** Last path segment, used when a Workspace has no title. */
function dwBasename(path) {
  const parts = String(path ?? '').split('/').filter((part) => part !== '')
  return parts.length === 0 ? String(path ?? '') : parts[parts.length - 1]
}

/** `~/Documents/x` instead of an absolute home path. */
function dwShortPath(path) {
  return String(path ?? '').replace(/^\/(?:Users|home)\/[^/]+\//, '~/')
}

/** Stored explorer width, clamped so a bad value cannot hide the tree. */
function dwReadSideWidth() {
  const raw = Number(globalThis.localStorage?.getItem(DW_SIDE_KEY))
  if (!Number.isFinite(raw) || raw <= 0) return DW_SIDE_DEFAULT
  return Math.min(DW_SIDE_MAX, Math.max(DW_SIDE_MIN, raw))
}

/**
 * Whether the shell's navigation column is collapsed.
 *
 * `layout.toggleSidebar()` is a bare toggle with no readable state, so the frame's
 * own marker is the only way to avoid flipping a column the user had already
 * folded.
 */
function dwSidebarCollapsed() {
  try {
    const layer = document.querySelector('[data-shell-overlay]')
    const frame = layer === null ? null : layer.parentElement
    return frame === null ? false : frame.hasAttribute('data-sidebar-collapsed')
  } catch (error) {
    void error
    return false
  }
}

/**
 * 导航栏「这一轮是谁收起的」台账（和 dsh-ide-window 共用）。
 *
 * 收起以后可能换到兄弟面板，再切回对话——收起的那个面板实例早就不在了，
 * 「我收的我负责还原」这种实例标志就丢了归属，栏再也不会打开。归属记在共享
 * 全局标记上：谁收起就置 true，最后离开面板家族的一方还原并清掉。
 */
const DW_SIDEBAR_FOLD_KEY = '__DSH_PANEL_SIDEBAR_FOLDED__'

/**
 * 中栏面板家族「谁占着」的约定（和 dsh-ide-window 共用，见 AGENTS.md / BRIDGE.md）。
 *
 * 面板挂载时把 id 写进 `globalThis.__DSH_ACTIVE_PANEL__`；卸载时**延后一拍**再看这个
 * 值：被别的面板改掉 → 用户换到了另一个插件面板，导航栏继续收起；还是自己 → 回对话，
 * 才还原。各写各的会互相打架（用户实测：⌘2 ↔ ⌘3 切换后左边栏又展开）。
 */
const DW_PANEL_OWNER_KEY = '__DSH_ACTIVE_PANEL__'

/** 认领中栏：兄弟插件面板挂载时会覆盖它。 */
function dwClaimPanel() {
  globalThis[DW_PANEL_OWNER_KEY] = DW_PANEL_ID
}

/** 让出中栏：还原导航栏之前调用。 */
function dwReleasePanel() {
  globalThis[DW_PANEL_OWNER_KEY] = ''
}

/** 认领之后另一个面板接手了中栏（换插件，不是回对话）。 */
function dwPanelTakenByOther() {
  const owner = globalThis[DW_PANEL_OWNER_KEY]
  return typeof owner === 'string' && owner !== '' && owner !== DW_PANEL_ID
}

/** Fold the navigation column; false when it was already folded or unavailable. */
function dwHideSidebar(store) {
  const layout = store.layout?.()
  if (layout === undefined || typeof layout.toggleSidebar !== 'function') return false
  if ((Number(globalThis.innerWidth) || 0) < DW_WIDE_LAYOUT) return false
  if (dwSidebarCollapsed()) return false
  layout.toggleSidebar()
  globalThis[DW_SIDEBAR_FOLD_KEY] = true
  return true
}

/**
 * Unfold the navigation column when the family is left.
 *
 * 归属看共享台账：收起可能是兄弟面板（代码工作区）做的，切换过去再回对话时
 * 得由最后离开的一方还原。`force` 是用户自己按工具栏开关——那就一定展开，
 * 并且家族从此不再持有这一栏。
 */
function dwShowSidebar(store, force = false) {
  const layout = store.layout?.()
  if (layout === undefined || typeof layout.toggleSidebar !== 'function') return
  if (!force && globalThis[DW_SIDEBAR_FOLD_KEY] !== true) return
  globalThis[DW_SIDEBAR_FOLD_KEY] = false
  if (!dwSidebarCollapsed()) return
  layout.toggleSidebar()
  try {
    globalThis.dispatchEvent(new Event('resize'))
  } catch (error) {
    void error
  }
}

/** The workspace a Session belongs to, tolerating both snapshot spellings. */
function dwResolveRoot(sessionsState, workspacesState) {
  const byId = sessionsState?.byId ?? {}
  const ids = Array.isArray(sessionsState?.ids) ? sessionsState.ids : []
  const workspaceItems = Array.isArray(workspacesState?.items) ? workspacesState.items : []

  const candidates = []
  for (const id of ids) {
    const row = byId[id]
    if (row === undefined) continue
    const retained = Number(row.retainedBy?.mainView ?? 0)
    const cwd = typeof row.cwd === 'string' ? row.cwd : ''
    candidates.push({ id, retained: Number.isFinite(retained) ? retained : 0, cwd })
  }
  candidates.sort((left, right) => right.retained - left.retained)

  for (const candidate of candidates) {
    const workspace = workspaceItems.find((item) => {
      const sessionIds = Array.isArray(item?.sessionIds) ? item.sessionIds : []
      return sessionIds.includes(candidate.id)
    })
    const fromWorkspace = typeof workspace?.path === 'string' ? workspace.path : ''
    if (fromWorkspace !== '') return fromWorkspace
    if (candidate.cwd !== '') return candidate.cwd
  }
  // No Session yet (a fresh window): the first Workspace is the best answer.
  const first = workspaceItems.find((item) => typeof item?.path === 'string' && item.path !== '')
  return typeof first?.path === 'string' ? first.path : ''
}

/** Headless entry that keeps the resolved workspace in the store. */
function DwTracker({ store, useSessions, useWorkspaces }) {
  const selectSessions = typeof useSessions === 'function' ? useSessions : () => undefined
  const selectWorkspaces = typeof useWorkspaces === 'function' ? useWorkspaces : () => undefined
  const sessions = selectSessions((snapshot) => snapshot)
  const workspaces = selectWorkspaces((snapshot) => snapshot)
  const root = dwResolveRoot(sessions, workspaces)
  useEffect(() => {
    if (root === '') return
    store.setDetectedRoot(root)
  }, [root, store])
  return null
}

/** The workspace chip and its menu: switching here re-roots the window in place. */
function DwProjectMenu({ state, projects, tr, onSelect, onFollow }) {
  const [open, setOpen] = useState(false)
  const root = state.root === '' ? '' : state.root.replace(/\/+$/, '')
  const current = projects.find((item) => item.path === root)
  const label = current === undefined
    ? (state.root === '' ? tr('noWorkspace') : dwBasename(state.root))
    : current.title

  useEffect(() => {
    if (!open) return undefined
    const onDown = (event) => {
      const element = event.target
      if (element instanceof Element && element.closest('.dw-project') !== null) return
      setOpen(false)
    }
    globalThis.addEventListener('pointerdown', onDown, true)
    return () => globalThis.removeEventListener('pointerdown', onDown, true)
  }, [open])

  return h('div', { className: 'dw-project' }, [
    h('button', {
      key: 'btn',
      type: 'button',
      className: 'dw-project-btn',
      title: tr('projectSwitch'),
      'aria-label': tr('projectSwitch'),
      onClick: () => setOpen(!open),
    }, [
      h('span', { key: 'nm', className: 'dw-project-name' }, label),
      h('span', { key: 'c', className: 'dw-project-caret' }, '\u25be'),
    ]),
    open
      ? h('div', { key: 'menu', className: 'dw-project-menu', role: 'menu' }, [
        h('button', {
          key: '__follow',
          type: 'button',
          role: 'menuitem',
          className: state.manual === true ? 'dw-project-row' : 'dw-project-row active',
          onClick: () => {
            setOpen(false)
            if (state.manual === true) onFollow()
          },
        }, tr('followWorkspace')),
        h('div', { key: '__sep', className: 'dw-project-sep' }),
        ...projects.map((item) => h('button', {
          key: item.path,
          type: 'button',
          role: 'menuitem',
          className: item.path === root ? 'dw-project-row active' : 'dw-project-row',
          title: item.path,
          onClick: () => {
            setOpen(false)
            if (item.path !== root) onSelect(item.path)
          },
        }, [
          h('span', { key: 't', className: 'dw-project-row-title' }, item.title),
          h('span', { key: 'p', className: 'dw-project-row-path' }, dwShortPath(item.path)),
        ])),
      ])
      : null,
  ])
}

function DwPanel({ store, translate, useSessions, useWorkspaces, pickDirectory }) {
  const tr = typeof translate === 'function' ? translate : (key) => key
  const state = useSyncExternalStore(store.subscribe, store.getState, store.getState)
  const [menu, setMenu] = useState(null)
  const [envInfoTarget, setEnvInfoTarget] = useState(null)
  const [editorHeight, setEditorHeight] = useState(168)
  const [sideWidth, setSideWidth] = useState(() => dwReadSideWidth())
  const [logHeight, setLogHeight] = useState(() => dwReadLogHeight())
  const [logDragging, setLogDragging] = useState(false)
  const [sidebarHidden, setSidebarHidden] = useState(false)
  const [aiOpen, setAiOpen] = useState(false)
  const [manualOpen, setManualOpen] = useState(false)
  const [schemaTarget, setSchemaTarget] = useState(null)
  const [ddlTarget, setDdlTarget] = useState(null)
  // Where an editor-opened dialog hangs from; null keeps the centred dialog.
  const [ddlAnchor, setDdlAnchor] = useState(null)

  /** Open the create-statement dialog; a point anchors it, otherwise it centres. */
  const openDdlDialog = (node, point = null) => {
    setDdlTarget(node)
    setDdlAnchor(point)
  }

  /**
   * Whether a modified click in the editor names a table this window knows.
   *
   * A bare word is checked against this console's own schema map (the one
   * completion reads). A `schema.table` qualifier names another database: the tree
   * is asked for it, and when that database was never expanded the name is trusted
   * — revealing it fetches the list and quietly does nothing when it is missing.
   *
   * @returns `{ table, database }` with the canonical names, or null.
   */
  const resolveTableReference = (reference) => {
    if (reference === null || reference === undefined) return null
    const tab = store.getState().tabs.find((entry) => entry.id === store.getState().activeTab)
    const wanted = String(reference.table ?? '').toLowerCase()
    if (wanted === '') return null
    const databaseName = String(reference.database ?? '')
    const driver = String(tab?.driver ?? '') || dwDatabaseDriver(store.getState(), tab?.dbId) || 'mysql'
    const postgres = driver === 'postgres'
    const schema = state.schemas?.get(tab?.dbId)
    const tables = Array.isArray(schema?.tables) ? schema.tables : []
    const findInSchema = (name) => {
      if (postgres) return tables.find((table) => String(table?.name ?? '').toLowerCase() === name)
        ?? tables.find((table) => String(table?.name ?? '').toLowerCase().endsWith(`.${name}`))
      return tables.find((table) => String(table?.name ?? '').toLowerCase() === name)
    }
    if (databaseName === '' || databaseName === tab?.database) {
      const found = findInSchema(wanted)
      if (found === undefined) return null
      return { table: found.name, database: tab?.database ?? databaseName }
    }
    // PostgreSQL 里 `.` 前面是 schema 而不是库；直接在当前库的补全表里找完整名称。
    if (postgres) {
      const full = `${databaseName.toLowerCase()}.${wanted}`
      const found = tables.find((table) => String(table?.name ?? '').toLowerCase() === full)
      if (found === undefined) return null
      return { table: full, database: tab?.database ?? '' }
    }
    const environment = (state.environments ?? []).find((entry) => entry.env === tab?.env)
    for (const instance of environment?.instances ?? []) {
      const database = (instance.databases ?? []).find((entry) => String(entry.name).toLowerCase() === databaseName.toLowerCase())
      if (database === undefined) continue
      const cached = state.children.get(dwNodeKey('db', database.id))
      if (Array.isArray(cached) && cached.some((child) => String(child?.table ?? '').toLowerCase() === wanted) !== true) return null
      return { table: reference.table, database: database.name }
    }
    return null
  }

  /**
   * Cmd-click on a table name in the editor: reveal it in the tree, then open its
   * create statement where the pointer is.
   */
  const openTableFromEditor = async (reference, point) => {
    const tab = store.getState().tabs.find((entry) => entry.id === store.getState().activeTab)
    const database = reference.database === '' ? tab?.database : reference.database
    const dbId = database !== undefined && database === tab?.database ? tab?.dbId : ''
    try {
      const node = await store.revealTable({
        dbId,
        env: tab?.env ?? '',
        database,
        table: reference.table,
      })
      if (node === null) return
      openDdlDialog(node, point)
    } catch (error) {
      store.pushLog('warn', dwExplainFailure(tr, error))
    }
  }
  const [renameTarget, setRenameTarget] = useState(null)
  const [removeEnvTarget, setRemoveEnvTarget] = useState(null)
  const [favoriteDraft, setFavoriteDraft] = useState(null)
  const [removeFavoriteTarget, setRemoveFavoriteTarget] = useState(null)
  const aiPrompted = useRef(false)
  const panelRef = useRef(null)
  const logRef = useRef(null)
  const sideWidthRef = useRef(sideWidth)
  const sidebarHiddenRef = useRef(false)

  // The tracker in the overlay reports first; these hooks read the same data, so
  // whichever mounted first decides, and a Workspace switch updates both.
  const selectSessions = typeof useSessions === 'function' ? useSessions : () => undefined
  const selectWorkspaces = typeof useWorkspaces === 'function' ? useWorkspaces : () => undefined
  const sessions = selectSessions((snapshot) => snapshot)
  const workspaces = selectWorkspaces((snapshot) => snapshot)
  const detected = dwResolveRoot(sessions, workspaces)

  useEffect(() => {
    if (detected !== '') store.setDetectedRoot(detected)
  }, [detected, store])

  // Saved statements are shared by every workspace, so they load once when the
  // panel opens rather than on each discovery.
  useEffect(() => {
    void store.loadFavorites()
  }, [store])

  // First open of a workspace the rule-based scan cannot read: offer the model
  // picker instead of leaving the user with an empty tree and no next step. It
  // asks once per mount and only while no model has been chosen yet.
  useEffect(() => {
    if (aiPrompted.current) return
    if (state.root === '' || state.phase !== 'empty') return
    if (dwAiModel() !== null) return
    aiPrompted.current = true
    setAiOpen(true)
  }, [state.phase, state.root])

  // Requirement: entering the window folds the shell's navigation column, so the
  // explorer and the workbench get the whole frame. Leaving unfolds it again, but
  // only if it is still folded.
  useEffect(() => {
    // 先认领中栏：兄弟面板卸载时的延后判断靠这个值区分「换插件」和「回对话」。
    dwClaimPanel()
    // The settings page can keep the shell's navigation column where it is; the
    // toolbar button still folds it on demand.
    if (dwReadPrefs().autoHideSidebar !== false && dwHideSidebar(store)) {
      sidebarHiddenRef.current = true
      setSidebarHidden(true)
    }
    return () => {
      sidebarHiddenRef.current = false
      // 让出一拍再看中栏归谁：兄弟面板会在同一拍里认领，那就别把导航栏还回去。
      // 还原本身是幂等的——台账没记「家族收过」就什么也不做，所以即使这一侧
      // 没有收起过（栏是兄弟面板收的），离开家族时也由这里还原。
      setTimeout(() => {
        if (dwPanelTakenByOther()) return
        dwReleasePanel()
        dwShowSidebar(store)
      }, 0)
    }
  }, [store])

  const toggleSidebar = () => {
    if (sidebarHiddenRef.current || dwSidebarCollapsed()) {
      sidebarHiddenRef.current = false
      setSidebarHidden(false)
      // 用户自己要点开：一定展开，家族不再持有这一栏。
      dwShowSidebar(store, true)
      return
    }
    if (dwHideSidebar(store)) {
      sidebarHiddenRef.current = true
      setSidebarHidden(true)
    }
  }

  // Drag the divider between the explorer and the workbench; the width is stored
  // per browser because it is a reading preference, not a per-project fact.
  const startSideResize = (event) => {
    if (event.button !== 0) return
    event.preventDefault()
    const startX = event.clientX
    const startWidth = sideWidthRef.current
    const panelWidth = panelRef.current?.getBoundingClientRect?.().width ?? globalThis.innerWidth
    const max = Math.max(DW_SIDE_MIN + 40, Math.min(DW_SIDE_MAX, panelWidth - 360))
    const previousSelect = document.body.style.userSelect
    document.body.style.userSelect = 'none'
    const move = (moveEvent) => {
      const width = Math.min(max, Math.max(DW_SIDE_MIN, startWidth + moveEvent.clientX - startX))
      sideWidthRef.current = width
      setSideWidth(width)
    }
    const stop = () => {
      globalThis.removeEventListener('pointermove', move)
      globalThis.removeEventListener('pointerup', stop)
      document.body.style.userSelect = previousSelect
      globalThis.localStorage?.setItem(DW_SIDE_KEY, String(sideWidthRef.current))
    }
    globalThis.addEventListener('pointermove', move)
    globalThis.addEventListener('pointerup', stop)
  }

  const resetSideWidth = () => {
    sideWidthRef.current = DW_SIDE_DEFAULT
    setSideWidth(DW_SIDE_DEFAULT)
    globalThis.localStorage?.setItem(DW_SIDE_KEY, String(DW_SIDE_DEFAULT))
  }

  /** Keep the run-log height for the next open; release is the write moment. */
  const persistLogHeight = (height) => {
    try {
      globalThis.localStorage?.setItem(DW_LOG_KEY, String(height))
    } catch (error) {
      void error
    }
  }

  const resetLogHeight = () => {
    setLogHeight(DW_LOG_DEFAULT)
    persistLogHeight(DW_LOG_DEFAULT)
  }

  // Requirement 3: one keystroke from the selected table to its create statement.
  useEffect(() => {
    const onKey = (event) => {
      const modifier = event.metaKey || event.ctrlKey
      const isDdl = event.key === 'F4' || (modifier && event.shiftKey && (event.key === 'd' || event.key === 'D'))
      if (!isDdl) return
      const selected = store.getState().selectedNode
      if (selected === null || selected === undefined) return
      if (selected.kind !== 'table' && selected.kind !== 'view' && selected.kind !== 'database') return
      event.preventDefault()
      event.stopPropagation()
      openDdlDialog(selected)
    }
    globalThis.addEventListener('keydown', onKey, true)
    return () => globalThis.removeEventListener('keydown', onKey, true)
  }, [store])

  // Escape closes the context menu, the same way the shipped menus behave.
  useEffect(() => {
    if (menu === null) return
    const onKey = (event) => {
      if (event.key === 'Escape') setMenu(null)
    }
    globalThis.addEventListener('keydown', onKey)
    return () => globalThis.removeEventListener('keydown', onKey)
  }, [menu])

  // The log follows the newest line while it is open; a user who scrolled up is
  // left where they are, because the next line would otherwise yank them away.
  useEffect(() => {
    const node = logRef.current
    if (node === null || state.logOpen !== true) return
    node.scrollTop = node.scrollHeight
  }, [state.log, state.logOpen])

  const activeTab = (state.tabs ?? []).find((tab) => tab.id === state.activeTab)
  const environments = state.environments ?? []
  // The palette is owned by the code workspace; watch it so switching there
  // recolours this panel without a reload.
  const themeId = useSyncExternalStore(dwSubscribeTheme, dwSharedTheme, dwSharedTheme)
  useEffect(() => { dwWatchTheme() }, [])
  // The type scale is owned by the code workspace too (05-fonts.js): the editor,
  // the DDL dialog and the tree follow it, and fall back to the host's own sizes.
  const fonts = useSyncExternalStore(dwSubscribeCodeFonts, dwCodeFonts, dwCodeFonts)

  // Every Workspace the shell knows, plus the current root when it is not a
  // registered Workspace yet (a directory picked by hand).
  const projectItems = []
  const seenProjectPaths = new Set()
  for (const item of Array.isArray(workspaces?.items) ? workspaces.items : []) {
    const path = typeof item?.path === 'string' ? item.path.replace(/\/+$/, '') : ''
    if (path === '' || seenProjectPaths.has(path)) continue
    seenProjectPaths.add(path)
    const title = typeof item?.title === 'string' && item.title.trim() !== '' ? item.title.trim() : dwBasename(path)
    projectItems.push({ path, title })
  }
  const currentRoot = state.root === '' ? '' : state.root.replace(/\/+$/, '')
  if (currentRoot !== '' && !seenProjectPaths.has(currentRoot)) {
    projectItems.unshift({ path: currentRoot, title: dwBasename(currentRoot) })
  }

  const pickWorkspace = async () => {
    if (typeof pickDirectory !== 'function') return
    try {
      const picked = await pickDirectory()
      if (typeof picked !== 'string' || picked === '') return
      store.setManualRoot(picked)
    } catch (error) {
      store.pushLog('error', tr('log.pickFailed', { message: error?.message ?? error }))
    }
  }

  const toolbar = h('div', { key: 'toolbar', className: 'dw-toolbar' }, [
    h('span', { key: 'ic', className: 'dw-node-icon' }, h(DwIcon, { name: 'database-play', size: 15 })),
    h('div', { key: 'title', className: 'dw-toolbar-title' }, [
      h(DwProjectMenu, {
        key: 'ws',
        state,
        projects: projectItems,
        tr,
        onSelect: (path) => store.setManualRoot(path),
        onFollow: () => store.followDetected(),
      }),
      h('span', { key: 'path', className: 'dw-toolbar-path', title: state.root }, state.root),
    ]),
    environments.length > 0 ? h('span', { key: 'envs', className: 'dw-badge', style: { marginLeft: 0 } }, `${environments.length} ${tr('environments', { s: dwPluralSuffix(environments.length) })}`) : null,
    state.manual === true
      ? h('span', { key: 'manual', className: 'dw-badge', style: { marginLeft: 0 }, title: state.detected }, tr('manualWorkspace'))
      : null,
    h('span', { key: 'sp', className: 'dw-spacer' }),
    h('button', {
      key: 'sidebar',
      type: 'button',
      className: 'dw-btn dw-btn-icon dw-hint',
      onClick: toggleSidebar,
      'data-tip': sidebarHidden ? tr('showSidebar') : tr('hideSidebar'),
      'aria-label': sidebarHidden ? tr('showSidebar') : tr('hideSidebar'),
    }, h(DwIcon, { name: 'panel', size: 13 })),
  ])

  const selectedTable = state.selectedNode !== null
    && state.selectedNode !== undefined
    && (state.selectedNode.kind === 'table' || state.selectedNode.kind === 'view' || state.selectedNode.kind === 'database')

  // The resource manager has two tabs: the configured tree and the saved
  // statements. The tab strip sits above the filter
  // so the same search applies to whichever list is showing.
  const treeTab = state.treeTab === 'favorites' ? 'favorites' : 'databases'
  const treeTabButton = (key, icon, label, count) => h('button', {
    key,
    type: 'button',
    role: 'tab',
    'aria-selected': treeTab === key,
    className: treeTab === key ? 'dw-tree-tab on' : 'dw-tree-tab',
    onClick: () => store.setTreeTab(key),
  }, [
    h(DwIcon, { key: 'i', name: icon, size: 12 }),
    h('span', { key: 'l' }, label),
    typeof count === 'number' && count > 0
      ? h('span', { key: 'c', className: 'dw-tree-tab-count' }, String(count))
      : null,
  ])

  const side = h('aside', { key: 'side', className: 'dw-side', style: { width: sideWidth } }, [
    h('div', { key: 'head', className: 'dw-side-head' }, [
      h('span', { key: 't' }, tr('treeTitle')),
      h('span', { key: 'sp', className: 'dw-spacer' }),
      selectedTable === true ? h('span', { key: 'n' }, tr('ddlShortcutHint')) : null,
      // These belong to the explorer, so they live in the explorer's own header:
      // re-read the workspace, let a model look at it, or add a connection.
      h('button', {
        key: 'reload-workspace',
        type: 'button',
        className: 'dw-btn dw-btn-icon dw-hint',
        disabled: state.root === '' || state.refreshing === true || state.phase === 'loading',
        onClick: () => void store.loadDiscovery({ refresh: true }),
        'data-tip': tr('refreshHint'),
        'aria-label': tr('refresh'),
      }, h(DwIcon, { key: 'i', name: state.refreshing === true || state.phase === 'loading' ? 'spinner' : 'refresh', size: 12 })),
      h('button', {
        key: 'ai',
        type: 'button',
        className: 'dw-btn dw-btn-icon dw-hint',
        disabled: state.root === '' || state.aiRunning === true,
        onClick: () => setAiOpen(true),
        'data-tip': tr('aiOpenHint'),
        'aria-label': tr('aiOpen'),
      }, h(DwIcon, { key: 'i', name: state.aiRunning === true ? 'spinner' : 'ai', size: 12 })),
      h('button', {
        // A distinct key: the manual-workspace badge in the toolbar already owns
        // 'manual', and duplicate keys make React reuse one node for both.
        key: 'add-manual',
        type: 'button',
        className: 'dw-btn dw-btn-icon dw-hint',
        disabled: state.root === '',
        onClick: () => setManualOpen(true),
        'data-tip': tr('manualOpenHint'),
        'aria-label': tr('manualOpen'),
      }, h(DwIcon, { key: 'i', name: 'plus', size: 12 })),
    ]),
    h('div', { key: 'tabs', className: 'dw-tree-tabs', role: 'tablist', 'aria-label': tr('treeTabsLabel') }, [
      treeTabButton('databases', 'database', tr('treeTabDatabases')),
      treeTabButton('favorites', 'star', tr('favoritesTitle'), (state.favorites ?? []).length),
      h('span', { key: 'sp', className: 'dw-spacer' }),
      treeTab === 'favorites'
        ? h('button', {
          key: 'reload-favorites',
          type: 'button',
          className: 'dw-btn dw-btn-icon',
          title: tr('favoritesReload'),
          'aria-label': tr('favoritesReload'),
          onClick: () => void store.loadFavorites({ force: true }),
        }, h(DwIcon, { key: 'i', name: 'refresh', size: 12 }))
        : null,
    ]),
    h('div', { key: 'filter', style: { padding: '5px 8px', borderBottom: '1px solid var(--dsw-alias-border-l1)' } }, [
      h('input', {
        key: 'i',
        type: 'search',
        value: state.filter ?? '',
        placeholder: tr(treeTab === 'favorites' ? 'filterFavoritesPlaceholder' : 'filterPlaceholder'),
        onChange: (event) => store.patch({ filter: event.target.value }),
        style: {
          width: '100%',
          height: 24,
          padding: '0 8px',
          borderRadius: 6,
          border: '1px solid var(--dsw-alias-border-l1, #31353d)',
          background: 'var(--dsw-alias-bg-layer-2, #262930)',
          color: 'inherit',
          font: 'inherit',
          fontSize: 12,
          outline: 'none',
        },
      }),
    ]),
    h(DwTree, {
      key: 'tree',
      store,
      state,
      tr,
      onContextMenu: (event, node, row) => setMenu({ x: event.clientX, y: event.clientY, node, row }),
      onChooseDatabases: (node) => setSchemaTarget(node),
    }),
  ])

  let main
  if (state.root === '') {
    main = h('div', { key: 'main', className: 'dw-main' }, h(DwEmpty, {
      tr,
      state,
      onPick: pickWorkspace,
      onOpenAi: () => setAiOpen(true),
      onOpenManual: () => setManualOpen(true),
    }))
  } else if (state.phase === 'loading' && environments.length === 0) {
    main = h('div', { key: 'main', className: 'dw-main' }, h('div', { className: 'dw-empty' }, [
      h(DwIcon, { key: 'i', name: 'spinner', size: 20 }),
      h('div', { key: 't', className: 'dw-empty-title' }, tr('discovering')),
      h('div', { key: 'h', className: 'dw-empty-hint' }, tr('discoveringHint')),
    ]))
  } else {
    main = h('div', { key: 'main', className: 'dw-main' }, [
      h(DwTabs, {
        key: 'tabs',
        store,
        state,
        tr,
        // A console tab can be collected whole: the tab knows its schema and table,
        // which is exactly what the favorite has to carry.
        onFavorite: (tab) => {
          const sql = String(tab.sql ?? '').trim()
          if (sql === '') {
            store.pushLog('warn', tr('log.noStatement'))
            return
          }
          setFavoriteDraft({
            sql,
            name: '',
            database: tab.database,
            table: dwTabTableName(tab),
            env: tab.env ?? '',
          })
        },
      }),
      activeTab === undefined
        ? h(DwEmpty, { key: 'empty', tr, state, onPick: pickWorkspace, onOpenAi: () => setAiOpen(true), onOpenManual: () => setManualOpen(true) })
        : h(React.Fragment, { key: activeTab.id }, [
            h(DwEditor, {
              key: 'editor',
              store,
              state,
              tab: activeTab,
              tr,
              height: editorHeight,
              // A Yearning tab has no direct connection, so no schema map to hand over.
              schema: activeTab.channel === 'yearning' ? undefined : state.schemas?.get(activeTab.dbId),
              favorites: state.favorites ?? [],
              onRun: (statement) => void store.runActiveTab(statement),
              onOpenTable: (reference, point) => void openTableFromEditor(reference, point),
              resolveTable: resolveTableReference,
            }),
            h(DwDragHandle, {
              key: 'drag',
              value: editorHeight,
              min: DW_EDITOR_MIN,
              max: DW_EDITOR_MAX,
              onChange: setEditorHeight,
            }),
            h(DwResults, { key: 'results', store, state, tab: activeTab, tr }),
          ]),
    ])
  }

  // The log grows upward; leave the tab strip plus a usable editor/results area
  // above it, and never exceed the fixed ceiling.
  const panelHeight = panelRef.current?.getBoundingClientRect?.().height ?? (globalThis.innerHeight ?? 800)
  const logMax = Math.max(DW_LOG_MIN + 40, Math.min(DW_LOG_MAX, Math.round(panelHeight - 300)))
  // A window that shrank after the height was stored must not push the workbench
  // out of the panel; the stored value is kept for when there is room again.
  const visibleLogHeight = Math.min(logHeight, logMax)

  const log = h('div', {
    key: 'log',
    className: `dw-log${state.logOpen === true ? '' : ' dw-log-collapsed'}`,
    // An open log follows the stored height; while dragging, the CSS open/close
    // transition must not lag behind the pointer.
    style: state.logOpen === true
      ? { height: visibleLogHeight, transition: logDragging === true ? 'none' : undefined }
      : undefined,
  }, [
    h('div', { key: 'bar', className: 'dw-log-bar' }, [
      h('button', {
        key: 'toggle',
        type: 'button',
        className: 'dw-log-toggle',
        title: tr('logTitle'),
        onClick: () => store.setLogOpen(state.logOpen !== true),
      }, [
        h(DwIcon, { key: 'i', name: 'chevron', size: 10, className: state.logOpen === true ? 'dw-rot-down' : '' }),
        h('span', { key: 't' }, tr('logTitle')),
        h('span', { key: 'c' }, `${state.log.length}`),
      ]),
      state.log.some((entry) => entry.level === 'error')
        ? h('span', { key: 'err', className: 'dw-log-error' }, tr('logHasError'))
        : null,
      h('span', { key: 'sp', className: 'dw-spacer' }),
      h('button', {
        key: 'clear',
        type: 'button',
        className: 'dw-btn',
        style: { height: 20, fontSize: 11 },
        onClick: () => store.patch({ log: [] }),
      }, tr('clear')),
    ]),
    h('div', { key: 'body', className: 'dw-log-body', ref: logRef }, state.log.map((entry) => h('div', {
      key: entry.id,
      className: `dw-log-line ${entry.level === 'error' ? 'dw-log-error' : entry.level === 'warn' ? 'dw-log-warn' : entry.level === 'ok' ? 'dw-log-ok' : entry.level === 'sql' ? 'dw-log-sql' : ''}`,
    }, [
      h('b', { key: 't' }, `[${dwClock(entry.at)}] `),
      entry.level === 'sql' ? h('span', { key: 'tag', className: 'dw-log-tag' }, 'SQL') : null,
      entry.text,
    ]))),
  ])

  // The menu is fixed-positioned inside a clipped panel, so it is clamped to the
  // panel's own rectangle instead of the viewport: otherwise a menu opened near the
  // bottom edge would be cut in half.
  let menuLayer = null
  if (menu !== null) {
    const rect = panelRef.current?.getBoundingClientRect?.()
    const width = 210
    const height = 230
    // A context menu opens at the pointer, like every other context menu; only the
    // panel's edges clamp it, because the panel is what clips it.
    const anchor = menu.row
    const left = rect === undefined ? menu.x : Math.min(menu.x, rect.right - width)
    // Not enough room below the pointer: flip above it rather than shrinking to the
    // panel's bottom edge.
    const flipTop = anchor === undefined ? menu.y : anchor.top - height - 2
    const top = rect === undefined
      ? menu.y
      : Math.min(menu.y, rect.bottom - height) < menu.y && flipTop > rect.top
        ? flipTop
        : Math.min(menu.y, rect.bottom - height)
    menuLayer = h(React.Fragment, null, [
      h('div', { key: 'backdrop', className: 'dw-backdrop', onClick: () => setMenu(null), onContextMenu: (event) => { event.preventDefault(); setMenu(null) } }),
      h('div', {
        key: 'menu',
        className: 'dw-menu',
        style: {
          left: Math.max(rect === undefined ? 0 : rect.left, left),
          top: Math.max(rect === undefined ? 0 : rect.top, top),
        },
      }, dwMenuItems(
        menu.node,
        store,
        tr,
        () => setMenu(null),
        (node) => setSchemaTarget(node),
        (node) => setRenameTarget(node),
        (node) => setRemoveEnvTarget(node),
        (node) => openDdlDialog(node),
        (favorite) => setFavoriteDraft({ ...favorite }),
        (favorite) => setRemoveFavoriteTarget(favorite),
        (node) => setEnvInfoTarget(node),
      )),
    ])
  }

  return h('div', {
    className: 'dw-root',
    ref: panelRef,
    'data-dsh-theme': themeId === '' ? undefined : themeId,
    style: dwFontStyle(fonts),
  }, [
    h(DwStyles, { key: 'style' }),
    toolbar,
    h('div', { key: 'body', className: 'dw-body' }, [
      side,
      h('div', {
        key: 'resizer',
        className: 'dw-resizer',
        role: 'separator',
        'aria-orientation': 'vertical',
        title: tr('resizeTree'),
        onPointerDown: startSideResize,
        onDoubleClick: resetSideWidth,
      }),
      main,
    ]),
    state.logOpen === true
      ? h(DwDragHandle, {
        key: 'log-drag',
        value: visibleLogHeight,
        min: DW_LOG_MIN,
        max: logMax,
        invert: true,
        title: tr('resizeLog'),
        onChange: setLogHeight,
        onStart: () => setLogDragging(true),
        onCommit: (height) => {
          setLogDragging(false)
          persistLogHeight(height)
        },
        onReset: resetLogHeight,
      })
      : null,
    log,
    menuLayer,
    aiOpen ? h(DwAiDialog, {
      key: 'ai-dialog',
      store,
      tr,
      onClose: () => setAiOpen(false),
      onManual: () => {
        setAiOpen(false)
        setManualOpen(true)
      },
    }) : null,
    manualOpen ? h(DwManualDialog, {
      key: 'manual-dialog',
      store,
      tr,
      onClose: () => setManualOpen(false),
      onSaved: () => void store.loadDiscovery({ quiet: true }),
    }) : null,
    ddlTarget === null ? null : h(DwDdlDialog, {
      key: 'ddl-dialog',
      store,
      tr,
      node: ddlTarget,
      anchor: ddlAnchor,
      onClose: () => {
        setDdlTarget(null)
        setDdlAnchor(null)
      },
    }),
    removeEnvTarget === null ? null : h(DwConfirmDialog, {
      key: 'remove-env-dialog',
      tr,
      title: tr('removeEnvironmentTitle'),
      message: tr('removeEnvironmentHint', { name: removeEnvTarget.label }),
      confirmLabel: tr('removeEnvironmentConfirm'),
      onClose: () => setRemoveEnvTarget(null),
      onConfirm: async () => {
        await store.removeManualEnvironment(removeEnvTarget.label)
        setRemoveEnvTarget(null)
      },
    }),
    envInfoTarget === null ? null : h(DwEnvInfoDialog, {
      key: 'env-info-dialog',
      tr,
      env: envInfoTarget,
      onClose: () => setEnvInfoTarget(null),
    }),
    renameTarget === null ? null : h(DwRenameEnvDialog, {
      key: 'rename-dialog',
      store,
      tr,
      label: renameTarget.label,
      onClose: () => setRenameTarget(null),
      onRenamed: () => void store.loadDiscovery({ quiet: true }),
    }),
    schemaTarget === null ? null : h(DwSchemaDialog, {
      key: 'schema-dialog',
      store,
      tr,
      instance: schemaTarget,
      onClose: () => setSchemaTarget(null),
    }),
    favoriteDraft === null ? null : h(DwFavoriteDialog, {
      key: 'favorite-dialog',
      store,
      tr,
      draft: favoriteDraft,
      onClose: () => setFavoriteDraft(null),
      onSaved: () => setMenu(null),
    }),
    removeFavoriteTarget === null ? null : h(DwConfirmDialog, {
      key: 'remove-favorite-dialog',
      tr,
      title: tr('removeFavoriteTitle'),
      message: tr('removeFavoriteHint', { name: removeFavoriteTarget.name }),
      confirmLabel: tr('removeFavoriteConfirm'),
      onClose: () => setRemoveFavoriteTarget(null),
      onConfirm: async () => {
        try {
          await store.removeFavorite(removeFavoriteTarget.id)
        } catch (error) {
          store.pushLog('error', tr('log.favoriteRemoveFailed', { message: dwExplainFailure(tr, error) }))
        }
        setRemoveFavoriteTarget(null)
      },
    }),
  ])
}

/** Local wall-clock time for one log line. */
function dwClock(date) {
  const value = date instanceof Date ? date : new Date()
  const pad = (number) => String(number).padStart(2, '0')
  return `${pad(value.getHours())}:${pad(value.getMinutes())}:${pad(value.getSeconds())}`
}

/** The context menu of one node. */
function dwMenuItems(node, store, tr, close, openSchemaDialog, openRenameEnv, openRemoveEnv, openDdlDialog, openFavoriteDialog, confirmRemoveFavorite, openEnvInfo) {
  const items = []
  const add = (key, label, shortcut, run, tone) => items.push(h('button', {
    key,
    type: 'button',
    className: tone === undefined ? 'dw-menu-item' : `dw-menu-item ${tone}`,
    onClick: () => {
      close()
      run()
    },
  }, [h('span', { key: 'l' }, label), shortcut === '' ? null : h('span', { key: 's', className: 'dw-menu-shortcut' }, shortcut)]))

  if (node.kind === 'favorite') {
    const favorite = node.favorite
    add('open-favorite', tr('menuOpenFavorite'), '', () => store.openFavorite(favorite))
    add('copy-favorite-sql', tr('menuCopyFavoriteSql'), '', () => {
      const write = globalThis.navigator?.clipboard?.writeText?.(String(favorite.sql ?? ''))
      if (write !== undefined) write.then(() => store.pushLog('info', tr('log.favoriteCopied', { name: favorite.name }))).catch(() => undefined)
    })
    add('edit-favorite', tr('menuEditFavorite'), '', () => openFavoriteDialog(favorite))
    add('remove-favorite', tr('menuRemoveFavorite'), '', () => confirmRemoveFavorite(favorite), 'dw-menu-danger')
  } else if (node.kind === 'favoriteDatabase' || node.kind === 'favoriteTable') {
    add('expand', tr('menuExpand'), '', () => void store.toggleNode(node))
  } else if (node.kind === 'table' || node.kind === 'view') {
    add('ddl', tr('menuDdl'), 'F4', () => openDdlDialog(node))
    add('data', tr('menuOpenData'), '', () => {
      const statement = `SELECT *\nFROM ${dwSqlTableReference(node.database, node.table, node.driver ?? 'mysql')}\nLIMIT 100`
      store.seedStatement(node, statement)
      void store.runActiveTab(statement)
    })
    add('refresh', tr('refreshStructure'), '', () => void store.refreshNode(node))
    add('name', tr('menuCopyName'), '', () => {
      const write = globalThis.navigator?.clipboard?.writeText?.(node.table)
      if (write !== undefined) write.then(() => store.pushLog('info', tr('log.copiedName', { name: node.table }))).catch(() => undefined)
    })
  } else if (node.kind === 'database') {
    add('open', tr('menuOpenConsole'), '', () => store.openDatabase(node))
    add('ddl', tr('menuDdlAll'), 'F4', () => openDdlDialog(node))
    add('refresh', tr('refreshStructure'), '', () => void store.refreshNode(node))
    if (node.remembered === true) {
      add('forget-database', tr('forgetDatabase'), '', () => void store.forgetDatabase(node), 'dw-menu-danger')
    }
  } else if (node.kind === 'instance') {
    add('pick', tr('chooseDatabases'), '', () => openSchemaDialog(node))
    add('refresh', tr('refreshStructure'), '', () => void store.refreshNode(node))
    if (node.manual === true && typeof node.entryId === 'string') {
      add('remove-manual', tr('removeConnection'), '', () => void store.removeManual(node.entryId), 'dw-menu-danger')
    }
  } else if (node.kind === 'env') {
    add('expand', tr('menuExpand'), '', () => void store.toggleNode(node))
    add('env-info', tr('menuEnvInfo'), '', () => openEnvInfo(node))
    if (node.manual === true) {
      add('rename', tr('renameEnvironment'), '', () => openRenameEnv(node))
      add('remove-env', tr('removeEnvironment'), '', () => openRemoveEnv(node), 'dw-menu-danger')
    }
  } else if (node.kind === 'column') {
    add('name', tr('menuCopyName'), '', () => {
      const write = globalThis.navigator?.clipboard?.writeText?.(node.label)
      if (write !== undefined) write.then(() => store.pushLog('info', tr('log.copiedName', { name: node.label }))).catch(() => undefined)
    })
  }
  if (items.length === 0) items.push(h('div', { key: 'none', className: 'dw-menu-item', style: { opacity: .5 } }, tr('menuEmpty')))
  return items
}

/**
 * The panel's empty state.
 *
 * Three different situations used to share one misleading sentence: no workspace,
 * a workspace whose configuration resolved no database, and a workspace whose
 * configuration failed. Each one now says what happened and what to do next.
 */
function DwEmpty({ tr, state, onPick, onOpenAi, onOpenManual }) {
  const warnings = state.warnings ?? []
  const canUseAi = state.root !== '' && (state.environments ?? []).length === 0
  const states = []
  if (state.root === '') {
    states.push({ title: tr('emptyTitle'), hint: tr('emptyHint') })
  } else if (state.phase === 'error') {
    states.push({ title: tr('stateError'), hint: state.discoveryError })
  } else if ((state.environments ?? []).length === 0) {
    states.push({ title: tr('emptyNoEnvTitle'), hint: tr('emptyNoEnvHint') })
  } else {
    states.push({ title: tr('emptyReadyTitle'), hint: tr('emptyReadyHint') })
  }
  const current = states[0]

  return h('div', { className: 'dw-empty' }, [
    h('div', { key: 't', className: 'dw-empty-title' }, current.title),
    h('div', { key: 'h', className: 'dw-empty-hint' }, current.hint),
    h('div', { key: 'k', className: 'dw-empty-hint', style: { fontSize: 11.5, opacity: .8 } }, tr('shortcutSummary')),
    h('button', { key: 'b', type: 'button', className: 'dw-btn', onClick: onPick }, tr('pickWorkspace')),
    canUseAi === true
      ? h('button', {
        key: 'ai',
        type: 'button',
        className: 'dw-btn dw-btn-accent',
        disabled: state.aiRunning === true,
        onClick: onOpenAi,
      }, [
        h(DwIcon, { key: 'i', name: 'ai', size: 12 }),
        h('span', { key: 't' }, state.aiRunning === true ? tr('aiRunningShort') : tr('aiOpen')),
      ])
      : null,
    canUseAi === true
      ? h('button', {
        key: 'manual',
        type: 'button',
        className: 'dw-btn',
        onClick: onOpenManual,
      }, [
        h(DwIcon, { key: 'i', name: 'plus', size: 12 }),
        h('span', { key: 't' }, tr('manualOpen')),
      ])
      : null,
    canUseAi === true
      ? h('div', { key: 'aihint', className: 'dw-empty-hint', style: { fontSize: 11.5, opacity: .8 } }, tr('aiEmptyHint'))
      : null,
    warnings.length > 0
      ? h('div', { key: 'w', className: 'dw-code-block' }, warnings.map((warning) => dwWarningText(warning, tr)).join('\n'))
      : null,
  ])
}

/** Turn one discovery warning code into a sentence. */
function dwWarningText(code, tr) {
  // A code may carry a detail after a colon (`unparsed-jdbc-url:spring.datasource`);
  // the dictionary is keyed by the code alone.
  const base = String(code).split(':')[0]
  const key = `warning.${base}`
  const text = tr(key)
  return text === key ? `· ${code}` : `· ${text}`
}

export { DwPanel, DwTracker, dwResolveRoot, DwEmpty, dwWarningText }
