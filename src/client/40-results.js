/**
 * The result grid.
 *
 * Rows arrive as arrays of already-normalized cells, so the grid only decides how a
 * value looks: `NULL` is the one value a SQL client must render differently from the
 * text `null`, and a cell wider than the column is clipped with the full value in
 * its tooltip.
 *
 * The grid itself is a memo component keyed on the result rows: typing in the
 * editor patches the store on every keystroke, and rebuilding a few thousand cells
 * for a keystroke that cannot change them is the difference between a usable
 * console and a laggy one.
 */

/** MySQL protocol type codes that carry a number, for right alignment. */
const DW_NUMERIC_TYPES = new Set([0, 1, 2, 3, 4, 5, 8, 9, 13, 246])

/** MySQL column-type codes the driver reports as numbers. */
const DW_COLUMN_TYPES = {
  0: 'DECIMAL', 1: 'TINYINT', 2: 'SMALLINT', 3: 'INT', 4: 'FLOAT', 5: 'DOUBLE', 6: 'NULL', 7: 'TIMESTAMP',
  8: 'BIGINT', 9: 'MEDIUMINT', 10: 'DATE', 11: 'TIME', 12: 'DATETIME', 13: 'YEAR', 15: 'VARCHAR',
  16: 'BIT', 245: 'JSON', 246: 'DECIMAL', 247: 'ENUM', 248: 'SET', 249: 'TINYBLOB', 250: 'MEDIUMBLOB',
  251: 'LONGBLOB', 252: 'BLOB', 253: 'VAR_STRING', 254: 'CHAR', 255: 'GEOMETRY',
}

function dwColumnTypeName(type, charset) {
  const code = Number(type)
  if (!Number.isFinite(code)) return String(type)
  // 249-252 covers TINY/MEDIUM/LONG/BLOB; a non-binary character set means TEXT.
  if (code >= 249 && code <= 252 && Number(charset) !== 63) {
    return { 249: 'TINYTEXT', 250: 'MEDIUMTEXT', 251: 'LONGTEXT', 252: 'TEXT' }[code]
  }
  return DW_COLUMN_TYPES[code] ?? String(type)
}

/**
 * The type label under one column name.
 *
 * A column that came straight from a table shows the type that table declares —
 * `varchar(32)`, `decimal(10,4)` — because the length and the scale are what tell
 * one column apart from another at a glance. A computed column has no declaration
 * to read, so it falls back to the bare type the wire reported.
 */
function dwColumnTypeLabel(column) {
  const declared = String(column?.declaredType ?? '').trim()
  if (declared !== '') return declared
  // A channel that only returns values (Yearning) reports no wire type at all; an
  // empty string must not read as type code 0, which is `decimal`.
  const raw = column?.type
  if (raw === undefined || raw === null || String(raw).trim() === '') return ''
  return dwColumnTypeName(raw, column?.charset).toLowerCase()
}

/**
 * The tooltip of one column header.
 *
 * It repeats the label an eye already reads (name, type) and then adds the one
 * thing the grid cannot show: the comment the table declares for the column, which
 * is usually the only explanation of what a terse column name means.
 */
function dwColumnTitle(column) {
  const parts = [String(column?.name ?? '')]
  const type = dwColumnTypeLabel(column)
  if (type !== '') parts.push(type)
  const comment = String(column?.declaredComment ?? '').trim()
  if (comment !== '') parts.push(comment)
  return parts.filter((part) => part !== '').join(' · ')
}

function dwIsNumericColumn(column) {
  if (column?.numeric === true) return true
  const raw = column?.type
  if (raw === undefined || raw === null || String(raw).trim() === '') return false
  const code = Number(raw)
  return Number.isFinite(code) && DW_NUMERIC_TYPES.has(code)
}

/**
 * The card a column header shows while the pointer rests on it.
 *
 * A native `title` is delayed by the browser, cannot be styled and is clipped by
 * the grid's own scroll container, so the header draws its own: the name, the
 * declared type, and the comment that explains what a terse column name means.
 * It is portalled to the page body for the same reason the dialogs are — the
 * workbench is a clipping context, and a card inside it would disappear under the
 * header row.
 */
