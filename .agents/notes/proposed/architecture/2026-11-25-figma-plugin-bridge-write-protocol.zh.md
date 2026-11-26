# Agent Note: Figma 插件桥写入协议

Status: proposed

[English](2026-11-25-figma-plugin-bridge-write-protocol.md) | 中文

## 问题

设计机器人通过 `127.0.0.1:3845` 的本地 Dev Mode MCP 服务器读取 Figma：设计上下文、变量与截图。该服务器不暴露写工具——没有 `use_figma`，没有 `create_new_file`——因此写画布需要第二条通道，在已打开的文件里驱动 `figma.*` 插件 API。

插件的沙箱结构把问题一分为二。main 沙箱持有 `figma` 全局对象但没有网络；UI iframe 有网络访问，但只能通过 `postMessage` 到达 main 沙箱。因此 relay 进程是面向 agent 的接口与插件唯一能相遇的位置。

有一项能力在这条通路上做不到。插件无法新建 Figma 文件：`figma.createPage()` 只在已打开的文件里增加页面，而文档化的 REST 文件端点只读取文件、节点、图片与元数据——其中的写操作仅限评论与变量。本地协议若宣称支持 `create_new_file`，就无法兑现。

若没有统一信封，每次画布操作都会变成一次性脚本，读词汇（MCP 工具）与写词汇会逐渐分叉。

## 提案

增加一个本地 relay，具备两个面：面向 agent 的 MCP 工具，以及面向 Figma 插件的一条 WebSocket。relay 拥有协议；插件拥有 `figma.*` 执行。端口是配置项，默认 `3846`，与 `3845` 上的 Dev Mode 服务器错开。

### 拓扑

```text
agent / model
  │ MCP stdio: figma_file_bind, figma_page_create, figma_node_create, …
  ▼
relay process — WS server on localhost:3846
  │ envelope v1
  ▼
plugin UI iframe ──postMessage──▶ plugin main ──▶ figma.*
```

每个 MCP 工具映射到一个 `op`。MCP 层除参数校验与能力过滤外不做翻译；一个 op 的含义只在此处定义一次。

### 信封

```json
// request
{ "v": 1, "id": "01J9Z8Q3K7", "op": "node.create", "args": {},
  "dryRun": false, "idempotencyKey": "", "timeoutMs": 15000 }

// reply
{ "v": 1, "id": "01J9Z8Q3K7", "ok": true, "result": {}, "warnings": [] }
{ "v": 1, "id": "01J9Z8Q3K7", "ok": false,
  "error": { "code": "FONT_UNAVAILABLE", "message": "Inter/Medium is not available",
             "retryable": false, "detail": { "path": "/children/0" } } }
```

`id` 由 relay 生成 ULID，因此超时之后到达的重试与新请求可以区分。`v` 是协议版本；插件在握手中报告不同的大版本时，relay 拒绝连接。

WebSocket 在任一 op 之前先进行一次握手：

```json
{ "v": 1, "id": "01J9Z8Q3K7", "op": "hello",
  "args": { "token": "<run token>", "protocol": 1, "pluginVersion": "0.1.0" } }
```

在成功 `hello` 之前的其他任何 op 都以 `UNAUTHENTICATED` 失败。

### 写操作

| op | 用途 | 参数 | 结果 |
|---|---|---|---|
| `file.bind` | 绑定已打开的文件并报告插件能力 | — | `fileKey`、`fileName`、`currentPageId`、`pages[]`、`capabilities` |
| `page.create` | 在已打开文件中增加页面 | `name`、`index?` | `pageId` |
| `node.create` | 在父节点下创建一棵声明式子树 | `parentId`、`spec` | `rootId`、`created[{path,nodeId}]` |
| `node.update` | 修改属性、变更父级、绑定变量 | `nodeId`、`props` | `nodeId` |
| `node.delete` | 按 id 删除节点 | `nodeIds[]` | `deleted`、`missing` |
| `variable.upsert` | 批量创建或更新集合、模式、变量与按模式的值 | `collections`、`variables`、`values` | `tmpIdToId` |

`file.bind` 没有对应的 `file.create`。在本地方案里，“新文件”就是在已打开文档中 `page.create`；要产出真正的新文档，只能由人复制模板，或改用云端 MCP，两者都在本协议之外。

`variable.upsert` 有意对齐 REST 的 `POST /v1/files/:key/variables` 请求体——`variableCollections`、`variableModes`、`variables`、`variableModeValues`——使同一套心智模型可以延续到未来的云端实现。

