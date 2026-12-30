# Changelog

> 从 0.2.2 起，每个版本同时提供中文与 English；更早的条目只有 English。
> From 0.2.2 on, every release is written in Chinese and English; earlier entries are English only.

## [0.2.8] — 2026-12-30

### 中文

#### 新增

- **字段悬停即时显示备注**：资源树里的字段要等浏览器原生提示才看到备注，而且经常看不到；现在鼠标移入字段行就立即显示字段名、类型、约束和备注，没有备注时明确显示「暂无备注」。
- **查询结果可转置查看**：字段很多时横向比对行值很费劲；结果工具栏新增「转置」按钮，原始第一行变成第一列、第二行变成第二列，原始字段名变成左侧行标题，再点一次恢复。转置后所有单元格统一左对齐，双击编辑、右键菜单与选中仍作用在原始单元格上。

#### 修复

- **结果表头悬停看不到字段备注**：同一张表第二次查询时，列元数据的类型与备注缓存会异常丢失；现在重复查询仍能显示备注，右键「刷新结构」会按表、数据库或连接清理对应缓存，下一次查询重新读取最新字段类型与备注。

### English

#### Added

- **Column comments on hover, immediately**: field comments in the explorer previously waited for the browser's native tooltip and were often missing; hovering a field row now immediately shows the field name, type, constraints and comment, with an explicit “No comment” when there is none.
- **Transposed query results**: comparing values across a wide result was tedious; the result toolbar now has a “Transpose” button that turns the first source row into the first column, the second row into the second column, and the source field names into the left-hand row labels, with a second click restoring the original view. Transposed cells are all left-aligned, and editing, the context menu and selection still act on the original cells.

#### Fixed

- **Column comments missing from result headers**: on a repeated query of the same table, the cached column types and comments were lost; repeated queries now keep the comments, and “Refresh structure” clears the relevant cache for a table, database or connection so the next query reads the latest types and comments.

## [0.2.7] — 2026-12-30

### 中文

#### 新增

- **PostgreSQL 兼容**：配置发现、AI 兜底与手动连接都识别 PostgreSQL（`jdbc:postgresql://`、`jdbc:postgres://`、`r2dbc:postgresql://` 及裸 `postgresql://` URI，默认端口 5432；`sslmode` 与 `currentSchema` 一并读取）。资源树里 PostgreSQL 的库是数据库、表名显示为 `schema.table`，表结构、注释、DDL 与只读查询走 `pg` 驱动；手动连接表单增加「PostgreSQL 直连」类型。只读校验按方言拆分（美元引号、双引号标识符、`#` 运算符、`EXPLAIN ANALYZE`、`SELECT INTO` 等），服务端用 `default_transaction_read_only=on` 兜底，所有查询强制扩展查询协议。

### English

#### Added

- **PostgreSQL support**: discovery, the AI fallback and manual connections now recognise PostgreSQL (`jdbc:postgresql://`, `jdbc:postgres://`, `r2dbc:postgresql://` and plain `postgresql://` URIs, default port 5432; `sslmode` and `currentSchema` are read too). In the tree a PostgreSQL database is the real database and tables are shown as `schema.table`; metadata, comments, DDL and read-only queries use the `pg` driver, and the manual connection form has a “PostgreSQL connection” type. SQL validation is dialect-aware (dollar quotes, double-quoted identifiers, the `#` operator, `EXPLAIN ANALYZE`, `SELECT INTO`, …), the server enforces `default_transaction_read_only=on`, and every query uses the extended query protocol.

## [0.2.6] — 2026-12-21

### 中文

#### 修复

- **只有 SELECT 的多条 SQL 被提示「写操作已被拦截」**：窗口一次只允许执行一条语句，
  先前却把 `multiple-statements` 和真正的写操作共用一句文案，让人误以为只读查询被
  误判。现在多条语句会明确提示一次只能执行一条、请选中要执行的那一条再运行；锁定读
  （`FOR UPDATE`）、SQL 过长、无法识别的语句和空语句也各有自己的说明。

### English

#### Fixed

- **A SELECT-only editor buffer was reported as a blocked write**: the window runs one
  statement at a time, but it shared the "write blocked" sentence with multiple
  statements (`multiple-statements`), making a read-only query look misclassified. Multiple
  statements now say to select the one statement to run; locking reads (`FOR UPDATE`),
  oversized SQL, unrecognized statements and empty statements also explain themselves.

## [0.2.5] — 2026-12-14

