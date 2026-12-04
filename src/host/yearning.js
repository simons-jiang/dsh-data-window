/**
 * Yearning as a second query channel.
 *
 * Some databases are reachable only through the company's Yearning instance: the
 * network allows that one host, the credentials live there, and every statement is
 * meant to leave a trace in Yearning's own audit log. This module talks to it as a
 * client, and nothing more:
 *
 *  - **The browser never learns the password.** It is kept in a 0600 file beside
 *    the discovery cache and, like every other credential in this plugin, only the
 *    Host reads it; the client sees a `configured` flag and the account name.
 *  - **Read-only, twice.** A statement must pass the same `assertReadOnly` whitelist
 *    the direct channel uses before it is sent, and Yearning's own permission model
 *    decides on top of that what the account may query at all.
 *  - **A query order is part of the workflow, not an obstacle.** Yearning refuses to
 *    answer until the user holds an approved query order for that datasource. With
 *    the audit switch off (the common setup) `POST /query/post` creates an approved
 *    order immediately and answers with an empty body; with it on, the order waits
 *    for a human and the panel says so instead of pretending the table is empty.
 *
 * The wire format is Yearning 3.x's own: REST under `/api/v2` with a JWT, and the
 * statement itself over a WebSocket (`/api/v2/query/results`) whose payload is
 * msgpack and whose token travels as the subprotocol. That is not a documented
 * public API — it is what the web UI uses — so every call is defensive: unknown
 * shapes become `YearningError`s with a code the panel can translate.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { dirname, join } from 'node:path'
import WebSocket from 'ws'
import { decode, encode } from '@msgpack/msgpack'
import { assertReadOnly, withRowLimit } from './mysql.js'

/** The 0600 document holding the connection; one per machine, like the tree. */
const CONFIG_FILE = 'yearning.json'

/** Login flavours Yearning itself offers. */
const LOGIN_TYPES = new Set(['general', 'ldap'])

/** Long enough for a slow NAT, short enough that a dead instance is reported, not hung. */
const REST_TIMEOUT_MS = 20000
const QUERY_TIMEOUT_MS = 60000

/** Yearning's JWT lives 8 hours; refresh a little early so a query never rides the edge. */
const TOKEN_TTL_MS = 7.5 * 3600 * 1000

/** One failure with a code the panel translates and an HTTP status the route can use. */
export class YearningError extends Error {
  constructor(code, message, status = 502) {
    super(message)
    this.code = code
    this.status = status
  }
}

/** Trim a base URL to `scheme://host[:port]`, dropping any path or trailing slash. */
export function normalizeYearningUrl(value) {
  const raw = String(value ?? '').trim()
  if (raw === '') return ''
  let parsed
  try {
    parsed = new URL(raw)
  } catch (error) {
    void error
    return ''
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return ''
  return `${parsed.protocol}//${parsed.host}`
}

/** Coerce one submitted configuration; undefined when a required field is unusable. */
export function normalizeYearningConfig(value) {
  if (value === null || typeof value !== 'object') return undefined
  const baseUrl = normalizeYearningUrl(value.baseUrl)
  const username = String(value.username ?? '').trim()
  if (baseUrl === '' || username === '') return undefined
  if (username.includes('\u0000') || username.length > 120) return undefined
  const loginType = LOGIN_TYPES.has(String(value.loginType ?? '')) ? String(value.loginType) : 'general'
  return {
    baseUrl,
    username,
    password: String(value.password ?? ''),
    loginType,
  }
}

/**
 * Where the Yearning connection lives.
 *
 * Kept in its own file rather than the plugin config so the password never travels
 * through the settings document the browser writes: `save` is called with a
 * password that came from the settings field, and the mode is 0600 before a byte
 * is written.
 */
export class YearningStore {
  constructor(directory) {
    this.directory = typeof directory === 'string' ? directory : ''
  }

  file() {
    return this.directory === '' ? '' : join(this.directory, CONFIG_FILE)
  }

  /** The saved connection, or null when nothing usable is stored. */
  read() {
    const file = this.file()
    if (file === '' || !existsSync(file)) return null
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8'))
      return normalizeYearningConfig(parsed) ?? null
    } catch (error) {
      void error
      return null
    }
  }

  /** Replace the saved connection; the password is required to be non-empty. */
  write(value) {
    const config = normalizeYearningConfig(value)
    if (config === undefined) throw new YearningError('yearning-invalid-config', 'Yearning address and account are required', 400)
    if (config.password === '') throw new YearningError('yearning-invalid-config', 'the Yearning password is required', 400)
    const file = this.file()
    if (file === '') throw new YearningError('yearning-no-store', 'the Host has no storage directory', 500)
    mkdirSync(dirname(file), { recursive: true })
    const temporary = `${file}.${process.pid}.tmp`
    writeFileSync(temporary, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 })
    chmodSync(temporary, 0o600)
    renameSync(temporary, file)
    return this.status()
  }

  /** Forget the connection (the tree keeps nothing else of it). */
  clear() {
    const file = this.file()
    if (file !== '' && existsSync(file)) rmSync(file, { force: true })
    return this.status()
  }

  /** What the Client is allowed to know: no password, ever. */
  status() {
    const config = this.read()
    if (config === null) return { configured: false, baseUrl: '', username: '', loginType: 'general' }
    return {
      configured: true,
      baseUrl: config.baseUrl,
      username: config.username,
      loginType: config.loginType,
    }
  }
}

