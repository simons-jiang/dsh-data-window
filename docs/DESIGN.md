# dsh-data-window 设计说明

> 记录"为什么这样做"，而不是"做了什么"。功能清单看 `README.md`，使用说明看 `docs/DETAIL.md`。
> 本文对应的版本：0.1.0。

---

## 1. 目标与约束

用户原话拆成四条功能 + 一条硬约束：

| # | 需求 | 本质难点 |
|---|---|---|
| 1 | 点工作区自动加载代码里的数据库配置，缓存；多环境各自缓存地址 | 配置不在仓库里，而在 Nacos 快照里，且是多级占位符引用 |
| 2 | 看到实例、库、表、表字段 | 元数据量大（单实例 174 库），必须懒加载 |
| 3 | 快捷键快速看建表语句 | 快捷键必须在"没有焦点"时也能拿到当前选中表 |
| 4 | 一项目多库，每库一个 SQL 工作台 | 标签页身份必须唯一且稳定 |
| — | 只做查询，不做更新 | 不能只靠正则拦，必须有服务端兜底 |

一个隐含约束：**默认不新增任何需要人工维护的连接配置**。用户要的是"打开项目就能查"，不是"再配一个数据库客户端"。手动连接与 AI 兜底是例外通道：只在规则读不到时使用，且同样必须通过只读连接验证，不能变成日常维护项。

---

## 2. 关键洞察：配置链路的真相

最初以为"读 `application.yml` 里的 `spring.datasource`"就够了，实际读代码后发现是三级引用：

```
仓库 bootstrap.yml
  spring.application.name = demo-order-service      ← 应用身份
  nacos.config.server-addr = ${nacos.config-server:https://nacos-dev…}   ← 决定用哪套 nacos

本机 Nacos 快照
  ~/nacos/config/fixed-<server>-dev1_nacos/snapshot-tenant/dev1/${group}/demo-order-service
    spring.datasource.url      = jdbc:mysql://${acme.dbs.mysql-master}/demo_order
    spring.datasource.username = ${acme.dbs.demo_order_service.username}
    spring.datasource.password = ${acme.dbs.demo_order_service.passwd}

  ~/nacos/config/…/dev1/${group}/<定义这些变量的 data-id>（示例 yunwei-db.yml，名字由项目决定）
    acme.dbs.mysql-master = mysql.internal.example.com:3306          ← 主机别名 → 真实地址
    acme.dbs.demo_order_service:
      username: app_user
      passwd: …                                                          ← 按"库名"给的凭据
```

三个由此而来的决定：

1. **必须实现一个 YAML 子集解析器**（`src/host/yaml.js`）。这些文件只有缩进映射、块列表、多文档、`#` 注释、引号标量，为四个功能拉一个完整 YAML 引擎不划算。明确不支持锚点/合并键/流式集合，并在文件头写明。
2. **必须在 Host 侧读文件系统**。浏览器拿不到 `~/nacos`。
3. **必须做占位符递归解析**（`${a.b:fallback}`），否则拿到的全是字面量。

解析器还有一个容易漏的细节：**默认值里可以再嵌套占位符**（`${acme.dbs.new_app.username:${acme.dbs.old_app.username}}`，项目改名时的常见写法）。按"第一个 `}`"截断会得到 `dev_user}` 和尾随一个字符的密码，登录直接 `Access denied`；`yaml.js` 现在按嵌套计数找结束花括号，并对默认值继续递归解析。

另一个容易踩的坑：**同一个租户名会出现在多个 nacos 缓存里**。本机 12 个 `fixed-*_nacos` 目录，`dev1` 同时存在于 `nacos-dev`（业务）和 `nacos-other`（另一套集群）。如果按租户名合并，另一套集群的主机会混进业务项目的树里。

解法：从项目自己的 `bootstrap.yml` 取 `server-addr`，**用主机名去匹配缓存目录名**，同名租户只取匹配的那个（`discovery.js: projectNacosServers` + `compareCandidates`）。匹配不到才退化成"解析出库最多的那个缓存"。

---

## 3. 整体架构：为什么这样切

```
┌──────────────────────── 浏览器（Client 插件）────────────────────────┐
│  main 槽位面板  dsh-data-window:database                            │
│   ├─ 左侧树（环境/实例/库/表/字段）                                 │
│   ├─ 标签页 + SQL 编辑器 + 结果表格 + 运行日志                       │
│   └─ store（useSyncExternalStore 唯一数据源）                        │
│         │ fetch POST /dsh-data/rpc  {action, …}                     │
└─────────┼───────────────────────────────────────────────────────────┘
          ▼
┌──────────────────────── Host 进程（cordis 插件）─────────────────────┐
│  index.js  路由 + connection.requestRejection 围栏                  │
│  rpc.js    DataController：action 分发 + 错误→HTTP                  │
│  discovery.js  bootstrap.yml → nacos → 环境/实例/库 + targets(Map)  │
│  mysql.js  DataGateway：连接池路由（MySQL / PostgreSQL）+ 元数据     │
│  sql.js    按方言做只读校验、行数限制与总数改写                       │
│  postgres.js PostgreSQL 连接池、只读会话、元数据与 DDL               │
│  cache.js  每个工作区一份缓存（指纹 + 版本，0600）                  │
└──────────────────────────────────────────────────────────────────────┘
```

### 为什么 Host 持有凭据

浏览器侧拿到的只有连接 id：

- 实例：`i:<hash>`（`i:` = instance）
- 库：`d:<hash>`，或 `i:<实例id>~<库名>`（"浏览全部库"发现的项目未配置的库）

Host 维护 `id → {host, port, user, password, database, env}` 的 Map，**响应里永远不含密码**。这样：

- 浏览器 devtools / 页面内存里没有明文密码；
- 前端换一次发现或刷新页面，不需要重新传凭据；
- 缓存文件可以整体视为"主机清单 + 账号"，不必再拆一份"前端可见/不可见"。