function DwHeaderTip({ column, left, top, onHide }) {
  const themeId = useSyncExternalStore(dwSubscribeTheme, dwSharedTheme, dwSharedTheme)
  const fonts = useSyncExternalStore(dwSubscribeCodeFonts, dwCodeFonts, dwCodeFonts)
  const hideRef = useRef(onHide)
  hideRef.current = onHide
  useEffect(() => {
    // The header row is sticky: scrolling leaves the pointer on the header while
    // the cells move, so the card has to go with the scroll.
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
  const type = dwColumnTypeLabel(column)
  const comment = String(column?.declaredComment ?? '').trim()
  return dwPortal(h('div', {
    className: 'dw-tip',
    'data-dsh-theme': themeId === '' ? undefined : themeId,
    style: { ...dwFontStyle(fonts), left: `${left}px`, top: `${top}px` },
  }, [
    h('div', { key: 'n', className: 'dw-tip-name' }, String(column?.name ?? '')),
    type === '' ? null : h('div', { key: 't', className: 'dw-tip-type' }, type),
    comment === '' ? null : h('div', { key: 'c', className: 'dw-tip-comment' }, comment),
  ]))
}

/** Where the card goes for one header cell: below it, kept inside the window. */
function dwHeaderTipPoint(element) {
  if (element === null || element === undefined || typeof element.getBoundingClientRect !== 'function') return null
  const rect = element.getBoundingClientRect()
  const width = 320
  const viewport = Number(globalThis.innerWidth ?? 0)
  const maxLeft = viewport > width + 16 ? viewport - width - 8 : 8
  return { left: Math.max(8, Math.min(rect.left, maxLeft)), top: rect.bottom + 6 }
}

/** Render one cell. */
function dwCell(value) {
  if (value === null || value === undefined) {
    return h('span', { className: 'dw-cell-null' }, 'NULL')
  }
  if (typeof value === 'string') {
    if (value === '') return h('span', { style: { opacity: .45 } }, "''")
    return value
  }
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  if (Array.isArray(value)) return value.map((item) => (item === null ? 'NULL' : String(item))).join(', ')
  return String(value)
}


/**
 * The grid, memoized on the rows it is given.
 *
 * `transposed` only changes how the cells are laid out: each cell still calls back
 * with its original row and column, so selection, editing, update copying and the
 * context menu stay attached to the source result.
 */
const DwGrid = React.memo(function DwGrid({
  columns, rows, tr, edits, editing, selected, skipBlur, transposed, onSelect, onCellDoubleClick, onEditCommit, onEditCancel, onCellMenu,
}) {
  const [tip, setTip] = useState(null)
  const bodyRef = useRef(null)
  const swapped = transposed === true

  useEffect(() => {
    // 转置后横竖两条滚动轴交换了含义，回到左上角，避免沿用旧方向的大偏移落在结果中间。
    const node = bodyRef.current
    if (node === null || node === undefined) return
    node.scrollTop = 0
    node.scrollLeft = 0
  }, [swapped])

  const showTip = (column, event) => {
    const point = dwHeaderTipPoint(event.currentTarget)
    setTip(point === null ? null : { column, left: point.left, top: point.top })
  }

  /** One cell, addressed by its original coordinates in both layouts. */
  const renderCell = (rowIndex, cellIndex, column, cell, key) => {
    const rowEdits = edits === undefined ? undefined : edits[rowIndex]
    const edited = rowEdits !== undefined && Object.prototype.hasOwnProperty.call(rowEdits, column.name)
    const value = edited ? rowEdits[column.name] : cell
    const isEditing = editing !== null && editing.row === rowIndex && editing.index === cellIndex
    const isSelected = selected !== null && selected.row === rowIndex && selected.index === cellIndex
    const props = {
      key,
      className: [edited ? 'dw-cell-edited' : '', isSelected ? 'dw-cell-selected' : ''].filter(Boolean).join(' ') || undefined,
      // 转置后每个单元格沿原行方向横向铺开，全部靠左更便于从字段名向下阅读；普通视图仍按列类型对齐。
      style: swapped !== true && dwIsNumericColumn(column) ? { textAlign: 'right', fontVariantNumeric: 'tabular-nums' } : undefined,
      onClick: () => onSelect(rowIndex, cellIndex),
      onDoubleClick: () => onCellDoubleClick(rowIndex, cellIndex),
      onContextMenu: (event) => {
        event.preventDefault()
        onCellMenu(event, rowIndex, cellIndex)
      },
    }
    if (isEditing) {
      props.contentEditable = true
      props.suppressContentEditableWarning = true
      props['data-dw-edit'] = '1'
      props.title = tr('editingCellHint')
      props.onBlur = (event) => onEditCommit(rowIndex, cellIndex, column.name, event.currentTarget.textContent)
      props.onKeyDown = (event) => {
        // Committing an IME candidate with Enter must not blur the editor: the
        // cell is still being typed, and blur would write the pre-commit value.
        if (dwImeComposing(event)) return
        if (event.key === 'Enter') {
          event.preventDefault()
          event.currentTarget.blur()
          return
        }
        if (event.key !== 'Escape') return
        event.preventDefault()
        skipBlur.current = true
        event.currentTarget.blur()
      }
      return h('td', props, value === null || value === undefined ? 'NULL' : String(value))
    }
    props.title = value === null || value === undefined ? 'NULL' : String(value).slice(0, 400)
    return h('td', props, h('span', { key: 'v', className: 'dw-cell-text' }, dwCell(value)))
  }

  const head = swapped === true
    ? h('thead', { key: 'head' }, h('tr', { key: 'row' }, [
      h('th', { key: '#', className: 'dw-rownum' }, '#'),
      ...rows.map((row, rowIndex) => h('th', { key: `r-${rowIndex}`, className: 'dw-transpose-col' }, String(rowIndex + 1))),
    ]))
    : h('thead', { key: 'head' }, h('tr', { key: 'row' }, [
      h('th', { key: '#', className: 'dw-rownum' }, '#'),
      ...columns.map((column, index) => {
        const type = dwColumnTypeLabel(column)
        return h('th', {
          key: `${column.name}-${index}`,
          onMouseEnter: (event) => showTip(column, event),
          onMouseLeave: () => setTip(null),
        }, [
          h('span', { key: 'n' }, column.name),
          type !== '' ? h('span', { key: 't', className: 'dw-th-type' }, type) : null,
        ])
      }),
    ]))
  const body = h('tbody', { key: 'body' }, swapped === true
    ? columns.map((column, columnIndex) => {
      const type = dwColumnTypeLabel(column)
      return h('tr', { key: `${column.name}-${columnIndex}` }, [
        h('td', {
          key: '#',
          className: 'dw-rownum dw-transpose-label',
          onMouseEnter: (event) => showTip(column, event),
          onMouseLeave: () => setTip(null),
        }, [
          h('span', { key: 'n' }, column.name),
          type !== '' ? h('span', { key: 't', className: 'dw-th-type' }, type) : null,
        ]),
        ...rows.map((row, rowIndex) => renderCell(rowIndex, columnIndex, column, row[columnIndex], rowIndex)),
      ])
    })
    : rows.map((row, rowIndex) => h('tr', { key: rowIndex }, [
      h('td', { key: '#', className: 'dw-rownum' }, String(rowIndex + 1)),
      ...row.map((cell, cellIndex) => {
        const column = columns[cellIndex] ?? { name: String(cellIndex) }
        return renderCell(rowIndex, cellIndex, column, cell, cellIndex)
      }),
    ])))
  return h('div', { className: 'dw-result-body', ref: bodyRef }, [
    h('table', { key: 'grid', className: swapped === true ? 'dw-grid dw-grid-transposed' : 'dw-grid' }, [head, body]),
    tip === null
      ? null
      : h(DwHeaderTip, {
        key: 'tip',
        column: tip.column,
        left: tip.left,
        top: tip.top,
        onHide: () => setTip(null),
      }),
  ])
})

function DwResults({ store, state, tab, tr }) {
  const result = tab.result
  const running = tab.running === true
  const [editing, setEditing] = useState(null)
  const [cellMenu, setCellMenu] = useState(null)
  const [exportMenu, setExportMenu] = useState(null)
  const [selected, setSelected] = useState(null)
  const [notice, setNotice] = useState(null)
  // 转置是每个结果标签自己的查看方式：切到别的标签再回来仍保持，重新执行也不会丢。
  const [transposedTabs, setTransposedTabs] = useState(() => new Set())
  const skipBlur = useRef(false)
  const edits = tab.edits ?? {}
  const editCount = Object.values(edits).reduce((total, row) => total + Object.keys(row).length, 0)
  const transposed = transposedTabs.has(tab.id)
  const toggleTranspose = () => {
    setEditing(null)
    setCellMenu(null)
    setExportMenu(null)
    setTransposedTabs((current) => {
      const next = new Set(current)
      if (next.has(tab.id)) next.delete(tab.id)
      else next.add(tab.id)
      return next
    })
  }
  // Export what is on screen, edits included — it is the view the user is acting on.
  const exportRows = (result?.rows ?? []).map((row, rowIndex) => {
    const rowEdits = edits[rowIndex]
    if (rowEdits === undefined) return row
    return row.map((cell, cellIndex) => {
      const name = (result.columns[cellIndex] ?? {}).name
      return Object.prototype.hasOwnProperty.call(rowEdits, name) ? rowEdits[name] : cell
    })
  })
  const exportNumeric = (result?.columns ?? []).map((column) => dwIsNumericColumn(column))

  // A new result (or a new page) invalidates both the edit cursor and the menu.
  useEffect(() => {
    setEditing(null)
    setCellMenu(null)
    setSelected(null)
    setNotice(null)
  }, [tab.id, result, tab.page?.offset])

  // Focus the cell that just entered edit mode and select its text, so typing
  // replaces the value instead of appending to it.
  useEffect(() => {
    if (editing === null) return
    const doc = globalThis.document
    if (doc === undefined || typeof doc.querySelector !== 'function') return
    const node = doc.querySelector('[data-dw-edit="1"]')
    if (node === null || node === undefined) return
    node.focus()
    const selection = typeof globalThis.getSelection === 'function' ? globalThis.getSelection() : null
    if (selection === null || selection === undefined) return
    const range = doc.createRange()
    range.selectNodeContents(node)
    selection.removeAllRanges()
    selection.addRange(range)
  }, [editing])

  const columnIndexOf = (name) => (result?.columns ?? []).findIndex((column) => column.name === name)

  // One UPDATE for one edited row: edited columns in SET, the original primary
  // key in WHERE. `reason` is what the UI shows when no statement can be built.
  const rowUpdate = (rowIndex) => {
    if (result === undefined) return { reason: tr('updateNeedsEdits') }
    const driver = result.driver ?? tab.driver ?? 'mysql'
    const target = dwSqlTargetTable(tab.lastStatement ?? tab.sql ?? '', driver)
    if (target === undefined) return { reason: tr('updateNeedsSingleTable') }
    const primaryKeys = (result.columns ?? []).filter((column) => dwIsPrimaryKey(column))
    if (primaryKeys.length === 0) return { reason: tr('updateNeedsPrimaryKey') }
    const rowEdits = edits[rowIndex] ?? {}
    const assignments = Object.keys(rowEdits).map((name) => ({
      column: name,
      value: rowEdits[name],
      numeric: dwIsNumericColumn((result.columns ?? [])[columnIndexOf(name)]),
    }))
    if (assignments.length === 0) return { reason: tr('updateNeedsEdits') }
    const source = (result.rows ?? [])[rowIndex] ?? []
    const conditions = primaryKeys.map((column) => ({
      column: column.name,
      value: source[columnIndexOf(column.name)],
      numeric: dwIsNumericColumn(column),
    }))
    return { sql: dwSqlUpdate(target, assignments, conditions, driver), table: target.table, reason: '' }
  }

  const copyText = (text, onDone, onFail) => {
    const write = globalThis.navigator?.clipboard?.writeText?.(text)
    if (write === undefined) {
      store.pushLog('warn', tr('copyUpdateFailed'))
      return
    }
    write.then(onDone).catch(() => store.pushLog('warn', tr('copyUpdateFailed')))
  }

  const copyUpdate = () => {
    if (cellMenu === null) return
    const built = rowUpdate(cellMenu.row)
    if (built.reason !== '') {
      store.pushLog('warn', built.reason)
      setCellMenu(null)
      return
    }
    copyText(built.sql, () => store.pushLog('info', tr('log.copiedUpdate', { table: built.table })))
    setCellMenu(null)
  }

  // Every edited row at once: one statement per row, in result order.
  const copyAllUpdates = () => {
    const rows = Object.keys(edits).map(Number).sort((left, right) => left - right)
    if (rows.length === 0) return
    const statements = []
    for (const row of rows) {
      const built = rowUpdate(row)
      if (built.reason !== '') {
        store.pushLog('warn', built.reason)
        return
      }
      statements.push(built.sql)
    }
    copyText(statements.join('\n\n'), () => store.pushLog('info', tr('log.copiedUpdates', { count: statements.length })))
  }

  // Export the displayed rows: CSV, XLSX or an INSERT script. The save step asks
  // for a path through the File System Access API when the host supports it.
  const exportResult = (kind) => {
    setExportMenu(null)
    if (result === undefined) return
    const columns = result.columns ?? []
    const driver = result.driver ?? tab.driver ?? 'mysql'
    const target = dwSqlTargetTable(tab.lastStatement ?? tab.sql ?? '', driver)
    const now = new Date()
    const pad = (value) => String(value).padStart(2, '0')
    const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
    const base = `${target?.table ?? tab.database ?? 'result'}-${stamp}`
    let payload
    let name
    let mime
    let extension
    let description
    if (kind === 'sql') {
      if (target === undefined) {
        // Not a silent log line: the user asked for a file, so say why there is none.
        store.pushLog('warn', tr('insertNeedsTable'))
        setNotice({ title: tr('insertNeedsTitle'), message: tr('insertNeedsTable') })
        return
      }
      payload = dwInsertText(target, columns, exportRows, exportNumeric, driver)
      name = `${base}.sql`
      mime = 'text/plain'
      extension = '.sql'
      description = tr('exportInsert')
    } else if (kind === 'csv') {
      payload = dwCsvText(columns, exportRows)
      name = `${base}.csv`
      mime = 'text/csv'
      extension = '.csv'
      description = tr('exportCsv')
    } else {
      payload = dwXlsxBytes(columns, exportRows, exportNumeric)
      name = `${base}.xlsx`
      mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      extension = '.xlsx'
      description = tr('exportXlsx')
    }
    dwSaveFile({ name, data: payload, mime, extension, description })
      .then((outcome) => {
        if (outcome.cancelled === true) {
          store.pushLog('info', tr('log.exportCancelled'))
          return
        }
        store.pushLog('info', tr('log.exported', { name: outcome.name, rows: exportRows.length }))
        if (outcome.via === 'download') store.pushLog('warn', tr('log.exportDownloaded', { name: outcome.name }))
      })
      .catch((error) => store.pushLog('warn', tr('exportFailed', { message: error?.message ?? String(error) })))
  }

  const bar = h('div', { key: 'bar', className: 'dw-result-bar' }, [
    result === undefined
      ? h('span', { key: 'idle' }, tr('resultIdle'))
      : h('span', { key: 'meta' }, [
        h('b', { key: 'r', style: { color: 'var(--dsw-alias-state-success-primary)' } }, `${result.rowCount} ${tr('rows', { s: dwPluralSuffix(result.rowCount) })}`),
        h('span', { key: 'd' }, `  ·  ${dwDuration(result.elapsedMs)}`),
        result.truncated === true ? h('span', { key: 't', className: 'dw-log-warn' }, `  ·  ${tr('truncated')} ${result.limit}`) : null,
      ]),
    editCount > 0
      ? h('span', { key: 'edits', className: 'dw-edit-badge' }, [
        h('span', { key: 'n' }, tr('editsCount', { count: editCount })),
        h('button', {
          key: 'copy',
          type: 'button',
          className: 'dw-edit-clear',
          title: tr('copyEditsHint'),
          onClick: copyAllUpdates,
        }, tr('copyEdits')),
        h('button', {
          key: 'c',
          type: 'button',
          className: 'dw-edit-clear',
          onClick: () => store.clearCellEdits(tab.id),
        }, tr('clearEdits')),
      ])
      : null,
    tab.page === undefined
      ? null
      : h('span', { key: 'pager', className: 'dw-pager' }, [
        h('button', {
          key: 'prev',
          type: 'button',
          className: 'dw-pager-btn',
          disabled: running || tab.page.offset <= 0,
          title: tr('pagePrev'),
          onClick: () => void store.prevPage(),
        }, `‹ ${tr('pagePrev')}`),
        h('span', { key: 'label', className: 'dw-pager-label' }, tr('pageLabel', {
          page: Math.floor(tab.page.offset / tab.page.size) + 1,
          size: tab.page.size,
        })),
        h('button', {
          key: 'next',
          type: 'button',
          className: 'dw-pager-btn',
          disabled: running || tab.page.hasMore !== true,
          title: tr('pageNext'),
          onClick: () => void store.nextPage(),
        }, `${tr('pageNext')} ›`),
      ]),
    result === undefined
      ? null
      : h('span', { key: 'count', className: 'dw-count' }, [
        h('button', {
          key: 'r',
          type: 'button',
          className: 'dw-count-btn',
          title: tab.countError !== undefined && tab.countError !== '' ? tab.countError : tr('countRowsHint'),
          'aria-label': tr('countRows'),
          disabled: tab.counting === true
            || tab.lastStatement === undefined
            || !/^(select|with)\b/i.test(String(tab.lastStatement ?? '').trim()),
          onClick: () => void store.refreshTotal(tab.id),
        }, h(DwIcon, { key: 'i', name: tab.counting === true ? 'spinner' : 'refresh', size: 11 })),
        h('span', {
          key: 'v',
          className: 'dw-count-value',
          style: tab.countError !== undefined && tab.countError !== '' ? { color: 'var(--dsw-alias-state-error-primary)' } : undefined,
        }, tab.counting === true
          ? tr('countRowsRunning')
          : tab.countError !== undefined && tab.countError !== ''
            ? tr('countRowsFailed')
            : tab.totalCount === undefined
              ? tr('countRowsUnknown')
              : tr('countRowsValue', { rows: Number(tab.totalCount).toLocaleString(), s: dwPluralSuffix(tab.totalCount) })),
      ]),
    h('span', { key: 'sp', className: 'dw-spacer' }),
    result !== undefined && (result.rows ?? []).length > 0
      ? h('button', {
        key: 'transpose',
        type: 'button',
        className: 'dw-btn',
        title: tr('transposeHint'),
        'aria-label': tr('transpose'),
        'aria-pressed': transposed,
        onClick: toggleTranspose,
      }, [h(DwIcon, { key: 'i', name: 'transpose', size: 11 }), h('span', { key: 't' }, tr('transpose'))])
      : null,
    result !== undefined && (result.rows ?? []).length > 0
      ? h('button', {
        key: 'export',
        type: 'button',
        className: 'dw-btn',
        title: tr('exportHint', { rows: exportRows.length }),
        onClick: (event) => {
          const rect = event.currentTarget.getBoundingClientRect()
          setExportMenu({ x: Math.max(8, rect.right - 200), y: rect.bottom + 4 })
        },
      }, [h(DwIcon, { key: 'i', name: 'download', size: 11 }), h('span', { key: 't' }, tr('export'))])
      : null,
    h('label', { key: 'limit', style: { display: 'flex', alignItems: 'center', gap: 4 } }, [
      h('span', { key: 'l' }, tr('limit')),
      h('select', {
        key: 's',
        className: 'dw-select',
        value: String(state.limit),
        onChange: (event) => store.setLimit(Number(event.target.value)),
        style: { height: 22, fontSize: 11 },
      }, [50, 100, 200, 500, 1000, 2000].map((option) => h('option', { key: option, value: String(option) }, String(option)))),
    ]),
  ])

  let body = null
  if (tab.error !== '' && tab.error !== undefined) {
    body = h('div', { key: 'body', className: 'dw-result-body', style: { padding: '10px 12px' } }, [
      h('div', { key: 't', className: 'dw-empty-title', style: { color: 'var(--dsw-alias-state-error-primary)', fontSize: 12 } }, tr('queryFailed')),
      h('div', { key: 'm', className: 'dw-error-text' }, tab.error),
    ])
  } else if (running === true) {
    body = h('div', { key: 'body', className: 'dw-empty' }, [
      h(DwIcon, { key: 'i', name: 'spinner', size: 18 }),
      h('div', { key: 't', className: 'dw-empty-hint' }, tr('running')),
    ])
  } else if (result === undefined) {
    body = h('div', { key: 'body', className: 'dw-empty' }, [
      h('div', { key: 't', className: 'dw-empty-hint' }, tr('resultHint')),
    ])
  } else if ((result.rows ?? []).length === 0) {
    body = h('div', { key: 'body', className: 'dw-empty' }, [
      h('div', { key: 't', className: 'dw-empty-hint' }, tr('noRows')),
      h('div', { key: 'q', className: 'dw-code-block' }, result.sql ?? ''),
    ])
  } else {
    body = h(DwGrid, {
      key: 'grid',
      columns: result.columns,
      rows: result.rows,
      tr,
      edits: tab.edits,
      editing,
      selected,
      skipBlur,
      transposed,
      onSelect: (row, index) => setSelected({ row, index }),
      // Double-click edits in place: the cell is already the right size for the
      // value a user came to change, and a dialog only put a click between the two.
      onCellDoubleClick: (row, index) => {
        setSelected({ row, index })
        setEditing({ row, index })
      },
      onEditCommit: (row, index, name, text) => {
        if (skipBlur.current) {
          skipBlur.current = false
          setEditing(null)
          return
        }
        store.setCellEdit(tab.id, row, index, name, text === 'NULL' ? null : text)
        setEditing(null)
      },
      onEditCancel: () => setEditing(null),
      onCellMenu: (event, row, index) => setCellMenu({ x: event.clientX, y: event.clientY, row, index }),
    })
  }

  const cellMenuLayer = cellMenu === null ? null : h(React.Fragment, null, [
    h('div', {
      key: 'backdrop',
      className: 'dw-backdrop',
      onClick: () => setCellMenu(null),
      onContextMenu: (event) => {
        event.preventDefault()
        setCellMenu(null)
      },
    }),
    h('div', { key: 'menu', className: 'dw-menu', style: { left: cellMenu.x, top: cellMenu.y } }, [
      h('button', {
        key: 'edit',
        type: 'button',
        className: 'dw-menu-item',
        onClick: () => {
          setSelected({ row: cellMenu.row, index: cellMenu.index })
          setEditing({ row: cellMenu.row, index: cellMenu.index })
          setCellMenu(null)
        },
      }, tr('editCell')),
      h('button', {
        key: 'update',
        type: 'button',
        className: 'dw-menu-item',
        disabled: rowUpdate(cellMenu.row).reason !== '',
        title: rowUpdate(cellMenu.row).reason === '' ? tr('menuCopyUpdateHint') : rowUpdate(cellMenu.row).reason,
        onClick: copyUpdate,
      }, tr('menuCopyUpdate')),
      h('button', {
        key: 'value',
        type: 'button',
        className: 'dw-menu-item',
        onClick: () => {
          const row = (result?.rows ?? [])[cellMenu.row] ?? []
          const edited = edits[cellMenu.row] ?? {}
          const name = (result?.columns ?? [])[cellMenu.index]?.name ?? ''
          const value = Object.prototype.hasOwnProperty.call(edited, name) ? edited[name] : row[cellMenu.index]
          const write = globalThis.navigator?.clipboard?.writeText?.(value === null || value === undefined ? 'NULL' : String(value))
          if (write !== undefined) write.then(() => store.pushLog('info', tr('log.copiedCell'))).catch(() => undefined)
          setCellMenu(null)
        },
      }, tr('menuCopyCell')),
    ]),
  ])

  const exportLayer = exportMenu === null ? null : h(React.Fragment, null, [
    h('div', {
      key: 'backdrop',
      className: 'dw-backdrop',
      onClick: () => setExportMenu(null),
      onContextMenu: (event) => {
        event.preventDefault()
        setExportMenu(null)
      },
    }),
    h('div', { key: 'menu', className: 'dw-menu', style: { left: exportMenu.x, top: exportMenu.y } }, [
      h('div', { key: 'note', className: 'dw-menu-note' }, tr('exportHint', { rows: exportRows.length })),
      h('button', { key: 'xlsx', type: 'button', className: 'dw-menu-item', onClick: () => exportResult('xlsx') }, tr('exportXlsx')),
      h('button', { key: 'csv', type: 'button', className: 'dw-menu-item', onClick: () => exportResult('csv') }, tr('exportCsv')),
      h('button', { key: 'sql', type: 'button', className: 'dw-menu-item', onClick: () => exportResult('sql') }, tr('exportInsert')),
    ]),
  ])

  const noticeLayer = notice === null ? null : h(DwModal, {
    key: 'notice',
    onClose: () => setNotice(null),
    label: notice.title,
  }, [
    h('div', { key: 'title', className: 'dw-modal-title' }, notice.title),
    h('div', { key: 'body', className: 'dw-modal-body' }, h('div', { key: 'm', className: 'dw-error-text' }, notice.message)),
    h('div', { key: 'foot', className: 'dw-modal-foot' }, [
      h('button', { key: 'close', type: 'button', className: 'dw-btn dw-btn-accent', onClick: () => setNotice(null) }, tr('close')),
    ]),
  ])

  return h('div', { className: 'dw-result' }, [bar, body, cellMenuLayer, exportLayer, noticeLayer])
}

export { DwResults, DwGrid, dwCell, dwColumnTypeName, dwIsNumericColumn }