### 中文

#### 修复

- **MySQL 8 的库节点一直显示「加载失败，点此重试」**：MySQL 8 默认用
  `caching_sha2_password` 认证，在没有 TLS 的连接上首次登录要先取服务器的 RSA 公钥，
  而 mysql2 3.26 起默认不再取（报 `PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED`），于是新装的
  机器第一次连库必然失败，重启后又因为服务端缓存了认证结果而「碰巧能用」。现在连接池
  默认允许取这个公钥（新配置项 `allowPublicKeyRetrieval`，可关），库节点、建表语句和
  查询都能正常加载；真把它关掉时，面板会直接说明原因，而不是只显示一句加载失败。

### English

#### Fixed

- **A database node kept showing "Failed — click to retry" on MySQL 8**: MySQL 8
  authenticates with `caching_sha2_password` by default, which needs the server's RSA
  public key on a connection without TLS, and mysql2 3.26 no longer asks for it
  (`PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED`), so the first connection on a fresh install
  always failed — the node worked again after a restart only because the server had
  cached the earlier login. The pool now fetches that key by default (new
  `allowPublicKeyRetrieval` setting, can be turned off), so the database node, the
  create statement and queries load again; if it is switched off, the panel names the
  reason instead of just saying the load failed.

## [0.2.4] — 2026-12-14

### 中文

#### 修复

- **升级到 DSH 0.3.0 后数据窗口读取配置失败**，面板上显示
  `internal.connection.requestRejection is not a function`：0.3.0 移除了连接服务上的
  `requestRejection()`，而插件仍在路由里调用它，于是每个请求都在准入这一步抛异常。
  现在旧宿主继续按连接服务判定，0.3.0 起交给宿主自己的准入——路由显式声明
  `auth: 'required'`，请求进 handler 前已经验证过——所以 0.2.x 和 0.3.x 都能用。

#### 变更

- `engines.dsh` 从 `^0.2.2-rc.3` 放宽为 `>=0.2.2-rc.3`：升级后的 0.3.0 不再被版本范围挡住。

### English

#### Fixed

- **Reading the configuration failed after upgrading to DSH 0.3.0**, showing
  `internal.connection.requestRejection is not a function` in the panel: 0.3.0 removed
  `requestRejection()` from the connection service, but the route still called it, so every
  request threw while fencing. Older hosts still ask the connection service; from 0.3.0 the
  host's own admission decides (the route now declares `auth: 'required'`, so the request is
  verified before the handler runs). The window works on both 0.2.x and 0.3.x.

#### Changed

- `engines.dsh` widened from `^0.2.2-rc.3` to `>=0.2.2-rc.3` so an upgraded 0.3.0 is no
  longer refused by the range.

## [0.2.3] — 2026-12-08

### 中文

#### 文档

- README 与更新日志现在同时提供中文和 English：README 顶部可以直接跳转，更新日志从
  0.2.2 起每个版本都有中英两段。npm 页面也会带上中文说明。

### English

#### Documentation

- The README and changelog are now written in Chinese and English: the README links
  to either language at the top, and every entry from 0.2.2 on has both versions.
  The npm page carries the Chinese text too.

## [0.2.2] — 2026-12-08

### 中文

#### 新增

- 设置页右上角现在显示插件自己的版本：打开页面会读一次 npm 的 `latest`，直接标出
  「已是最新」或「有新版本 x.y.z」；点「更新版本」会再查一次——版本一致就回答
  「已更新到最新版本」而不重装，有新版本才交给 profile 的插件管理器安装，并说明装到了
  哪个版本。链接安装、当前 profile 没有插件管理器、插件管理器拒绝安装这三种失败各有
  自己的提示。

#### 改进

- 设置页改成和代码工作区一致的两栏布局：左边分区导航（显示、AI 兜底、快捷键、存储），
  右边只画当前分区的行，发丝线分隔、控件在右；不再是一列从上到下的分区。
- 从设置页打开的 AI 模型选择弹窗不再被 DSH 的设置弹层盖住，选模型能正常显示。

### English

#### Added

- The settings page now shows the plugin's own version in its top-right corner.
  Opening the page reads npm's `latest` tag once and says so in place — "up to date"
  when the running version matches, "new version x.y.z" when it does not — and the
  **Update version** button checks again before doing anything: a matching version
  answers "Already on the latest version" without reinstalling, a newer one is
  installed through the profile's plugin manager, and the page names the version
  that is now on disk. The three refusals (linked install, no plugin manager, an
  install the manager turns down) each get their own sentence in the page's locale.