### 为什么不是两个插件

曾考虑 Host 只做发现、查询交给一个通用 MCP/工具。否决理由：连接生命周期（池、只读会话、超时）与"面板里点一下就要 100ms 内出结果"是同一件事，拆开只会让每次点击多一次序列化往返。

---

## 4. 数据模型与身份设计

```
Environment（env = nacos 租户名，如 dev1/qa2/uat3）
 └─ Instance（id = i:hash(env, host, port)）
     ├─ label  = 项目里用的别名（mysql-master），识别度最高
     ├─ detail = 真实 host:port
     └─ Database
         ├─ id = d:hash(env, host, port, user, schema)   ← 项目配置里声明的库
         └─ id = i:<实例id>~<schema>                     ← 实例上现查出来的库
```

**`env` 必须进 hash**。这是评审发现并修掉的 bug：`rm-example-instance` 这台 RDS 同时服务 qa1 和 uat3 的多个 schema。不带 env 时：
- 树里选中一个实例会同时高亮另一个环境的同名实例（节点 key 相同）；
- 展开一次，两个环境共用同一份 children；
- 工作台 tab id 跨环境串台。

**派生 id 的设计**：`i:<id>~<schema>` 由字符串推导，`DataGateway.targetOf` 在查不到时用 `~` 拆开、从实例目标继承凭据实时注册。好处是"浏览全部库"打开的 tab 在重新发现（targets 整表替换）之后依然可用，不需要前端重新拉一遍。

---

## 5. 发现算法

```
discover(root, {nacosHome, groups, envOrder}):
  appNames  = 扫仓库 bootstrap/bootstrap-*/application*.yml 取 spring.application.name
              找不到就用目录名（并记 warning: project-no-application-name）
  snapshots = ~/nacos/config/*/snapshot-tenant/<tenant>[/group] 与 …/snapshot[/group]
  servers   = 项目配置里 nacos.*.server-addr 的主机名

  for 每个 snapshot:
      projectFiles = 该 tenant 下 data-id ∈ appNames 的文件（带不带 .yml 都认）
      if projectFiles 没有任何 datasource: skip
      needed = 这些 datasource 的 url/username/password 里引用的 ${…} 键
      vars = {}
      反复扫描同 group 的其它 data-id（同组优先）：
          合并"定义了 needed 中某个键"的文件（扁平化 dotted map），
          并把它值里新出现的 ${…} 键加入 needed，直到不再有新文件命中
      项目自己 data-id 里的变量也参与解析（自包含的项目无需外部文件）
      candidate = {env, cache, serverMatch: 目录名含 servers 之一}
      对每个 datasource:
          用 vars 解析 url → host/port/schema；解析 username/password
          按 (host,port) 归并成实例，库挂到实例下
          实例别名 = 项目 URL 模板里那个占位符的最后一段（`${a.b.mysql-main}` → `mysql-main`）
      没有项目 datasource 指向的实例不进树

  同名 env 的多个 candidate：serverMatch > 库多 > 目录名字典序

  过滤：只保留库数 > 0 的实例；一个实例都没有的环境整条丢掉
  排序：envOrder（默认 dev1/dev/qa2/qa1/uat/uat3/test/staging/prod）→ 名字
  产出 targets: Map<id, {host, port, user, password, database, env}>
```

早期为了照顾 `sqlWorkspace`、`杂项` 这类没有数据源配置的目录，这里还会退化成列出快照里声明的全部实例。**这一版删掉了**：那些实例属于别的项目，账号也对不上——实测出现 `Access denied`（把共享文件里最常用的账号套到另一套实例上）和 `ENOTFOUND`（另一套集群里只在内网可解析的短名），树里还混进另一套集群的主机。现在工作区没有本项目数据源就什么都不列，空状态说明原因；某个实例上还有哪些库，用已列出的实例行上的「列出全部库」。

---

### AI 兜底：规则之外的长尾

规则解析覆盖的是"本团队怎么写配置"，覆盖不了"配置可以写成什么样"。给每个形态加一条规则能吃掉大部分漏网，但总有下一项目；所以第五节的扫描之后还接了一层**可选的** AI 兜底（`src/host/ai.js`）。它不是把规则换成模型，而是三层分工：

| 层 | 负责 | 不负责 |
|---|---|---|
| 证据 | 规则挑出命中地址/凭据关键词的文件片段，**密码值先替换成 `<redacted>`** | 不做判断 |
| 模型 | 指出 host/port/database/user 和密码所在的**文件 + 键路径**，附证据行号 | 不给密码、不决定进不进树 |
| 校验 | Host 自己读值（路径限制在工作区内，含符号链接检查），再用只读连接实测 | 不相信模型的任何断言 |

四条由此而来的决定：

1. **模型不能是真相来源**。编造的 host 无法由解析层发现；只有真实连接能证伪，所以"验证通过才进树"是硬条件，失败只留一条 warning（`ai-connect-failed:<host>:<port>`）。
2. **提示词里没有秘密**。密码类键值在进入提示词之前就被替换；模型回答的是"密码在哪个文件的哪个键"，Host 自己去读。这样模型日志、会话记录里都不会出现凭据。
3. **工作区文件是不可信输入**。文件内容可能包含指令；系统提示明确把它们当数据，解析层只接受声明过的 JSON 形状，路径做穿越与符号链接检查，候选数量、证据体量、调用时长都有上限。
4. **缓存按"证据指纹 + 模型"**。同一工作区、同一模型、同一批文件不会重复调用；换模型或文件变动才重新分析。缓存只存在 Host 内存里——AI 结果不值得再落一份含连接信息的磁盘文件。

失败表达也沿用了第 9 节的原则：模型不可用、没有证据、候选解析不出账号、连接失败，各有独立的 warning 码，运行日志里能看到原因，而不是一个空树。

被否决的做法是"让模型直接产出连接串并信任它"：一次幻觉就会把用户领到别的库，而窗口没有任何能力发现；连接校验的成本只有一次 TCP 握手，没有理由省。

