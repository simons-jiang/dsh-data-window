/**
 * Manually added connections.
 *
 * The rule scan and the AI fallback both try to *derive* a connection from files.
 * Neither helps when the database a user needs simply is not described anywhere in
 * the workspace — a local container, a shared test instance, a customer's replica.
 * This module is the third path: the user types host, port, account and database,
 * and the window keeps them.
 *
 * Two properties follow from the plugin's existing rules:
 *
 *  - **A manual connection is proven before it is saved.** The same read-only
 *    gateway opens it once; a typo then fails at save time with the server's own
 *    message instead of becoming a tree row that never works.
 *  - **The password stays in the Host.** It is written to a 0600 file next to the
 *    discovery cache (one file per workspace) and never appears in the payload the
 *    browser renders; the browser only ever names a target id.
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs'
import { basename, isAbsolute, join } from 'node:path'
import { stableId } from './discovery.js'
import { normalizeYearningUrl } from './yearning.js'

/** Bump when the document shape changes so old files are ignored. */
const MANUAL_VERSION = 1

/** More manual connections than this in one workspace is a mistake, not a workflow. */
const MAX_ENTRIES = 60

/** A label long enough to tell two connections apart, short enough for the tree. */
const MAX_LABEL = 40

/** The shared document: one list of manual connections for the whole machine. */
const SHARED_FILE = 'connections.json'

/** One workspace's file, named so a human can tell them apart. */
function manualFile(directory, root) {
  const hash = createHash('sha256').update(root).digest('hex').slice(0, 16)
  const name = basename(root).replace(/[^\w.-]+/g, '_').slice(0, 40) || 'workspace'
  return join(directory, `${hash}-${name}.manual.json`)
}

/** Coerce one submitted entry into the shape the store keeps; undefined when unsuited. */
/**
 * The query application the user configured for a Yearning connection.
 *
 * Yearning 2.x asks for 审核人/查询说明/是否导出 when a query application is created,
 * and 3.x asks for the description and the export flag. Empty values stay empty:
 * the plugin never fills in an application on the user's behalf.
 */
export function normalizeQueryOrder(value) {
  if (value === undefined || value === null || typeof value !== 'object') return undefined
  const text = String(value.text ?? '').trim().slice(0, 500)
  const assigned = String(value.assigned ?? '').trim().slice(0, 200)
  const idc = String(value.idc ?? '').trim().slice(0, 120)
  const source = String(value.source ?? '').trim().slice(0, 200)
  const sourceId = String(value.sourceId ?? '').trim().slice(0, 300)
  const dataBase = String(value.dataBase ?? '').trim().slice(0, 200)
  const exportData = value.export === true || value.export === 'true' || value.export === 1
  if (text === '' && assigned === '' && idc === '' && source === '' && sourceId === '' && dataBase === '' && exportData === false) return undefined
  return { text, assigned, idc, source, sourceId, dataBase, export: exportData }
}

