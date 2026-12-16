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
  │ MCP stdio: figma_file_bind, figma_design_system, figma_page_create, figma_node_create, …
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
{ "v": 1, "id": "01J9Z8Q3K7", "op": "node.create", "args": {}, "dryRun": false }

// control, relay → plugin, when an op outlives its deadline
{ "v": 1, "id": "01J9Z8Q3K7", "op": "cancel", "args": { "id": "01J9Z8Q3K7" } }

// reply
{ "v": 1, "id": "01J9Z8Q3K7", "ok": true, "result": {}, "warnings": [] }
{ "v": 1, "id": "01J9Z8Q3K7", "ok": false,
  "error": { "code": "FONT_UNAVAILABLE", "message": "Inter/Medium is not available",
             "retryable": false, "detail": { "path": "/children/0" } } }
```

`id` 由 relay 生成，因此超时之后到达的重试与新请求可以区分。`v` 是协议版本；插件在握手中报告不同版本时，relay 拒绝连接。

WebSocket 在任一 op 之前先进行一次握手：

```json
{ "v": 1, "id": "01J9Z8Q3K7", "op": "hello",
  "args": { "token": "<run token>", "protocol": 1, "pluginVersion": "0.2.0" } }
```

在成功 `hello` 之前的其他任何消息都会让连接以状态码 4401 关闭。

### 操作

| op | 用途 | 参数 | 结果 |
|---|---|---|---|
| `file.bind` | 绑定已打开的文件并报告插件能力 | — | `fileKey`、`fileName`、`currentPageId`、`pages[]`、`capabilities` |
| `design.system` | 列出 spec 词汇可以按名引用的内容 | `include?`、`query?` | 变量集合及其变量与按 mode 的值、文字/填充/效果样式、组件与组件集；每个列表上限 400 条 |
| `page.create` | 在已打开文件中增加页面 | `name`、`index?` | `pageId` |
| `node.create` | 在父节点下创建一棵声明式树或若干同级树 | `parentId`、`spec`（树或数组） | `rootId`、`rootIds[]`、`created[{path,nodeId}]` |
| `node.update` | 修改一个节点的属性，或把同一份补丁应用到多个节点 | `nodeIds[]`、`props` | `updated[]` |
| `node.delete` | 按 id 删除节点 | `nodeIds[]` | `deleted`、`missing` |
| `node.read` | 概述已有节点供审计 | `nodeIds[]`、`depth?` | `roots[]`，含 id、名称、类型、box、文本、填充、布局与子节点 |
| `node.export` | 把节点渲染成 PNG | `nodeIds[]`、`scale?` | `exports[]` 及每个节点一张 base64 图片，作为 MCP 图片内容返回给 agent |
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
        { "type": "INSTANCE", "name": "Logo", "component": "Tomato logo", "box": { "w": 28, "h": 28 } },
        { "type": "TEXT", "name": "Eyebrow", "text": "TOMATO AI DESIGN",
          "style": "Heading/XL", "box": { "w": "FILL" } },
        { "type": "FRAME", "name": "Card", "box": { "w": "FILL", "h": 240 },
          "radius": 16, "fill": "var:Semantic/surface/card",
          "effects": [{ "type": "DROP_SHADOW", "color": "#00000026", "offset": { "x": 0, "y": 8 }, "radius": 24 }] }
      ]
    }
  } }
```

```json
{ "ok": true,
  "result": { "rootId": "12:3", "rootIds": ["12:3"],
               "created": [ { "path": "/", "nodeId": "12:3" },
                            { "path": "/children/0", "nodeId": "12:4" } ] } }
```

spec 词汇是封闭集合，与 `node.update` 共用：

| 键 | 取值 |
|---|---|
| `type` | `FRAME`、`TEXT`、`RECTANGLE`、`ELLIPSE`、`COMPONENT`、`INSTANCE`、`LINE`；`INSTANCE` 还接受 `componentId`（节点 id 或组件 key）或 `component`（精确名称） |
| `box` | `x`、`y`、`w`、`h`，单位 px；`w`/`h` 也接受 `"FILL"` 或 `"HUG"`，映射到 `layoutSizing*`；文本节点把它们映射到自动调整尺寸模式 |
| `layout` | `mode`、`gap`、`padding`（`number`、`[h,v]`、`[t,r,b,l]` 或 `{top,right,bottom,left}`）、`align`（一个词同时作用于两轴、`[primary,counter]` 或 `{primary,counter}`）、`wrap`；先于 `box` 应用，因此数字尺寸会固定自动布局节点 |
| `fill`、`stroke` | `#RRGGBB`、`#RRGGBBAA`、`var:<name>`、`style:<paint style name>`、`none`、`{gradient: [{at, color}], angle}`，或它们的数组 |
| `strokeWidth`、`strokeAlign`、`radius`、`opacity`、`clipsContent` | `radius` 为数字或 `[tl,tr,br,bl]` |
| `effects`、`effectStyle` | 阴影与模糊效果 spec，或文件中效果样式的名称 |
| `text`、`style`、`font`、`size` | `text` 设置 `characters`；`style` 引用文件中的文本样式；`font {family, style}` 与 `size` 覆盖它；`textAlign`、`lineHeight`、`letterSpacing`、`textCase` 补全文本属性 |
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