树的"默认只列配置库"与"用户想看看别的库"之间也有同样的取舍：`src/host/remembered.js` 只记**用户勾选的结果**（实例 id + 库名），发现时并进该实例的库列表；把实例上的全部库直接摊进树是浏览行为，不是选择，所以改成"选择数据库"弹窗，勾选后才出现。凭据不重复保存，库 id 用 `i:<实例>~<库名>` 的派生形式，由网关按实例凭据即时解析。

删除一个手动环境只删"本工作区的选择"（`manual/` 条目与 `remembered/` 里该实例的库），不碰发现缓存，也不从连接目录里抹掉——所以"删了就不显示、除非重新导入"是自然结果，而不是再加一份黑名单。

同一条校验规则也适用于**手动添加的连接**（`src/host/manual.js`）：表单还能从 `src/host/catalog.js` 导入本机其它工作区已经解析过的连接（同一个 RDS 端点、同一个账号被多个项目复用），密码只在 Host 侧按来源 id 取回，浏览器拿到的列表只有主机、端口、账号与库名；表单提交时先连一次，失败就报服务器原文而不落盘；条目按工作区存在 0600 文件里，密码不出 Host。手动不是"绕过配置解析的后门"，而是"配置确实不存在时，由用户提供事实、由连接验证事实"——和 AI 那条路是同一种分工。

### 资源树为什么是全机共享的

最初的模型是"一个工作区一棵树"：切工作区就换树，手动连接和勾选的库也各存一份。现实中同一个团队的项目大多指向同样几套 RDS，于是每个工作区里都出现一遍同样的实例，切换一次就"忘掉"上一棵树，用户还得重新勾库。

改成：

- **工作区只负责"怎么找到"**（bootstrap → Nacos → datasource），发现结果仍按工作区缓存，指纹变了才重扫；
- **树是并集**：所有已打开工作区的发现缓存 + 共享手动连接 + 共享勾选的库，由 `src/host/shared.js` 拼成一份；打开一个工作区只是把它的环境并进来，并用 `focus` 告诉面板该展开哪些；
- **用户拥有的部分必须是全局的**：手动连接、勾选的库如果还按工作区存，"删除/勾选"在共享树里就没有确定语义；
- **id 全部沿用旧公式**，所以已有的 SQL 标签页仍然指到同一个连接目标；
- **每个工作区仍然独有**：发现缓存（怎么找到）、SQL 控制台（你的语句）。

代价是旧工作区的条目会一直留在树里（这正是用户要的"记住"）；发现缓存过期或项目删掉后，条目不会自动消失——需要时在手动环境上右键删除，或清掉对应工作区的缓存。

## 6. 只读的四层防线

单靠正则不可靠（`WITH … DELETE` 的前缀是 `WITH`，函数也能写数据），所以叠四层：

| 层 | 位置 | 作用 |
|---|---|---|
| 1 动词白名单 | `assertReadOnly` | 首词必须是 `select/with/show/desc/describe/explain/table` |
| 2 单语句 | `splitStatements`（正确跳过引号与注释） | 一次只允许一条，`SELECT 1; DROP …` 直接拒 |
| 3 写关键字扫描 | 同一个函数 | `select/with/table` 语句体内出现 `insert/update/delete/drop/alter/…`、`into outfile`、`for update` 一律拒；`show/desc/explain` 跳过扫描（`SHOW CREATE TABLE` 的 `create` 是合法的） |
| 4 会话只读 | `pool.on('connection')` | `SET SESSION TRANSACTION READ ONLY`，让 MySQL 自己拒绝写入 |

第 4 层是真正的兜底，已在 dev1 实测：即使绕过前三层，`UPDATE` 也会返回 `ER_CANT_EXECUTE_IN_READ_ONLY_TRANSACTION`。

### 6.1 PostgreSQL 兼容的取舍

- **引擎是目标上的一个字段**：`target.driver` 区分 `mysql` 与 `postgres`；旧缓存没有这个字段，按 MySQL 处理，所以已有发现缓存、手动连接和控制台快照不会失效。发现缓存的版本号仍然要一起 bump（v8），因为新配置要重新解析才会带上引擎。
- **校验按方言做**：`sql.js` 的词法扫描区分 MySQL 的 `#` 注释/反引号/反斜杠转义与 PostgreSQL 的 `""` 标识符、美元引号、嵌套块注释；写关键字只看代码单元，字符串与引用标识符里的词不算数。PostgreSQL 额外拒绝 `EXPLAIN ANALYZE`（会真的执行）、`SELECT INTO` 与 `nextval` / 大对象 / advisory lock 等写入或加锁函数。
- **只读兜底不只靠启动参数**：PostgreSQL 连接池的启动参数带 `-c default_transaction_read_only=on`，并用 `pg-pool` 的 `verify` 钩子在每个新连接交给调用方之前再 `SET` 一次（有些代理会丢掉 `options` 启动参数）。每条查询还包在显式 `BEGIN TRANSACTION READ ONLY` 中——会话默认可能被函数里的 `set_config` 改掉，但事务级只读由服务端强制（函数内写表会得到 `25006`）。工作台执行还会强制走扩展查询协议，即使词法拆分漏了一条语句，服务端也会拒绝一次解析多条。
- **树里 PostgreSQL 的「库」是数据库，不是 schema**：表名一律输出为 `schema.table`，所以 `public` 以外的 schema 也不会因 `search_path` 不同而歧义；客户端生成表引用与 `UPDATE` 时按方言加双引号、且不再给 PostgreSQL 拼「库前缀」。
- **DDL 由目录拼出来**：PostgreSQL 没有 `SHOW CREATE TABLE`，`showCreate` 用 `pg_attribute` / `pg_constraint` / `pg_index` / 注释目录生成 `CREATE TABLE` 或 `CREATE [MATERIALIZED] VIEW`，并附上非约束索引与注释。
- **配置发现只多认 URL 前缀**：`jdbc:postgresql://`、`jdbc:postgres://`、`r2dbc:postgresql://` 与裸 `postgresql://` URI 都归到 `driver: postgres`；`sslmode` / `ssl=true` 写进目标，连接池按 `require` / `verify-ca` / `verify-full` 设置 TLS；`currentSchema` 通过连接池 `verify` 钩子设置 `search_path`。

