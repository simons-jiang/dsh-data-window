/**
 * Follow the typography chosen in `dsh-ide-window`.
 *
 * The code workspace owns the choice and publishes it (`idePublishFont`), so this
 * panel only listens — no polling, no DOM scraping:
 *
 * - window event `dsh-ide:font` with `{ family, size, lineHeight, treeSize }` —
 *   sent from every font setter, so a change made in the settings sheet reaches a
 *   mounted panel immediately;
 * - `localStorage['dsh-ide:font']` — the same object, for late loaders (the panel
 *   mounting after the change) and after a reload;
 * - `localStorage['dsh-ide-window:v1']` — the older preference document, still
 *   read as a fallback so an older code workspace keeps working.
 *
 * `lineHeight` travels as the multiplier (1.6), not pixels; the pixel value the
 * editor needs is computed here because the textarea and its highlight layer must
 * round to the same number.
 *
 * Nothing here writes either key, and with no code workspace at all no variable is
 * published: every rule keeps the host's own font and sizes.
 */

const DW_IDE_FONT_EVENT = 'dsh-ide:font'
const DW_IDE_FONT_KEY = 'dsh-ide:font'
const DW_IDE_PREFS_KEY = 'dsh-ide-window:v1'

/** 与代码工作区 `ideFontStack` 同源的兜底栈。 */
const DW_FONT_STACK_FALLBACK = 'ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, "Liberation Mono", monospace'

/** 代码工作区的默认值与可调范围，与它的设置页「字体」一致。 */
const DW_CODE_FONT_SIZE = { fallback: 12.5, min: 10, max: 24 }
const DW_CODE_LINE_HEIGHT = { fallback: 1.6, min: 1, max: 3 }
const DW_TREE_FONT_SIZE = { fallback: 14.5, min: 10, max: 24 }

/** One numeric preference: a missing or non-numeric value takes the default, a stray one is clamped. */
function dwFontNumber(value, spec) {
  const number = Number(value)
  if (!Number.isFinite(number)) return spec.fallback
  return Math.min(spec.max, Math.max(spec.min, number))
}