#### Changed

- The settings page is laid out like the code workspace's settings: a two-column
  split with the groups in a left navigation (display, AI fallback, shortcuts,
  storage) and only the chosen group's rows on the right, separated by hairlines
  with the control on the right. One long column of sections is gone.
- The AI model picker opened from the settings page now paints above DSH's settings
  sheet instead of behind it, so choosing a model from there shows the dialog.

## [0.2.1] — 2026-12-07

### Added

- A database that only Yearning can reach is now an environment in the same tree
  instead of a separate tab: add it as a manual connection of type **Yearning** and
  its datasources appear as instances, with their databases, tables and columns
  browsable and readable under the same read-only rules as everything else. Both
  Yearning 3.x (`source_id`, WebSocket + msgpack) and 2.x (`idc` + datasource name,
  plain HTTP) work; the generation is recognised from the shape of the datasource
  list, so there is nothing to choose.
- The query application Yearning asks for before it answers is now configured by the
  user: environment, datasource, database, approver, note and export flag are picked
  or typed in the add-connection form — the candidate values are read from the
  instance and the plugin never invents them.
- An environment's context menu has **Environment properties**: address, account,
  login mode, Yearning generation and the instance/database counts, never a password.

### Changed

- An application is submitted at most once per datasource per run. The key lives in
  memory — closing DSH clears it — is refreshed by a successful query and expires
  with the application, so an expired one is submitted again instead of leaving the
  database unreadable.
- The context menus (tree and tab) follow the theme's own surface, border, elevation
  and selection tint, so a hovered item looks like a selected row rather than a grey
  box on a differently coloured panel. They open at the pointer again.
- A rejected save in the add-connection form is announced by a floating message that
  names the failing endpoint, instead of a line under the buttons that is easy to
  miss.
- The account and password fields start empty: the placeholder that read like a saved
  account is gone and autofill is refused.

## [0.2.0] — 2026-12-04

### Changed

- The window speaks the language chosen in DSH's general settings, immediately:
  switching between 中文 and English re-labels the explorer, the workbench, the
  dialogs and the run log without a reload. Two places used to stay behind — the
  resource tree kept the rows it had built in the old language (its cache did not
  depend on the locale), and the completion popup's details (`N columns`,
  `referenced`, `keyword`) were hardcoded Chinese — both follow now, so nothing
  Chinese survives in an English window. A language this plugin ships no dictionary
  for (日本語, Español, …) falls back to English through DSH's own fallback chain
  rather than mixing languages.
- English count labels use the right number: `1 instance · 1 database`,
  `3 environments`, `100 rows`, `1 saved statement` — the previous copy read
  "1 instances" and "1 rows".

## [0.1.9] — 2026-12-03

### Added

- The SQL editor, the create-statement dialog and the resource tree wear the type
  chosen in the code workspace: font family, code size, line height and tree size
  all follow it, so a statement reads at the same size as the code beside it. The
  panel listens to the `dsh-ide:font` event the code workspace publishes and reads
  the same object from `localStorage['dsh-ide:font']` when it mounts later, so a
  change made in its settings sheet lands immediately — no reload, no timer — and
  the textarea and its highlight layer keep one shared line height, which is what
  keeps them from drifting apart at a non-default size. Without the code workspace
  (or before it has ever touched its font settings) no variable is applied and the
  panel keeps the host's own monospace font and sizes; an older code workspace that
  only writes `dsh-ide-window:v1` still works through that document.

## [0.1.8] — 2026-11-30

### Changed

- The row-count button asks the table directly instead of wrapping the statement:
  `SELECT COUNT(*) AS total FROM message_record` in place of
  `SELECT COUNT(*) AS total FROM (SELECT * FROM message_record) AS dw_count`, so the
  total no longer depends on the optimizer deciding to merge the derived table. The
  wrapper stays where the select list is what decides how many rows come out —
  `DISTINCT`, an aggregate of its own, `GROUP BY`/`HAVING`, a top-level `UNION`, a
  CTE, or an aggregate subquery in the select list — because counting the table there
  would answer a different question. The run log shows which statement ran.

### Fixed

- Paging logs the statement it sends. Pressing 下一页 used to add only
  `第 2 页 · 100 行`; the console history now carries the `LIMIT … OFFSET …` statement
  above each page the way it already did for the first one, so a page can be read back
  and re-run as it was executed.