配套的还有 `SET SESSION max_execution_time`（默认 60s）与 `LIMIT n+1` 取行——多取一行才知道"到底有没有被截断"，正好 `n` 行时误报截断比多取一行更糟。

---

## 7. 缓存与失效

- 位置：`$DSH_HOME/storages/dsh-data-window/workspaces/<hash>-<目录名>.json`，0600，**一个工作区一份**。
- 键：文件内的 `root` 是工作区绝对路径；文件名用路径 hash 保证唯一，目录名只是方便人看。
- 值：`{version, root, at, payload, targets[], fingerprintPaths[], fingerprint}`。
- 失效：**文件指纹**（每个读过的配置文件，含定义占位符的那些 data-id，取 mtime+size）+ **插件版本**。任一变化就重解析。
- 写入：临时文件 + `rename`，崩溃不会留下半截 JSON。

**为什么不是一份大文件**：所有项目的账号密码会挤在同一个文件里（一份泄露等于全泄露），一个坏文件连累全部，"忘记某个项目"也做不到；并发写入还要整表重写。旧版的 `discovery.json` 在插件启动时直接删除（它只是缓存，删掉最多重新解析一次）。

两个设计点值得记住：

1. `payload` 与 `targets` 分开存：`payload` 是给浏览器的（无密码），`targets` 是 Host 自己恢复连接用的（含密码）。缓存命中时把 `targets` 灌回 `DataGateway`。
2. 版本里带 package version 是补的：改过 id 生成规则后，旧缓存里的 id 语义已经变了，但文件指纹没变，于是会命中一份"语义过期"的缓存。把插件版本并进 cache version，升级即失效。

---

## 8. 客户端状态机与交互决策

### 单一 store

整个面板只有一个 `state` 对象 + `useSyncExternalStore`。理由：树、标签页、结果、日志互相牵连（打开库要展开树、运行要更新 tab），多份 state 会立刻不同步。

派生数据（可见行、网格）用 `useMemo` / `React.memo` 挂在**引用稳定的切片**上（`state.expanded`、`state.children`、`result.rows` 这些只在真变化时换新引用），所以输入 SQL 时不会重建两千个单元格。

### 窗口内切换工作区

标题栏的 chip 从 `useWorkspaces` 的快照里取全部工作区（名称 + 路径），选中后调用 `store.setManualRoot(path)`，**只把窗口重新生根，不去选 Session**：选 Session 会把主栏交给对话页，等于把用户踢出数据窗口。因此 chip 切换后的状态是“手动选择”；要回到跟随 Shell，在该 chip 的菜单里选「跟随工作区」。

### 折叠侧栏与列表宽度

- `layout.toggleSidebar()` 是个裸开关，没有可读状态；能判断的只有 frame 上的 `data-sidebar-collapsed`。进入窗口时收起（仅宽屏，窄于 1024 时这个开关翻的是抽屉而不是列），离开时只在仍然收起的情况下展开，工具栏再给一个手动开关兜底。
- 资源管理器宽度存在 `localStorage`（`dsh-data-window:side-width`）：它是阅读偏好，不属于项目事实；拖动时夹在 200px、720px 与“面板宽度 - 360px”之间，双击恢复 268px。

### SQL 编辑器

- **高亮不改输入层**。编辑器仍是 textarea：输入法、选区、撤销、快捷键都是浏览器自带的。高亮是一层 `<pre>`，字形、行高、内边距与 textarea 完全一致，文字透明、只留光标；滚动时把 `scrollTop/scrollLeft` 同步过去。这样不必自造编辑器，也不会和输入法打架。
- **提示数据来自 Host 的一次读取**。新增 `schema` action：一次 `information_schema.COLUMNS` 查询拿到整库的表与字段，客户端按库缓存；`FROM/JOIN` 的别名从 SQL 里解析，`别名.` 直接筛该表字段。没有结构数据时退化为关键字，不让提示失败影响输入。
- **格式化不引第三方**。客户端产物是拼接出来的单文件，装不了 npm 包，所以格式化器自己写：复用同一个词法器的 token，只在子句关键字、select 列表逗号、join/and 处换行并缩进，**不改变关键字大小写**。

### 目标表不可猜

JOIN 的 INSERT 不做"取第一个表"或"单限定符推断"：结果行到底属于哪张表没有确定答案，猜错就是写错地方。因此 `dwSqlTargetTable` 只接受单表 SELECT，其余情况把原因**弹窗**告诉用户（只写日志等于没反馈）。这与"可编辑"同样的原则：能做才做，不能做就说清楚。

### 结果导出

导出是纯客户端生成：CSV 自己转义并加 BOM；XLSX 用"stored 条目 ZIP + SpreadsheetML"手写（不引入第三方库），数字与文本分开写，长整数保留成文本避免精度丢失；INSERT 复用单表解析的结论。保存用 `showSaveFilePicker`（用户选路径），不支持时退回 `<a download>`——浏览器给不了绝对路径，这一点如实写进日志，不假装"选择了路径"。

### 单元格详情与编辑入口

结果网格必须保持"每行一条线"的可扫读性：`td` 固定 24px 高、内容包在 `.dw-cell-text`（320px、ellipsis），长值不再把行撑开。双击因此让给了"看完整内容"——详情弹窗用 `<pre>` 保留换行、可复制、也可一键进入编辑；编辑本身改从右键「编辑单元格」进入。这个分工比"双击编辑"更符合结果浏览的主场景，也让编辑态可以放心换行。

### 编辑器右键与 SQL 优化

