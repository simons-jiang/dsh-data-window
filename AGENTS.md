# dsh-data-window — 项目开发须知

DSH 数据库窗口插件：资源树 + 每个库一个只读 SQL 工作台。本文件是这个工作区的**项目级约定**，新会话请先读它和 `docs/DESIGN.md`。

## 一句话职责

默认不新建连接配置：读工作区自己的 Spring/Nacos 配置拿到各环境的主机与账号，渲染成"环境 → 实例 → 库 → 表 → 字段"的树，每个库一个只读 SQL 工作台。**资源树是全机共享的**：切工作区只是把新工作区的地址并进来，不换树。规则读不到时有三条兜底：AI 分析、手动添加连接，或者继续用规则；三者产出的连接都必须通过只读连接验证才进树。

## 不可让步的三条

1. **只读**。任何改动都不能放松 `src/host/sql.js` 与 `src/host/mysql.js` / `src/host/postgres.js` 的四层拦截（白名单 / 单语句 / 写关键字 / 会话只读：MySQL 用 `SET SESSION TRANSACTION READ ONLY`，PostgreSQL 用 `default_transaction_read_only=on` 加连接池 `verify`，且每条查询在显式 `BEGIN TRANSACTION READ ONLY` 中执行）。这是用户的硬约束，不是可选项。
2. **密码不出 Host**。客户端只拿不透明连接 id（`i:…` / `d:…`），凭据只在 Host 进程内存与 0600 缓存文件里。
3. **不覆盖用户 SQL，只追加**。树上的动作只往控制台末尾追加语句，绝不改写已有内容。每张表在工作区里只有一个标签：双击表打开/聚焦 `sql:<dbId>:tbl:<table>`，并在最下方追加一条该表的基础查询；不再创建编号副本。

## 目录职责

| 路径 | 职责 |
|---|---|
| `index.js` | Host 入口：注册 `POST /dsh-data/rpc`、构造控制器、读 package 版本用于缓存失效 |
| `src/host/yaml.js` | YAML 子集解析（缩进映射/列表/多文档/注释/引号），`${a.b:default}` 占位符解析 |
| `src/host/discovery.js` | 配置发现：`bootstrap.yml` → 应用名 → Nacos 快照 → 按占位符找定义变量的 data-id（不假定文件名），产出环境/实例/库与连接目标表；识别 `jdbc:mysql://`、`jdbc:postgresql://`、`r2dbc:*` 与裸 URI，目标带 `driver` |
| `src/host/sql.js` | 方言感知的只读校验、行数限制/总数改写、引用与结果值归一化（MySQL / PostgreSQL） |
| `src/host/mysql.js` | 网关入口 `DataGateway`：目标/连接池管理、MySQL 连接池与元数据，按 `target.driver` 路由到 PostgreSQL 实现 |
| `src/host/postgres.js` | PostgreSQL 连接池（只读、语句超时）、元数据/DDL/ping 与只读查询 |
| `src/host/rpc.js` | action 分发（discover/ping/databases/tables/columns/schema/ddl/query/consoles/saveConsoles/config/forget）、错误→HTTP 映射 |
| `src/host/cache.js` | 每个工作区一份发现缓存（文件指纹 + 插件版本），0600，写临时文件再 rename |
| `src/host/consoles.js` | 每个工作区一份 SQL 控制台快照（只存语句，0600，原子写） |
| `src/host/ai.js` | AI 兜底：证据收集与脱敏、提示词、候选解析、凭据回读、连接校验、内存缓存 |
| `src/host/update.js` | 设置页右上角的自更新：读 npm `latest` 与当前版本比较，有新版本才交给 profile 的 `pluginManager.updateBundle`；链接安装、无管理器、安装被拒分别返回自己的错误码 |
| `src/host/yearning.js` | Yearning 通道，3.x 与 2.x 两套（3.x：`source_id` + WebSocket/msgpack；2.x：`idc` + 数据源名 + `POST /query/results`），版本按数据源列表结构自动识别。Yearning 在树里**是一个环境**（每个手动条目一个），连接 id 用 `y:<entryId>|<sourceId>|<database>` 前缀，`tables/columns/schema/ddl/count/query` 由 rpc 按前缀路由过来；凭据只存在手动条目的 0600 文件里 |
| `src/host/manual.js` | 手动连接：全机共享一份 0600 条目文件（首次启动合并旧的按工作区文件）+ 环境/实例/库与连接目标表；`kind` 区分 `mysql` / `postgres` 直连与 Yearning，Yearning 条目额外带审批目标（环境/数据源/库/审核人/说明/导出） |
| `src/host/catalog.js` | 本机已解析/已手动添加的连接目录（跨工作区去重，列表不含密码，保存时按 id 取密码） |
| `src/host/remembered.js` | 记住用户勾选的库（全机共享一份 0600 文件），下次发现时并进实例 |
| `src/host/shared.js` | 把各工作区发现结果 + 共享手动连接 + 共享勾选库拼成**同一棵树**，并返回本工作区的 `focus`；本项目发现出来的库带 `inWorkspace: true`（树是全机共享的，别的项目的库也会挂进来，`openSql` 靠这个标记选库） |
| `src/client/*.js` | 面板源码，`node build.mjs` 拼成单文件 `client.js`（`67-envinfo.js` 是右键「环境属性」弹窗） |
| `build.mjs` | 拼接 + 注入语言字典 + 未定义 helper 检查 + 去掉模块语法 |
| `locale/{en,zh}.json` | 显示名（`meta`）+ 全部界面文案，客户端把它内联进 bundle |
| `test/ui-verify.mjs` | CDP 驱动的界面验证脚本（真实鼠标/键盘） |
| `docs/screenshots/` | 验证留档（SQL 编写、查询结果、F4 建表语句），同时是插件市场卡片与详情页的图源 |
| `screenshots.json` | 插件市场截图清单（仓库根、仓库内相对路径、最多 8 张），awesome-dsh-plugin 每晚构建按它取图：卡片取前 3 张，详情弹窗前 6 张 |
| `docs/BRIDGE.md` | 与代码工作区（`dsh-ide-window`）的事件桥契约：能力标记、请求/回执、动作与失败码 |

