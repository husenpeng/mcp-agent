# Figma 桥（figma-bridge）

[English](README.md) | 中文

Figma 的本地读写通道。`127.0.0.1:3845` 的 Dev Mode MCP 服务器读取设计上下文、变量与截图，但不暴露写工具；本桥读取文件的设计系统、把节点渲染成 PNG，并在已打开的文件里驱动 `figma.*` 插件 API。线协议、语义与被否掉的替代方案见[该 Agent Note](../../.agents/notes/proposed/architecture/2026-11-25-figma-plugin-bridge-write-protocol.zh.md)。

## 拓扑

```text
agent — MCP stdio → relay (ws://localhost:3846) → plugin UI iframe → plugin main → figma.*
```

relay 拥有信封、运行令牌、幂等缓存与一条串行队列。插件拥有全部 `figma.*` 调用并一次只跑一个 op；它从不直接与 agent 通信。超过截止时间的 op 会被取消：插件移除该 op 已创建的节点，调用方收到 `TIMEOUT`，队列等插件答复后才执行下一个 op。截止时间之后才到达的成功结果会保存在该 op 的 `idempotencyKey` 下，重试时直接读取，不会把树写两遍。

## 运行 relay

```sh
node plugins/figma-bridge/relay.mjs
```

relay 会打印运行令牌（同时保存在 `~/.tomato/storages/figma-bridge/token`），并在两个回环地址上监听，可通过 `ws://localhost:3846` 访问。`FIGMA_BRIDGE_PORT` 与 `FIGMA_BRIDGE_TOKEN_FILE` 分别覆盖端口与令牌位置。`FIGMA_BRIDGE_OP_TIMEOUT_MS`（默认 60000）设置 op 的截止时间，`FIGMA_BRIDGE_CANCEL_GRACE_MS`（默认 5000）设置 relay 等待插件确认取消多久后重置连接，`FIGMA_BRIDGE_HEARTBEAT_MS`（默认 10000）设置 ping 间隔；连续三个间隔没有回应的插件套接字会被释放，因此没发关闭帧就消失的插件会在下一个 op 发出前被报告出来。

## 安装 Figma 侧

1. Figma 菜单 → Plugins → Development → Import plugin from manifest…
2. 选择 `figma-plugin/manifest.json`。
3. 在要编辑的文件中运行该插件。
4. 粘贴运行令牌并点击 Connect。manifest 带一个开发用插件 id，`figma.clientStorage` 才能记住令牌，后续运行无需再填。去掉该 id 时 Figma 拒绝 client storage，每次运行都要重填。

插件 UI 只持有到 relay 的一条 WebSocket。同一时刻只绑定一个插件连接；第二个活着的插件会以状态码 4409 被拒绝，而槽位里的套接字若不再回应心跳，则会让给下一个连上来的插件。每条新连接都会通知插件主线程取消上一条连接发来的所有 op。修改 `figma-plugin/main.js` 或 `ui.html` 后，需在 Figma 里重新运行插件；桌面端每次运行都会从磁盘加载这些文件。

## 注册到 agent

```json
{ "mcpServers": { "figma-bridge": { "command": "node", "args": ["<checkout>/plugins/figma-bridge/relay.mjs"] } } }
```

Tomato profile 通过 `cordis.patch.yml` 配置同一台服务器；请写 node 的绝对路径，因为应用不继承你 shell 的 `PATH`：

```yaml
- id: mcp-manager
  config:
    servers:
      figma-bridge:
        transport: stdio
        command: /absolute/path/to/node
        args: ['/absolute/path/to/plugins/figma-bridge/relay.mjs']
```

MCP 行的 `toolCallTimeoutMs` 要大于 `FIGMA_BRIDGE_OP_TIMEOUT_MS` 加 `FIGMA_BRIDGE_CANCEL_GRACE_MS`，这样 relay 的 `TIMEOUT` 会在客户端放弃之前送达模型。改完 patch 后重启应用。插件 UI 每三秒重试一次 relay，服务器被 manager 拉起后会自动连上。

## 工具

