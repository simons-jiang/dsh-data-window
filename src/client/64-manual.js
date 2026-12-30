/**
 * Manually added connections.
 *
 * The rule scan and the AI fallback both try to derive a connection from the
 * workspace. When the database a user needs is described nowhere — a local
 * container, a shared test instance, a customer's replica — this form is the third
 * path. The window keeps these entries per workspace, and the Host proves the
 * connection once before saving it, so a typo fails here instead of producing a
 * tree row that never opens.
 */

/** Empty form state; the port defaults to MySQL's, the type to a direct connection. */
const DW_MANUAL_FORM = { kind: 'mysql', label: '', host: '127.0.0.1', port: '3306', user: '', password: '', database: '', baseUrl: 'https://', username: '', loginType: 'ldap', orderText: '', orderAssigned: '', orderExport: 'no', orderIdc: '', orderSourceId: '', orderSource: '', orderDataBase: '' }

/** 每种直连引擎的默认端口。 */
function dwManualDefaultPort(kind) {
  return kind === 'postgres' ? '5432' : '3306'
}

/**
 * The "add a connection" modal.
 *
 * @param props `{ store, tr, onClose, onSaved }`; `onSaved` refreshes the tree
 */
function DwManualDialog({ store, tr, onClose, onSaved }) {
  const [form, setForm] = useState(() => ({ ...DW_MANUAL_FORM }))
  const [connections, setConnections] = useState([])
  const [sourceId, setSourceId] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [toast, setToast] = useState('')
  // 审批要填的环境/数据源/库，从 Yearning 读出来供选择（读取时用的凭据只用于这一次调用）
  const [catalog, setCatalog] = useState({ version: '', idcs: [], sources: [], databases: [] })
  const [catalogBusy, setCatalogBusy] = useState(false)
  const [catalogError, setCatalogError] = useState('')
  // Other workspaces usually point at the same hosts and accounts, so the form
  // offers what this machine already resolved instead of asking for it again.
  useEffect(() => {
    let alive = true
    dwAiWithTimeout(dwRpc('savedConnections'), 10000).then((value) => {
      if (!alive) return
      setConnections(Array.isArray(value?.connections) ? value.connections : [])
    }).catch(() => {
      // Without the list the form still works; it is a convenience, not a dependency.
    })
    return () => {
      alive = false
    }
  }, [])

  const update = (key) => (event) => {
    setForm({ ...form, [key]: event.target.value })
    // Editing the identity of the connection detaches it from the imported one, so
    // its stored password is not silently reused for a different host or account.
    if (key === 'host' || key === 'port' || key === 'user' || key === 'password'
      || key === 'baseUrl' || key === 'username' || key === 'loginType') setSourceId('')
  }

  /** 切换直连引擎：端口还停留在另一引擎的默认值时一起改掉。 */
  const changeKind = (event) => {
    const next = event.target.value
    setForm((current) => {
      const otherDefault = dwManualDefaultPort(current.kind)
      const port = next !== 'yearning' && current.port === otherDefault ? dwManualDefaultPort(next) : current.port
      return { ...current, kind: next, port }
    })
    setSourceId('')
  }

  const chooseSource = (event) => {
    const id = event.target.value
    const entry = connections.find((item) => item.id === id)
    setSourceId(entry === undefined ? '' : id)
    if (entry === undefined) return
    // An imported connection carries the environment it was saved under ("prod"),
    // which is what the user expects to see in the tree — but only when they have
    // not named the new environment themselves.
    const importedLabel = entry.labels.length > 0
      ? String(entry.labels[0]).split(' · ').pop().trim()
      : ''
    setForm({
      ...form,
      label: form.label.trim() === '' ? importedLabel : form.label,
      kind: entry.driver === 'postgres' ? 'postgres' : 'mysql',
      host: entry.host,
      port: String(entry.port),
      user: entry.user,
      password: '',
      database: entry.databases.length === 1 ? entry.databases[0] : form.database,
    })
  }

  // 读取 Yearning 的环境/数据源/库：只是查询，不保存任何东西
  const approvers = (() => {
    const picked = catalog.sources.find((item) => item.sourceId === form.orderSourceId)
    const list = picked !== undefined && Array.isArray(picked.assigned) && picked.assigned.length > 0
      ? picked.assigned
      : catalog.sources.flatMap((item) => (Array.isArray(item.assigned) ? item.assigned : []))
    return [...new Set(list)]
  })()

  const loadCatalog = async (step, targetSourceId = undefined) => {
    if (catalogBusy === true) return
    setCatalogBusy(true)
    setCatalogError('')
    try {
      const entry = {
        baseUrl: form.baseUrl.trim(),
        username: form.username.trim(),
        password: form.password,
        loginType: form.loginType,
      }
      if (step === 'idcs') {
        const value = await dwRpc('yearningCatalog', { entry, step: 'idcs' })
        const sources = await dwRpc('yearningCatalog', { entry, step: 'sources' })
        setCatalog({ version: value.version, idcs: value.idcs, sources: sources.sources, databases: [] })
        return
      }
      if (step === 'databases') {
        // 刚选完数据源时 state 还没刷新，所以用调用方传进来的值
        const sourceId = targetSourceId ?? form.orderSourceId
        if (sourceId === '') return
        const value = await dwRpc('yearningCatalog', { entry, step: 'databases', sourceId })
        setCatalog((current) => ({ ...current, databases: value.databases }))
      }
    } catch (failure) {
      setCatalogError(dwExplainFailure(tr, failure))
    } finally {
      setCatalogBusy(false)
    }
  }

  const chooseOrderSource = (event) => {
    const sourceId = event.target.value
    const picked = catalog.sources.find((item) => item.sourceId === sourceId)
    setForm((current) => ({
      ...current,
      orderSourceId: sourceId,
      orderSource: picked === undefined ? '' : picked.source,
      orderIdc: picked === undefined || picked.idc === '' ? current.orderIdc : picked.idc,
      orderDataBase: '',
    }))
    if (sourceId !== '') void loadCatalog('databases', sourceId)
  }

  const save = async () => {
    if (saving === true) return
    const root = String(store.getState?.()?.root ?? '')
    if (root === '') {
      setError(tr('manualNoWorkspace'))
      return
    }
    setSaving(true)
    setError('')
    try {
      const entry = form.kind === 'yearning'
        ? {
          kind: 'yearning',
          label: form.label,
          baseUrl: form.baseUrl,
          username: form.username,
          password: form.password,
          loginType: form.loginType,
          order: {
            text: form.orderText.trim(),
            assigned: form.orderAssigned.trim(),
            export: form.orderExport === 'yes',
            idc: form.orderIdc,
            source: form.orderSource,
            sourceId: form.orderSourceId,
            dataBase: form.orderDataBase,
          },
        }
        : {
          kind: form.kind === 'postgres' ? 'postgres' : 'mysql',
          label: form.label,
          host: form.host,
          port: Number(form.port),
          user: form.user,
          password: form.password,
          database: form.database,
        }
      const value = await dwRpc('manualSave', { root, entry, sourceId: form.kind === 'yearning' ? '' : sourceId })
      if (typeof onSaved === 'function') onSaved()
      // Saved, but the instance answered the datasource listing with a business
      // error: keep the dialog open so the reason is read instead of lost.
      if (typeof value?.warning === 'string' && value.warning !== '') {
        setToast(tr('manualSavedWithWarning', { message: value.warning }))
        setSaving(false)
        return
      }
      onClose()
    } catch (failure) {
      const message = dwExplainFailure(tr, failure)
      setError(message)
      // Both: the line stays for context, the toast makes sure it was noticed.
      setToast(message)
      setSaving(false)
    }
  }

  // Credentials start empty and stay empty: no placeholder that looks like an
  // account, and autofill is refused so the form never opens pre-filled with
  // whatever the browser saved for some other site.
  const field = (key, label, props, hint) => h('label', { key, className: 'dw-form-row' }, [
    h('span', { key: 'l', className: 'dw-form-label' }, label),
    h('input', {
      key: 'i',
      className: 'dw-form-input',
      name: `dw-manual-${key}`,
      value: form[key],
      spellCheck: false,
      autoComplete: props?.type === 'password' ? 'new-password' : 'off',
      onChange: update(key),
      ...props,
    }),
    hint === undefined ? null : h('span', { key: 'h', className: 'dw-form-hint' }, hint),
  ])

  return h(DwModal, {
    onClose,
    busy: saving === true,
    label: tr('manualTitle'),
  }, [
    h('div', { key: 'title', className: 'dw-modal-title' }, [
      h(DwIcon, { key: 'i', name: 'link', size: 15 }),
      h('span', { key: 't' }, tr('manualTitle')),
    ]),
    h('div', { key: 'body', className: 'dw-modal-body' }, [
      h('div', { key: 'hint', className: 'dw-ai-note' }, tr('manualHint')),
      h('div', { key: 'form', className: 'dw-form' }, [
        connections.length === 0
          ? null
          : h('label', { key: 'source', className: 'dw-form-row' }, [
            h('span', { key: 'l', className: 'dw-form-label' }, tr('manualFromSaved')),
            h('select', {
              key: 's',
              className: 'dw-form-input',
              value: sourceId,
              onChange: chooseSource,
            }, [
              h('option', { key: 'none', value: '' }, tr('manualFromSavedNone')),
              ...connections.map((entry) => h('option', {
                key: entry.id,
                value: entry.id,
              }, `${entry.host}:${entry.port} · ${entry.user}${entry.labels.length > 0 ? ` · ${entry.labels[0]}` : ''}`)),
            ]),
            h('span', { key: 'h', className: 'dw-form-hint' }, sourceId === '' ? tr('manualFromSavedHint') : tr('manualSourceHint')),
          ]),
        h('label', { key: 'kind', className: 'dw-form-row' }, [
          h('span', { key: 'l', className: 'dw-form-label' }, tr('manualKind')),
          h('select', {
            key: 's',
            className: 'dw-form-input',
            value: form.kind,
            onChange: changeKind,
          }, [
            h('option', { key: 'mysql', value: 'mysql' }, tr('manualKindMysql')),
            h('option', { key: 'postgres', value: 'postgres' }, tr('manualKindPostgres')),
            h('option', { key: 'yearning', value: 'yearning' }, tr('manualKindYearning')),
          ]),
          h('span', { key: 'h', className: 'dw-form-hint' }, form.kind === 'yearning' ? tr('manualKindYearningHint') : form.kind === 'postgres' ? tr('manualKindPostgresHint') : tr('manualKindMysqlHint')),
        ]),
        field('label', tr('manualLabel'), { placeholder: tr('manualLabelPlaceholder') }, tr('manualLabelHint')),
        form.kind === 'yearning'
          ? h('div', { key: 'yearning', className: 'dw-form' }, [
            field('baseUrl', tr('manualBaseUrl'), { placeholder: 'https://yearning.example.com' }, tr('manualBaseUrlHint')),
            field('username', tr('manualUser'), {}),
            field('password', tr('manualPassword'), { type: 'password' }),
            h('label', { key: 'login', className: 'dw-form-row' }, [
              h('span', { key: 'l', className: 'dw-form-label' }, tr('manualLoginType')),
              h('select', {
                key: 's',
                className: 'dw-form-input',
                value: form.loginType,
                onChange: update('loginType'),
              }, [
                h('option', { key: 'ldap', value: 'ldap' }, 'LDAP'),
                h('option', { key: 'general', value: 'general' }, tr('manualLoginGeneral')),
              ]),
            ]),
            h('label', { key: 'catalog-load', className: 'dw-form-row' }, [
              h('span', { key: 'l', className: 'dw-form-label' }, tr('manualCatalog')),
              h('button', {
                key: 'b',
                type: 'button',
                className: 'dw-btn',
                disabled: catalogBusy === true || form.baseUrl.trim() === '' || form.username.trim() === '',
                onClick: () => void loadCatalog('idcs'),
              }, catalogBusy === true ? tr('manualCatalogLoading') : tr('manualCatalogLoad')),
              h('span', { key: 'h', className: 'dw-form-hint' }, tr('manualCatalogHint')),
            ]),
            catalog.version === 'v2'
              ? h('label', { key: 'order-idc', className: 'dw-form-row' }, [
                h('span', { key: 'l', className: 'dw-form-label' }, tr('manualOrderIdc')),
                h('select', {
                  key: 's',
                  className: 'dw-form-input',
                  value: form.orderIdc,
                  onChange: update('orderIdc'),
                }, [
                  h('option', { key: 'none', value: '' }, tr('manualOrderPick')),
                  ...catalog.idcs.map((idc) => h('option', { key: idc, value: idc }, idc)),
                ]),
              ])
              : null,
            catalog.sources.length === 0
              ? null
              : h('label', { key: 'order-source', className: 'dw-form-row' }, [
                h('span', { key: 'l', className: 'dw-form-label' }, tr('manualOrderSource')),
                h('select', {
                  key: 's',
                  className: 'dw-form-input',
                  value: form.orderSourceId,
                  onChange: chooseOrderSource,
                }, [
                  h('option', { key: 'none', value: '' }, tr('manualOrderPick')),
                  ...catalog.sources
                    .filter((item) => catalog.version !== 'v2' || form.orderIdc === '' || item.idc === form.orderIdc)
                    .map((item) => h('option', { key: item.sourceId, value: item.sourceId }, item.source)),
                ]),
              ]),
            catalog.databases.length === 0
              ? null
              : h('label', { key: 'order-db', className: 'dw-form-row' }, [
                h('span', { key: 'l', className: 'dw-form-label' }, tr('manualOrderDatabase')),
                h('select', {
                  key: 's',
                  className: 'dw-form-input',
                  value: form.orderDataBase,
                  onChange: update('orderDataBase'),
                }, [
                  h('option', { key: 'none', value: '' }, tr('manualOrderPick')),
                  ...catalog.databases.map((name) => h('option', { key: name, value: name }, name)),
                ]),
              ]),
            catalogError === ''
              ? null
              : h('div', { key: 'catalog-error', className: 'dw-ai-error' }, h('div', { key: 'm', className: 'dw-ai-note' }, catalogError)),
            field('orderText', tr('manualOrderText'), {}, tr('manualOrderTextHint')),
            approvers.length === 0
              ? field('orderAssigned', tr('manualOrderAssigned'), {}, tr('manualOrderAssignedHint'))
              : h('label', { key: 'order-assigned', className: 'dw-form-row' }, [
                h('span', { key: 'l', className: 'dw-form-label' }, tr('manualOrderAssigned')),
                h('select', {
                  key: 's',
                  className: 'dw-form-input',
                  value: form.orderAssigned,
                  onChange: update('orderAssigned'),
                }, [
                  h('option', { key: 'none', value: '' }, tr('manualOrderPick')),
                  ...approvers.map((who) => h('option', { key: who, value: who }, who)),
                ]),
                h('span', { key: 'h', className: 'dw-form-hint' }, tr('manualOrderAssignedHint')),
              ]),
            h('label', { key: 'order-export', className: 'dw-form-row' }, [
              h('span', { key: 'l', className: 'dw-form-label' }, tr('manualOrderExport')),
              h('select', {
                key: 's',
                className: 'dw-form-input',
                value: form.orderExport,
                onChange: update('orderExport'),
              }, [
                h('option', { key: 'no', value: 'no' }, tr('manualOrderExportNo')),
                h('option', { key: 'yes', value: 'yes' }, tr('manualOrderExportYes')),
              ]),
              h('span', { key: 'h', className: 'dw-form-hint' }, tr('manualOrderExportHint')),
            ]),
          ])
          : h('div', { key: 'mysql', className: 'dw-form' }, [
            h('div', { key: 'addr', className: 'dw-form-split' }, [
              field('host', tr('manualHost'), { placeholder: form.kind === 'postgres' ? 'postgres.internal' : 'mysql.internal' }),
              field('port', tr('manualPort'), { inputMode: 'numeric', placeholder: form.kind === 'postgres' ? '5432' : '3306' }),
            ]),
            field('user', tr('manualUser'), {}),
            field('password', tr('manualPassword'), { type: 'password' }),
            field('database', tr('manualDatabase'), { placeholder: 'demo_order' }, tr('manualDatabaseHint')),
          ]),
      ]),
      error === ''
        ? null
        : h('div', { key: 'err', className: 'dw-ai-error' }, h('div', { key: 'm', className: 'dw-ai-note' }, error)),
      h('div', { key: 'privacy', className: 'dw-ai-note' }, tr('manualPrivacy')),
    ]),
    h('div', { key: 'foot', className: 'dw-modal-foot' }, [
      h('button', {
        key: 'cancel',
        type: 'button',
        className: 'dw-btn',
        disabled: saving === true,
        onClick: onClose,
      }, tr('cancel')),
      h('button', {
        key: 'save',
        type: 'button',
        className: 'dw-btn dw-btn-accent',
        disabled: saving === true,
        onClick: () => void save(),
      }, saving === true ? tr('manualSaving') : tr('manualSave')),
    ]),
    toast === '' ? null : h(DwManualToast, { key: 'toast', message: toast, onDone: () => setToast('') }),
  ])
}