## 插件市场截图（screenshots.json）

- 市场卡片的缩略图**不是**从 README 自动抓的：awesome-dsh-plugin 的目录构建先读插件仓库根的 `screenshots.json`，再把它解析成 `https://raw.githubusercontent.com/simons-jiang/dsh-data-window/HEAD/<path>`。缺这个文件时卡片没有缩略图（0.2.1 的卡片即如此），只有详情弹窗会退回 README 抓图。README 的图是给 GitHub / npm 读者看的，两处都要有。
- 文件格式：JSON 数组，元素是仓库内相对路径（不能以 `/` 开头、不能含 `..`），最多 8 张；也接受 `{"screenshots": [...]}`。绝对地址仅限 GitHub 自家图片域名（raw / user-images / camo / github.com）。
- 时序：那个构建每晚 **02:23 UTC**（北京时间约 10:23）跑一次并刷新市场目录，改 npm 版本、重发 npm 都**不影响**取图——图只认 GitHub HEAD 上的这个文件。所以推上 `main` 后要等下一次目录构建，卡片才会出现缩略图。
- 改图时四处一起对齐：`screenshots.json`、`README.md` 的功能介绍、`docs/DETAIL.md` 的预览、`package.json` 的 `files`（`docs/` 已覆盖截图，新增根目录文件要单独列）。
- 重拍时**保留旧图，新图用新文件名**：已经进过市场目录的 `workbench.png` / `ddl.png` 要保持可访问，就地覆盖或删除会让缓存里的 URL 404。当前用于介绍的是 `sql-editor.png` / `query-result.png` / `ddl-f4.png`。
- README / DETAIL 里用 `https://raw.githubusercontent.com/simons-jiang/dsh-data-window/main/...` 绝对地址（npm 页面也能显示）；`screenshots.json` 用相对路径。

## 开发循环

```sh
node build.mjs            # 改完 src/client/*.js 必须重新生成 client.js
node --check client.js    # 语法
npm install --omit=dev    # 只在首次或依赖变化时（link 安装从本目录解析 node_modules）
```

装到 profile（已装过的新版本需要先移除）：

```
plugin_manager remove_bundle  dsh-data-window
plugin_manager install_bundle /path/to/dsh-data-window
```

**生效条件**：Host 改动要一次模块重新加载（移除+安装通常就够，否则重启应用）。客户端 bundle 由宿主按插件**版本号**拼成 `/plugins/??…&rev=<hash>` 并带 `immutable` 缓存：**同版本下改 `client.js`，普通刷新可能仍用旧 bundle**（重启应用也不一定有用，实测踩过）。

约定：**本地开发不升版本**（不发 npm 包），改完客户端 `node build.mjs` + 重新安装后，用 `⌘ + Shift + R` 强刷一次换掉旧 bundle；版本号只在正式发布时调整。

## 中栏面板的左边栏约定（和 dsh-ide-window 共用）