| 工具 | op | 结果 |
|---|---|---|
| `figma_file_bind` | `file.bind` | 可为 null 的 `fileKey`、`fileKeySource`、`diagnostics`、`currentPageId`、`pages`、`capabilities` |
| `figma_design_system` | `include`、`query` → `design.system` | 变量集合及其变量与各 mode 取值、文字/填充/效果样式、组件与组件集；每个列表上限 400 条并带 `truncated` 标记 |
| `figma_ds_snapshot` | 可选 `out` | 通过 `design.snapshot` 分页拉取全部 COMPONENT（不受 2000 条截断），先校验绑定文件等于 `rules.json project.workingFile`，再经 `scripts/ds-snapshot-cache.py` 写出完整 `.cache/ds-snapshot.json`，只返回 `{snapshot, file_name, stats, truncated}` |
| `figma_page_create` | `page.create` | `pageId` |
| `figma_node_create` | `parentId`、`spec`、`dryRun`、可选 `insertIndex` → `node.create` | `rootId`、`rootIds`、`created[{path,nodeId}]`、`warnings` |
| `figma_node_update` | `nodeId` 或 `nodeIds`、`props` → `node.update` | `updated`、`missing`、`warnings` |
| `figma_node_patch` | `patches: [{nodeId, props}]` → `node.patch` | 一次事务内给每个节点应用不同属性：`updated`、`missing`、`warnings` |
| `figma_node_delete` | `nodeIds` → `node.delete` | `deleted`、`missing`、`warnings` |
| `figma_nodes_read` | `nodeIds`、`depth` → `node.read` | `roots[]`，含 id、名称、类型、box、文本、填充、布局与子节点；`missing` |
| `figma_export` | `nodeIds`、`scale` → `node.export` | PNG 图片块，附带 `exports[]` 摘要 |
| `figma_variable_upsert` | `variable.upsert` | `tmpIdToId`、`created`、`updated` |

`figma_node_create` 接受一棵声明式树或一个同级树数组，可选 `insertIndex` 原位插入。spec 键：`type`（`FRAME`、`TEXT`、`RECTANGLE`、`ELLIPSE`、`LINE`、`COMPONENT`、`INSTANCE`、`SVG`、`CLONE`）、`name`、`box {x,y,w,h}`（数字或 `FILL`/`HUG`）、`layout {mode, gap, padding, align, wrap}`、`fill` 与 `stroke`（`#RRGGBB`、`#RRGGBBAA`、`var:<name>`、`style:<paint style name>`、`none` 或 `{gradient, angle}`）、`imageFill {image|base64|imageHash, scaleMode FILL|FIT|CROP|TILE}`、`strokeWidth`、`strokeAlign`、`dashPattern`、`radius`、`opacity`、`clipsContent`、`effects`、`effectStyle`、`children`。文本节点还接受 `text`、`size`、`font {family, style}`、`style`（文字样式名）、`textAlign`、`lineHeight`、`letterSpacing`、`textCase`；`INSTANCE` 接受 `componentId` 或 `component`，update / patch 还接受 `swapComponentId` / `swapComponent` 与 `componentProperties`。`SVG` 节点接受带显式 width / height / viewBox 的 `svg` markup、`asComponent`、`vectorFill` / `vectorStroke` 与 `svgColorBind`（`{"#RRGGBB": "var:<name>"}`）。`imageFill.image` 可以是工作区相对路径、http(s) URL 或 data URI：relay 先解析为 PNG/JPEG/GIF 的 base64 字节（≤5MB），插件再调 `figma.createImage` 写入 IMAGE paint；本地路径仅限工作区、OS 临时目录与 `~/.tomato/storages/figma-bridge/images`。布局先于 box 应用，因此数字尺寸会固定自动布局节点，`FILL` 会在自动布局父节点内拉伸。`dryRun: true` 只解析显式字体、样式、变量与本地组件引用，返回带 `validation: "references-only"` 的计划路径而不创建节点。它会拒绝无效引用及已支持检测的结构错误，但不调用样式 setter，也不保证 Figma 在实际写入时接受全部属性或布局。

strict 模式下（默认），`relay.mjs` 在每次 create / update / patch 前自动调用工作区 `scripts/figma-preflight.py --strict`，并在存在时挂载 `.cache/ds-snapshot.json`：字面色、手绘伪控件、未知组件/变量、刻度外字号/间距/圆角、缺 Auto Layout、规格注记/旁白与未绑定颜色的 SVG 会在到达 Figma 前被拒。仅测试或显式逃生舱可设 `FIGMA_BRIDGE_PREFLIGHT_MODE=lenient|off`；`FIGMA_BRIDGE_DS_SNAPSHOT` 可覆盖快照路径。relay 还读取 `rules.json project.workingFile`（默认 `Tomato design system`），在每次写入/建页/改变量/刷新快照前校验 `file.bind.fileName`，不符即报 `PREFLIGHT: PROJECT_FILE_MISMATCH`；`FIGMA_BRIDGE_PROJECT_FILE` 可覆盖期望文件名（空串仅供测试关闭）。

一次设计运行会先读 `figma_design_system`，这样填充使用真实变量名、样式复用文件里的填充与效果样式、`INSTANCE` 节点放置文件里的组件与图标而不是重画的字形。写完一屏后，`figma_export` 返回渲染出的 PNG 供回看，`figma_nodes_read` 核对尺寸、子节点与文本。