/** HTTP statuses that mean "the token is gone", not "the request was wrong". */
const RELOGIN_STATUSES = new Set([400, 401])

export class YearningClient {
  /**
   * @param options `{ provider, store }`; `provider()` returns the connection
   *   (`{ baseUrl, username, password, loginType }`) or null. The credentials live
   *   with the manual connection the user added, so this client no longer owns a
   *   file of its own.
   */
  constructor(options = {}) {
    this.store = options.store ?? new YearningStore('')
    this.provider = typeof options.provider === 'function' ? options.provider : () => this.store.read()
    this.restTimeoutMs = Number(options.restTimeoutMs ?? REST_TIMEOUT_MS)
    this.queryTimeoutMs = Number(options.queryTimeoutMs ?? QUERY_TIMEOUT_MS)
    this.token = ''
    this.tokenAt = 0
    this.apiVersion = undefined
    this.sourcesCache = undefined
    /**
     * What this process already did about each datasource's query application.
     *
     * `submitted` means an application was created and is not approved yet, so a
     * second one must not be created (Yearning would happily accept it and the audit
     * log would fill with duplicates). `approved` means the datasource was usable at
     * the moment we last asked. Kept in memory only — quitting DSH drops it, and
     * re-saving the connection rebuilds the client — and bounded by `orderTtlMs`, so
     * an application that has run out stops blocking the next submission.
     */
    this.orders = new Map()
    this.orderTtlMs = Math.max(60 * 1000, Number(options.orderTtlMs ?? 30 * 60 * 1000))
  }

  /** The query application the user configured for this connection (never guessed). */
  orderSpec() {
    const raw = this.provider()
    const order = raw?.order
    const empty = { text: '', assigned: '', idc: '', source: '', sourceId: '', dataBase: '', export: false }
    if (order === undefined || order === null || typeof order !== 'object') return empty
    const text = (key) => (typeof order[key] === 'string' ? order[key].trim() : '')
    return {
      text: text('text'),
      assigned: text('assigned'),
      idc: text('idc'),
      source: text('source'),
      sourceId: text('sourceId'),
      dataBase: text('dataBase'),
      export: order.export === true,
    }
  }

  config() {
    const raw = this.provider()
    const config = normalizeYearningConfig(raw)
    if (config === undefined || config === null) {
      throw new YearningError('yearning-not-configured', 'Yearning connection is not configured', 409)
    }
    return config
  }

  async login() {
    const config = this.config()
    const path = config.loginType === 'ldap' ? '/ldap' : '/login'
    const payload = await this.fetchJson('POST', config.baseUrl + path, {
      username: config.username,
      password: config.password,
      is_ldap: config.loginType === 'ldap',
      is_oidc: false,
    }, { auth: false })
    // `fetchJson` already unwrapped the envelope, so this is the payload itself.
    const token = payload?.token
    if (typeof token !== 'string' || token === '') throw new YearningError('yearning-login-failed', 'Yearning did not return a token', 502)
    this.token = token
    this.tokenAt = Date.now()
    return config
  }