- **幂等。** relay 缓存 `idempotencyKey → result` 十分钟。重放返回缓存结果且不创建任何东西。在调用方已收到 `TIMEOUT` 之后才到达 relay 的结果也照样缓存，因此重试读到的是插件已经写入的内容，而不会再写一遍。
- **取消。** 超过截止时间（`FIGMA_BRIDGE_OP_TIMEOUT_MS`，默认 60000）的 op 立即以 `TIMEOUT` 失败，relay 针对其 id 发送 `cancel`。插件在下一个节点处停止构建、移除该 op 创建的每个节点，并答复 `CANCELLED`。在该答复到达前队列不会前进；在取消宽限期（`FIGMA_BRIDGE_CANCEL_GRACE_MS`，默认 5000）内仍沉默的插件会失去连接。
- **原子性。** 一个 op 是一个单位。插件按顺序记录自己创建的每个节点，失败或取消时逆序移除。页面是例外：插件 API 不提供页面删除，因此 `page.create` 后续步骤失败的组合会留下一个空页面，并在 `warnings` 中报告。
- **串行。** 插件 main 沙箱是单线程的，按到达顺序一次只跑一个 op。relay 把每个 op 排在前一个之后，并且只在插件答复后才前进，因此慢 op 永远不会与它的后继者重叠。v1 不含 `batch` 式 op，因为声明式树已经覆盖了常见的多节点场景。
- **查询答复早于 Figma 的超时。** Figma 会把未解析的 `getNodeByIdAsync` 挂起十秒，然后以网络连接错误拒绝；插件沙箱自身没有网络，所以那段文字从不描述真实原因。插件每次查询在 `LOOKUP_TIMEOUT_MS`（2000）后即作答，重试一次，并把单个 op 的查询时间限制在 `LOOKUP_OP_BUDGET_MS`（20000）。批量调用把解析不到的 id 列入 `missing`、原因写入 `warnings`，其余 id 仍然生效；一个都解析不到的调用以 `NODE_UNRESOLVED` 失败。
- **插件槽位。** 同一时刻只绑定一个插件连接；第二个活着的插件以状态码 4409 被拒绝。relay 每 `FIGMA_BRIDGE_HEARTBEAT_MS`（默认 10000）ping 一次已绑定的套接字，并释放连续三个间隔沉默的套接字，因此没发关闭帧就消失的插件会在下一个 op 发出前被报告，其槽位也让给重新连上来的插件。每条新的 UI 连接都会通知插件主线程取消上一条连接发来的 op。
- **能力门控。** `file.bind` 从实时编辑器报告 `capabilities`：该 plan 是否有变量、编辑器类型、编辑器是否可写（Dev Mode 只读）与页面上限。只读编辑器中的写 op 以 `CAPABILITY_MISSING` 被 relay 拒绝。不静默跳过任何东西。
- **几何、颜色与文本。** 几何是 px 数字。颜色是十六进制字符串或 `var:` 引用，在插件内转换为 Figma 的 0–1 RGBA；`style:` 引用按名称绑定填充样式。文本只在 `figma.loadFontAsync` 成功后创建；样式或字体不可用时，op 以 `FONT_UNAVAILABLE` 失败，并带上请求它的路径；失败的加载会先重试一次。
- **试运行。** `dryRun: true` 解析 spec——父节点是否存在、样式、字体、变量与组件引用，以及布局与效果块的形状——返回计划中的路径，但不创建任何节点。

错误码是封闭集合：`UNAUTHENTICATED`、`NOT_BOUND`、`NODE_NOT_FOUND`、`NODE_UNRESOLVED`、`CAPABILITY_MISSING`、`FONT_UNAVAILABLE`、`VARIABLE_CONFLICT`、`PLAN_LIMIT`、`TIMEOUT`、`CANCELLED`、`PLUGIN_DISCONNECTED`。

### 安全

WebSocket 监听只绑定 IPv4 与 IPv6 的回环地址；插件 manifest 放行 `ws://localhost:3846`，因为 Figma 拒绝在 `allowedDomains` 中使用 IP 字面量。浏览器中的任何页面都能向本机端口发起连接，因此运行令牌是写入闸门：relay 在首次启动时生成它，保存在自己的数据目录中，并对两秒内未出示令牌的连接执行关闭。令牌比较使用恒定时间。同一时刻只有一个插件连接；第二个 `hello` 以状态码 4409 关闭，除非已绑定的套接字已沉默两个心跳间隔，此时先释放该槽位。

