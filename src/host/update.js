/**
 * Self-update for the plugin's own settings page.
 *
 * The page shows the version that is actually running and offers one button:
 * compare with the registry's `latest` tag and, only when the registry has a newer
 * release, hand the install to the profile's plugin manager. Installing through the
 * manager (not npm directly) is what keeps the profile's pnpm workspace, version
 * exemptions and hot mounting in one place.
 *
 * A linked (`link:`) development install is not managed by the profile, so it
 * reports `plugin-update-not-managed` instead of pretending to update; the source
 * repository is the way to update such an install.
 */
import { RouteFailure } from './rpc.js'

/** The bundle this Host half belongs to, i.e. the package the button updates. */
export const PLUGIN_PACKAGE_NAME = 'dsh-data-window'

/** The `latest` dist-tag; a redirect is resolved by fetch. */
const REGISTRY_LATEST = `https://registry.npmjs.org/${PLUGIN_PACKAGE_NAME}/latest`

/** Reading one version from npm should not hold the settings page for a minute. */
const REGISTRY_TIMEOUT_MS = 8000

/** A second click joins the first update instead of racing it. */
let updateInFlight = null

/** Parse `1.2.3-rc.1` into its numeric core and prerelease parts. */
function parseVersion(value) {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/.exec(String(value ?? '').trim())
  if (match === null) return null
  return {
    core: [Number(match[1]), Number(match[2]), Number(match[3])],
    pre: match[4] === undefined ? [] : match[4].split('.'),
  }
}

/**
 * Compare two versions the way semver orders them: `1.2.3-rc.1` is BELOW
 * `1.2.3`, and numeric prerelease identifiers compare as numbers.
 */
export function compareVersions(left, right) {
  const a = parseVersion(left)
  const b = parseVersion(right)
  if (a === null || b === null) {
    if (String(left) === String(right)) return 0
    return String(left) < String(right) ? -1 : 1
  }
  for (let index = 0; index < 3; index += 1) {
    if (a.core[index] !== b.core[index]) return a.core[index] < b.core[index] ? -1 : 1
  }
  if (a.pre.length === 0 && b.pre.length === 0) return 0
  if (a.pre.length === 0) return 1
  if (b.pre.length === 0) return -1
  const length = Math.max(a.pre.length, b.pre.length)
  for (let index = 0; index < length; index += 1) {
    const x = a.pre[index]
    const y = b.pre[index]
    if (x === undefined) return -1
    if (y === undefined) return 1
    const xNumber = /^\d+$/.test(x)
    const yNumber = /^\d+$/.test(y)
    if (xNumber && yNumber) {
      if (Number(x) !== Number(y)) return Number(x) < Number(y) ? -1 : 1
      continue
    }
    if (xNumber !== yNumber) return xNumber ? -1 : 1
    if (x !== y) return x < y ? -1 : 1
  }
  return 0
}

/** The `latest` version on npm, or '' when the network says nothing. */
async function latestVersion() {
  try {
    const response = await fetch(REGISTRY_LATEST, {
      signal: AbortSignal.timeout(REGISTRY_TIMEOUT_MS),
      headers: { accept: 'application/json' },
    })
    if (!response.ok) return ''
    const body = await response.json()
    return typeof body?.version === 'string' ? body.version : ''
  } catch (error) {
    void error
    return ''
  }
}

/** The running version plus the newest published one; the page decides what to say. */
export async function pluginStatus(current) {
  const latest = await latestVersion()
  return {
    package: PLUGIN_PACKAGE_NAME,
    current,
    latest,
    updateAvailable: current !== '' && latest !== '' && compareVersions(latest, current) > 0,
  }
}

/**
 * Update to `latest`: read the registry first, say "already latest" when it
 * matches, and only then let the plugin manager install. A linked install and a
 * profile without a manager each get their own code so the page can explain it.
 */
export async function pluginUpdate(ctx, current) {
  if (updateInFlight !== null) return updateInFlight
  updateInFlight = (async () => {
    const latest = await latestVersion()
    if (latest === '') {
      throw new RouteFailure(502, 'plugin-update-no-registry', `could not read ${PLUGIN_PACKAGE_NAME}@latest from the registry`)
    }
    if (current !== '' && compareVersions(latest, current) <= 0) {
      return { upToDate: true, from: current, to: current, latest }
    }
    const manager = typeof ctx?.get === 'function' ? ctx.get('pluginManager') : undefined
    if (manager === undefined || typeof manager.updateBundle !== 'function') {
      throw new RouteFailure(503, 'plugin-update-unavailable', 'this profile has no plugin manager to install through')
    }
    let entry
    try {
      const bundles = typeof manager.listBundles === 'function' ? await manager.listBundles() : []
      entry = Array.isArray(bundles) ? bundles.find((item) => item?.name === PLUGIN_PACKAGE_NAME) : undefined
    } catch (error) {
      void error
      entry = undefined
    }
    if (entry === undefined) {
      throw new RouteFailure(409, 'plugin-update-not-managed', `${PLUGIN_PACKAGE_NAME} is not a managed bundle in this profile (linked installs update from source)`)
    }
    let outcome
    try {
      outcome = await manager.updateBundle(PLUGIN_PACKAGE_NAME, latest)
    } catch (error) {
      throw new RouteFailure(502, 'plugin-update-failed', String(error?.message ?? error))
    }
    if (outcome?.result?.changed !== true) {
      const diagnostic = outcome?.result?.error?.diagnostic ?? outcome?.result?.error?.code ?? 'the plugin manager did not change the installation'
      throw new RouteFailure(502, 'plugin-update-refused', String(diagnostic))
    }
    return { upToDate: false, from: outcome.from ?? current, to: outcome.to ?? latest, latest }
  })()
  try {
    return await updateInFlight
  } finally {
    updateInFlight = null
  }
}
