/**
 * 方言感知的只读 SQL 校验与结果值归一化。
 *
 * 这一层只处理字符串，不建立连接：白名单、单语句、写关键字与会话只读四层防线
 * 中，前三层在 MySQL 与 PostgreSQL 之间按方言分别判断；第四层由各引擎在连接池
 * 上落实。字符串、注释、引用标识符与 PostgreSQL 的美元引号都需要按方言切分，
 * 否则 `#`、`$$...$$` 或双引号标识符会骗过校验。
 */

/** 允许出现在只读工作台开头的语句动词。 */
const ALLOWED_VERBS = new Set(['select', 'show', 'desc', 'describe', 'explain', 'with', 'table'])

/** 拒绝超过该大小的 SQL，避免校验与传输消耗过多资源。 */
const MAX_SQL_BYTES = 512 * 1024

/** 调用方未指定时的默认行数上限。 */
const DEFAULT_LIMIT = 200

/** 单次返回的硬上限，避免一次误扫拖垮浏览器。 */
const MAX_LIMIT = 5000

/** 只允许聚合一次、结果只有一行的函数名（让总数改写保留派生表）。 */
const ONE_ROW_AGGREGATE = new Set([
  'count', 'sum', 'avg', 'min', 'max', 'group_concat', 'string_agg', 'array_agg',
  'json_agg', 'jsonb_agg', 'json_arrayagg', 'json_objectagg', 'json_object_agg', 'jsonb_object_agg',
  'bit_and', 'bit_or', 'bit_xor', 'every', 'bool_and', 'bool_or',
  'std', 'stddev', 'stddev_pop', 'stddev_samp', 'var_pop', 'var_samp', 'variance',
])

/** MySQL 语句体里出现即拒绝的写操作关键字（字符串与引用标识符不参与判断）。 */
const MYSQL_WRITE_WORDS = /\b(insert|update|delete|drop|alter|truncate|create|rename|grant|revoke|call|load|lock|unlock|handler|do)\b/

/** PostgreSQL 允许在 WITH / EXPLAIN 之后嵌入的数据修改动词与写入函数。 */
const POSTGRES_WRITE_WORDS = /\b(insert|update|delete|merge|into|nextval|setval|set_config|lo_import|lo_export|lo_create|lo_unlink|lo_put|lo_from_bytea|dblink|dblink_exec|dblink_connect|dblink_connect_u|dblink_send_query|dblink_open|dblink_fetch|dblink_close|dblink_disconnect|pg_advisory_lock|pg_advisory_xact_lock|pg_advisory_unlock|pg_advisory_unlock_all|pg_advisory_xact_lock_shared|pg_advisory_lock_shared)\b/

/** 行锁查询：只读查询也不应阻塞其他会话。 */
const MYSQL_LOCKING = /\bfor\s+update\b|\block\s+in\s+share\s+mode\b/
const POSTGRES_LOCKING = /\bfor\s+(update|share|no\s+key\s+update|key\s+share)\b/

export class ReadOnlyViolation extends Error {
  constructor(message) {
    super(message)
    this.code = 'read-only-violation'
  }
}

/** 把引擎名归一为 `mysql` 或 `postgres`；缺省按 MySQL 处理以兼容旧缓存。 */
export function normalizeDriver(driver) {
  return /^postgres/i.test(String(driver ?? '')) ? 'postgres' : 'mysql'
}

/**
 * 按方言扫描 SQL：返回带位置的单元。
 *
 * 注释与空白不进入结果；字符串、引用标识符、美元引号字符串各自成一个单元，
 * 因此里面的分号与写关键字不会被当成代码。双引号在 MySQL 里当字符串
 * （与驱动默认行为一致），在 PostgreSQL 里当引用标识符。
 */