  /** One JSON call; returns the envelope's payload and turns any business error into a YearningError. */
  async fetchJson(method, url, body, options = {}) {
    const headers = { 'content-type': 'application/json' }
    if (options.auth !== false) headers.authorization = `Bearer ${await this.ensureToken()}`
    // `fetch` refuses a body on GET, and Yearning's `/fetch/*` endpoints take exactly
    // that shape (the web UI's own client sends GET with a JSON body), so the request
    // goes through node:http(s), which allows it.
    let response
    try {
      response = await this.rawRequest(method, url, headers, body)
    } catch (error) {
      throw new YearningError('yearning-unreachable', `cannot reach Yearning: ${error?.message ?? String(error)}`, 502)
    }
    const text = response.text
    // An empty body is a real answer from Yearning: `POST /query/post` writes the
    // order and returns nothing at all when the audit switch is off, and reading
    // that as "code 0" would report a failure that did not happen.
    if (text.trim() === '') {
      if (response.status >= 200 && response.status < 300) return null
      throw new YearningError('yearning-http-failed', `Yearning answered HTTP ${response.status}`, 502)
    }
    let document
    try {
      document = JSON.parse(text)
    } catch (error) {
      void error
      throw new YearningError('yearning-bad-response', `Yearning answered with non-JSON (HTTP ${response.status})`, 502)
    }
    if (response.status === 400 && /jwt/i.test(text) && options.auth !== false) {
      this.token = ''
      throw new YearningError('yearning-token-expired', 'Yearning rejected the session', 401)
    }
    if (response.status < 200 || response.status >= 300) {
      throw new YearningError('yearning-http-failed', `Yearning answered HTTP ${response.status}`, 502)
    }
    const code = Number(document?.code ?? 0)
    if (code !== 1200) {
      const text = String(document?.text ?? '').trim() || `Yearning error ${code}`
      // Name the endpoint: Yearning's business messages say what went wrong but not
      // where, and "环境没有添加流程" could come from any of several calls.
      const message = `${text}（${method} ${new URL(url).pathname}）`
      const name = /密码|password/i.test(text) ? 'yearning-login-failed' : 'yearning-api-failed'
      throw new YearningError(name, message, name === 'yearning-login-failed' ? 401 : 502)
    }
    return document?.payload
  }

  /**
   * One raw HTTP request that tolerates a GET body.
   *
   * Kept separate from `fetchJson` because it is the only place that has to care
   * about the transport: everything above it thinks in envelopes.
   */
  rawRequest(method, url, headers, body) {
    return new Promise((resolve, reject) => {
      let parsed
      try {
        parsed = new URL(url)
      } catch (error) {
        reject(error)
        return
      }
      const payload = body === undefined ? '' : JSON.stringify(body)
      const requestHeaders = { ...headers }
      if (payload !== '') requestHeaders['content-length'] = String(Buffer.byteLength(payload))
      const send = parsed.protocol === 'https:' ? httpsRequest : httpRequest
      const request = send(parsed, { method, headers: requestHeaders }, (response) => {
        const chunks = []
        response.on('data', (chunk) => chunks.push(chunk))
        response.on('end', () => {
          resolve({ status: Number(response.statusCode ?? 0), text: Buffer.concat(chunks).toString('utf8') })
        })
      })
      request.setTimeout(this.restTimeoutMs, () => {
        request.destroy(new Error('timeout'))
      })
      request.on('error', reject)
      if (payload !== '') request.write(payload)
      request.end()
    })
  }

  async ensureToken() {
    if (this.token !== '' && Date.now() - this.tokenAt < TOKEN_TTL_MS) return this.token
    await this.login()
    return this.token
  }

  /** Authenticated REST call that logs in again when the session died underneath us. */
  async call(method, path, body) {
    const config = this.config()
    try {
      return await this.fetchJson(method, `${config.baseUrl}/api/v2${path}`, body)
    } catch (error) {
      if (!(error instanceof YearningError) || !RELOGIN_STATUSES.has(error.status)) throw error
      this.token = ''
      return this.fetchJson(method, `${config.baseUrl}/api/v2${path}`, body)
    }
  }

