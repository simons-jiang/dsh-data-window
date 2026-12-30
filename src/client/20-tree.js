/**
 * The database tree.
 *
 * Rows are derived from the store on every render: expansion state, lazily loaded
 * children, retry markers and the filter all live in one place, so a node can be
 * revealed by a shortcut without the tree caching its own copy of the list.
 *
 * The filter keeps a node when the node itself or any loaded descendant matches,
 * which is what makes searching for a table name actually find it.
 */

/** One nested tree of what the store currently knows, before filtering. */
function dwBuildTree(state, tr, mode = 'databases') {
  const loadStateOf = (key) => state.loadState.get(key)
  const childrenOf = (node, depth) => {
    const rows = []
    for (const child of state.children.get(node.key) ?? []) {
      rows.push({ node: child, children: childrenOf(child, depth + 1) })
    }
    if (rows.length === 0 && loadStateOf(node.key) === 'error') {
      rows.push({
        node: { key: `${node.key}:retry`, kind: 'retry', label: 'retry', retryOf: node },
        children: [],
      })
    }
    return rows
  }

  // The favorites tab is derived from the saved list, not from `children`: it never
  // needs a round trip to expand, and a save anywhere in the panel is visible the
  // moment the store patches the list.
  if (mode === 'favorites') return dwBuildFavoriteRows(state.favorites, tr)

  const rows = []
  for (const environment of state.environments ?? []) {
    const envKey = dwNodeKey('env', environment.env)
    const instanceRows = []
    for (const instance of environment.instances) {
      const instanceKey = dwNodeKey('inst', instance.id)
      const databases = [...instance.databases]
      const databaseRows = databases.map((database) => {
        const databaseNode = {
          key: dwNodeKey('db', database.id),
          kind: 'database',
          label: database.name,
          detail: '',
          dbId: database.id,
          database: database.name,
          env: environment.env,
          // 环境键可能是 `manual:<id>`（手动添加的环境把它哈希成键），标签上要的是
          // 用户起的名字，所以两个都带上：键用来查目标，名字用来显示。
          envLabel: environment.label,
          instanceLabel: instance.label,
          driver: database.driver ?? instance.driver ?? environment.driver ?? 'mysql',
          configured: database.discovered !== true,
          remembered: database.remembered === true,
        }
        return { node: databaseNode, children: childrenOf(databaseNode, 3) }
      })
      instanceRows.push({
        node: {
          key: instanceKey,
          kind: 'instance',
          // The alias is the name the project's own configuration uses
          // (`mysql-main`), so it is the one a user recognises; the hostname is
          // kept as the detail because it is what actually identifies the machine.
          label: instance.aliases?.[0] ?? instance.host,
          detail: `${instance.databases.length} ${tr('envDatabases', { s: dwPluralSuffix(instance.databases.length) })}`,
          title: [
            instance.host + ':' + instance.port,
            instance.user,
            ...(instance.aliases ?? []),
          ].join('  ·  '),
          id: instance.id,
          env: environment.env,
          driver: instance.driver ?? environment.driver ?? 'mysql',
          user: instance.user,
          databases: instance.databases,
          aliases: instance.aliases ?? [],
          manual: instance.manual === true,
          entryId: instance.entryId,
        },
        children: databaseRows,
      })
    }
    rows.push({
      node: {
        key: envKey,
        kind: 'env',
        label: environment.label,
        // The icon distinguishes the channel; the tooltip says it in words.
        title: environment.yearning === true
          ? `${tr('envTypeYearning')} · ${environment.label}`
          : `${tr(environment.driver === 'postgres' ? 'envTypePostgres' : environment.driver === 'mixed' ? 'envTypeMixed' : 'envTypeMysql')} · ${environment.label}`,
        detail: `${environment.instances.length} ${tr('envInstances', { s: dwPluralSuffix(environment.instances.length) })} · ${environment.databaseCount} ${tr('envDatabases', { s: dwPluralSuffix(environment.databaseCount) })}`,
        env: environment.env,
        driver: environment.driver ?? 'mysql',
        instanceCount: environment.instances.length,
        databaseCount: environment.databaseCount,
        manual: environment.manual === true,
        // Properties the context menu shows; a Yearning environment reports the
        // Yearning address and account, a direct one the first instance's host.
        entryId: environment.entryId,
        yearly: environment.yearning === true,
        baseUrl: environment.baseUrl,
        account: environment.account,
        loginType: environment.loginType,
        yearlyVersion: environment.version,
        instanceHost: environment.instances[0]?.host,
        instancePort: environment.instances[0]?.port,
        instanceUser: environment.instances[0]?.user,
      },
      children: instanceRows,
    })
  }
  return rows
}

