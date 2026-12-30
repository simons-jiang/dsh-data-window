# 与代码工作区的联动契约

`dsh-data-window` 提供能力，`dsh-ide-window` 调用。两个客户端 bundle 不能互相 import，所以用**窗口事件**通信——和 `dsh-theme` 主题契约同一风格。本文是契约的唯一权威版本；代码工作区仓库的改动以这里为准。

## 能力标记

数据窗口插件激活时设置：

```js
window.__DSH_DATA_WINDOW_BRIDGE__ = { v: 1 }
```

代码工作区在渲染菜单前检查 `v === 1`；没有标记就不显示菜单项。插件卸载时删除标记。

## 请求

```js
window.dispatchEvent(new CustomEvent('dsh-data-window:request', {
  detail: {
    v: 1,
    id: crypto.randomUUID(),
    action: 'environments' | 'openTable' | 'openSql',
    root: '/absolute/workspace/path',
    // openTable / openSql：用户先选过环境就带上；空着按下面的旧规则挑
    env: 'dev1',
    // openTable
    schema: 'bw_order',        // @TableName("schema.table") 时有
    table: 'after_sale_order',
    // openSql
    sql: 'select ...',
    title: 'PurchaseOrderMapper.countGroupByStatus',
  },
}))
```

- `root` 必须是绝对路径；数据窗口会**永久切换**到该工作区（和手动切换工作区一致）。
- `environments`：只查不跳转，返回这个工作区发现到的环境（见下一节「先选环境」）。
- `openTable`：定位表所在库，打开/聚焦该表的专属标签，追加并**执行**一条基础查询 `SELECT * FROM \`schema\`.\`table\` LIMIT 100`。
- `openSql`：打开/聚焦以 `title` 命名的标签，把 SQL **粘贴**进编辑器并聚焦；不自动执行（Mapper SQL 通常带 `#{...}` 与动态片段）。
  粘贴前会按编辑器「格式化」按钮的同一套规则（`dwFormatSql`）格式化一次——调用方给的是一行式 SQL，不排版根本读不动；头部的 `-- defaults: …` / `-- unresolved include: …` 注释会原样保留。格式化返回空时按原样粘贴。
- 请求串行处理，避免工作区切换与发现过程互相竞争。

## 先选环境（`environments` + `env`）

一个工作区可能配了多套环境（dev / test / prod…）。调用方**跳转前**先问一次：

```js
// 1) 问环境
dispatch({ v: 1, id, action: 'environments', root: '/abs/ws' })
// 回执
{ v: 1, id, action: 'environments', ok: true, root: '/abs/ws',
  defaultEnv: 'dev1',
  environments: [
    { env: 'dev1', label: '开发', databaseCount: 6, default: true },
    { env: 'test', label: '测试', databaseCount: 4, default: false },
  ] }
```

调用方按条数决定：0 或 1 套直接用（1 套时带上它的 `env` 也行），多套就弹列表让用户选，
然后把选中的 `env` 一并带上做 `openTable` / `openSql`。

```js
dispatch({ v: 1, id, action: 'openTable', root, env: 'test', schema, table })
```

- `environments` 和 `openTable` 一样会切到该工作区（不然报的是别的项目的环境），
  只是**不打开标签、不执行 SQL**；用户取消列表时工作区已经切过去了，属于预期。
- 带了 `env` 就**只在这个环境里**找表/挑库：这个环境没有表时回执 `env-not-found`
  （带 `env` 与全部 `candidates`），不会悄悄换到别的环境。
- 不带 `env` 时保持原来的顺序（候选第一个；`openSql` 优先本项目发现的库）。

## 回执

```js
window.dispatchEvent(new CustomEvent('dsh-data-window:response', {
  detail: {
    v: 1,
    id,                 // 与请求一致
    action,
    ok: true,
    database: 'bw_order',
    env: 'dev1',
    instanceLabel: '…:3306',
    tabId: 'sql:d:…:tbl:after_sale_order',
    candidates: [{ dbId, database, table, driver, env, envLabel, instanceLabel }],
  },
}))
```

失败时 `ok: false`，`reason` 为机器码：

| reason | 含义 |
|---|---|
| `unsupported-version` | `v` 不是 1 |
| `invalid-root` / `invalid-table` / `empty-sql` | 请求字段不合法 |
| `workspace-timeout` / `discovery-failed` | 工作区发现未完成或失败 |
| `no-datasource` | 工作区没有解析到数据源 |
| `table-not-found` | 所有已配置库里都没有这张表 |
| `env-not-found` | 点名了 `env`，但这个环境里没有这张表/没有库（回执带 `env`，`openTable` 还带 `candidates`） |
| `query-failed` | 基础查询执行失败（`error` 带原始信息） |
| `unknown-action` / `timeout` | 未知动作 / 调用方等待超时 |

请求方按 `id` 匹配回执；建议 2s 超时，超时按“数据窗口未响应”提示。

## 库的定位

1. `@TableName("schema.table")` 带 schema → 直接用；
2. 否则调用 Host `findTable({ root, table, schema? })`，只在项目已配置的库里查 `information_schema.TABLES`，返回候选；
3. 多个候选时按**环境顺序取第一个**，回执里带全部 `candidates`，调用方可提示用户；
4. 没有候选 → `table-not-found`。

`openSql` 不查表，按这条顺序选库：

1. 请求带了 `schema` → 精确匹配该库；
2. 否则**只在本工作区发现出来的库**里取第一个（资源树是全机共享的，同一个实例下还挂着别的项目的库；`shared.js` 会给本项目发现的库打 `inWorkspace: true`）；
3. 本工作区一个库都没发现（比如只有共享/手动连接）→ 退回全量列表的第一个。

## 只读边界

桥只负责打开控制台、粘贴文本、执行生成的只读 `SELECT`。所有真正发往 MySQL 的语句仍然经过 Host 的只读网关（白名单 / 单语句 / 写关键字 / `SET SESSION TRANSACTION READ ONLY`）。`openSql` 从不自动执行外部传入的 SQL。

## 添加动作

1. 在 `src/client/07-bridge.js` 的 `dwBridgeHandle` 加分支；
2. 请求/回执字段只增不改，保持 `v: 1`；破坏性变更升 `v` 并在代码工作区侧做兼容；
3. 更新本文和 `CHANGELOG.md`。

## 手工验证

```js
window.addEventListener('dsh-data-window:response', (event) => console.log(event.detail))
window.dispatchEvent(new CustomEvent('dsh-data-window:request', {
  detail: {
    v: 1, id: 'probe', action: 'openTable',
    root: '/path/to/workspace', schema: 'bw_order', table: 'after_sale_order',
  },
}))
```

`openTable` 的成功回执应包含 `ok: true`、`database`、`tabId`，并且数据窗口已打开该表标签。