  /**
   * Datasources this account may query.
   *
   * Yearning 2.x answers `tp=query` with a permission error when the account has no
   * query flow configured ("环境没有添加流程！无法提交工单"), while `tp=all` still lists
   * the sources. The fallback keeps such an instance usable instead of failing the
   * whole connection; the datasources that cannot be queried will simply error when
   * a statement is run against them.
   */
  /** Send one GET with the parameters in the query string (Yearning 2.x's shape). */
  async get(params, path, query = {}) {
    const search = new URLSearchParams(Object.entries(query).filter(([, value]) => value !== undefined && value !== null)).toString()
    return this.call('GET', search === '' ? path : `${path}?${search}`, params)
  }

  /**
   * Which API generation this instance speaks.
   *
   * Decided by the shape of the datasource list, not by which endpoint exists:
   * 3.x also answers `/fetch/idc`, so the mere presence of that route says nothing.
   * 3.x returns a flat array of `{source, source_id}`; 2.x returns
   * `{assigned, source: [names]}` per `idc`. `sources()` probes both and records the
   * answer here, and every other call follows it.
   */
  async version() {
    if (this.apiVersion === undefined) await this.sources()
    return this.apiVersion ?? 'v3'
  }

  async sources() {
    if (this.sourcesCache !== undefined) return this.sourcesCache
    // 3.x first: a flat array carrying `source_id`.
    const normalizeV3 = (payload) => (Array.isArray(payload) ? payload : [])
      .map((item) => ({ source: String(item?.source ?? ''), sourceId: String(item?.source_id ?? '') }))
      .filter((item) => item.sourceId !== '')
    try {
      const flat = normalizeV3(await this.call('GET', '/fetch/source', { tp: 'query' }))
      if (flat.length > 0) {
        this.apiVersion = 'v3'
        this.sourcesCache = flat
        return flat
      }
    } catch (error) {
      void error
    }
    // 2.x: environments (`idc`) each list their own sources by name.
    const idcs = await this.call('GET', '/fetch/idc').catch(() => null)
    if (Array.isArray(idcs)) {
      const out = []
      for (const idc of idcs) {
        const name = String(idc ?? '')
        if (name === '') continue
        try {
          // `tp=query` is what the 2.x UI asks for when picking a source to query.
          const payload = await this.get(undefined, '/fetch/source', { idc: name, tp: 'query' })
          // 同一个响应里还有流程配置的审核人，申请时就是从这里选的
          const assigned = (Array.isArray(payload?.assigned) ? payload.assigned : []).map((who) => String(who ?? '')).filter((who) => who !== '')
          for (const source of Array.isArray(payload?.source) ? payload.source : []) {
            out.push({ source: String(source), sourceId: `${name}::${source}`, idc: name, assigned })
          }
        } catch (error) {
          void error
        }
      }
      if (out.length > 0) {
        this.apiVersion = 'v2'
        this.sourcesCache = out
        return out
      }
    }
    this.apiVersion = 'v3'
    this.sourcesCache = []
    return []
  }

  /** The environments 2.x groups its datasources by (`idc`); 3.x has none. */
  async idcs() {
    if (await this.version() !== 'v2') return []
    const list = await this.call('GET', '/fetch/idc')
    return (Array.isArray(list) ? list : []).map((name) => String(name ?? '')).filter((name) => name !== '')
  }

  /** Split a v2 `idc::source` id back into its two halves. */
  static splitSourceId(sourceId) {
    const text = String(sourceId ?? '')
    const index = text.indexOf('::')
    if (index <= 0) return null
    return { idc: text.slice(0, index), source: text.slice(index + 2) }
  }

  /** Databases of one datasource. */
  async databases(sourceId) {
    if (await this.version() === 'v2') {
      const pair = YearningClient.splitSourceId(sourceId)
      if (pair === null) return []
      const payload = await this.get(undefined, '/fetch/base', { source: pair.source })
      return (Array.isArray(payload?.results) ? payload.results : []).map((name) => String(name)).filter((name) => name !== '')
    }
    const payload = await this.call('GET', '/fetch/base', { source_id: sourceId })
    return (Array.isArray(payload) ? payload : []).map((item) => String(typeof item === 'string' ? item : item?.name ?? '')).filter((name) => name !== '')
  }