/**
 * Rename one manual environment.
 *
 * The environment name is what the tree groups by, and it also feeds the derived
 * instance ids — the Host moves the user's remembered databases along with the new
 * name, so renaming never costs the schema selection.
 */
function DwRenameEnvDialog({ store, tr, label, onClose, onRenamed }) {
  const [value, setValue] = useState(label)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const save = async () => {
    if (saving === true) return
    const root = String(store.getState?.()?.root ?? '')
    const next = String(value ?? '').trim().slice(0, 40)
    if (root === '' || next === '' || next === label) {
      onClose()
      return
    }
    setSaving(true)
    setError('')
    try {
      await dwRpc('renameManualEnvironment', { root, from: label, to: next })
      if (typeof onRenamed === 'function') onRenamed()
      onClose()
    } catch (failure) {
      setError(dwExplainFailure(tr, failure))
      setSaving(false)
    }
  }

  return h(DwModal, {
    onClose,
    busy: saving === true,
    label: tr('renameTitle'),
  }, [
    h('div', { key: 'title', className: 'dw-modal-title' }, [
      h(DwIcon, { key: 'i', name: 'link', size: 15 }),
      h('span', { key: 't' }, tr('renameTitle')),
    ]),
    h('div', { key: 'body', className: 'dw-modal-body' }, [
      h('label', { key: 'field', className: 'dw-form-row' }, [
        h('span', { key: 'l', className: 'dw-form-label' }, tr('renameLabel')),
        h('input', {
          key: 'i',
          className: 'dw-form-input',
          value,
          spellCheck: false,
          autoComplete: 'off',
          onChange: (event) => setValue(event.target.value),
          onKeyDown: (event) => {
            if (event.key !== 'Enter') return
            if (dwImeComposing(event)) return
            void save()
          },
        }),
      ]),
      h('div', { key: 'hint', className: 'dw-ai-note' }, tr('renameHint')),
      error === ''
        ? null
        : h('div', { key: 'err', className: 'dw-ai-note dw-ai-warn' }, error),
    ]),
    h('div', { key: 'foot', className: 'dw-modal-foot' }, [
      h('button', { key: 'cancel', type: 'button', className: 'dw-btn', disabled: saving === true, onClick: onClose }, tr('cancel')),
      h('button', {
        key: 'save',
        type: 'button',
        className: 'dw-btn dw-btn-accent',
        disabled: saving === true,
        onClick: () => void save(),
      }, saving === true ? tr('schemaApplying') : tr('renameApply')),
    ]),
  ])
}

