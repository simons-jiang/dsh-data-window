/**
 * The plugin's own settings page.
 *
 * It is a `settings.section`, so it gets its own row in DSH's settings navigation
 * (next to the other plugins' pages) instead of being buried in 通用设置. The
 * preferences are display defaults, not project data, so they live in the browser:
 * a different machine is expected to have its own window size and habits.
 *
 * The page is laid out like `dsh-ide-window`'s: a two-column split, groups in the
 * left navigation and only the chosen group's rows in the right pane.
 */

/** Rows the settings page renders; a zero limit means "use the Host config". */
const DW_LIMIT_CHOICES = [0, 50, 100, 200, 500, 1000, 2000]

/**
 * One plugin-update request against the Host; the page only needs a result object.
 *
 * `dwRpc` throws, so fold the failure into `{ ok, error, code }` the way the
 * settings page renders it: the Host's code is language-neutral and translated
 * in the page.
 */
async function dwPluginUpdate(action) {
  try {
    const value = await dwRpc(action)
    return { ok: true, value: value ?? {} }
  } catch (error) {
    return {
      ok: false,
      error: String(error?.message ?? error),
      code: typeof error?.code === 'string' ? error.code : '',
    }
  }
}

/** Translate the Host's update-failure code into a sentence in the current locale. */
function dwPluginUpdateErrorText(result, tr) {
  if (result?.code === 'plugin-update-not-managed') return tr('settingsVersionLinked')
  if (result?.code === 'plugin-update-no-registry') return tr('settingsVersionNoRegistry')
  if (result?.code === 'plugin-update-unavailable') return tr('settingsVersionUnavailable')
  if (result?.code === 'plugin-update-refused') return tr('settingsVersionRefused')
  return String(result?.error ?? '') || tr('settingsVersionFailed')
}

/**
 * The top-right version block.
 *
 * The running version is always shown; opening the page checks the registry once
 * and says whether a newer release exists. The button checks again and installs
 * only when the versions differ; when they already match it says so instead of
 * reinstalling the same package.
 */
function DwVersionBadge({ tr }) {
  const [status, setStatus] = useState({ loading: true, current: '', latest: '', updateAvailable: false })
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const live = useRef(true)

  useEffect(() => () => { live.current = false }, [])

  const check = useCallback(async () => {
    const result = await dwPluginUpdate('pluginStatus')
    if (!live.current) return
    if (!result.ok) {
      setError(`${tr('settingsVersionCheckFailed')}: ${dwPluginUpdateErrorText(result, tr)}`)
      setStatus((previous) => ({ ...previous, loading: false }))
      return
    }
    setError('')
    setStatus({ loading: false, ...result.value })
  }, [tr])

  useEffect(() => { void check() }, [check])

  const runUpdate = async () => {
    setBusy(true)
    setError('')
    setNote('')
    const result = await dwPluginUpdate('pluginUpdate')
    if (!live.current) return
    setBusy(false)
    if (!result.ok) {
      setError(`${tr('settingsVersionUpdateFailed')}: ${dwPluginUpdateErrorText(result, tr)}`)
      return
    }
    const value = result.value ?? {}
    if (value.upToDate === true) {
      setNote(tr('settingsVersionUpToDate'))
      void check()
      return
    }
    setStatus((previous) => ({ ...previous, current: String(value.to ?? previous.current), updateAvailable: false }))
    setNote(tr('settingsVersionDone', { version: String(value.to ?? '') }))
    void check()
  }

  const label = status.loading
    ? tr('settingsVersionChecking')
    : status.updateAvailable === true
      ? tr('settingsVersionNew', { version: status.latest })
      : status.latest === ''
        ? tr('settingsVersionNoRegistry')
        : tr('settingsVersionLatest')
  const tone = error !== '' ? ' failed' : note === '' && status.updateAvailable === true ? ' new' : ''

  return h('div', { className: 'dw-settings-version' }, [
    status.current === '' ? null : h('span', { key: 'current', className: 'dw-settings-version-current' }, `v${status.current}`),
    h('span', { key: 'state', className: `dw-settings-version-state${tone}` }, error !== '' ? error : note !== '' ? note : label),
    h('button', {
      key: 'update',
      type: 'button',
      className: 'dw-btn dw-btn-accent',
      disabled: busy === true,
      onClick: () => void runUpdate(),
    }, busy ? tr('settingsVersionUpdating') : tr('settingsVersionUpdate')),
  ])
}