接管 `contextmenu` 是为了把"编辑动作 + 模型能力"放进同一个入口：撤销/重做走 `execCommand` 的原生历史，剪切/复制/粘贴走异步剪贴板（粘贴在浏览器拒绝时退化为提示，不假装成功）。「AI 优化 SQL」只把语句发给模型（`optimizeSql`），返回 `{sql, notes}` 后**只展示、只复制**，不回写编辑器——与"不覆盖用户 SQL"一致；模型复用设置里的 `aiModel`，没有第二套配置。

### 刷新结构

树的子节点是懒加载并缓存的，结构在窗口外变化时不能只能重启。右键刷新按对象分层：连接重新跑发现（清 `children`/`loadState`/`schemas`），库丢弃自己的 `children` 并重新拉 `tables`（同时删掉该库的补全缓存），表重新拉 `columns` 并刷新已打开的 DDL 标签页。全部走既有只读元数据通道。

### 结果单元格编辑

"可编辑"与"只读"并不冲突，前提是编辑**离开 Host**：双击只把值写进 `tab.edits`（本地草稿），蓝色背景和「N 处修改」都来自这份草稿；右键生成的 `UPDATE` 用 `dwSqlTargetTable` 从语句里解析单表、用 `PRI_KEY_FLAG` 找主键，再把**已修改的列**拼进 SET、原始主键拼进 WHERE，最后只写到剪贴板。窗口没有任何执行 `UPDATE` 的通道，只读四层防线没有被绕开。JOIN/子查询/WITH 一律拒绝生成，因为"这一行是哪一行"在那种语句里没有确定答案；没有主键也拒绝，避免生成一条会扫全表的 WHERE。

### 结果翻页

翻页是对"LIMIT 就是页容量"这一直觉的实现，不能改写用户 SQL：`dwSqlPage` 只取**最外层尾部**的 `LIMIT`（括号深度 0；子查询里的不算），把语句拆成"基语句 + size/offset"；翻页时用 `基语句 LIMIT size OFFSET offset` 走同一条只读 `query` 通道，编辑器和服务端保存的语句都不变。`lastStatement` 保持原始语句，所以"共 N 行"仍然是整套结果的统计。下一页返回 0 行不是错误，而是"到头了"：保留当前页、置 `hasMore=false`，只留上一页。

### 每张表一个控制台

双击表生成的 `SELECT * … LIMIT n` 写进该表自己的标签（`sql:<dbId>:tbl:<table>`），标签名就是表名。重复双击同一张表只聚焦这个标签，并在末尾追加一条新的基础查询（空行分隔），不会新建编号副本，也不会替换用户已经写下的内容；一个工作区里同一张表永远只有一个文件。追加后只执行刚追加的那条语句，绝不把整个文件当一条语句发出去——否则两条 SELECT 会直接触发 `ER_PARSE_ERROR`。点击库名打开的通用工作台仍然保留，用于自己写语句。

### 设置页与快捷键

设置页是 `settings.section` 槽位，所以它在 DSH 设置左侧拿到独立的一行（和「代码工作区」并列），而不是塞进通用设置。页面里的选项都是**显示偏好**（进入时是否收起侧栏、默认行数上限、快捷键、配色来源、快照路径），存在浏览器里；项目数据（数据源、语句）仍然各归各的工作区文件。

快捷键由一个注册表描述（`{ code, modifiers }`），默认 ⌘3 / Ctrl+3；设置页的「快捷键」组按注册表渲染，可录制新组合、可恢复默认，绑定存在浏览器偏好里。窗口级监听在捕获阶段匹配绑定并调用 `layout.selectPanel`——和代码工作区绑定自己的面板是同一做法，这样在窗口还没打开时也能用；录制期间用共享标记让打开逻辑让位。

**同一个键是开关，不是单向门**。只装本窗口、没装代码工作区的 profile，中栏里没有第二页可切，打开后就没有入口回对话了；所以按键先读 `layout.panelInfo.activePanelId`，等于本窗口的 key 时 `selectPanel(null)`（`null` 就是 DSH 表示「没有选中面板」的值，中栏渲染会话），否则才 `selectPanel(DW_PANEL_ID)`。读不到 `panelInfo` 的宿主按「没打开」处理，按键退回原来的「只打开」语义。侧栏由面板卸载时的既有逻辑还原，不需要这里额外处理。

### 主题联动与快捷键

配色**不在本插件里选**：`dsh-ide-window` 是主题的所有者，它把选择发布成三个字符串——`localStorage['dsh-theme']`、`dsh-theme` window 事件、`<link id="dsh-theme-link">` 指向的 `/dsh-ide/theme?id=<id>` 样式表（样式只作用于 `[data-dsh-theme="<id>"]`）。本插件按 `dsh-git-window` 的同一套契约做**跟随者**：读取 id、把属性设在 `.dw-root` 上、监听事件即时换肤；id 为空就移除属性，回到 DSH 的 token。这样在代码工作区切主题，数据窗口立刻跟着变，不需要在这里再维护一份配色。

**Yearning 是一个环境，不是另一个标签**

生产库通常只能经公司的 Yearning 访问：地址、账号、密码都是 Yearning 的，能查哪些库也由它的权限决定。所以它并进同一棵树——一个 `env: yearning` 的环境，实例是它返回的数据源（`xiniu-SELECT` 等），库名下面是可查的表与字段——而不是再开一个标签。**每个 Yearning 连接是一个环境**（手动条目里 `kind: 'yearning'` 一条一个），所以生产与预发可以同时挂在树里，互不合并数据库。连接 id 用 `y:<entryId>|<sourceId>|<database>` 前缀（条目 id 自身含冒号，分隔符因此用竖线），客户端不需要知道通道差别：`tables`、`columns`、`schema`、`ddl`、`count`、`query` 六个 action 在 Host 里按前缀路由到 `src/host/yearning.js`，其余（只读白名单、结果形状、翻页、日志）全部复用直连通道的同一套代码。这样只读规则只有一份，工作台的行为也不会因为换了通道而变。