function scanSql(text, driver) {
  const tokens = []
  const source = String(text ?? '')
  const push = (type, start, end) => tokens.push({ type, value: source.slice(start, end), start, end })
  let index = 0
  while (index < source.length) {
    const char = source[index]
    const next = source[index + 1]
    if (/\s/.test(char)) {
      index += 1
      continue
    }
    if (char === '-' && next === '-') {
      const start = index
      index += 2
      while (index < source.length && source[index] !== '\n') index += 1
      push('comment', start, index)
      continue
    }
    if (char === '#' && driver === 'mysql') {
      const start = index
      while (index < source.length && source[index] !== '\n') index += 1
      push('comment', start, index)
      continue
    }
    if (char === '/' && next === '*') {
      const start = index
      index += 2
      let depth = 1
      while (index < source.length && depth > 0) {
        // PostgreSQL 的块注释可以嵌套；MySQL 不嵌套，按第一个 `*/` 结束。
        if (driver === 'postgres' && source[index] === '/' && source[index + 1] === '*') {
          depth += 1
          index += 2
          continue
        }
        if (source[index] === '*' && source[index + 1] === '/') {
          depth -= 1
          index += 2
          continue
        }
        index += 1
      }
      push('comment', start, index)
      continue
    }
    if (driver === 'postgres' && char === '$') {
      const tag = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(source.slice(index))
      if (tag !== null) {
        const start = index
        const marker = tag[0]
        index += marker.length
        const closing = source.indexOf(marker, index)
        index = closing < 0 ? source.length : closing + marker.length
        push('string', start, index)
        continue
      }
    }
    if (char === "'") {
      const start = index
      index += 1
      while (index < source.length) {
        if (driver === 'mysql' && source[index] === '\\') {
          index += 2
          continue
        }
        if (source[index] === "'") {
          if (source[index + 1] === "'") {
            index += 2
            continue
          }
          index += 1
          break
        }
        index += 1
      }
      push('string', start, index)
      continue
    }
    if (driver === 'postgres' && (char === 'e' || char === 'E' || char === 'u' || char === 'U')
      && ((char === 'e' || char === 'E') ? next === "'" : (next === '&' && source[index + 2] === "'"))) {
      // PostgreSQL 的 E'...' 与 U&'...' 字符串允许反斜杠转义。
      const start = index
      index += char === 'E' || char === 'e' ? 1 : 2
      index += 1
      while (index < source.length) {
        if (source[index] === '\\') {
          index += 2
          continue
        }
        if (source[index] === "'") {
          if (source[index + 1] === "'") {
            index += 2
            continue
          }
          index += 1
          break
        }
        index += 1
      }
      push('string', start, index)
      continue
    }
    if (char === '"') {
      const start = index
      index += 1
      while (index < source.length) {
        if (source[index] === '"') {
          if (source[index + 1] === '"') {
            index += 2
            continue
          }
          index += 1
          break
        }
        if (driver === 'mysql' && source[index] === '\\') {
          index += 2
          continue
        }
        index += 1
      }
      push(driver === 'postgres' ? 'quoted' : 'string', start, index)
      continue
    }
    if (char === '`' && driver === 'mysql') {
      const start = index
      index += 1
      while (index < source.length) {
        if (source[index] === '`') {
          if (source[index + 1] === '`') {
            index += 2
            continue
          }
          index += 1
          break
        }
        index += 1
      }
      push('quoted', start, index)
      continue
    }
    if (/[A-Za-z_\u0080-\uFFFF]/.test(char)) {
      const start = index
      index += 1
      while (index < source.length && /[A-Za-z0-9_$\u0080-\uFFFF]/.test(source[index])) index += 1
      push('word', start, index)
      continue
    }
    if (/[0-9]/.test(char)) {
      const start = index
      while (index < source.length && /[0-9]/.test(source[index])) index += 1
      if (source[index] === '.' && /[0-9]/.test(source[index + 1] ?? '')) {
        index += 1
        while (index < source.length && /[0-9]/.test(source[index])) index += 1
      }
      if (/[eE]/.test(source[index] ?? '') && /[0-9]/.test(source[index + 1] ?? '')) {
        index += 2
        while (index < source.length && /[0-9]/.test(source[index])) index += 1
      }
      push('number', start, index)
      continue
    }
    const two = source.slice(index, index + 2)
    if (['::', '<=', '>=', '<>', '!=', '||', '&&', ':='].includes(two)) {
      index += 2
      push('punct', index - 2, index)
      continue
    }
    index += 1
    push('punct', index - 1, index)
  }
  return tokens
}