## [0.1.7] — 2026-11-30

### Fixed

- The window's shortcut was a one-way door. On a profile that installs the data
  window and nothing else, the main column holds no second page, so opening the
  window left no way back to the conversation — the key was the only door in and it
  only went one way. Pressing it again now returns to the conversation: the binding
  reads DSH's own panel selection and hands it `null`, which is what the main column
  renders the conversation for, and leaving that way also unfolds the navigation
  column the window had folded. Where a shell exposes no panel selection the key
  keeps its old meaning and only opens the window. The settings row says so now.

## [0.1.6] — 2026-11-30

### Changed

- A console tab reads in two lines — the environment above, the object below —
  instead of one line whose badge named the environment after the table name. Two
  consoles of the same table (`demo_order` on `dev1` and on `pims-prod`) were
  indistinguishable until both strings had been read end to end; the strip grows from
  33px to 46px, and a tab's 2px top edge — plus the name above it — is that
  environment's own colour, drawn from an eight-colour palette by the environment's
  position in the sorted list, so four environments read blue, orange, green and
  purple instead of a hash dropping two of them on neighbouring shades. A console
  with no environment keeps the host's neutral accent.

### Fixed

- An environment was labelled with the key it is addressed by rather than the name it
  was given: a hand-added environment read `manual:<id>` in the tab badge, in the
  tab's tooltip and in the editor bar above the statement, and one found by the AI
  fallback read `ai`. A tab still stores the key — it is what opens the right
  database — and resolves the name against the current environment list, so a
  console saved in an older snapshot, before names were stored, reads `pims-prod`
  too; an environment that has left the tree falls back to a fixed colour and stops
  changing.

## [0.1.5] — 2026-11-30

### Added

- The SQL console has its own undo history, driven by `⌘Z` / `Ctrl+Z`, `⇧⌘Z` /
  `Ctrl+Y` and the editor's context menu: one step per burst of typing, one per
  command. This covers the edits that never reach the browser's undo stack —
  format, Tab indent, a completion, a paste, inserting a saved statement — which
  all replace the whole text through the store.
- A modified click (`⌘` on macOS, `Ctrl` elsewhere) on a table name in the editor
  reveals that table in the explorer — expanding its database and scrolling the row
  into view — and opens its create statement *at the pointer*, not in the middle of
  the window. A `schema.table` name resolves in the database it names; only words
  the window knows as tables react, so columns, aliases and keywords keep the
  ordinary click.

### Changed

- The AI optimizer's two panes are both formatted the way the console formats a
  statement. A model answers with one long line, and a one-line column beside another
  one-line column hides every difference the diff is meant to show; the copy button
  hands over the same formatted text that is on screen.

### Fixed

- Coming back from the database window to the conversation brings the shell's left
  sidebar back. Switching between this window and the code workspace (`⌘2` ↔ `⌘3`)
  could leave it folded for good, because whoever folded it never recorded that the
  fold was theirs; the fold is now tracked once for the panel family, the last panel
  to leave restores it, and a manual toggle still wins.

## [0.1.4] — 2026-11-26

### Added

- The create-statement dialog now highlights the DDL with the same palette as the
  SQL console: a whole-database script keeps its `-- table` blocks and each
  statement reads the same as it does in the editor.
- A result column header answers a hover with a small card: the name, the declared
  type and the comment the table declares for the column — the one line that
  explains what a terse column name means. The card is drawn by the window (a
  native tooltip is delayed, unstyled and clipped by the grid) and is portalled, so
  it is readable over the header row.

### Changed

- The SQL palette separates system vocabulary from user names the way the Darcula
  scheme does: keywords orange, data types blue, built-in functions light
  blue, constants purple, strings green, numbers cyan, comments italic grey,
  variables muted purple; table and column identifiers keep the normal label
  colour. The word lists now cover DDL too (`PRIMARY KEY`, `DEFAULT`, `COLLATE`,
  `ENGINE`, `COMMENT`, data types, …), so a create statement no longer shows as
  mostly white.
- Buttons follow the host's own controls: text buttons round to 12px and icon
  buttons to 8px instead of 6px, and a dialog's footer is the shell's confirm
  dialog — a 36px ghost secondary beside a 36px filled primary carrying the
  inverted ink, so a dialog no longer looks like a different design system.
- Double-clicking a result cell edits it in place instead of opening a detail
  dialog: the cell already sits where the value came from, so the dialog only put
  a click between the user and the field. The full value stays one hover away, and
  the context menu still copies it and still starts an edit.