export function normalizeManualEntry(value) {
  if (value === null || typeof value !== 'object') return undefined
  // A Yearning connection is added through the same form because it is the same
  // decision ("give me this environment"), but it stores an address and an account
  // instead of a database host, and its databases come from Yearning at runtime.
  if (value.kind === 'yearning') {
    const baseUrl = normalizeYearningUrl(value.baseUrl)
    const username = String(value.username ?? '').trim()
    if (baseUrl === '' || username === '' || username.includes('\u0000')) return undefined
    const label = String(value.label ?? '').trim().slice(0, MAX_LABEL) || baseUrl.replace(/^https?:\/\//, '')
    return {
      id: `m:${stableId('manual-yearning', label, baseUrl, username)}`,
      kind: 'yearning',
      label,
      baseUrl,
      username,
      password: String(value.password ?? ''),
      loginType: value.loginType === 'general' ? 'general' : 'ldap',
      // What the user typed for the query application. The plugin submits exactly
      // this and nothing it invented, so the Yearning audit trail shows their words.
      order: normalizeQueryOrder(value.order),
    }
  }
  const host = String(value.host ?? '').trim()
  const user = String(value.user ?? '').trim()
  const kind = /^postgres/i.test(String(value.kind ?? '')) ? 'postgres' : 'mysql'
  const defaultPort = kind === 'postgres' ? 5432 : 3306
  const rawPort = value.port
  const port = rawPort === undefined || rawPort === null || String(rawPort).trim() === '' ? defaultPort : Number(rawPort)
  if (host === '' || !/^[A-Za-z0-9._:[\]-]+$/.test(host)) return undefined
  if (!Number.isInteger(port) || port < 1 || port > 65535) return undefined
  if (user === '' || user.includes('\u0000')) return undefined
  const database = String(value.database ?? '').trim()
  const label = String(value.label ?? '').trim().slice(0, MAX_LABEL) || `${host}:${port}`
  return {
    // MySQL 条目保持旧 id 公式，避免升级后已有勾选的库与控制台找不到目标；
    // PostgreSQL 是新引擎，在 id 里带上引擎名防止同主机同账号撞车。
    id: kind === 'postgres'
      ? `m:${stableId('manual-entry-postgres', label, host, String(port), user)}`
      : `m:${stableId('manual-entry', label, host, String(port), user)}`,
    kind,
    label,
    host,
    port,
    user,
    password: String(value.password ?? ''),
    database,
  }
}

/** 一个手动环境内的实例 id；MySQL 沿用旧公式保证兼容。 */
export function manualInstanceId(env, host, port, user, driver = 'mysql') {
  if (/^postgres/i.test(String(driver ?? ''))) return `i:${stableId('manual-postgres', env, host, String(port), user)}`
  return `i:${stableId('manual', env, host, String(port), user)}`
}

/** Manual entries, one small JSON file per workspace. */
export class ManualStore {
  /**
   * @param directory the `manual/` storage directory
   * @param options `{ shared: true }` keeps one list for the whole machine instead
   *   of one per workspace; the tree is shared, so its manual entries are too
   */
  constructor(directory, options = {}) {
    this.directory = directory
    this.shared = options.shared === true
    if (this.directory !== '') {
      mkdirSync(this.directory, { recursive: true, mode: 0o700 })
      if (this.shared) this.migrateLegacy()
    }
  }

  /** The document these entries live in. */
  fileFor(root) {
    if (this.shared) return join(this.directory, SHARED_FILE)
    return manualFile(this.directory, root)
  }

  /** Fold the per-workspace files into the shared one, once. */
  migrateLegacy() {
    const shared = this.fileFor('')
    if (existsSync(shared)) return
    let names = []
    try {
      names = readdirSync(this.directory).filter((name) => name.endsWith('.manual.json'))
    } catch (error) {
      void error
      return
    }
    if (names.length === 0) return
    const entries = []
    for (const name of names) {
      try {
        const document = JSON.parse(readFileSync(join(this.directory, name), 'utf8'))
        for (const raw of Array.isArray(document?.entries) ? document.entries : []) {
          const entry = normalizeManualEntry(raw)
          if (entry === undefined) continue
          if (entries.some((existing) => existing.id === entry.id)) continue
          entries.push(entry)
        }
      } catch (error) {
        void error
      }
    }
    this.save('', entries)
    // The legacy files stay as a readable backup, but stop being sources: a deleted
    // connection must not come back from a file nothing updates any more.
    for (const name of names) {
      try {
        renameSync(join(this.directory, name), join(this.directory, `${name}.migrated`))
      } catch (error) {
        void error
      }
    }
  }

  /** Read the entries; a missing or unreadable file means "none added yet". */
  load(root) {
    if (this.directory === '') return { entries: [] }
    if (!this.shared && (typeof root !== 'string' || root === '' || !isAbsolute(root))) return { entries: [] }
    try {
      const parsed = JSON.parse(readFileSync(this.fileFor(root), 'utf8'))
      if (parsed?.version !== MANUAL_VERSION) return { entries: [] }
      const entries = []
      for (const raw of Array.isArray(parsed.entries) ? parsed.entries : []) {
        const entry = normalizeManualEntry(raw)
        // A hand-edited file can contain the same id twice; the first one wins.
        if (entry === undefined || entries.some((existing) => existing.id === entry.id)) continue
        entries.push(entry)
      }
      return { entries: entries.slice(0, MAX_ENTRIES) }
    } catch (error) {
      void error
      return { entries: [] }
    }
  }

  /** Replace one workspace's entries atomically, 0600. */
  save(root, entries) {
    if (this.directory === '') {
      const error = new Error('manual connections are unavailable in this build')
      error.code = 'manual-unavailable'
      throw error
    }
    if (!this.shared && (typeof root !== 'string' || root === '' || !isAbsolute(root))) {
      const error = new Error('workspace root must be an absolute path')
      error.code = 'invalid-root'
      throw error
    }
    const document = JSON.stringify({
      version: MANUAL_VERSION,
      ...(this.shared ? {} : { root }),
      savedAt: Date.now(),
      entries: entries.slice(0, MAX_ENTRIES),
    })
    const file = this.fileFor(root)
    const temporary = `${file}.${process.pid}.tmp`
    writeFileSync(temporary, document, { mode: 0o600 })
    renameSync(temporary, file)
    return { saved: true, entries: entries.length }
  }

  /** Add or replace one entry, keyed by its stable id. */
  upsert(root, entry) {
    const { entries } = this.load(root)
    const next = entries.some((existing) => existing.id === entry.id)
      ? entries.map((existing) => (existing.id === entry.id ? entry : existing))
      : [...entries, entry]
    this.save(root, next)
    return entry
  }

  /** Drop one entry; returns whether it existed. */
  remove(root, id) {
    const { entries } = this.load(root)
    const next = entries.filter((entry) => entry.id !== id)
    if (next.length === entries.length) return false
    this.save(root, next)
    return true
  }
}

/**
 * Turn stored entries into the environment shape the panel already renders.
 *
 * Entries sharing a label form one environment, so "本地" can hold both MySQL 5.7
 * and 8.0 without inventing two entries a user has to tell apart.
 *
 * @returns `{ environments, targets }`; only `targets` carries passwords
 */
export function manualEnvironments(entries) {
  const groups = new Map()
  const targets = new Map()
  for (const entry of Array.isArray(entries) ? entries : []) {
    // Yearning entries are not direct targets; they become an environment of their
    // own through the Yearning client, with ids prefixed `y:`.
    if (entry.kind === 'yearning') continue
    const driver = /^postgres/i.test(String(entry.kind ?? '')) ? 'postgres' : 'mysql'
    const env = `manual:${stableId('manual-env', entry.label)}`
    const instanceId = manualInstanceId(env, entry.host, entry.port, entry.user, driver)
    const databaseId = `d:${stableId('manual', instanceId, entry.database)}`
    let group = groups.get(env)
    if (group === undefined) {
      group = { env, label: entry.label, driver, instances: [], targets: [], databaseCount: 0 }
      groups.set(env, group)
    } else if (group.driver !== driver) {
      group.driver = 'mixed'
    }
    let instance = group.instances.find((candidate) => candidate.id === instanceId)
    if (instance === undefined) {
      instance = {
        id: instanceId,
        host: entry.host,
        port: entry.port,
        driver,
        label: `${entry.host}:${entry.port}`,
        // The user typed this host, so it is the name to show in the tree — unlike
        // a discovered instance, there is no configuration alias hiding behind it.
        aliases: [entry.host],
        user: entry.user,
        manual: true,
        entryId: entry.id,
        databases: [],
      }
      group.instances.push(instance)
      group.targets.push([instanceId, {
        id: instanceId,
        env,
        host: entry.host,
        port: entry.port,
        user: entry.user,
        password: entry.password,
        database: undefined,
        driver,
        manual: true,
      }])
    }
    if (entry.database !== '' && !instance.databases.some((database) => database.name === entry.database)) {
      instance.databases.push({
        id: databaseId,
        name: entry.database,
        user: entry.user,
        alias: entry.label,
        driver,
        configured: true,
        manual: true,
      })
      group.targets.push([databaseId, {
        id: databaseId,
        env,
        host: entry.host,
        port: entry.port,
        user: entry.user,
        password: entry.password,
        database: entry.database,
        driver,
        manual: true,
      }])
    }
  }

  const environments = []
  for (const group of groups.values()) {
    const databaseCount = group.instances.reduce((total, instance) => total + instance.databases.length, 0)
    for (const [id, target] of group.targets) targets.set(id, target)
    environments.push({
      env: group.env,
      label: group.label,
      driver: group.driver,
      manual: true,
      cacheServerMatch: false,
      variableFiles: [],
      sources: [],
      databaseCount,
      instances: group.instances,
    })
  }
  return { environments, targets }
}