/** 去掉注释并保留其余原文；用于得到实际发给驱动的单条语句。 */
function withoutComments(text, driver) {
  const source = String(text ?? '')
  let result = ''
  let cursor = 0
  for (const token of scanSql(source, driver)) {
    if (token.type !== 'comment') continue
    result += source.slice(cursor, token.start)
    result += ' '
    cursor = token.end
  }
  result += source.slice(cursor)
  return result.trim()
}

/** 去掉注释后的 SQL 文本，供外部日志与调试使用。 */
export function significantSql(sql, driver = 'mysql') {
  return withoutComments(sql, normalizeDriver(driver))
}

/** 按方言把一次请求拆成语句，引号、注释、美元引号内的分号不算分隔符。 */
export function splitStatements(sql, driver = 'mysql') {
  const normalized = normalizeDriver(driver)
  const source = String(sql ?? '')
  const statements = []
  let cursor = 0
  for (const token of scanSql(source, normalized)) {
    if (token.type !== 'punct' || token.value !== ';') continue
    const clean = withoutComments(source.slice(cursor, token.start), normalized)
    if (clean !== '') statements.push(clean)
    cursor = token.end
  }
  const tail = withoutComments(source.slice(cursor), normalized)
  if (tail !== '') statements.push(tail)
  return statements
}

/** 把代码单元拼成只包含关键字与符号的骨架；字符串与引用标识符被占位符代替。 */
function codeSkeleton(tokens) {
  return tokens
    .map((token) => {
      if (token.type === 'word') return token.value.toLowerCase()
      if (token.type === 'string') return ' str '
      if (token.type === 'quoted') return ' ident '
      return token.value
    })
    .join(' ')
}

/**
 * 校验一条语句是否只读，返回去掉注释后的单条语句。
 *
 * MySQL 保持原有的白名单与写关键字约束；PostgreSQL 额外拒绝 EXPLAIN ANALYZE、
 * SELECT INTO 与序列/大对象写入函数，并识别 `#` 运算符与美元引号。
 */
export function assertReadOnly(sql, driver = 'mysql') {
  const normalized = normalizeDriver(driver)
  const text = String(sql ?? '')
  if (text.length > MAX_SQL_BYTES) throw new ReadOnlyViolation('sql-too-large')
  const statements = splitStatements(text, normalized)
  if (statements.length === 0) throw new ReadOnlyViolation('empty-sql')
  if (statements.length > 1) throw new ReadOnlyViolation('multiple-statements')
  const statement = statements[0]
  const tokens = scanSql(statement, normalized).filter((token) => token.type !== 'comment')
  const first = tokens[0]
  if (first === undefined || first.type !== 'word') throw new ReadOnlyViolation('unrecognized-sql')
  const verb = first.value.toLowerCase()
  if (!ALLOWED_VERBS.has(verb)) throw new ReadOnlyViolation(`forbidden-verb:${verb}`)
  const body = codeSkeleton(tokens)
  if (/\binto\s+(out|dump)file\b/.test(body)) throw new ReadOnlyViolation('write-file')
  if (normalized === 'mysql' && (verb === 'show' || verb === 'desc' || verb === 'describe' || verb === 'explain')) {
    return statement
  }
  if (normalized === 'postgres' && (verb === 'show' || verb === 'desc' || verb === 'describe')) {
    return statement
  }
  if (verb === 'explain' && normalized === 'postgres' && /\banaly[sz]e\b/.test(body)) {
    throw new ReadOnlyViolation('explain-analyze')
  }
  if (normalized === 'postgres') {
    if (POSTGRES_LOCKING.test(body)) throw new ReadOnlyViolation('locking-select')
    if (POSTGRES_WRITE_WORDS.test(body)) throw new ReadOnlyViolation('write-keyword')
    return statement
  }
  if (MYSQL_LOCKING.test(body)) throw new ReadOnlyViolation('locking-select')
  if (MYSQL_WRITE_WORDS.test(body)) throw new ReadOnlyViolation('write-keyword')
  return statement
}