### Fixed

- A dialog wears the palette chosen in the code workspace. The shell is portalled
  outside the panel, which is also outside the element carrying
  `[data-dsh-theme]`, so the sheet now applies that attribute itself and follows a
  live theme change — otherwise the one dialog in a theming window was drawn white.
- Every dialog — the DDL viewer, the AI optimizer, the manual connection forms, the
  schema chooser, a confirmation — is portalled to the page body, so a window
  another plugin docks below the editor can no longer cover its footer buttons, and
  Escape closes all of them (the dialog on top only, and never while a save is in
  flight).
- A `BIGINT` value reaches the grid as text, so its 19th digit is the one the table
  holds: the driver used to hand a 64-bit integer back as a double, which turned
  `…595501` into `…595500` on an id nobody can then match.
- Date and time columns travel as the server's own wall-clock text: a `DATE` reads
  `2026-10-26` instead of `2026-10-26 00:00:00`, a `TIME` no longer picks up an
  invented 1970 date, and `TIMESTAMP` is no longer shifted by the Host's timezone.
- A result header shows the type its table declares — `varchar(32)`,
  `decimal(13,2)`, `bigint` — instead of the bare wire type code. The length and the
  scale are read once per table from `information_schema` and kept for five minutes;
  a computed column has no declaration and keeps the type the wire reported.

## [0.1.3] — 2026-11-26

### Added

- The run log's height is dragged from the 5px divider above its title bar (drag up
  to grow, double-click to reset to the default). The height is stored per browser
  in `localStorage` and restored on the next open; it is clamped so the workbench
  keeps a usable area in a small window.
- Saved SQL: the editor's context menu and a console tab's menu can collect a
  statement under a unique name together with its schema and table. Entries live in
  one machine-wide 0600 file (`storages/dsh-data-window/favorites/favorites.json`),
  written atomically, and are shared by every workspace like the tree.
- The resource manager is split into two tabs: a
  **Databases** tab with the configured tree and a ★ **Favorites** tab that groups
  saved statements by schema and then table (with a count badge and its own reload
  button). Saving a statement switches to the favorites tab, expands its
  schema/table and selects the new entry. Double-click opens a statement in the
  matching schema's workbench; the node's menu opens, copies, edits
  (rename/schema/table) or deletes it.
- The workbench indexes saved statements behind `@`: typing `@` opens a picker
  filtered by name, schema or table, and Enter/Tab (or a click) replaces the
  `@keyword` token with the statement, leaving the caret after it.

### Fixed

- Input-method composition no longer triggers commands: the Enter that confirms a
  Chinese/Japanese candidate (and the Escape that cancels it) is left to the IME
  instead of submitting the favorite dialog, blurring an edited result cell,
  closing a dialog, picking an `@` suggestion or running a statement. A short
  grace period after `compositionend` covers browsers that deliver the confirming
  Enter as a plain key event.

### Changed

- The workspace refresh button moved from the top toolbar into the resource
  manager's header, beside the AI and add-connection actions: the toolbar keeps the
  workspace's identity and shell controls, and the explorer owns the actions that
  act on its tree.

## [0.1.2] — 2026-11-26

### Added

- SQL console tabs have a right-click menu: close, close others, close all, close
  tabs to the left/right, copy the tab's reference (`schema.table` or `schema`), and
  copy that reference into the chat composer when it is open (clipboard fallback
  otherwise). Bulk closes pick the neighbouring tab and save the console snapshot
  immediately. The menu reuses the code workspace's IDEA-style layout: icons,
  separators, 27px rows, disabled side items, placement clamped to the panel.
- The create statement opens in a dialog with a copy button instead of a work tab;
  the F4 / ⌘⇧D shortcut and the context-menu entry stay.
- Right-clicking a database (or F4 on it) reads every table's create statement with
  `x/y` progress, one `-- table` block per statement, and marks the tables that
  could not be read at the end of the script.
- The SQL optimization dialog is now a side-by-side diff: the original statement on
  the left, the optimized one on the right, with changed tokens highlighted (red
  left, green right) and synchronized scrolling. The comparison is token-based so a
  model that collapses the statement into one line still diffs cleanly.

### Changed

- Clicking a tree row only selects it now; expanding/collapsing belongs to the
  twisty, while double-click opens the node (database console, table data, or the
  list for an environment/instance).
- The DDL dialog keeps the server's formatting: long lines scroll horizontally
  instead of wrapping, and the code box is the dialog's only scroll container.