/**
 * A small confirmation for one destructive tree action.
 *
 * Removing an environment also removes the databases picked inside it, so the action
 * asks once instead of acting on a stray right-click.
 */
function DwConfirmDialog({ tr, title, message, confirmLabel, onConfirm, onClose }) {
  const [busy, setBusy] = useState(false)
  const confirm = async () => {
    if (busy === true) return
    setBusy(true)
    try {
      await onConfirm()
    } finally {
      setBusy(false)
    }
  }

  return h(DwModal, {
    onClose,
    busy: busy === true,
    label: title,
  }, [
    h('div', { key: 'title', className: 'dw-modal-title' }, title),
    h('div', { key: 'body', className: 'dw-modal-body' }, [
      h('div', { key: 'm', className: 'dw-ai-note' }, message),
    ]),
    h('div', { key: 'foot', className: 'dw-modal-foot' }, [
      h('button', { key: 'cancel', type: 'button', className: 'dw-btn', disabled: busy === true, onClick: onClose }, tr('cancel')),
      h('button', {
        key: 'confirm',
        type: 'button',
        className: 'dw-btn dw-btn-accent',
        disabled: busy === true,
        onClick: () => void confirm(),
      }, confirmLabel),
    ]),
  ])
}

/**
 * A failure the user must not miss.
 *
 * The form's inline line is easy to scroll past — it sits under the buttons of a
 * dialog the user is already closing. This floats above the modal for a few
 * seconds, so a rejected save is announced instead of silently staying open.
 */
function DwManualToast({ message, onDone }) {
  useEffect(() => {
    const timer = setTimeout(() => { if (typeof onDone === 'function') onDone() }, 8000)
    return () => clearTimeout(timer)
  }, [message])

  return h('div', {
    className: 'dw-toast',
    role: 'alert',
    onClick: () => { if (typeof onDone === 'function') onDone() },
  }, [
    h(DwIcon, { key: 'i', name: 'info', size: 14 }),
    h('span', { key: 'm' }, message),
  ])
}

/** The tree's badge for a manually added connection. */
function dwManualBadge(tr) {
  return h('span', { key: 'badge', className: 'dw-node-tag' }, tr('manualBadge'))
}