  /** Tables of one database. */
  async tables(sourceId, database) {
    if (await this.version() === 'v2') {
      const pair = YearningClient.splitSourceId(sourceId)
      if (pair === null) return []
      const payload = await this.get(undefined, '/fetch/table', { source: pair.source, data_base: database })
      return (Array.isArray(payload?.table) ? payload.table : []).map((name) => String(name)).filter((name) => name !== '')
    }
    const payload = await this.call('GET', '/fetch/table', { source_id: sourceId, data_base: database })
    return (Array.isArray(payload) ? payload : []).map((item) => String(typeof item === 'string' ? item : item?.name ?? '')).filter((name) => name !== '')
  }

  /** Columns and indexes of one table, in display order. */
  async fields(sourceId, database, table) {
    const payload = await this.version() === 'v2'
      ? await this.get(undefined, '/fetch/fields', {
        source: YearningClient.splitSourceId(sourceId)?.source ?? '',
        data_base: database,
        table,
      })
      : await this.call('GET', '/fetch/fields', { source_id: sourceId, data_base: database, table })
    const rows = Array.isArray(payload?.rows) ? payload.rows : []
    return rows.map((row) => ({
      name: String(row?.field ?? ''),
      type: String(row?.type ?? ''),
      key: String(row?.key ?? ''),
      nullable: String(row?.null ?? '').toUpperCase() === 'YES',
      defaultValue: row?.default ?? null,
      comment: String(row?.comment ?? ''),
      extra: String(row?.extra ?? ''),
    }))
  }

  /**
   * Make sure a query order exists for this datasource.
   *
   * With the audit switch off Yearning answers `{status:false}` and creates an
   * approved order on demand — the POST then returns an empty body, which is
   * success, not a failure. With it on the order waits for a human, and the panel
   * is told that instead of showing an empty grid.
   */
  /** What is known about one datasource's application; drops the key once stale. */
  orderState(sourceId) {
    const entry = this.orders.get(sourceId)
    if (entry === undefined) return undefined
    if (Date.now() - entry.at < this.orderTtlMs) return entry.state
    // The application ran out: forget it, so the next blocked query may submit again.
    this.orders.delete(sourceId)
    return undefined
  }

  rememberOrder(sourceId, state) {
    this.orders.set(sourceId, { at: Date.now(), state })
  }

  async ensureQueryOrder(sourceId) {
    const known = this.orderState(sourceId)
    if (known === 'approved') return { status: 'ready' }
    let audit = false
    try {
      const payload = await this.call('GET', '/fetch/is_query')
      audit = payload?.status === true
    } catch (error) {
      void error
    }
    const submit = async (state) => {
      const spec = this.orderSpec()
      await this.call('POST', '/query/post', {
        source_id: spec.sourceId === '' ? sourceId : spec.sourceId,
        export: spec.export ? 1 : 0,
        text: spec.text,
        ...(spec.assigned === '' ? {} : { assigned: spec.assigned }),
      })
      this.rememberOrder(sourceId, state)
    }
    if (audit !== true) {
      // Audit off: Yearning builds an approved order on demand, so one submission
      // per window is enough and the query may proceed right away.
      if (known !== 'submitted') await submit('approved')
      return { status: 'ready' }
    }
    const approved = await this.call('GET', '/fetch/query_status').catch(() => false)
    // `true` means "no approved order yet" in Yearning's own reading of the field.
    if (approved !== true) {
      this.rememberOrder(sourceId, 'approved')
      return { status: 'ready' }
    }
    if (known === 'submitted') {
      // Already waiting for a human: submitting again would only add a ticket.
      throw new YearningError('yearning-query-pending', 'This datasource already has a query application waiting for approval', 403)
    }
    await submit('submitted')
    throw new YearningError('yearning-query-audit', 'A query application was submitted; it can be read once Yearning approves it', 403)
  }

