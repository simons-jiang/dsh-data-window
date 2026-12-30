# dsh-data-window

[简体中文](#简体中文) · [English](#english)

## 简体中文

DeepSeek Harness 的数据库窗口。常规项目里不需要新建任何连接：读工作区自己的
Spring/Nacos 配置，从本机 Nacos 快照缓存里解析出各环境的主机与账号，并进同一棵全机
共享的树，每个库一个只读 SQL 工作台。配置解析不出来时，模型或用户可以补上连接——无论
哪条路，都要用真实只读连接验证过才进树。

### 功能

写语句、跑语句、看建表语句都在同一个窗口里——左边资源树，右边每个库一个只读工作台：

![SQL 编写与资源树](https://raw.githubusercontent.com/simons-jiang/dsh-data-window/main/docs/screenshots/sql-editor.png)

*写 SQL：关键字、类型、函数、字符串、数字与注释各用各的颜色，表名、字段名和关键字会补全。*

![查询结果网格](https://raw.githubusercontent.com/simons-jiang/dsh-data-window/main/docs/screenshots/query-result.png)

*跑完：每列表头标出表里声明的类型，带行数与耗时，可以设上限、可以导出；语句留在上面的编辑器里。*

`F4`（或 `⌘/Ctrl + Shift + D`）不用写 SQL 就能看一张表的建表语句：

![按 F4 查看建表语句](https://raw.githubusercontent.com/simons-jiang/dsh-data-window/main/docs/screenshots/ddl-f4.png)

*建表语句、注释和索引都在，可直接复制。*

下面按功能逐条说明。

- **Yearning 也是一个环境** — 生产库常挂在 Yearning 后面。它不另开标签：每个 Yearning
  连接就是树里的一个环境，数据源是实例，下面的库、表、字段和其它环境一样只读。3.x
  （`source_id`，WebSocket + msgpack）和 2.x（`idc` + 数据源名，普通 HTTP）两套都支持，
  按返回结构自动识别。Yearning 要求先提交查询申请时，按你配置的内容——环境、数据源、
  库、审核人、说明、是否导出——提交一次，同一次运行里同一个数据源不重复提交。
- **工作区驱动的发现** — `bootstrap.yml` → Nacos data-id → 哪个 data-id 定义了每个
  `${…}` 占位符，就按 JVM 的解析方式去取值。不假定任何配置文件名。只显示这个项目
  声明的数据源；结果按工作区缓存，文件变化后自动重读。
- **MySQL 与 PostgreSQL** — 配置发现与手动连接都识别两种引擎：MySQL 读
  `jdbc:mysql://` / `r2dbc:mysql://`（以及裸 `mysql://`），PostgreSQL 读
  `jdbc:postgresql://` / `jdbc:postgres://` / `r2dbc:postgresql://` 与裸
  `postgresql://` URI，默认端口分别是 3306 与 5432。PostgreSQL 里树上的「库」是
  数据库，表名显示为 `schema.table`；表/字段注释来自系统目录，建表语句由目录拼出。
- **全机共用一棵资源树** — 工作区的配置只说明怎么*找到*它的数据库。树是所有打开过的
  工作区、共享手动连接和勾选库的并集，所以切工作区是把新主机并进来，不是替换整棵树；
  新工作区带来的环境自动展开。发现缓存和 SQL 控制台仍按工作区各存一份。
- **规则找不到时的 AI 兜底** — 配置结构扫描不出来的工作区，可以交给 DSH 里配置的模型
  分析。模型只提主机和文件/键路径；密码值在进提示词之前就脱敏，密钥由 Host 自己读取，
  每个候选地址都用真实只读连接验证过，才进树里的「AI」分组。模型第一次用时选择，之后
  可在设置里更换。
- **选择要显示的库** — 配置里声明的库先显示；每个实例有勾选框（可搜索，已配置的
  锁定），用来挑其它 schema，选择全机共享。
- **手动连接** — 工作区里没有描述的库（本地容器、共享测试实例），用工具栏按钮手填
  主机/端口/账号/库。表单可以导入别的工区已经解析出来的连接——主机、端口、账号、库
  填好，密码由 Host 复用、不显示——因为团队常把一个 RDS 地址跨项目共用。连接保存前
  会先测通；条目按环境名分组（导入的继承来源名，手动环境之后可改名），树里的右键菜单
  可以删单条连接或整个环境（数据还能从别的工作区再导入）。
- **资源管理器** — 环境 → 实例 → 库 → 表 → 字段，带类型、主键、可空和注释。一个按钮
  能列出实例上的全部 schema，不只配置里的；列宽可拖，双击分隔线恢复默认宽度。
- **带语法高亮的编辑器** — 关键字、数据类型、函数、字符串、数字、常量、变量和注释各用
  各的颜色，语言和表名字段名一眼分开；输入时补全表、字段和关键字，`别名.` 只看这张表
  的字段；一键重排语句。
- **编辑器里的 AI SQL 优化** — 编辑器自己的右键菜单保留撤销/重做/剪切/复制/粘贴/全选，
  再加「AI 优化 SQL」：选中部分（或整条语句）发给设置里配置的模型，建议在带复制按钮的
  弹窗里打开。两边都按控制台的格式排版，diff 能对上；不会执行，也不写回。
- **刷新结构** — 右键连接、库或表，在不重载面板的情况下重读结构（库、表或字段）；表
  已有 DDL 视图的也一并刷新。只读元数据，绝不写。
- **标签页右键菜单** — 右键控制台标签可以关闭、关闭两侧（或全部）、复制引用
  （`schema.table` 或 `schema`），或在聊天输入框打开时把引用放进输入框。
- **收藏 SQL 与收藏标签** — 右键编辑器里的语句（或控制台标签）选「保存 SQL」，用唯一
  名字连同 schema、表一起存下来。资源管理器有两个标签：数据库树和 ★ 收藏，收藏按
  schema → 表 → 名字分组；双击在对应库的工作台打开。在编辑器里输入 `@` 会按名字索引，
  选中的语句插到光标处。保存、改名、复制、删除都不会执行任何东西。
- **LIMIT 查询翻页** — 以 `LIMIT` 结尾的语句会出现上一页/下一页，页大小就是这个
  limit；下一页拼成 `… LIMIT n OFFSET m` 直接执行，不改编辑器。下一页为空就原地结束
  翻页，只留「上一页」。
- **一键看建表语句** — 表上按 `F4` 或 `⌘/Ctrl + Shift + D`，在带复制按钮的弹窗里打开
  （不占工作标签），高亮和 SQL 控制台一致；在库上按同一个键（或右键菜单）读这个库
  所有表的建表语句。
- **每个库一个工作台**，按标签页保留，带结果网格、复制为 TSV、行数上限、可拖动的
  编辑器/结果分隔条，以及从顶边拖动高度的可折叠运行日志（双击复位）。打开一张表的
  数据不会覆盖你已经写好的 SQL：会再加一个控制台。值按服务端的原样返回——`BIGINT` id
  19 位都保留，`DATE` 就是 `2026-10-26`——每个表头标出表里声明的类型，`varchar(32)`、
  `decimal(13,2)` 都在，悬停能看到该字段自己的注释。
- **从 SQL 跳到资源树** — `⌘`/`Ctrl` + 单击编辑器里的表名：资源管理器展开到那张表、
  选中它，建表语句在指针旁打开。带库名的（`schema.table`）在它指定的库里解析；点
  字段、别名或关键字仍按原行为处理。
- **永远在顶层、Esc 关闭的弹窗** — 所有弹窗（DDL、AI 优化、单元格详情、连接表单）都
  portal 到页面 body，别的插件在编辑器下面停靠的窗口盖不住它的按钮；Esc 只关最上面
  那层，保存进行中不关。
- **导出当前页** — 结果栏把当前页（含本地改过的单元格）导出成 `.xlsx`、UTF-8 CSV 或
  INSERT 脚本。保存对话框通过 File System Access API 选路径，宿主不支持时退回下载。
- **可编辑单元格、生成 UPDATE** — 结果行固定一行高、单元格截断；双击原地编辑
  （Enter 提交、Esc 取消），右键菜单也能开始编辑或复制完整值（改过的单元格变蓝）；
  右键复制按改动过的字段和原主键拼出的单行 `UPDATE`。语句只复制、不执行；连接、
  子查询或没有主键的结果会拒绝。
- **只读是结构保证** — 动词白名单、一次一条语句、按方言的写关键字扫描，加上每条池化
  连接的会话只读（MySQL `SET SESSION TRANSACTION READ ONLY`，PostgreSQL
  `default_transaction_read_only=on` 且每条查询都在显式 `READ ONLY` 事务里），
  静态检查万一漏了服务端也会拒绝写。

### 安装

```sh
cd dsh-data-window
npm install --omit=dev     # 运行时依赖：mysql2 与 pg
node build.mjs             # 从 src/client/*.js 重新生成 client.js
```

然后把目录作为 bundle 安装（**插件 → 添加插件**，或用 `plugin_manager` 的
`install_bundle` 指向这个目录）。窗口从侧栏底部的数据库按钮打开，渲染为主栏页面
`dsh-data-window:database`；`conversation.header.leading` 故意不动，因为已经有另一个
插件占了那一个位置。

- **工作区选择器** — 工具栏列出所有工作区，选中就地换根，不用回侧栏。
- **进入即全宽** — 进入窗口会把 shell 的导航栏收起；工具栏按钮随时可收起/展开。

### 快捷键

| 按键 | 动作 |
|---|---|
| `⌘/Ctrl + Enter` | 执行当前工作台的语句（有选中时只执行选中部分） |
| `⌘3` / `Ctrl+3` | 从任意界面打开数据窗口（设置里可改） |
| `F4` / `⌘/Ctrl + Shift + D` | 查看选中表的建表语句 |
| 编辑器里的 `Tab` | 插入两个空格（或接受高亮的补全项） |
| `⌘/Ctrl + Space` | 打开补全列表 |
| `↑` / `↓`、`Esc` | 在补全里移动 / 关闭补全 |
| 格式化按钮 | 重新排语句 |
| 双击一张表 | 在工作台里打开它的数据 |

窗口跟随 shell 当前的工作区。手动选一个目录后，选择一直保留，直到按「跟随工作区」；
这个选择重载后仍在。

### 配置

在 `cordis.patch.yml` 里插件行的 `config` 下设置：

| 键 | 默认值 | 含义 |
|---|---|---|
| `nacosHome` | `~/nacos` | Nacos 客户端本地缓存的根目录 |
| `groups` | 全部 | 只读这些 Nacos group，例如 `[business]` |
| `envOrder` | `dev1, dev, qa2, qa1, …` | 树里环境的顺序 |
| `connectTimeoutMs` | `8000` | 连接超时 |
| `statementTimeoutMs` | `60000` | 单条语句超时；`0` 关闭 |
| `connectionLimit` | `4` | 每个目标的连接池大小 |
| `allowPublicKeyRetrieval` | `true` | 没有 TLS 时允许向服务器取 RSA 公钥；MySQL 8 默认认证方式首次登录必须有它（PostgreSQL 不使用） |
| `defaultLimit` | `200` | 默认行数上限 |
| `cache` | `true` | `false` 表示每次打开都重读配置 |

### 限制

- 支持 MySQL / MariaDB 与 PostgreSQL。PostgreSQL 的只读会话由
  `default_transaction_read_only=on` 保证；`sslmode`（`require` / `verify-ca` /
  `verify-full`）从配置 URL 读取，手动连接表单目前没有单独的 TLS 开关。
- 需要本机 Nacos 快照缓存和工作区自己的 `spring.datasource`。没有、或该应用从没
  启动过的项目，树是空的；快照里的其它 data-id 只用来读项目占位符点名的值。可选的
  AI 兜底和手动连接能补上；AI 路径需要 DSH 里配好 LLM provider，而且和别的路径一样，
  只保留真的连得上的地址。
- 每个工作区的发现缓存放在
  `$DSH_HOME/storages/dsh-data-window/workspaces/`（权限 `0600`）。文件里只有这个项目
  解析出来的主机和账号；删掉只忘记这个项目。
- 一次查询只连一个实例；跨库读请写 `schema.table`。

### 许可

MIT

## English

A database window for DeepSeek Harness. For a normal project it asks for no
connection at all: it reads the workspace's own Spring/Nacos configuration,
resolves each environment's host and credentials from the local Nacos snapshot
cache, and adds it to one browsable tree shared by every workspace, plus one
read-only SQL workbench per database. When a project's configuration cannot be resolved, a model or the user
can supply the connection — and either way it is proven with a real read-only
connection before it enters the tree.

### Features

Writing a statement, running it and checking a table's create statement happen in
the same window — the resource tree on the left, one read-only SQL workbench per
database on the right:

![SQL editing with the resource tree](https://raw.githubusercontent.com/simons-jiang/dsh-data-window/main/docs/screenshots/sql-editor.png)

*Writing SQL: keywords, types, functions, strings, numbers and comments each keep
their own colour, with completion for tables, columns and keywords.*

![Query result grid](https://raw.githubusercontent.com/simons-jiang/dsh-data-window/main/docs/screenshots/query-result.png)

*Running it: the grid names each column's declared type and shows the row count and
elapsed time, with a row limit and export; the statement stays in the editor above.*

`F4` (or `⌘/Ctrl + Shift + D`) shows a table's create statement without writing any
SQL:

![Create statement with F4](https://raw.githubusercontent.com/simons-jiang/dsh-data-window/main/docs/screenshots/ddl-f4.png)

*The create statement, comments and keys included, copyable.*

The list below covers the window feature by feature.

- **Yearning as an environment** — a production database often sits behind a
  Yearning instance. Rather than adding a tab, each Yearning connection becomes one
  environment in the same tree: its datasources are the instances, and the databases,
  tables and columns below them are read-only like any other. Both the 3.x contract
  (`source_id`, WebSocket + msgpack) and the 2.x one (`idc` + datasource name, plain
  HTTP) are supported, picked automatically. When Yearning asks for a query
  application first, the one the user configured — environment, datasource, database,
  approver, note, export flag — is submitted, once per datasource per run.
- **Workspace-driven discovery** — `bootstrap.yml` → Nacos data-id → whichever
  data-id defines each `${…}` placeholder, resolved the way the JVM does it. No
  configuration file name is assumed. Only the data sources this project declares
  are shown; results are cached per workspace and refreshed when the files change.
- **MySQL and PostgreSQL** — both engines are recognised by discovery and manual
  connections: MySQL through `jdbc:mysql://` / `r2dbc:mysql://` (and plain
  `mysql://`), PostgreSQL through `jdbc:postgresql://` / `jdbc:postgres://` /
  `r2dbc:postgresql://` and plain `postgresql://` URIs, with default ports 3306 and
  5432. In PostgreSQL the tree's “database” is a real database and table names are
  shown as `schema.table`; comments come from the system catalogs and DDL is
  composed from them.
- **One resource tree for the whole machine** — a workspace's configuration only
  says how to *find* its databases. The tree is the union of every workspace opened
  so far plus the shared manual connections and database picks, so switching
  workspace adds that workspace's hosts instead of replacing the tree; the
  environments it contributes open automatically. Discovery caches and SQL consoles
  stay per workspace.
- **AI fallback when the rules find nothing** — a workspace whose configuration
  shape the scan does not recognise can be analysed by a model configured in DSH.
  The model only proposes hosts and file/key paths; password values are redacted
  before they enter the prompt, the Host reads the secret itself, and every proposed
  address is proven with a real read-only connection before it joins an “AI” group
  in the tree. The model is chosen the first time (and changeable in settings).
- **Pick the databases to show** — the configured database is what the tree shows
  first; a per-instance picker (searchable checkboxes, configured ones locked on)
  chooses the other schemas, and the choice is shared by every workspace.
- **Manual connections** — a toolbar button adds a host/port/account/database by
  hand for databases described nowhere in the workspace (a local container, a shared
  test instance). The form can import a connection another workspace already
  resolved — host, port, account and schema filled in, the password reused from the
  Host so it is never shown — because teams share one RDS endpoint across projects.
  The connection is tested before it is saved, entries are grouped by environment
  name (imported ones inherit the source's name; a manual environment can be renamed
  later), and the tree's context menu can remove one connection or delete the whole
  environment (re-importable from another workspace's data).
- **Explorer** — environments → instances → databases → tables → columns, with type,
  primary key, nullability and comment. One button reveals every schema on an
  instance, not only the configured ones. The column is draggable, and a
  double-click on the divider restores its default width.
- **Editor with SQL colouring** — keywords, data types, functions,
  strings, numbers, constants, variables and comments each get their own colour, so
  the language stands apart from the table and column names you wrote; typing
  suggests tables, columns and keywords, `alias.` narrows to that table's columns;
  one click reindents the statement.
- **AI SQL optimization from the editor** — the editor's own context menu keeps
  undo/redo/cut/copy/paste/select-all and adds “AI optimize SQL”: the selection (or
  the whole statement) goes to the model configured in settings, and the suggestion
  opens in a dialog with a copy button. Both sides are formatted the way the console
  formats a statement, so the diff lines up. Nothing is executed or written back.
- **Refresh structure** — right-click a connection, database or table to re-read
  its structure (databases, tables or columns) without reloading the panel; an open
  DDL view for that table. Metadata only, never a write.
- **Tab context menu** — right-click a console tab to close it, close the tabs on
  either side (or all of them), copy its reference (`schema.table` or `schema`), or
  put that reference into the chat composer when the chat input is open.
- **Saved SQL and a favorites tab** — right-click a statement in the editor (or a
  console tab) and choose “Save SQL” to keep it under a unique name together with
  its schema and table. The resource manager has two tabs: the database tree and
  ★ Favorites, which groups the saved statements schema → table → name;
  double-clicking one opens it in that schema's workbench.
  Typing `@` in the editor indexes them by name, and the chosen statement is
  inserted at the caret. Saving, renaming, copying and deleting never execute
  anything.
- **Paging for LIMIT queries** — a statement ending in `LIMIT` gets previous/next
  controls whose page size is that limit; the next page is built as
  `… LIMIT n OFFSET m` and run without touching the editor. An empty next page ends
  the paging in place, leaving only “previous” available.
- **Create statement in one keystroke** — `F4` or `⌘/Ctrl + Shift + D` on a table
  opens it in a dialog with a copy button (no extra work tab) and the same SQL
  highlighting as the console; on a database the same key (or the context menu)
  reads the create statement of every table in it.
- **One workbench per database**, kept as tabs, with a result grid, copy-as-TSV,
  a row limit, a draggable editor/result split and a collapsible run log whose
  height is dragged from its top edge (double-click resets it). Opening a
  table's rows never overwrites SQL you already typed: a second console is added
  instead. Values arrive as the server holds them — a `BIGINT` id keeps all 19
  digits, a `DATE` reads `2026-10-26` — each header names the type its table
  declares, `varchar(32)` and `decimal(13,2)` included, and hovering it opens a card
  with the column's own comment.
- **Jump from SQL to the tree** — `⌘`/`Ctrl` + click a table name in the editor:
  the explorer expands to that table, selects it, and its create statement opens
  right at the pointer. Qualified names (`schema.table`) resolve in the database
  they name; clicking a column, an alias or a keyword behaves as usual.
- **Dialogs that stay on top and close with Escape** — every dialog (DDL, AI
  optimizer, cell detail, connection forms) is portalled to the page body, so a
  window another plugin docks below the editor cannot cover its buttons; Escape
  closes the top-most one, and never while a save is in flight.
- **Export the page** — the result bar exports the current page (with any local cell
  edits) as an `.xlsx` workbook, a UTF-8 CSV, or an INSERT script. The save dialog
  lets you choose the path through the File System Access API, with a download
  fallback on hosts that do not expose it.
- **Editable cells, generated UPDATE** — result rows are one fixed line high with
  clipped cells; double-click edits a cell in place (Enter commits, Esc cancels),
  and the context menu starts the same edit or copies the whole value (edited cells
  turn blue); right-click copies a single-row `UPDATE` built
  from the edited columns and the original primary key. The statement is only copied,
  never executed, and it is refused for joins, subqueries or results without a
  primary key.
- **Read-only by construction** — verb whitelist, one statement per request, a
  dialect-aware write-keyword scan, and a read-only session on every pooled
  connection (`SET SESSION TRANSACTION READ ONLY` for MySQL;
  `default_transaction_read_only=on` plus an explicit `READ ONLY` transaction per
  query for PostgreSQL) so the server refuses a write even if the static check is
  ever wrong.

### Install

```sh
cd dsh-data-window
npm install --omit=dev     # runtime dependencies: mysql2 and pg
node build.mjs             # regenerate client.js from src/client/*.js
```

Then install the directory as a bundle (**Plugins → Add plugin**, or
`plugin_manager` `install_bundle` with this directory). The window opens from the
database button at the sidebar foot and renders as the main-column page keyed
`dsh-data-window:database`; `conversation.header.leading` is deliberately left
alone because another plugin already occupies that single seat.

- **Workspace chip** — the toolbar lists every workspace; picking one re-roots the
  window in place, without a trip through the sidebar.
- **Full width on entry** — entering the window folds the shell's navigation column;
  a toolbar button folds or unfolds it at any time.

### Shortcuts

| Key | Action |
|---|---|
| `⌘/Ctrl + Enter` | Run the statement in the active workbench (only the selection when there is one) |
| `⌘3` / `Ctrl+3` | Open the data window from anywhere (editable in settings) |
| `F4` / `⌘/Ctrl + Shift + D` | Show the selected table's create statement |
| `Tab` in the editor | Insert two spaces (or accept the highlighted suggestion) |
| `⌘/Ctrl + Space` | Open the suggestion list |
| `↑` / `↓`, `Esc` | Move through or dismiss suggestions |
| Format button | Reindent the statement |
| Double-click a table | Open its rows in a workbench |

The window follows the workspace the shell is showing. Picking a directory by hand
keeps that choice until **Follow the workspace** is pressed, and the choice survives
a reload.

### Configuration

Set these under the plugin row's `config` in `cordis.patch.yml`:

| Key | Default | Meaning |
|---|---|---|
| `nacosHome` | `~/nacos` | Root of the Nacos client's local cache |
| `groups` | all | Only read these Nacos groups, e.g. `[business]` |
| `envOrder` | `dev1, dev, qa2, qa1, …` | Environment order in the tree |
| `connectTimeoutMs` | `8000` | Connect timeout |
| `statementTimeoutMs` | `60000` | Per-statement timeout; `0` disables |
| `connectionLimit` | `4` | Pool size per target |
| `allowPublicKeyRetrieval` | `true` | Let the driver fetch the server's RSA public key when the socket has no TLS; MySQL 8's default auth plugin needs it for the first login (not used by PostgreSQL) |
| `defaultLimit` | `200` | Default row limit |
| `cache` | `true` | `false` re-reads the configuration on every open |

### Limits

- MySQL / MariaDB and PostgreSQL. PostgreSQL read-only sessions are enforced by
  `default_transaction_read_only=on`; `sslmode` (`require` / `verify-ca` /
  `verify-full`) is read from the configured URL, while the manual connection form
  has no separate TLS toggle yet.
- Requires a local Nacos snapshot cache and the workspace's own `spring.datasource`
  configuration. A project without one, or one that has never started, shows an empty
  tree; the other data-ids in the snapshot are read only for the values the
  project's placeholders name. The optional AI fallback and manual connections can
  fill that gap; the AI path needs an LLM provider configured in DSH, and — like
  everything else — only keeps addresses that actually connect.
- Each workspace keeps its own discovery cache under
  `$DSH_HOME/storages/dsh-data-window/workspaces/` (mode `0600`). A file holds only
  that project's resolved hosts and credentials; deleting it forgets just that
  project.
- One instance per query; use `schema.table` for cross-schema reads.

### License

MIT