function DwSettingsSection({ translate, store }) {
  const tr = typeof translate === 'function' ? translate : (key) => key
  const [prefs, setPrefs] = useState(() => dwReadPrefs())
  const [pane, setPane] = useState('display')
  const [recording, setRecording] = useState(false)
  const [aiOpen, setAiOpen] = useState(false)
  const [recordError, setRecordError] = useState('')

  const themeId = useSyncExternalStore(dwSubscribeTheme, dwSharedTheme, dwSharedTheme)
  const binding = prefs.shortcutOpen ?? dwDefaultOpenShortcut()
  useEffect(() => { dwWatchTheme() }, [])

  const update = (changes) => {
    const next = dwWritePrefs(changes)
    setPrefs(next)
    if (changes.defaultLimit !== undefined && store !== undefined) {
      const configured = Number(store.getState?.()?.settings?.defaultLimit)
      store.setLimit(next.defaultLimit > 0 ? next.defaultLimit : (Number.isFinite(configured) && configured > 0 ? configured : 200))
    }
  }

  // Capture the next combination while "change" is armed. The window-level
  // open-shortcut listener checks the same flag, so the new key does not fire
  // while it is being recorded.
  useEffect(() => {
    globalThis.__dwShortcutRecording = recording
    if (!recording) return undefined
    const onKey = (event) => {
      event.preventDefault()
      event.stopPropagation()
      if (event.key === 'Escape') {
        setRecording(false)
        setRecordError('')
        return
      }
      if (DW_MODIFIER_KEYS.has(event.key)) return
      const modifiers = dwShortcutModifiers(event)
      if (!modifiers.includes('meta') && !modifiers.includes('ctrl') && !modifiers.includes('alt')) {
        setRecordError(tr('settingsShortcutNeedsModifier'))
        return
      }
      const next = dwWritePrefs({ shortcutOpen: { code: event.code, modifiers } })
      setPrefs(next)
      setRecording(false)
      setRecordError('')
    }
    globalThis.addEventListener('keydown', onKey, true)
    return () => {
      globalThis.removeEventListener('keydown', onKey, true)
      globalThis.__dwShortcutRecording = false
    }
  }, [recording])

  const resetShortcut = () => {
    const next = dwWritePrefs({ shortcutOpen: null })
    setPrefs(next)
    setRecording(false)
    setRecordError('')
  }

  /** One labelled row: title and control on one line, the hint underneath. */
  const item = (key, label, description, control, extra) => h('div', { key, className: 'dw-settings-item' }, [
    h('div', { key: 'head', className: 'dw-settings-head' }, [
      h('span', { key: 'label', className: 'dw-settings-label' }, label),
      control,
    ]),
    h('div', { key: 'desc', className: 'dw-settings-desc' }, description),
    ...(extra ?? []),
  ])

  const paneBody = (key, children) => h('div', { key, className: 'dw-settings-pane-body' }, children)

  const displayBody = paneBody('display', [
    h('p', { key: 'intro', className: 'dw-settings-intro' }, tr('settingsIntro')),
    item(
      'sidebar',
      tr('settingsAutoHide'),
      tr('settingsAutoHideHint'),
      h('input', {
        key: 'control',
        type: 'checkbox',
        className: 'dw-settings-check',
        checked: prefs.autoHideSidebar,
        onChange: (event) => update({ autoHideSidebar: event.target.checked }),
      }),
    ),
    item(
      'limit',
      tr('settingsLimit'),
      tr('settingsLimitHint'),
      h('select', {
        key: 'control',
        className: 'dw-settings-select',
        value: String(prefs.defaultLimit),
        onChange: (event) => update({ defaultLimit: Number(event.target.value) }),
      }, DW_LIMIT_CHOICES.map((value) => h('option', {
        key: value,
        value: String(value),
      }, value === 0 ? tr('settingsLimitAuto') : String(value)))),
    ),
    item(
      'theme',
      tr('settingsTheme'),
      tr('settingsThemeHint'),
      h('span', { key: 'control', className: 'dw-settings-value' }, themeId === '' ? tr('settingsThemeDsh') : themeId),
    ),
  ])

  const aiBody = paneBody('ai', [
    h(DwAiSettingsRow, {
      key: 'model',
      tr,
      prefs,
      onOpen: () => setAiOpen(true),
    }),
  ])

  const shortcutsBody = paneBody('shortcuts', [
    h('p', { key: 'hint', className: 'dw-settings-intro' }, tr('settingsShortcutsHint')),
    h('div', { key: 'shortcut', className: 'dw-settings-item' }, [
      h('div', { key: 'head', className: 'dw-settings-head' }, [
        h('span', { key: 'label', className: 'dw-settings-label' }, tr('settingsShortcut')),
        h('div', { key: 'right', className: 'dw-settings-shortcut-actions' }, [
          h('span', { key: 'keys', className: recording ? 'dw-settings-key dw-settings-key-live' : 'dw-settings-key' },
            recording ? tr('settingsShortcutRecording') : dwFormatShortcut(binding)),
          h('button', {
            key: 'edit',
            type: 'button',
            className: 'dw-btn',
            onClick: () => {
              setRecording(recording !== true)
              setRecordError('')
            },
          }, recording ? tr('settingsShortcutCancel') : tr('settingsShortcutChange')),
          h('button', {
            key: 'reset',
            type: 'button',
            className: 'dw-btn',
            disabled: prefs.shortcutOpen === null,
            onClick: resetShortcut,
          }, tr('settingsShortcutReset')),
        ]),
      ]),
      h('div', { key: 'desc', className: 'dw-settings-desc' },
        recording ? tr('settingsShortcutRecordingHint') : tr('settingsShortcutHint')),
      recordError === '' ? null : h('div', { key: 'err', className: 'dw-settings-warn' }, recordError),
    ]),
  ])

  const storageBody = paneBody('storage', [
    h('div', { key: 'path', className: 'dw-settings-item' }, [
      h('div', { key: 'head', className: 'dw-settings-head' }, [
        h('span', { key: 'label', className: 'dw-settings-label' }, tr('settingsStorage')),
      ]),
      h('div', { key: 'desc', className: 'dw-settings-desc' }, tr('settingsStorageHint')),
      h('code', { key: 'value', className: 'dw-settings-path' }, '~/.dsh/storages/dsh-data-window/workspaces/'),
    ]),
  ])

  const panes = [
    { id: 'display', label: tr('settingsGroupDisplay'), body: displayBody },
    { id: 'ai', label: tr('settingsGroupAi'), body: aiBody },
    { id: 'shortcuts', label: tr('settingsShortcuts'), body: shortcutsBody },
    { id: 'storage', label: tr('settingsGroupStorage'), body: storageBody },
  ]
  const activePane = panes.find((entry) => entry.id === pane) ?? panes[0]

  return h(React.Fragment, null, [
    h('div', { key: 'wrap', className: 'dw-settings-wrap' }, [
      h('div', { key: 'topbar', className: 'dw-settings-topbar' }, [
        h(DwVersionBadge, { key: 'version', tr }),
      ]),
      h('div', { key: 'settings', className: 'dw-settings dw-settings-split' }, [
        h('div', { key: 'nav', className: 'dw-settings-nav', role: 'tablist' }, panes.map((entry) => h('button', {
          key: entry.id,
          type: 'button',
          role: 'tab',
          'aria-selected': entry.id === activePane.id,
          className: `dw-settings-nav-item${entry.id === activePane.id ? ' on' : ''}`,
          onClick: () => setPane(entry.id),
        }, entry.label))),
        h('div', { key: 'pane', className: 'dw-settings-pane', role: 'tabpanel' }, activePane.body),
      ]),
    ]),
    aiOpen === true
      ? h(DwAiDialog, {
        key: 'ai-dialog',
        store,
        tr,
        elevated: true,
        onClose: () => {
          setAiOpen(false)
          setPrefs(dwReadPrefs())
        },
      })
      : null,
  ])
}