/** Prune a tree to the nodes that match, keeping their ancestors. */
function dwPruneTree(tree, filter) {
  if (filter === '') return tree
  const keep = (row) => {
    const label = String(row.node.label ?? '').toLowerCase()
    const matched = label.includes(filter)
    const children = dwPruneTree(row.children, filter)
    if (!matched && children.length === 0) return undefined
    return { node: row.node, children, matched }
  }
  const result = []
  for (const row of tree) {
    const kept = keep(row)
    if (kept !== undefined) result.push(kept)
  }
  return result
}

/** Flatten a pruned tree into the visible rows, with depth and open state. */
function dwFlattenTree(tree, state, filter, depth = 0, into = []) {
  for (const row of tree) {
    const node = row.node
    const expandable = node.kind !== 'column' && node.kind !== 'retry'
    const open = state.expanded.has(node.key) || (filter !== '' && row.children.length > 0)
    into.push({
      node,
      depth,
      expandable,
      open,
      loading: state.loadState.get(node.key) === 'loading',
      loadingError: state.loadState.get(node.key) === 'error',
    })
    if (row.children.length > 0 && open) dwFlattenTree(row.children, state, filter, depth + 1, into)
  }
  return into
}

/** One row per visible node, in display order. */
function dwVisibleRows(state, tr) {
  const filter = String(state.filter ?? '').trim().toLowerCase()
  const tree = dwPruneTree(dwBuildTree(state, tr, state.treeTab), filter)
  return dwFlattenTree(tree, state, filter)
}

/** The icon of one node. */
function dwNodeIconName(node) {
  switch (node.kind) {
    case 'env': return node.yearly === true ? 'link' : 'database'
    case 'instance': return 'instance'
    case 'database': return 'database'
    case 'view': return 'view'
    case 'table': return 'table'
    case 'column': return node.column?.key === 'PRI' ? 'key' : 'column'
    case 'favorite': return 'star'
    case 'favoriteDatabase': return 'database'
    case 'favoriteTable': return 'table'
    case 'retry': return 'refresh'
    case 'error': return 'close'
    default: return 'panel'
  }
}

/**
 * 字段行悬停卡片的落点。
 *
 * 默认贴在行下方；下方空间不够时翻到行上方，并横向夹在窗口内，避免卡片跑出可见区域。
 */
function dwColumnTipPoint(element) {
  if (element === null || element === undefined || typeof element.getBoundingClientRect !== 'function') return null
  const rect = element.getBoundingClientRect()
  const width = 320
  const viewportWidth = Number(globalThis.innerWidth ?? 0)
  const viewportHeight = Number(globalThis.innerHeight ?? 0)
  const maxLeft = viewportWidth > width + 16 ? viewportWidth - width - 8 : 8
  const below = rect.bottom + 6
  const above = below > viewportHeight - 96
  return {
    left: Math.max(8, Math.min(rect.left, maxLeft)),
    top: above ? rect.top - 6 : below,
    above,
  }
}

/**
 * 字段行的悬停卡片。
 *
 * 原生 title 要等浏览器约一秒才弹出，而且不能换色；字段备注是理解字段名的关键，
 * 所以字段行自己画一张卡片：鼠标移入立即出现，移出、滚动或行列表变化时收起。
 */