  /** Run one statement over Yearning's WebSocket and return the gateway's row shape. */
  async query(input = {}) {
    const sourceId = String(input.sourceId ?? '').trim()
    if (sourceId === '') throw new YearningError('yearning-invalid-request', 'a datasource is required', 400)
    const sql = String(input.sql ?? '')
    const schema = String(input.schema ?? '').trim()
    if (schema === '') throw new YearningError('yearning-invalid-request', 'a database is required', 400)
    // Same whitelist as the direct channel: the plugin's contract does not loosen
    // because the statement takes a longer route.
    const statement = assertReadOnly(sql)
    const limit = Math.min(5000, Math.max(1, Number(input.limit ?? 200)))
    const prepared = withRowLimit(statement, limit + 1)
    if (await this.version() === 'v2') {
      return this.queryV2({ sourceId, schema, statement: prepared, limit })
    }
    await this.ensureQueryOrder(sourceId)
    const frames = await this.sendOverWebSocket(sourceId, schema, prepared)
    const failure = frames.map((frame) => String(frame?.error ?? '')).find((message) => message !== '')
    if (failure !== undefined) throw new YearningError('yearning-query-failed', failure, 502)
    const finished = frames.find((frame) => Array.isArray(frame?.results))
    const first = Array.isArray(finished?.results) ? finished.results[0] : undefined
    const columns = (Array.isArray(first?.field) ? first.field : []).map((column) => ({
      name: String(column?.title ?? column?.dataIndex ?? ''),
      type: '',
      flags: 0,
      charset: 0,
      declaredType: '',
    }))
    const data = Array.isArray(first?.data) ? first.data : []
    const truncated = data.length > limit
    const rows = (truncated ? data.slice(0, limit) : data).map((row) => columns.map((column) => row?.[column.name] ?? null))
    const elapsedMs = frames.reduce((total, frame) => total + (Number(frame?.query_time ?? 0) || 0), 0)
    return {
      kind: 'rows',
      sql: prepared,
      elapsedMs,
      columns,
      rows,
      rowCount: rows.length,
      truncated,
      channel: 'yearning',
      // Yearning reports whether this account may export; the panel only uses it as a hint.
      exportAllowed: frames.some((frame) => frame?.export === true),
    }
  }

  /**
   * A 2.x query: one POST, no socket.
   *
   * The instance answers `{payload: {data, title, total, time, status}}`; an empty
   * `data` with `status: true` means "no valid query order", which in 2.x is
   * resolved by submitting a query application (the account's flow auto-approves
   * it). One submission is attempted per session and per source, then the same
   * request is replayed; if it still has no rows the panel is told what to do
   * instead of being shown an empty result.
   */
  async queryV2({ sourceId, schema, statement, limit }) {
    const pair = YearningClient.splitSourceId(sourceId)
    if (pair === null) throw new YearningError('yearning-invalid-request', 'a datasource is required', 400)
    const runOnce = () => this.call('POST', '/query/results', {
      sql: statement,
      data_base: schema,
      source: pair.source,
    })
    const blocked = (value) => (value?.data === null || value?.data === undefined) && value?.status === true
    let payload = await runOnce()
    if (blocked(payload)) {
      const known = this.orderState(pair.source)
      if (known === 'submitted') {
        throw new YearningError('yearning-query-pending', 'This datasource already has a query application waiting for approval', 403)
      }
      // `approved` and blocked again means the application expired: drop the key and
      // submit a fresh one in this same run instead of making the user retry.
      if (known === 'approved') this.orders.delete(pair.source)
      await this.submitQueryOrderV2(pair, schema)
      payload = await runOnce()
      if (!blocked(payload)) this.rememberOrder(pair.source, 'approved')
    }
    if (payload?.data === null || payload?.data === undefined) {
      throw new YearningError('yearning-query-audit', 'Yearning needs an approved query application for this database first', 403)
    }
    // The datasource answered with rows, so its application is valid right now: refresh
    // the key so its window tracks the last successful use, not the submission.
    this.rememberOrder(pair.source, 'approved')
    const titles = Array.isArray(payload?.title) ? payload.title : []
    const columns = titles.map((column) => ({
      name: String(column?.title ?? column?.key ?? ''),
      type: '',
      flags: 0,
      charset: 0,
      declaredType: '',
    }))
    const data = Array.isArray(payload.data) ? payload.data : []
    const truncated = data.length > limit
    const rows = (truncated ? data.slice(0, limit) : data).map((row) => columns.map((column) => row?.[column.name] ?? null))
    return {
      kind: 'rows',
      sql: statement,
      elapsedMs: Number(payload?.time ?? 0),
      columns,
      rows,
      rowCount: rows.length,
      truncated,
      channel: 'yearning',
    }
  }