/** 括号深度为零的代码单元，供 LIMIT / FETCH / OFFSET 尾部改写使用。 */
function topLevelTokens(statement, driver) {
  const tokens = scanSql(String(statement ?? ''), driver).filter((token) => token.type !== 'comment')
  const top = []
  let depth = 0
  for (const token of tokens) {
    if (token.type === 'punct' && token.value === '(') {
      depth += 1
      continue
    }
    if (token.type === 'punct' && token.value === ')') {
      depth = Math.max(0, depth - 1)
      continue
    }
    if (depth === 0) top.push(token)
  }
  return top
}

/** 从某个顶层位置开始的尾部子句是否只由行数限制/偏移组成。 */
function matchesRowTail(tokens, index, driver) {
  const words = tokens.slice(index).map((token) => token.value.toLowerCase())
  const text = words.join(' ')
  if (driver === 'mysql') {
    return /^(limit\s+\d+(\s*(,\s*\d+|offset\s+\d+))?)$/.test(text)
  }
  return /^(limit\s+(\d+|all)(\s+offset\s+\d+)?|limit\s+\d+\s+offset\s+\d+|offset\s+\d+(\s+(row|rows))?(\s+limit\s+\d+)?|offset\s+\d+(\s+(row|rows))?\s+fetch\s+(first|next)\s+(\d+\s+)?(row|rows)\s+only|fetch\s+(first|next)\s+(\d+\s+)?(row|rows)\s+only(\s+offset\s+\d+(\s+(row|rows))?)?)$/.test(text)
}

/** 返回顶层尾部 LIMIT/FETCH/OFFSET 子句的起始位置；没有则返回 -1。 */
function rowTailStart(statement, driver) {
  const normalized = normalizeDriver(driver)
  const tokens = topLevelTokens(statement, normalized)
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]
    if (token.type !== 'word') continue
    const word = token.value.toLowerCase()
    if (word !== 'limit' && word !== 'offset' && word !== 'fetch') continue
    if (!matchesRowTail(tokens, index, normalized)) continue
    return token.start
  }
  return -1
}

/** 是否已经存在起限制作用的 LIMIT 或 FETCH 子句（单独的 OFFSET 不算）。 */
function hasRowLimit(statement, driver) {
  const normalized = normalizeDriver(driver)
  const tokens = topLevelTokens(statement, normalized)
  const text = tokens.map((token) => token.value.toLowerCase()).join(' ')
  if (normalized === 'mysql') return /\blimit\s+\d+\s*(,\s*\d+|\s+offset\s+\d+)?\s*$/.test(text)
  return /\blimit\s+(\d+|all)(\s+offset\s+\d+)?\s*$/.test(text) || /\bfetch\s+(first|next)\b.*\bonly\s*$/.test(text)
}

/** 去掉顶层尾部 LIMIT（PostgreSQL 还包括 FETCH OFFSET），让总数覆盖整套结果。 */
export function stripTrailingLimit(statement, driver = 'mysql') {
  const normalized = normalizeDriver(driver)
  const text = String(statement ?? '')
  const start = rowTailStart(text, normalized)
  if (start < 0) return text
  return text.slice(0, start).replace(/\s+$/, '')
}

/** 给没有行数限制的 SELECT/WITH/TABLE 追加 LIMIT，让服务端提前停止扫描。 */
export function withRowLimit(statement, limit, driver = 'mysql') {
  const normalized = normalizeDriver(driver)
  const trimmed = String(statement ?? '').replace(/;\s*$/, '').trim()
  if (!/^(select|with|table)\b/i.test(trimmed)) return trimmed
  if (hasRowLimit(trimmed, normalized)) return trimmed
  return `${trimmed} LIMIT ${limit}`
}