function DwColumnTip({ column, left, top, above, emptyText, onHide }) {
  const themeId = useSyncExternalStore(dwSubscribeTheme, dwSharedTheme, dwSharedTheme)
  const fonts = useSyncExternalStore(dwSubscribeCodeFonts, dwCodeFonts, dwCodeFonts)
  const hideRef = useRef(onHide)
  hideRef.current = onHide
  useEffect(() => {
    // 树本身会滚动：指针还停在原处时行已经换了位置，卡片必须跟着收起。
    const doc = globalThis.document
    if (doc === undefined) return undefined
    const hide = () => hideRef.current?.()
    doc.addEventListener('scroll', hide, true)
    globalThis.addEventListener?.('resize', hide)
    return () => {
      doc.removeEventListener('scroll', hide, true)
      globalThis.removeEventListener?.('resize', hide)
    }
  }, [])
  const type = String(column?.type ?? '').trim()
  const constraints = []
  if (column?.key === 'PRI') constraints.push('PRIMARY KEY')
  constraints.push(column?.nullable === false ? 'NOT NULL' : 'NULL')
  const comment = String(column?.comment ?? '').trim()
  return dwPortal(h('div', {
    className: above === true ? 'dw-tip dw-tip-above' : 'dw-tip',
    'data-dsh-theme': themeId === '' ? undefined : themeId,
    style: { ...dwFontStyle(fonts), left: `${left}px`, top: `${top}px` },
  }, [
    h('div', { key: 'n', className: 'dw-tip-name' }, String(column?.name ?? '')),
    h('div', { key: 't', className: 'dw-tip-type' }, [type, ...constraints].filter((part) => part !== '').join(' · ')),
    h('div', { key: 'c', className: comment === '' ? 'dw-tip-comment dw-tip-comment-empty' : 'dw-tip-comment' }, comment === '' ? emptyText : comment),
  ]))
}