`file.bind` 报告已连接插件所见的文档，不绑定云端 URL。API 不暴露 key 时，`fileKey: null` 同时带有 `fileKeySource: "unavailable"`，`diagnostics` 说明本地操作仍使用页面/节点 id。Figma 将 [`fileKey`](https://raw.githubusercontent.com/figma/plugin-typings/master/plugin-api.d.ts) 限制为已授权的私有插件与 Figma 自有资源可用。保存文档到云端不会赋予此开发插件该权限。其他工具需要云端文件 key 时，应另外提供文件 URL。

`capabilities.dynamicPageApi: true` 确认运行中的主线程脚本使用 [dynamic-page 样式 API](https://developers.figma.com/docs/plugins/updates/page/7/)，并在组件遍历前加载页面。若缺少该标记，请在 Figma 里重新运行插件以从磁盘加载脚本；插件版本保持 `0.4.0`。

## 限制

- **Design 模式才可写，Dev Mode 只读。** manifest 同时声明两种编辑器，插件两边都能导入与运行；但 Figma 把 Dev Mode 设为只读。Dev Mode 下 `file.bind` 报告 `capabilities.writable: false`，所有写 op 以 `CAPABILITY_MISSING` 失败；要写入请把文件切回 Design 模式。
- **不能新建文件。** 插件无法创建 Figma 文件，REST API 也没有建文件端点。本地以已打开文件里的 `page.create` 为上限；真正的新文档需要人工复制模板或改用云端 MCP。
- **回滚无法删除页面。** `page.create` 之后失败会留下空页面，并在 `warnings` 中报告。
- **一次一个文件。** 已绑定的插件只看到它启动时所在的文档；切换文件需要在新文件中运行的插件重新 `file.bind`。
- **仅限本地组件。** `INSTANCE` 与 `figma_design_system` 先加载各页面再同步遍历组件，不切换当前页面。名称必须精确且唯一匹配；组件集需指定变体 id。key 必须标识已存在于该文件的组件；不导入外部已发布库。
- **字体必须可用。** 样式或字体未获账号授权时，文本创建以 `FONT_UNAVAILABLE` 失败；插件在报告前会重试一次失败的加载。
- **Plan 门控。** 不支持变量的 plan 上，`variable.upsert` 与 `figma_design_system` 的变量节以 `CAPABILITY_MISSING` 报告。
- **节点查询卡住时由插件作答，不转发 Figma 的措辞。** Figma 会把未解析的 `getNodeByIdAsync` 挂起十秒，然后报成网络连接错误。插件每次尝试 `LOOKUP_TIMEOUT_MS`（2 秒）即作答，重试一次，并把整个 op 的查询时间限制在 20 秒；解析不到的 id 记入 `missing`，原因以 `NODE_UNRESOLVED` 写入 `warnings`，同一次调用里的其他 id 仍然生效。常见情形是实例子节点 id（`I<instance>;<source>`）过期，应从新的 `figma_nodes_read` 取值。
- **页面加载仍用 Figma 自己的超时。** 桥接只约束 `getNodeByIdAsync` 查询；`page.loadAsync()` 仍等 Figma，因此卡住的页面加载仍会报出 Figma 那句十秒连接文案。
- **重置会取消进行中的 op。** 插件不确认取消时，relay 断开连接；插件在其 UI 重连后移除被取消 op 的节点。若 Figma 始终不重新打开插件 UI，已经跑起来的构建可能仍会落到画布上。

## 不依赖 Figma 的验证

```sh
node --test plugins/figma-bridge/tests/plugin-main.mjs
node plugins/figma-bridge/tests/smoke.mjs
```

主线程回归通过 UI 请求/答复消息执行 `figma-plugin/main.js`，模拟 Figma host 会拒绝同步样式 setter，并要求先加载页面。测试直接断言模型可见的绑定诊断与计划、样式应用、组件枚举与实例创建、拒绝诊断、回滚，以及过期 id 与卡住的查询路径。它们不验证渲染，也不连接实时 Figma 文档。

冒烟测试在临时端口启动 relay，接入一个假插件，并通过 stdio 驱动 MCP 工具：错误令牌与第二个插件的拒绝、工具列表、`file.bind`、`page.create`、`node.create` 重放、同级数组、多节点 `node.update`、设计系统/读取/导出的透传、取消被确认的超时、迟到成功结果按幂等键重放、取消未被确认、以及被心跳释放的插件套接字。`tests/live-check.mjs` 对已打开的 Figma 文件运行同一组工具；`FIGMA_LIVE_WRITE=1` 会写入、回读、导出并删除一个探针帧。