### 指令体

`node.create` 接收一棵树，而不是一连串节点调用。结果中的路径让 agent 无需预先分配 id 就能引用自己创建的内容：

```json
{ "op": "node.create",
  "args": {
    "parentId": "0:1",
    "spec": {
      "type": "FRAME", "name": "Home / Hero",
      "box": { "x": 0, "y": 0, "w": 1440, "h": 900 },
      "layout": { "mode": "VERTICAL", "gap": 32, "padding": [64, 80],
                  "align": ["CENTER", "MIN"] },
      "fill": "#0E0E10", "radius": 0,
      "children": [
        { "type": "TEXT", "name": "Eyebrow", "text": "TOMATO AI DESIGN",
          "style": "Heading/XL", "w": "FILL" },
        { "type": "FRAME", "name": "Card", "w": "FILL", "h": 240,
          "radius": 16, "fill": "var:Semantic/surface/card" }
      ]
    }
  } }
```

```json
{ "ok": true,
  "result": { "rootId": "12:3",
              "created": [ { "path": "/", "nodeId": "12:3" },
                           { "path": "/children/0", "nodeId": "12:4" } ] } }
```

spec 词汇是封闭集合，与 `node.update` 共用：

| 键 | 取值 |
|---|---|
| `type` | `FRAME`、`TEXT`、`RECTANGLE`、`ELLIPSE`、`COMPONENT`、`INSTANCE`、`GROUP`、`LINE` |
| `box` | `x`、`y`、`w`、`h`，单位 px；`w`/`h` 也接受 `"FILL"` 或 `"HUG"`，映射到 `layoutSizing*` |
| `layout` | `mode`、`gap`、`padding`（`number`、`[h,v]` 或 `[t,r,b,l]`）、`align`（`[primary,counter]`） |
| `fill`、`stroke` | `#RRGGBB`、`#RRGGBBAA`、`var:<collection>/<name>`，或它们的数组 |
| `radius` | `number` 或 `[tl,tr,br,bl]` |
| `text`、`style` | `text` 设置 `characters`；`style` 引用文件中的文本样式，或显式的 `{font,size,…}` |
| `children` | 嵌套 spec，同一套词汇 |

`variable.upsert` 使用临时 id，结果把它们映射到真实的 Figma id：

```json
{ "op": "variable.upsert",
  "args": {
    "collections": [ { "tmpId": "c1", "name": "Semantic", "modes": ["Light", "Dark"] } ],
    "variables": [
      { "tmpId": "v1", "collection": "c1", "name": "color/bg/default", "type": "COLOR" },
      { "tmpId": "v2", "collection": "c1", "name": "space/4", "type": "FLOAT" } ],
    "values": [
      { "variable": "v1", "mode": "Light", "value": "#FFFFFF" },
      { "variable": "v1", "mode": "Dark", "value": "#0E0E10" },
      { "variable": "v2", "mode": "Light", "value": 16 } ]
  } }
```

```json
{ "ok": true,
  "result": { "tmpIdToId": { "c1": "VariableCollectionId:1:2", "v1": "VariableId:1:3" },
              "created": 2, "updated": 0 } }
```

### 语义

- **幂等。** relay 缓存 `idempotencyKey → result` 十分钟。重放返回缓存结果且不创建任何东西，因此模型在超时后重试不会在画布上产生重复。
- **原子性。** 一个 op 是一个单位。插件按顺序记录自己创建的每个节点，失败时逆序移除。页面是例外：插件 API 不提供页面删除，因此 `page.create` 后续步骤失败的组合会留下一个空页面，并在 `warnings` 中报告。
- **串行。** 插件 main 沙箱是单线程的。relay 把每个 op 排在前一个之后执行；v1 不含 `batch` 式 op，因为声明式树已经覆盖了常见的多节点场景。
- **能力门控。** `file.bind` 从实时编辑器报告 `capabilities`：该 plan 是否有变量、编辑器类型、编辑器是否可写（Dev Mode 只读）与页面上限。relay 从 agent 的工具列表中移除不支持的工具，并用 `CAPABILITY_MISSING` 拒绝对应 op。不静默跳过任何东西。
- **几何、颜色与文本。** 几何是 px 数字。颜色是十六进制字符串或 `var:` 引用，在插件内转换为 Figma 的 0–1 RGBA。文本只在 `figma.loadFontAsync` 成功后创建；样式或字体不可用时，op 以 `FONT_UNAVAILABLE` 失败，并带上请求它的路径。
- **试运行。** `dryRun: true` 解析 spec——父节点是否存在、样式与字体是否可用、变量引用是否成立——返回计划中的路径，但不创建节点。