## [0.1.1] — 2026-11-25

### Fixed

- Paging a `LIMIT` statement no longer fails with `ER_PARSE_ERROR`: the Host's row
  cap only recognised `LIMIT n` / `LIMIT m, n`, so a paged `… LIMIT n OFFSET m` got
  a second `LIMIT n+1` appended. All trailing limit forms are now left alone.
- Switching workspace now expands the shared tree down to that workspace's
  instances, so its databases are visible without two manual clicks; the Host's
  `focus` already carried instance ids, but the panel only used the environment ids.
- The `数据窗口` control in the sidebar foot no longer reads as permanently selected.
  DSH paints the selected panel on its own navigation rows and expects a footer
  occupant to bring hover chrome only; the filled toolbar button this control reused
  (white pill with a border in the light palette) therefore looked like a chosen row
  at all times. It now sits transparent beside the code workspace's control, and the
  highlight appears only while the data window is the open panel.
- The total-row `COUNT(*)` drops the statement's outermost `LIMIT` (limits inside
  subqueries are kept), so it counts the whole result set instead of echoing the
  preview size back.
- The suggestion list follows the keyboard: moving the highlight with ↑/↓ scrolls the
  popup so the selected column never slides out of view.
- Completion resolves quoted table names in `db`.`table` form, so columns of a
  backtick-quoted table are suggested (they used to be dropped because the table
  name kept its leading backtick).
- The SQL completion list appears as soon as the schema map arrives. Typing right
  after opening a workbench used to beat the map request, so the list stayed closed
  until the next keystroke.
- Placeholder resolution now understands nested defaults (`${new.name:${old.name}}`),
  which projects use when a service or data-id was renamed. The first `}` used to end
  the placeholder, so the resolved user kept a trailing `}` and the password one more
  character, and every query failed with `Access denied` even though the configuration
  was correct.


- INSERT export stays limited to single-table SELECT; a join is not made to guess a
  target table. Refusing now opens a dialog explaining why (it used to only append a
  log line, so clicking the menu item looked like nothing happened).
- Result cells are one fixed-height line with an ellipsis instead of growing to fit
  a long value; double-clicking a cell opens a detail dialog with the full text,
  copy and an edit action (editing moved from double-click to the context menu).

### Added

- The SQL editor now owns its context menu (undo, redo, cut, copy, paste, select all)
  and adds “AI optimize SQL”: the selection or whole statement is sent to the model
  chosen in settings, and the suggestion opens in a dialog that can copy it. The
  statement is never executed or written back to the editor. The explanation comes
  back in the window's language (the document language, falling back to the system
  locale).
- Right-click “刷新结构” on a connection, database or table/view re-reads that
  node's structure: the connection re-runs discovery, a database re-fetches its
  tables (and invalidates the editor's completion map), a table re-fetches its
  columns and refreshes its open DDL tab.
- The result bar's clipboard copy was replaced by “Export”: the current page (local
  cell edits included) can be saved as an XLSX workbook (built in the client, no
  dependency), a UTF-8 CSV, or an INSERT script. The save location is chosen through
  the File System Access API when available, otherwise the file is downloaded; the
  INSERT option requires a single-table SELECT.
- Result cells can be edited locally (double-click; Enter commits, Esc cancels) and
  edited cells are highlighted. Right-clicking a cell copies a single-row `UPDATE`
  built from the edited columns and the original primary key — the statement is never
  executed, and it is refused for non-single-table statements or results without a
  primary-key column. The “N edited” badge also has a copy button that copies one
  UPDATE per edited row in result order. Drafts reset when the result or page changes.
- Results paging for statements with a trailing `LIMIT`: the result bar shows
  previous/next controls, the page size is the statement's own limit (`LIMIT n`,
  `LIMIT n OFFSET m` and `LIMIT m, n` all parse; a subquery limit does not count),
  and a next page is run as a derived `… LIMIT n OFFSET m` statement without
  rewriting the editor. A next page that returns no rows ends the paging in place and
  disables “next”, leaving “previous” available; the total-row count still comes from
  the original statement.
- The resource tree is now shared by every workspace: opening a workspace adds its
  environments to the one tree (and expands them) instead of replacing it. Manual
  connections and picked databases moved to machine-wide files
  (`manual/connections.json`, `remembered/databases.json`); the old per-workspace
  documents are merged once and renamed `*.migrated`. Console snapshots and the
  discovery cache stay per workspace, and target ids are unchanged, so saved tabs
  keep working.