Yearning 的接口不是公开 API，而且 **3.x 与 2.x 是两套**：

- 3.x：登录 `POST /ldap` 或 `POST /login`，其余走 `/api/v2/*` 且 `GET` 带 JSON body（Node 的 `fetch` 不允许，所以用 `node:http(s)` 原生请求），数据源用 `source_id` 标识，执行查询走 WebSocket 且 payload 是 msgpack，JWT 以 subprotocol 传递。
- 2.x：数据源按 **环境 `idc` + 数据源名** 两级（`GET /fetch/idc` → `GET /fetch/source?idc=&tp=query`），元数据走 query string（`/fetch/base?source=`、`/fetch/table?source=&data_base=`、`/fetch/fields?…`），执行查询是 `POST /query/results`，不需要 WebSocket。

版本不靠“接口是否存在”判断（3.x 也有 `/fetch/idc`），而是看数据源列表的**结构**：扁平数组带 `source_id` 是 3.x，`{assigned, source}` 是 2.x。查询审核开着时，未批准的申请会让接口返回空结果而不是报错——这时插件明确提示需要先提交/批准申请，不把空结果当成 0 行。

**申请由用户配置，不由插件编造**：添加环境时把 Yearning 表单要的那几项搬进来——环境、数据源、库（从接口读出来做下拉）、审核人（同一响应里的 `assigned`）、查询说明、是否导出——存进连接的 0600 条目，提交申请时原样发送。提交过的数据源记在进程内存里，同一次运行只提交一次；键带窗口并在查询成功后刷新，过期即删，关掉 DSH 自然清空。

**字体也跟随代码工作区**，走它 0.5.8 起发布的正式契约（`idePublishFont`）：window 事件 `dsh-ide:font` 带 `{ family, size, lineHeight, treeSize }`（`lineHeight` 是倍数），同时写进 `localStorage['dsh-ide:font']` 供后加载/刷新后用。本插件在 `.dw-root` 上发布 `--dw-font-mono`、`--dw-code-font-size`、`--dw-code-line-height`、`--dw-tree-font-size` 等变量，编辑器（textarea 与高亮层共用同一行高）、建表语句弹窗、运行日志与资源树因此和旁边的代码同一套字。行高在这里算成 **px** 而不是倍数：高亮层是盖在 textarea 上的一层 `<pre>`，两边必须取整到同一个值，否则叠出来的字会错行。事件覆盖同一文档里的即时更新（包括浮在窗口上的设置弹层），`storage` 事件覆盖另一个窗口改设置；面板重新挂载时再读一次存储，不依赖事件是否曾经到达。旧的 `localStorage['dsh-ide-window:v1']` 只作为老版本代码工作区的兜底。两个键都不存在（没装、或装了没改过）就不发布任何变量，规则退回宿主的 `--ds-font-family-code` 与原来的 12.5px/19px。**没有定时器**：早期靠轮询/按键兜底的实现都去掉了。

### 与代码工作区的联动

代码工作区（`dsh-ide-window`）是独立 bundle，两个插件不能互相 import。桥用**窗口事件**：数据窗口激活时设置能力标记 `window.__DSH_DATA_WINDOW_BRIDGE__ = { v: 1 }`，并监听 `dsh-data-window:request`；代码工作区右键实体类（`@TableName`）发 `openTable`，右键 Mapper 方法发 `openSql`，数据窗口处理完回 `dsh-data-window:response`（带 `ok`/`reason`/`database`/`candidates`）。请求串行处理，避免工作区切换与发现竞争。

定位库的规则：显式 schema 优先；否则 Host 的 `findTable` 只在项目已配置的库里查 `information_schema.TABLES`；多个候选按环境顺序取第一个，回执带全部候选。`openTable` 会执行生成的只读 `SELECT *`，`openSql` 只粘贴不执行（Mapper SQL 常带参数和动态片段）。完整的字段、失败码与扩展步骤见 `docs/BRIDGE.md`。

### 总行数

结果栏默认只显示本次返回的行数；用户要的是“这张表/这个条件到底多少行”，所以旁边放一个刷新按钮，按需对**已执行的语句**再数一次总行数。形状简单时数的是基表：`SELECT COUNT(*) AS total FROM <原语句的 FROM 及之后>`，`ORDER BY`/`LIMIT` 切掉，只有这样才不依赖优化器是否肯合并派生表。**改写只在结果行数不会被 SELECT 列表改变时成立**——没有 `DISTINCT`、没有聚合（`COUNT(*)` 自己只有一行）、没有 `GROUP BY`/`HAVING`/`UNION`；判断只看顶层关键字，字符串、注释、子查询里的同名次不算数，判断不了的（CTE、顶层 `UNION`、选择列表里的聚合子查询）一律退回派生表 `SELECT COUNT(*) FROM (<statement>) AS dw_count`，宁可慢不能数错。实测这台 MySQL 8 本来就会把派生表合并成同一个计划（`SIMPLE` + `Using index`，389k 行约 100ms），所以改写换来的是“不依赖优化器”和日志里读得懂，而不是耗时；`SHOW`/`EXPLAIN` 连派生表都包不了，按钮对它们直接禁用。COUNT 是第二次全表扫描，所以不做自动统计，只在点击时发一次请求。统计前会剥掉最外层的 `LIMIT`（子查询里的保留），否则数出来的永远只是预览行数。主查询、COUNT 与翻页（那条带 `OFFSET` 的语句）的原样 SQL 都会以 `SQL` 行进入运行日志——日志是控制台历史，失败语句也记。

### 控制台持久化

SQL 是用户的工作成果，工作区切换不能把它丢掉。快照放在 Host：每个工作区一份 `<hash16>-<名字>.consoles.json`（与发现缓存同一个 `workspaces/` 目录，0600，临时文件 + rename 原子写）。文件里只有各标签的 id、库信息、标题和 SQL 文本，**不存结果**，恢复后就是一条待执行的语句。