错误码是封闭集合：`UNAUTHENTICATED`、`NOT_BOUND`、`NODE_NOT_FOUND`、`CAPABILITY_MISSING`、`FONT_UNAVAILABLE`、`VARIABLE_CONFLICT`、`PLAN_LIMIT`、`TIMEOUT`、`PLUGIN_DISCONNECTED`。

### 安全

WebSocket 监听只绑定 IPv4 与 IPv6 的回环地址；插件 manifest 放行 `ws://localhost:3846`，因为 Figma 拒绝在 `allowedDomains` 中使用 IP 字面量。浏览器中的任何页面都能向本机端口发起连接，因此运行令牌是写入闸门：relay 在首次启动时生成它，保存在自己的数据目录中，并对两秒内未出示令牌的连接执行关闭。令牌比较使用恒定时间。同一时刻只有一个插件连接；第一个连接关闭前，第二个 `hello` 以状态码 4409 关闭。

### 既有实现

`plugins/tomato-work-bridge/` 已经交付了一个 Cordis 插件，含 relay 式传输、认证模块与描述符声明。Figma relay 应复用该形态，而不是引入第二种插件布局。

## 考虑过的替代方案

**用云端 Figma MCP 承担写入。** 托管 MCP 有 `use_figma` 与 `create_new_file`，但它是另一台服务器，认证不同、文件作用域不同，也看不到已打开的 Dev Mode 会话。把它保留为文件创建的文档化兜底，可以维持本地通路作为画布编辑的默认。

**让插件 UI 直接与 agent 通信。** UI iframe 讲不了 MCP；把 HTTP 客户端与协议版本嵌入随插件发布的代码，会让每次协议变更都必须重装插件。

**通过 REST API 写入。** REST 没有建文件端点，变量写入仅限 Enterprise，而且看不到 Dev Mode 选区或实时编辑器状态。它还会重复桌面会话已经持有的认证。

**每个节点一次 op 的命令式写法。** 逐节点调用通信量大、无法原子化，并成倍扩大重试面。声明式树让一个设计意图对应一个 op。

**用一个 `apply` op 包办一切。** 单一 op 会丢失错误归因与幂等粒度，并使部分成功无法审计。

**用 HTTP 轮询替代 WebSocket。** 对本来就是请求/应答的通道，轮询只会增加延迟与排序工作。

## 验收条件

1. 插件已打开时，`file.bind` 返回 `fileKey`、`currentPageId` 与 `capabilities`；没有插件连接时，它在五秒内返回 `PLUGIN_DISCONNECTED` 而不是挂起。
2. 带两个嵌套子节点的 `node.create` 为每个路径返回 `nodeId`，回读显示每个节点的名称、尺寸、布局与填充都符合请求。
3. 重放同一个 `idempotencyKey` 不创建新节点，并逐字节返回首次结果。
4. 已创建节点之后失败的 op 不留下任何已创建节点；失败的 `page.create` 在 `warnings` 中报告遗留页面。
5. `variable.upsert` 创建集合、模式与按模式的值；第二次相同运行报告 `created: 0`，`updated` 等于发生变化的实体数。
6. 未携带有效令牌的连接在任何 op 执行之前被关闭。
7. 在 plan 不支持变量的文件上，`variable.upsert` 以 `CAPABILITY_MISSING` 失败，且对应 MCP 工具不出现在 agent 的工具列表中。

## 风险

**建文件仍需人工。** 机器人无法自行打开空白文档。工作流需要一个由人复制的模板文件，或切换到云端 MCP；两者都在本协议之外。

**Plan 与编辑器门控。** 变量需要付费 plan，插件 API 也镜像 Starter 页面上限一类的 plan 限制。能力门控让这些失败显式暴露，但机器人可用的词汇会随文件而变。

**本机暴露。** 令牌闸门挡得住写入，但任何本地进程都能探测该端口并观察到 relay 正在运行。

**无法删除页面。** 失败的多步页面工作流可能留下需要用户手动删除的空页面。

**字体与样式可用性。** 文本创建依赖账号已授权的字体；缺少字体会让整个 op 失败，而不是退化为默认字体。

**吞吐。** 串行 op 限制批量速度。大型画布生成必须以少量大树的形状到达，而不是大量小 op。