### 既有实现

`plugins/tomato-work-bridge/` 已经交付了一个 Cordis 插件，含 relay 式传输、认证模块与描述符声明。Figma relay 应复用该形态，而不是引入第二种插件布局。

## 考虑过的替代方案

**用云端 Figma MCP 承担写入。** 托管 MCP 有 `use_figma` 与 `create_new_file`，但它是另一台服务器，认证不同、文件作用域不同，也看不到已打开的 Dev Mode 会话。把它保留为文件创建的文档化兜底，可以维持本地通路作为画布编辑的默认。

**让插件 UI 直接与 agent 通信。** UI iframe 讲不了 MCP；把 HTTP 客户端与协议版本嵌入随插件发布的代码，会让每次协议变更都必须重装插件。

**通过 REST API 写入。** REST 没有建文件端点，变量写入仅限 Enterprise，而且看不到 Dev Mode 选区或实时编辑器状态。它还会重复桌面会话已经持有的认证。

**每个节点一次 op 的命令式写法。** 逐节点调用通信量大、无法原子化，并成倍扩大重试面。声明式树让一个设计意图对应一个 op。

**用一个 `apply` op 包办一切。** 单一 op 会丢失错误归因与幂等粒度，并使部分成功无法审计。

**用 HTTP 轮询替代 WebSocket。** 对本来就是请求/应答的通道，轮询只会增加延迟与排序工作。

**延长截止时间而不做取消。** 只会多等一会儿的 relay 迟早仍要对慢文档放弃，此时插件会在没人等待答复的情况下把构建跑完；下一次重试就把树再写一遍。带回滚的取消让画布与调用方眼中的画布保持一致。

## 验收条件

1. 插件已打开时，`file.bind` 返回 `fileKey`、`currentPageId` 与 `capabilities`；没有插件连接时，它立即返回 `PLUGIN_DISCONNECTED` 而不是挂起。
2. 带两个嵌套子节点的 `node.create` 为每个路径返回 `nodeId`，`node.read` 显示每个节点的名称、尺寸、布局与填充都符合请求。
3. 重放同一个 `idempotencyKey` 不创建新节点，并逐字节返回首次结果。
4. 已创建节点之后失败或被取消的 op 不留下任何已创建节点；失败的 `page.create` 在 `warnings` 中报告遗留页面。
5. `variable.upsert` 创建集合、模式与按模式的值；第二次相同运行报告 `created: 0`，`updated` 等于发生变化的实体数。
6. 未携带有效令牌的连接在任何 op 执行之前被关闭，第二个活着的插件以 4409 关闭。
7. 在 plan 不支持变量的文件上，`variable.upsert` 以 `CAPABILITY_MISSING` 失败。
8. 超过截止时间的 op 返回 `TIMEOUT`，插件收到 `cancel` 并移除该 op 创建的内容；插件答复之前下一个 op 不会被发出；迟到的成功结果在重试时按其幂等键重放。
9. 已绑定的插件套接字沉默三个心跳间隔后被释放，下一个 `hello` 完成绑定。
10. `node.export` 为每个帧返回一个 PNG 图片块，`design.system` 列出 `var:`、`style:` 与 `INSTANCE` 引用所能接受的变量、样式与组件名称。

## 风险

**建文件仍需人工。** 机器人无法自行打开空白文档。工作流需要一个由人复制的模板文件，或切换到云端 MCP；两者都在本协议之外。

**Plan 与编辑器门控。** 变量需要付费 plan，插件 API 也镜像 Starter 页面上限一类的 plan 限制。能力门控让这些失败显式暴露，但机器人可用的词汇会随文件而变。

**本机暴露。** 令牌闸门挡得住写入，但任何本地进程都能探测该端口并观察到 relay 正在运行。

**无法删除页面。** 失败的多步页面工作流可能留下需要用户手动删除的空页面。

**字体与样式可用性。** 文本创建依赖账号已授权的字体；缺少字体会让整个 op 失败，而不是退化为默认字体。

**仅限本地组件。** `INSTANCE` 与 `design.system` 只看已打开的文件；已发布的库组件需要其节点 key，跨库的名称查找不属于本协议。

**取消依赖插件 UI。** 重置之后，插件主线程只有在 UI 重连时才得知被取消的 op。若 Figma 始终不重新打开 UI，已经跑起来的构建可能仍会落到画布上。

**吞吐。** 串行 op 限制批量速度，慢 op 阻塞后继者的时长至多是它的截止时间加取消宽限期。大型画布生成必须以少量大树的形状到达，而不是大量小 op。