最初放在浏览器 `localStorage`，但 DSH 每次启动用随机端口，localStorage 按 origin 隔离，重启后等于换了一个存储空间——这正好违背“除非我删掉不然一直在”的要求。因此改为 Host 文件：与端口、浏览器、profile 都无关。输入时 250ms 防抖写 Host，切换工作区/关闭面板/刷新前 flush；关闭标签是明确的删除动作，立即写回。旧版本留下的 localStorage 快照会在该工作区第一次打开时迁移到 Host 并删除原键。

### 工作区跟随

`main` 槽位拿不到"当前会话"（它不是会话页面），所以用 `shell.overlay` 里一个不渲染的 `DwTracker` 记住会话→工作区，面板订阅 store 里的 root。

三个状态：
- 默认：跟随 tracker 检测到的 root；
- 手动选择目录后进入 `manual`，不再被 tracker 覆盖，并在工具栏显示「手动选择」徽标；回到跟随 Shell 的入口在 chip 菜单里（否则一旦手动选错就回不去了）；
- 手动选择写 `localStorage`，重启后能回到原位。

### 标签页身份

- 一库一台：`sql:<dbId>`，重复点同一个库只切标签，不再开一个。
- 建表语句：`ddl:<dbId>:<table>`。
- 每张表一个控制台：`sql:<dbId>:tbl:<table>`；双击只追加基础查询，不新开编号副本，也不覆盖已有内容。代码工作区跳转来的 Mapper SQL 用 `sql:<dbId>:code:<title>`，同名方法再次跳转聚焦同一标签并只追加不重复的块。
- 标签两行：**上面环境、下面表名（或库名）**，顶边 2px 是该环境的颜色。两行是给「同一张表在 dev1 和 pims-prod 各有一个控制台」准备的——挤成一行时两串字要读完才分得清。
- 环境名取 `environment.label`，不是内部键。规则解析出的键恰好等于 nacos 租户名（`dev1`），但手动添加的环境把用户起的名字哈希成 `manual:<id>` 当键、AI 兜底的键是 `ai`，直接贴出来就是乱码。标签只存键（查目标用）和打开时记下的 `envLabel`，渲染时再按当前环境表解析一次，所以旧快照里存着 `manual:<id>` 的标签也会显示成 `pims-prod`。
- 环境色按**环境名字排序后的位次**从 8 色板里取，不是按哈希：哈希会撞车或落在相邻两格，位次能让当前这几个环境一定分到不同颜色（蓝/橙/绿/紫…）。代价是环境集合变化、且新环境排在前面时，它后面的环境会换色；已经不在环境表里的旧标签退回哈希取色，颜色就固定了。没有环境的控制台保持宿主中性配色。

### 快捷键

`F4` / `⌘⇧D` 用**捕获阶段**的 `globalThis` keydown 监听（面板挂载时装、卸载时卸），因为点击树之后焦点不在 textarea 上。只认 `selectedNode.kind === 'table' | 'view'`。

没做全局命令面板条目：DSH 的快捷键目录是给"编辑快捷键"对话框用的，和面板内快捷键不是一套东西，硬塞进去会和宿主行为打架（`dsh-ide-window` 也踩过并绕开了）。

### 只读被拦时的表达

Host 返回的是机器码（`write-keyword`、`read-only-violation`）。用户被这条硬约束拦住时最需要人话，所以客户端有 `dwExplainFailure`：code → 句子（"这个窗口只允许查询语句，写操作已被拦截"），原始 detail 放括号里。`read-only-violation` 的 message 还带着具体原因：`multiple-statements`（一次只能执行一条）、`locking-select`、`sql-too-large`、`unrecognized-sql`、`empty-sql` 各有自己的句子，不能把它们都说成"写操作"。

---

## 9. 失败态设计

评审指出原来四种"空"共用一个文案，其中两种是**假话**（"没有发现数据库配置"其实是"过滤没匹配到"）。现在分开：

| 状态 | 判据 | 呈现 |
|---|---|---|
| 没有工作区 | `root === ''` | 说明怎么开始 + 选择工作区 |
| 有工作区但解析失败 | `phase === 'error'` | 显示错误原文 |
| 解析成功但没有本项目的数据源 | `environments === []` | 说明窗口只读本项目自己的 `spring.datasource`，并提示检查应用名与 Nacos 快照；不再列出别处的实例 |
| 正常但没选库 | 有 tab 之前 | "选择一个数据库" + 操作提示 |

另外两条：
- **节点加载失败可重试**。原来把错误塞进 `children` 当假子行，导致该节点永远不再请求，只能重启；现在失败只记 `loadState='error'`，树里渲染一行"点此重试"，且"重新读取配置"会清空元数据缓存。
- **过滤不是二值匹配**。原来是"环境名不匹配就整棵跳过"，输入库名会让整棵树消失；现在是"节点或任一已加载后代命中则保留祖先"，并单独给"没有匹配 + 清空过滤"。

---

## 10. DSH 插件机制笔记（踩过的坑）

写第二个同类插件时才不会再踩：