- The instance row opens a **database picker** instead of dumping every schema into
  the tree: a searchable checkbox list where the configured databases are locked on,
  and only checked schemas appear. The selection is remembered per workspace
  (instance id + schema name, 0600) and reappears on the next open; the schema reuses
  the instance's credentials, so no second copy of a password exists.
- Manually added connections: a toolbar button opens a small form (environment name,
  host, port, user, password, optional database) for databases described nowhere in
  the workspace. The Host proves the connection with a read-only `SELECT VERSION()`
  before saving it, keeps the entries in a 0600 file per workspace, groups them by
  environment name, and offers “Remove this connection” in the tree's context menu.
  The form can also import a connection that any workspace on this machine already
  resolved or added: host, port, account and schema are filled in, and the password
  is reused from the Host store (looked up by source id at save time) instead of
  being shown or retyped. Importing also fills the environment name from the saved
  connection, and a manual environment can be renamed from the tree — the databases
  already picked for it move with the new name instead of being stranded. A manual
  environment can also be deleted as a whole (with a confirmation): its connections,
  picked databases and pools go away, and it stays out of the tree until the
  connection is imported again from another workspace.
- An optional AI fallback for workspaces whose configuration shape the rule-based
  scan does not recognise. The model (chosen the first time it is needed, from the
  providers configured in DSH, and changeable in settings) only points at files and
  key paths; password values are redacted before the prompt, the Host reads the
  secret itself inside the workspace, and each proposed address is proven with a
  read-only connection before it joins an “AI” group in the tree. Failures are
  reported in the run log instead of leaving broken entries behind.
- The data window answers the code workspace's bridge: `openTable` opens/focuses a
  table's console, resolves the owning database through `findTable`, and runs the
  base query; `openSql` pastes a mapper statement without running it. The contract
  is versioned and documented in `docs/BRIDGE.md`.
- The settings page has a dedicated **Shortcuts** group. The open shortcut is
  editable (record a new combination, reset to ⌘3 / Ctrl+3) and stored per browser.
- The data window follows the palette chosen in `dsh-ide-window` through the same
  `dsh-theme` contract `dsh-git-window` uses; with no theme chosen it keeps DSH's
  colours.
- The run log records every executed statement, including the `COUNT(*)` the total-row
  refresh runs.
- The result bar shows a total-row counter: the refresh button next to it runs one
  `COUNT(*)` for the statement that produced the result.
- The plugin has its own page in DSH's settings (`数据窗口`): auto-fold the sidebar,
  the default row limit, the shortcut and the console snapshot path.
- `⌘3` / `Ctrl+3` opens the data window from anywhere.
- Workbench SQL is kept per workspace in a Host file
  (`<workspace>/workspaces/<hash>-<name>.consoles.json`, mode 0600): switching to
  another workspace, reloading the window or restarting DSH restores the console
  with its text. Closing a tab deletes its snapshot; results are never restored.
- Running with a selection executes **only the selected statement** (⌘/Ctrl+Enter or
  the Run button); running the whole buffer while a fragment was selected used to
  send several statements and end in a confusing `ER_PARSE_ERROR`.
- The window is titled **Data window / 数据窗口** (it used to read “database data
  window”).
- A workspace chip in the toolbar lists every known workspace and re-roots the window
  in place, without a trip through the sidebar.
- The explorer column is draggable; a double-click on the divider restores the
  default width.
- Entering the window folds the shell's navigation column, and a toolbar button folds
  or unfolds it at any time.