进入本窗口会把 DSH 的左侧导航栏收起，离开时还原——但**只在回到对话时还原**。两个共享全局标记：

- `globalThis.__DSH_ACTIVE_PANEL__`：面板挂载时写自己的 id；卸载时**延后一拍**再看——被别的面板（`dsh-ide-window:code`）改掉说明换到了兄弟面板，栏继续收着；还是自己才还原。
- `globalThis.__DSH_PANEL_SIDEBAR_FOLDED__`：**这一轮是不是面板家族把栏收起的**。谁收谁置 true，最后离开家族的一方还原并清掉。只靠实例标志会丢归属——收起可能是代码工作区做的，用户实测 ⌘3→⌘1、⌘2→⌘3→⌘1 栏不回来。
- 还原前看 `dwSidebarCollapsed()`：用户自己又展开了就不要再收回去；工具栏开关是用户手动动作，一定生效（`dwShowSidebar(store, true)`）。
- 改这段时两边的 `50-panel.js` / `90-apply.js` 要一起改。

## 验证方式（重要）

### Host 侧：脱离 GUI 直接跑

`DataController` 不依赖 cordis，用 Node 脚本 `discover → databases → tables → columns → ddl → query` 即可，或带上鉴权 cookie 打真实路由：

```sh
curl -c /tmp/cj -o /dev/null "http://127.0.0.1:<port>/?token=<启动令牌>"     # 换 30 天 cookie
curl -b /tmp/cj -X POST "http://127.0.0.1:<port>/dsh-data/rpc" \
     -H 'content-type: application/json' -d '{"action":"discover","root":"…","refresh":true}'
```

### 界面：自己开浏览器验证，不要推给用户

宿主页面要启动令牌，直接开 `http://127.0.0.1:<port>/` 会 401。拿令牌的正规方式是**让 Host 自己生成**：

```js
// 临时加在 index.js 的 apply 里，验证完删掉
writeFileSync(join(cacheDirectory, 'launch-url.txt'),
  ctx.get('connection').authenticatedUrl(ctx.webServer.getOrigin()), { mode: 0o600 })
```

移除+安装让 Host 重新加载后，读 `~/.dsh/storages/dsh-data-window/launch-url.txt`，用它换 cookie（30 天有效，换一次能反复用）。

然后用 `test/ui-verify.mjs` 驱动（CDP + 真实鼠标键盘，不是 `dispatchEvent`）：

```sh
node test/ui-verify.mjs "http://127.0.0.1:<port>/?token=<令牌>" \
     /path/to/your-service /tmp/shots
```

它会输出 6 张截图（面板 / 展开环境 / 展开实例 / 工作台 / 结果 / DDL）和每步的 DOM 文本，并报告 console error。

两个必知的坑：

- **默认环境是自动展开的**，第一次点环境行是"收起"，不是展开；脚本要先数 `.dw-node-instance`。
- **发现结果有磁盘缓存**，改了 `discovery.js` 的输出语义（不只是文件格式）必须 bump `cache.js` 的 `CACHE_VERSION`，否则旧 payload 会继续命中，界面看不到新字段。

## 已知边界

- 支持 MySQL/MariaDB 与 PostgreSQL。PostgreSQL 的树节点「库」是数据库，表名一律 `schema.table`；只读会话用 `default_transaction_read_only=on`，不提供写通道。
- 规则解析依赖本机 Nacos 快照与工作区自己的 `spring.datasource`（`jdbc:mysql://`、`jdbc:postgresql://`、`r2dbc:*` 或裸数据库 URI）；缺失时规则结果是空的（不再用快照里其它 data-id 兜底列实例），可以改用 AI 分析或手动添加连接。
- 查询不能取消，最长 60 秒（`statementTimeoutMs`）。
- 一次只连一个实例的库；MySQL 跨库请写 `库名.表名`，PostgreSQL 在同一数据库内跨 schema 写 `schema.table`（PostgreSQL 不支持跨数据库查询）。
- 远端是 `github.com/simons-jiang/dsh-data-window`（公开仓库，截图与文档已脱敏）；提交与推送仍需用户明确发话（全局规范）。

## 待办（按价值排序）

1. 查询取消（Host 记录 queryId + `connection.destroy()`）。
2. 结果导出 CSV、单元格复制。
3. 执行计划（`EXPLAIN` 已有白名单，缺 UI）。
4. 编辑器大结果下的渲染优化（网格已 memo，输入仍是整 store patch）。
5. `EXPLAIN`/`SHOW` 结果的可读化。

细节与取舍理由见 `docs/DESIGN.md`。