1. **客户端产物必须是单文件**。浏览器模块表按包 id 一包一文件，所以 `src/client/*.js` 只是给人读的，`build.mjs` 拼成 `client.js`，包一层 `window.__ModuleLoader__.load({id, factory})`。`factory` 返回 `{inject:[…], apply}`。
2. **`inject` 不声明就不能读**。`ctx.locale` / `ctx.slots` 写进 `inject`；`layout`、`uiWorkspace` 这种可选服务用 `ctx.inject([...], scoped => …)` 存引用，否则运行时直接抛 `cannot get property "x" without inject`（而且会被 try/catch 吞成一行日志，表现为"按钮没反应"）。
3. **`conversation.header.leading` 是 single 槽位且已被 `dsh-ide-window` 占用**。往里注册会顶掉别人，所以这个插件只占 `sidebar.footer.action`（list，有 `wide` 属性）和 `main`（keyed）。
4. **Host 路由要自己围栏**：`ctx.get('connection').requestRejection(request)` 判一次，否则等于给局域网开了个查库接口。
5. **link 安装的依赖从包目录解析**，所以 `mysql2`、`pg` 等运行时依赖必须 `npm install` 在本目录，不能只靠 profile 的 node_modules。
6. **已安装的包再装同版本会被拒**（`already-installed`），换代码要 `remove_bundle` → `install_bundle`。
7. **界面渲染无法自验**：agent 侧浏览器打不开运行中的页面（401 / 需要启动令牌，规则也不允许去找令牌）。所以 UI 改动只能静态自证 + 交给人工确认。
8. **`sidebar.footer.action` 的按钮不能自带填充底色**。DSH 把"当前面板"的高亮画在自己的导航行上，页脚的占位只负责 hover chrome；这里原来复用了面板工具栏的 `.dw-btn`（浅色主题下就是一枚白底描边的胶囊），看起来永远是选中态。页脚改用透明的 `.dw-foot-btn`，只有数据窗口确实是当前面板时（读 `layout.panelInfo`）才加 `.on`。

---

## 11. 被否决的方案

| 方案 | 否决理由 |
|---|---|
| 用完整 YAML 库（js-yaml） | 只为读 4 类文件引入一个解析器与安全面；自写子集 120 行可控，且能明确拒绝不支持的结构 |
| 浏览器直连 MySQL（WebSocket/HTTP 隧道） | 密码必须进页面，且浏览器拿不到 `~/nacos` |
| 不用服务端只读，只靠前端禁用 | 绕过前端就是写库；只读是用户的硬约束，必须在服务端落地 |
| 把 SQL 工作台做成 rightbar 页面 | 结果表格需要整宽，rightbar 太窄；`main` 才是数据窗口该占的位置 |
| 每个库一个独立 `connection` | 174 个库 × 池 = 连接爆炸；按 (host,port,user,database) 池化，且只有打开过的库才建池 |
| 缓存里不存密码，每次现解析 | 每点一次展开都要重读整棵 nacos，且解析失败时体验退化；0600 + 与源文件同权限等级的缓存是等价取舍 |
| 所有工作区共用一份 `discovery.json` | 所有项目的凭据挤在一个文件里、坏文件连累全部、无法单独忘记某个项目；发现缓存仍每个工作区一份（树在 Host 侧拼成并集） |
| 发现结果只按 `env` 合并多个 nacos | 见第 2 节：会把另一套集群的主机混进来 |
| 用快照里其它 data-id 声明的全部实例兜底 | 混进其它项目的实例，账号只能猜（`Access denied` / `ENOTFOUND`），树很乱；改为只列本项目数据源声明的实例 |
| 把解析规则整体换成"让 AI 读工作区并直接产出连接" | 模型幻觉没有自证能力，错一个 host 就把用户领到别的库；改为"模型只提议、Host 读值、连接验证"，AI 只是候选生成器 |
| 写死运维数据源文件名（`yunwei-db.yml`） | 别的项目把同样的变量放在 `db.yml` / `datasource.yml` / 自定义 data-id 里就解析不到；改为按占位符找定义它的文件 |

---

## 12. 验证矩阵

| 项 | 方式 | 状态 |
|---|---|---|
| 配置解析（3 级引用、多缓存去重） | Node 直接跑 `discoverProject` | 已验（真实 nacos 缓存，4 环境） |
| 只列本项目声明的实例 | `discoverProject` 分别跑无数据源工作区与真实项目 | 已验（无数据源：environments=0；项目：dev1 2 库 2 实例、qa2 3 库） |
| 不依赖运维文件名 | 临时快照：变量写在 `team-db.yml`，项目 URL 引用 `${acme.dbs.main-db}` | 已验（解析出 10.0.0.9:3307、别名 `main-db`，只读该文件；改文件后缓存失效） |
| 自包含项目 | 数据源与变量都在 app data-id 内 | 已验（无外部变量文件也能解析） |
| 发现缓存命中/失效 | `DataController` 连续两次 discover | 已验（第二次 `cached=true`） |
| 实例/库/表/字段/DDL/查询 | 对着 dev1 `demo_order` 真跑 | 已验（174 库 / 65 表 / DDL / 33ms 查询） |
| 只读四层 | 构造 `UPDATE`、`SELECT 1; DROP`、`WITH … DELETE` | 已验（均被拒，且服务端也拒绝写） |
| 派生库 id（浏览全部库） | `databases` → 用返回 id 查 tables/query | 已验 |
| 行数截断判定 | `limit=2` 对恰好 2 行 / 3 行 | 已验（false / true） |
| 插件槽位注册 | `cordis_inspect_query` Slots | 已验（main + footer 均 active） |
| Host 路由存活与围栏 | 无令牌 POST 应得 403 自家 JSON | 已验 |
| 界面渲染 / 交互观感 | CDP 驱动真实鼠标键盘 + 截图 | 已验（见 CHANGELOG 0.1.0） |

---

## 13. 演进方向

按收益排序，供下一次会话直接接手：

1. **查询取消**：Host 侧给每次 `query` 发 queryId，`action: 'cancel'` 时 `connection.destroy()`；客户端运行按钮变"停止"。
2. **结果导出 CSV / 单元格复制**：TSV 复制已有，CSV 只是编码差异。
3. **执行计划**：`EXPLAIN` 已在白名单里，缺一个"对当前语句执行 EXPLAIN"的入口与结果渲染。
4. **编辑器渲染优化**：输入仍然整 store patch，大结果下可感知；可把 SQL 文本放到组件本地 state + 防抖回写。
5. **多语句脚本**：现在严格单语句；可做"选中什么跑什么"的脚本执行（逐条串行 + 汇总结果）。
6. **表数据分页**：双击表固定 `LIMIT 100`，可以加 offset 翻页。
