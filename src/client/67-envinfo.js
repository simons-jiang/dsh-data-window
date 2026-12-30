/**
 * The environment's own properties.
 *
 * A manual connection — and a Yearning one in particular — is configured somewhere
 * the tree does not show: an address, an account, a login mode. Without this dialog
 * the only way to check "which Yearning instance is this row" was to open the add
 * form again, which is also the one place that would happily overwrite it.
 *
 * Only what is safe to show: never a password, never a token.
 */

/** One label/value line; skips itself when the value is empty. */
function dwEnvInfoRow(key, label, value) {
  const text = String(value ?? '').trim()
  if (text === '') return null
  return h('div', { key, className: 'dw-env-info-row' }, [
    h('span', { key: 'l', className: 'dw-env-info-label' }, label),
    h('span', { key: 'v', className: 'dw-env-info-value', title: text }, text),
  ])
}

function DwEnvInfoDialog({ tr, env, onClose }) {
  const yearly = env?.yearly === true
  const address = yearly
    ? env.baseUrl
    : [env.instanceHost, env.instancePort === undefined ? undefined : String(env.instancePort)].filter((part) => part !== undefined && part !== '').join(':')
  const account = yearly ? env.account : env.instanceUser
  const directType = env?.driver === 'postgres' ? 'envInfoPostgres' : env?.driver === 'mixed' ? 'envInfoMixed' : 'envInfoMysql'
  const rows = [
    dwEnvInfoRow('name', tr('envInfoName'), env?.label),
    dwEnvInfoRow('type', tr('envInfoType'), yearly ? `Yearning · ${env.yearlyVersion ?? 'v3'}` : tr(directType)),
    dwEnvInfoRow('addr', yearly ? tr('envInfoAddress') : tr('envInfoHost'), address),
    dwEnvInfoRow('account', tr('envInfoAccount'), account),
    yearly
      ? dwEnvInfoRow('login', tr('envInfoLogin'), env.loginType === 'general' ? tr('manualLoginGeneral') : 'LDAP')
      : null,
    dwEnvInfoRow('instances', tr('envInfoInstances'), env?.instanceCount),
    dwEnvInfoRow('databases', tr('envInfoDatabases'), env?.databaseCount),
  ].filter((row) => row !== null)

  return h(DwModal, { onClose, label: tr('envInfoTitle') }, [
    h('div', { key: 'title', className: 'dw-modal-title' }, [
      h(DwIcon, { key: 'i', name: 'server', size: 15 }),
      h('span', { key: 't' }, tr('envInfoTitle')),
    ]),
    h('div', { key: 'body', className: 'dw-modal-body' }, [
      rows.length === 0
        ? h('div', { key: 'empty', className: 'dw-ai-note' }, tr('envInfoEmpty'))
        : h('div', { key: 'rows', className: 'dw-env-info' }, rows),
    ]),
    h('div', { key: 'foot', className: 'dw-modal-foot' }, [
      h('button', { key: 'ok', type: 'button', className: 'dw-btn dw-btn-accent', onClick: onClose }, tr('envInfoClose')),
    ]),
  ])
}