- The SQL editor highlights keywords, functions, strings, numbers and comments, and
  suggests tables, columns and keywords from a schema map the Host reads once per
  database (`alias.` narrows to that table's columns).
- A **Format** button reindents the statement: clause keywords on their own line, one
  select item per line, joins and boolean operators indented; keyword case is kept.

### Changed

- The “跟随工作区” and “选择工作区” toolbar buttons are gone: the workspace is
  chosen in the shell's own top-left control, and the project chip menu keeps a
  “跟随工作区” row so a manually picked directory can still return to following the
  shell.
- “AI 分析” and “添加连接” moved from the top toolbar into the resource explorer
  header: both act on the tree, not on the workspace, and the toolbar keeps only
  workspace-level actions.
- Each table has its own console tab (`sql:<dbId>:tbl:<table>`). Double-clicking a
  table opens or focuses that tab and appends one base statement at the bottom;
  numbered copies no longer pile up and existing text is never replaced. Only the
  appended statement runs, so repeating the double-click cannot send several
  statements in one request.

- Discovery no longer hard-codes the data-id that carries hosts and passwords.
  Every YAML data-id in the snapshot is a candidate, and only the files that define
  a `${…}` key referenced by the project's own datasource are read; the project's
  own values win over shared ones. Data-ids are accepted with or without the `.yml`
  suffix (Nacos stores both), and an instance alias now comes from the project's own
  URL template (`${acme.dbs.mysql-main}` → `mysql-main`) instead of the
  fixed `<namespace>.dbs.<alias>` shape.
- Discovery now returns only the instances and databases the workspace's own
  `spring.datasource` entries name. `yunwei-db.yml` is still read to resolve the
  placeholders and to label a host with its alias, but the hosts it declares on its
  own no longer reach the tree: they belong to other projects and the viewer has no
  account for them, so browsing them only produced `Access denied` and
  `ENOTFOUND` for a short host name that only resolves inside the cluster.
- The empty state explains that only this project's data sources are read; the
  "list every database on the first instance" fallback button is gone with it.
- The discovery cache is now one file per workspace under
  `storages/dsh-data-window/workspaces/` instead of a single `discovery.json` that
  held every project's resolved hosts and credentials. Deleting a project's file
  forgets only that project, a corrupt file cannot affect the others, and the old
  shared file is removed on startup.
- An empty discovery result is no longer cached, so a service that starts (or a
  datasource that is added) shows up on the next open instead of needing a reload.
- `docs/screenshots/` retaken against a neutral `demo-shop` workspace (system schema
  through a local forwarder): no real host, business database, table or person is
  visible in the images.

## 0.1.0

First version.

### Host

- Workspace configuration discovery: `bootstrap.yml` → `spring.application.name` →
  the matching Nacos data-id → `yunwei-db.yml` for hosts and credentials, resolved
  the way the JVM resolves the placeholders.
- Several Nacos caches may hold a tenant with the same name; the cache the project's
  own `server-addr` points at wins, so another cluster's hosts never leak in.
- Per-workspace discovery cache (`$DSH_HOME/storages/dsh-data-window`, mode `0600`)
  keyed by a fingerprint of every file it read and by the plugin version.
- Read-only MySQL gateway: verb whitelist, one statement per request, a
  write-keyword scan, and `SET SESSION TRANSACTION READ ONLY` on every pooled
  connection, so the server refuses a write even if the static check is wrong.
- `SHOW DATABASES`, `information_schema` table/column metadata, `SHOW CREATE TABLE`,
  and every schema on a listed instance, not only the configured ones.
- Connection ids carry the environment, because one RDS host serves several tenants.

### Client

- Main-column window: explorer tree, one workbench tab per database,
  result grid, draggable editor/result split and a collapsible run log.
- `F4` / `⌘/Ctrl + Shift + D` opens the selected table's create statement; the DDL
  document can be refreshed without closing it.
- Table rows open in the workbench without overwriting SQL the user already typed:
  a second console is added instead.
- The window follows the workspace the shell shows; a manual directory pick is kept
  until "Follow the workspace" is pressed and survives a reload.
- Zero-environment, zero-configuration, failed-discovery and failed-node states each
  say what happened and offer the next step; a failed node is retryable.
- Host error codes are rendered as sentences, with the original detail in brackets.

### Verified in the running application

The panel was driven end to end in a real browser (CDP, real mouse and keyboard
events): open from the sidebar, expand an environment and an instance, open the
`demo_order` workbench (65 tables), run `SELECT * FROM demo_api_log
LIMIT 5` (5 rows, 63 ms), press F4 on a table for its create statement. No console
errors. Two screenshots in `docs/screenshots/`.

Fixes found by that pass:

- The instance row showed the configuration path (`spring.datasource`) instead of
  the host alias from `yunwei-db.yml` (`mysql-main`).
- Column names were truncated to two characters because the `NOT NULL` badge and
  the type text competed for the row width; the badge moved into the tooltip.
- `TEXT` columns were labelled `BLOB` (the protocol reports both under one code; the
  character set now decides).
- A workspace picked by hand did not survive a reload when the shell detected a
  workspace: the stored choice was only applied when detection was empty.
- The environment row read `4 · 0`; it now reads `2 实例 · 2 库`.
- Discovery cache now invalidates on the payload generation (`CACHE_VERSION` 3).