/** 字体名只留 CSS 字体名允许的字符：引号、分号、反斜杠会破坏 inline style。 */
function dwFontStack(family) {
  const name = String(family ?? '').replace(/["';\\{}]/g, '').trim().slice(0, 80)
  return name === '' ? DW_FONT_STACK_FALLBACK : `"${name}", ${DW_FONT_STACK_FALLBACK}`
}

/** 代码行高（px）：字号 × 倍数，算法与代码工作区的 `ideCodeLineHeightPx` 一致。 */
function dwCodeLineHeightPx(size, ratio) {
  const pixels = dwFontNumber(size, DW_CODE_FONT_SIZE) * dwFontNumber(ratio, DW_CODE_LINE_HEIGHT)
  return Math.max(1, Math.round(pixels))
}

/**
 * 把代码工作区发布的那份数据翻成面板要的变量。
 *
 * 字段名是它的事件协议（`family` / `size` / `lineHeight` / `treeSize`），与旧的
 * 偏好文档（`codeFontFamily` / `codeFontSize` / …）不同，所以两套分别解析。
 */
function dwFromPublishedFont(detail) {
  if (detail === null || typeof detail !== 'object') return null
  const codeSize = dwFontNumber(detail.size, DW_CODE_FONT_SIZE)
  return {
    mono: dwFontStack(detail.family),
    codeSize,
    lineHeight: dwCodeLineHeightPx(codeSize, detail.lineHeight),
    treeSize: dwFontNumber(detail.treeSize, DW_TREE_FONT_SIZE),
  }
}

/** 代码工作区发布并落盘的字体；没装或还没发布过就是 null。 */
function dwReadPublishedFont() {
  try {
    const raw = globalThis.localStorage?.getItem(DW_IDE_FONT_KEY)
    if (typeof raw !== 'string' || raw === '') return null
    return dwFromPublishedFont(JSON.parse(raw))
  } catch (error) {
    void error
    return null
  }
}

/** 旧版代码工作区只写偏好文档；没有新键时靠它兜底。 */
function dwReadLegacyPrefs() {
  try {
    const raw = globalThis.localStorage?.getItem(DW_IDE_PREFS_KEY)
    if (typeof raw !== 'string' || raw === '') return null
    const parsed = JSON.parse(raw)
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    const codeSize = dwFontNumber(parsed.codeFontSize, DW_CODE_FONT_SIZE)
    return {
      mono: dwFontStack(parsed.codeFontFamily),
      codeSize,
      lineHeight: dwCodeLineHeightPx(codeSize, parsed.codeLineHeight),
      treeSize: dwFontNumber(parsed.treeFontSize, DW_TREE_FONT_SIZE),
    }
  } catch (error) {
    void error
    return null
  }
}

/** 现用字体：新协议的存储 → 旧偏好文档 → 都没有（没装代码工作区）。 */
function dwResolveCodeFonts() {
  return dwReadPublishedFont() ?? dwReadLegacyPrefs()
}

const dwFontListeners = new Set()
let dwFontState = dwResolveCodeFonts()

/** 当前要套用的字体；null 表示代码工作区没有设置，跟随宿主。 */
function dwCodeFonts() {
  return dwFontState
}

/**
 * 订阅时先重读一次。
 *
 * 面板重新挂载（从代码工作区/设置页切回本窗口）拿的是模块里的旧快照；订阅正好是
 * 「面板要显示」的那一刻，在这里重读最省事，也不依赖事件是否曾经到达。
 */
function dwSubscribeCodeFonts(listener) {
  dwApplyCodeFonts(dwResolveCodeFonts())
  dwFontListeners.add(listener)
  return () => dwFontListeners.delete(listener)
}

/** 两份设置是否等价：同一个事件可能带进同样的值，不必重绘。 */
function dwFontSignature(fonts) {
  if (fonts === null) return ''
  return [fonts.mono, fonts.codeSize, fonts.lineHeight, fonts.treeSize].join('|')
}

function dwApplyCodeFonts(next) {
  if (dwFontSignature(next) === dwFontSignature(dwFontState)) return
  dwFontState = next
  for (const listener of dwFontListeners) {
    try {
      listener()
    } catch (error) {
      void error
    }
  }
}

let dwFontsWatched = false

/**
 * 跟着代码工作区的字体走，全部事件驱动，没有定时器。
 *
 * `dsh-ide:font` 覆盖同一文档里的即时更新（包括浮在窗口上的设置弹层），
 * `storage` 覆盖另一个窗口/标签页改了设置的情况。
 */
function dwWatchCodeFonts() {
  if (dwFontsWatched === true) return
  const bus = globalThis.window ?? globalThis
  if (bus === undefined || typeof bus.addEventListener !== 'function') return
  dwFontsWatched = true
  bus.addEventListener(DW_IDE_FONT_EVENT, (event) => {
    // 事件带的就是最新值；万一来源不带 detail，退回存储里那份。
    const detail = event?.detail
    dwApplyCodeFonts(detail === null || detail === undefined ? dwResolveCodeFonts() : dwFromPublishedFont(detail))
  })
  bus.addEventListener('storage', (event) => {
    if (event.key !== DW_IDE_FONT_KEY && event.key !== DW_IDE_PREFS_KEY) return
    dwApplyCodeFonts(dwResolveCodeFonts())
  })
}

/**
 * 面板根节点上的整套排版变量；代码工作区没有设置时返回 undefined，规则退回宿主值。
 *
 * 行高按字号算成 px 而不是倍数：SQL 高亮是 textarea 上面盖一层 `<pre>`，两边必须是
 * 完全相同的行高，倍数在不同的 font-family 下会取整不一致，叠出来的字就错行了。
 */
function dwFontStyle(fonts) {
  const current = fonts === undefined ? dwFontState : fonts
  if (current === null || current === undefined) return undefined
  const { codeSize, treeSize } = current
  return {
    '--dw-font-mono': current.mono,
    '--dw-code-font-size': `${codeSize}px`,
    // 行号列比正文小半号，是原来 12px / 12.5px 的比例，跟着字号走。
    '--dw-gutter-font-size': `${Math.max(1, codeSize - 0.5)}px`,
    '--dw-code-line-height': `${current.lineHeight}px`,
    '--dw-tree-font-size': `${treeSize}px`,
    '--dw-tree-column-font-size': `${Math.max(1, treeSize - 0.5)}px`,
    '--dw-tree-detail-font-size': `${Math.max(1, treeSize - 1.5)}px`,
    // 行高跟着字号走：原来的 23px / 12.5px 与 21px / 12.5px。
    '--dw-row-height': `${Math.round(treeSize * 1.84)}px`,
    '--dw-column-row-height': `${Math.round(treeSize * 1.68)}px`,
  }
}

export { dwCodeFonts, dwSubscribeCodeFonts, dwFontStyle, dwWatchCodeFonts }