function DwTree({ store, state, tr, onContextMenu, onChooseDatabases }) {
  // 节点文案是翻译出来的（「1 实例 · 1 库」），所以缓存的依赖里必须带语言：
  // 切语言后面板会重绘，但没有这一项时树还是上一门语言的文字。
  const localeId = typeof tr.localeId === 'function' ? tr.localeId() : ''
  const rows = useMemo(
    () => dwVisibleRows(state, tr),
    [state.root, state.treeTab, state.environments, state.expanded, state.children, state.loadState, state.filter, state.favorites, state.favoritesError, localeId],
  )
  const [tip, setTip] = useState(null)

  // 过滤、折叠或刷新让行列表变化后，旧的悬停卡片不能还留在屏幕上。
  useEffect(() => {
    setTip(null)
  }, [rows])

  // The editor can select a table the tree has scrolled away from (Cmd-click on a
  // name), so a selection always brings its row back into view. `nearest` leaves a
  // row that is already visible exactly where it is.
  useEffect(() => {
    if (state.selected === '') return
    const doc = globalThis.document
    const row = doc?.querySelector?.('.dw-node-selected')
    if (row === null || row === undefined || typeof row.scrollIntoView !== 'function') return
    row.scrollIntoView({ block: 'nearest' })
  }, [state.selected, state.expanded])

  // A row click only selects: expanding belongs to the twisty (and to double-click
  // for the kinds whose whole purpose is to be opened).
  const activate = (row) => {
    const node = row.node
    if (node.kind === 'retry') {
      store.retryNode(node.retryOf)
      return
    }
    store.select(node)
    // The favorites branches exist to be browsed, so a single click unfolds them;
    // every other row keeps the "select only" behaviour of the tree.
    if (node.kind === 'favoriteDatabase' || node.kind === 'favoriteTable') void store.toggleNode(node)
  }

  const openRow = (row) => {
    const node = row.node
    if (node.kind === 'retry') {
      store.retryNode(node.retryOf)
      return
    }
    store.select(node)
    if (node.kind === 'favorite') {
      store.openFavorite(node.favorite)
      return
    }
    if (node.kind === 'database') {
      store.openDatabase(node)
      if (row.open !== true) void store.toggleNode(node)
      return
    }
    if (node.kind === 'table' || node.kind === 'view') {
      openTableData(row)
      return
    }
    if (node.kind === 'instance' && (node.databases ?? []).length === 0) {
      onChooseDatabases(node)
      return
    }
    if (row.expandable === true) void store.toggleNode(node)
  }

  const openTableData = (row) => {
    const node = row.node
    if (node.kind !== 'table' && node.kind !== 'view') return
    const statement = `SELECT *\nFROM ${dwSqlTableReference(node.database, node.table, node.driver ?? 'mysql')}\nLIMIT 100`
    store.seedStatement(node, statement)
    // Run only the statement just appended: the tab may already hold earlier
    // statements, and sending the whole buffer would be a multi-statement error.
    void store.runActiveTab(statement)
  }

  if (rows.length === 0) {
    const filtered = String(state.filter ?? '') !== ''
    const empty = state.treeTab === 'favorites'
      ? filtered
        ? tr('treeNoMatch')
        : String(state.favoritesError ?? '') !== ''
          ? tr('log.favoriteLoadFailed', { message: state.favoritesError })
          : tr('favoritesEmptyHint')
      : state.phase === 'loading'
        ? tr('treeLoading')
        : filtered
          ? tr('treeNoMatch')
          : tr('treeEmpty')
    return h('div', { className: 'dw-tree' }, h('div', { className: 'dw-empty', style: { padding: 18 } }, [
      h('div', { key: 't', className: 'dw-empty-hint' }, empty),
      filtered
        ? h('button', {
          key: 'c',
          type: 'button',
          className: 'dw-btn',
          onClick: () => store.patch({ filter: '' }),
        }, tr('clearFilter'))
        : null,
    ]))
  }

  const rowNodes = rows.map((row) => {
    const node = row.node
    const selected = state.selected === node.key
    const twisty = row.expandable === true
      ? h('span', {
        key: 'tw',
        className: 'dw-node-twisty',
        style: { transform: row.open === true ? 'rotate(90deg)' : 'none', transition: 'transform 110ms ease', cursor: 'pointer' },
        onClick: (event) => {
          // The twisty is the only control that expands or collapses a node;
          // clicking the row never changes the expansion.
          event.stopPropagation()
          void store.toggleNode(node)
        },
      }, row.loading === true ? h(DwIcon, { name: 'spinner', size: 11 }) : h(DwIcon, { name: 'chevron', size: 11 }))
      : h('span', { key: 'tw', className: 'dw-node-twisty dw-node-twisty-empty' })

    const detail = node.kind === 'retry' ? '' : node.detail
    const isColumn = node.kind === 'column'

    return h('div', {
      key: node.key,
      className: [
        'dw-node',
        `dw-node-${node.kind}`,
        selected ? 'dw-node-selected' : '',
        row.loadingError === true ? 'dw-node-error' : '',
      ].filter(Boolean).join(' '),
      style: { paddingLeft: 6 + row.depth * 13 },
      // 字段行用即时卡片，不再挂原生 title，否则浏览器延迟弹出的提示会与卡片重复。
      title: isColumn
        ? undefined
        : `${node.title ?? `${node.label}${node.detail ? `  ${node.detail}` : ''}`}`,
      onMouseEnter: isColumn
        ? (event) => {
          const point = dwColumnTipPoint(event.currentTarget)
          setTip(point === null ? null : { column: node.column, left: point.left, top: point.top, above: point.above })
        }
        : undefined,
      onMouseLeave: isColumn ? () => setTip(null) : undefined,
      onClick: () => activate(row),
      onDoubleClick: () => openRow(row),
      onContextMenu: (event) => {
        event.preventDefault()
        store.select(node)
        // The row's own rectangle is what the menu anchors to, so it lines up with
        // the row instead of floating at the pointer.
        onContextMenu(event, node, event.currentTarget.getBoundingClientRect())
      },
    }, [
      twisty,
      h('span', { key: 'ic', className: 'dw-node-icon' }, h(DwIcon, { name: dwNodeIconName(node), size: 13 })),
      h('span', { key: 'lb', className: 'dw-node-label' }, node.kind === 'retry'
        ? tr('retry')
        : node.label),
      node.manual === true ? dwManualBadge(tr) : null,
      node.remembered === true ? h('span', { key: 'saved', className: 'dw-node-tag' }, tr('rememberedBadge')) : null,
      node.detail !== '' && node.detail !== undefined && node.kind !== 'retry'
        ? h('span', { key: 'dt', className: 'dw-node-detail' }, detail)
        : null,
      node.kind === 'instance'
        ? h('button', {
          key: 'pick',
          type: 'button',
          className: 'dw-node-more',
          title: tr('chooseDatabases'),
          onClick: (event) => {
            event.stopPropagation()
            store.select(node)
            onChooseDatabases(node)
          },
        }, h(DwIcon, { name: 'grid', size: 12 }))
        : null,
    ])
  })
  return h('div', { className: 'dw-tree' }, tip === null
    ? rowNodes
    : rowNodes.concat(h(DwColumnTip, {
      key: 'column-tip',
      column: tip.column,
      left: tip.left,
      top: tip.top,
      above: tip.above,
      emptyText: tr('columnNoComment'),
      onHide: () => setTip(null),
    })))
}

export { DwTree, dwVisibleRows, dwNodeIconName, dwBuildTree, dwPruneTree }