/** 顶层单词及其位置；字符串、注释、引用标识符与子查询里的单词都不算数。 */
function topLevelWords(text, driver) {
  const tokens = scanSql(String(text ?? ''), driver).filter((token) => token.type !== 'comment')
  const words = []
  let depth = 0
  for (const token of tokens) {
    if (token.type === 'punct' && token.value === '(') {
      depth += 1
      continue
    }
    if (token.type === 'punct' && token.value === ')') {
      depth = Math.max(0, depth - 1)
      continue
    }
    if (depth !== 0 || token.type !== 'word') continue
    words.push({ word: token.value.toLowerCase(), start: token.start, end: token.end })
  }
  return { words, tokens }
}

/**
 * 把一条 SELECT 改写成直接问基表的 COUNT，结果行数不受 SELECT 列表影响时成立。
 * 不满足时返回 null，调用方退回派生表计数。
 */
export function buildCountStatement(statement, driver = 'mysql') {
  const normalized = normalizeDriver(driver)
  const text = String(statement ?? '').trim()
  if (text === '') return null
  const { words, tokens } = topLevelWords(text, normalized)
  if (words.length === 0 || words[0].word !== 'select') return null
  if (words.some(({ word }) => word === 'union' || word === 'group' || word === 'having')) return null
  const fromAt = words.findIndex(({ word }, index) => index > 0 && word === 'from')
  if (fromAt < 0) return null
  const selectTokens = tokens.filter((token) => token.start >= words[0].end && token.end <= words[fromAt].start)
  if (selectTokens.some((token) => token.type === 'word' && token.value.toLowerCase() === 'distinct')) return null
  for (let index = 0; index < selectTokens.length - 1; index += 1) {
    const token = selectTokens[index]
    const nextToken = selectTokens[index + 1]
    if (token.type === 'word' && ONE_ROW_AGGREGATE.has(token.value.toLowerCase()) && nextToken.value === '(') return null
  }
  const tail = new Set(['order', 'limit', 'offset', 'into', 'for', 'lock', 'window', 'procedure', 'fetch'])
  const stop = words.slice(fromAt + 1).find(({ word }) => tail.has(word))
  const from = text.slice(words[fromAt].start, stop === undefined ? text.length : stop.start).trim()
  if (from === '' || from.toLowerCase() === 'from') return null
  return `SELECT COUNT(*) AS total ${from}`
}

/** 把一个结果值归一成可以 JSON 序列化、又保留展示语义的值。 */
export function cellValue(value, driver = 'mysql') {
  if (value === null || value === undefined) return null
  const type = typeof value
  if (type === 'string' || type === 'number' || type === 'boolean') return value
  if (type === 'bigint') return value.toString()
  if (value instanceof Date) {
    // 本地墙钟文本是 SQL 客户端展示时间的方式，也不会像 ISO 字符串那样被时区偏移。
    const pad = (number, size = 2) => String(number).padStart(size, '0')
    const date = `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`
    const clock = `${pad(value.getHours())}:${pad(value.getMinutes())}:${pad(value.getSeconds())}`
    const millis = value.getMilliseconds() === 0 ? '' : `.${pad(value.getMilliseconds(), 3)}`
    return `${date} ${clock}${millis}`
  }
  if (Buffer.isBuffer(value)) return normalizeDriver(driver) === 'postgres' ? `\\x${value.toString('hex')}` : `0x${value.toString('hex')}`
  if (Array.isArray(value)) return value.map((item) => cellValue(item, driver))
  if (type === 'object') {
    try {
      return JSON.stringify(value)
    } catch (error) {
      void error
      return String(value)
    }
  }
  return String(value)
}

/** 按方言引用一个标识符；只用于本模块自己拼接的语句。 */
export function quoteIdentifier(value, driver = 'mysql') {
  if (normalizeDriver(driver) === 'postgres') return `"${String(value).replace(/"/g, '""')}"`
  return `\`${String(value).replace(/`/g, '``')}\``
}

/** 按方言引用一个字符串字面量；只用于本模块自己拼接的语句。 */
export function sqlString(value, driver = 'mysql') {
  if (normalizeDriver(driver) === 'postgres') return `'${String(value).replace(/'/g, "''")}'`
  return `'${String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`
}

export { MAX_SQL_BYTES, DEFAULT_LIMIT, MAX_LIMIT }