  /** Submit one 2.x query application; the flow decides whether it needs a human. */
  async submitQueryOrderV2(pair, database) {
    if (this.orderState(pair.source) !== undefined) return
    const spec = this.orderSpec()
    // The application is filed for what the user configured; the queried database is
    // the fallback when they left the fields empty.
    await this.call('POST', '/query/refer', {
      idc: spec.idc === '' ? pair.idc : spec.idc,
      source: spec.source === '' ? pair.source : spec.source,
      data_base: spec.dataBase === '' ? database : spec.dataBase,
      text: spec.text,
      export: spec.export ? 1 : 0,
      ...(spec.assigned === '' ? {} : { assigned: spec.assigned }),
    })
    this.rememberOrder(pair.source, 'submitted')
  }

  /** One msgpack round trip; every frame until the server stops talking is collected. */
  sendOverWebSocket(sourceId, schema, sql) {
    const config = this.config()
    return new Promise((resolve, reject) => {
      const token = this.token
      if (token === '') {
        reject(new YearningError('yearning-token-expired', 'Yearning session is not established', 401))
        return
      }
      const base = config.baseUrl
      const url = `${base.replace(/^http/, 'ws')}/api/v2/query/results?source_id=${encodeURIComponent(sourceId)}`
      const frames = []
      let settled = false
      const socket = new WebSocket(url, [token], { origin: base, handshakeTimeout: this.restTimeoutMs })
      const finish = (error) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        try {
          socket.close()
        } catch (closeError) {
          void closeError
        }
        if (error === undefined) resolve(frames)
        else reject(error)
      }
      const timer = setTimeout(() => finish(new YearningError('yearning-timeout', 'Yearning did not answer in time', 504)), this.queryTimeoutMs)
      socket.on('open', () => {
        try {
          socket.send(encode({ type: 0, sql, schema }))
        } catch (error) {
          finish(new YearningError('yearning-query-failed', `could not encode the request: ${error?.message ?? String(error)}`))
        }
      })
      socket.on('message', (data) => {
        try {
          const frame = decode(Buffer.isBuffer(data) ? data : Buffer.from(data))
          if (frame === null || typeof frame !== 'object') return
          frames.push(frame)
          // Yearning answers with one terminal frame and then keeps the socket open
          // for the next statement on the same connection; a `results` array (even
          // an empty row set) or an `error` string is that frame.
          if (String(frame.error ?? '') !== '' || Array.isArray(frame.results)) finish()
        } catch (error) {
          finish(new YearningError('yearning-bad-response', `could not decode Yearning's answer: ${error?.message ?? String(error)}`))
        }
      })
      socket.on('unexpected-response', (request, response) => {
        let body = ''
        response.on('data', (chunk) => { body += chunk })
        response.on('end', () => {
          void request
          const code = /jwt/i.test(body) ? 'yearning-token-expired' : 'yearning-query-rejected'
          finish(new YearningError(code, `Yearning refused the query connection (HTTP ${response.statusCode})`, 502))
        })
      })
      socket.on('error', (error) => {
        finish(new YearningError('yearning-unreachable', `Yearning WebSocket failed: ${error?.message ?? String(error)}`, 502))
      })
      socket.on('close', () => {
        if (frames.length > 0) finish()
        else finish(new YearningError('yearning-no-answer', 'Yearning closed the connection without answering', 502))
      })
    })
  }

  /** Prove the saved connection end to end: login, then one metadata read. */
  async test() {
    await this.login()
    const sources = await this.sources()
    return { ok: true, sources: sources.length, account: this.config().username }
  }
}
