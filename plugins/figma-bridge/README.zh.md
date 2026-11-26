# Figma 桥（figma-bridge）

[English](README.md) | 中文

Figma 的本地写入通道。`127.0.0.1:3845` 的 Dev Mode MCP 服务器读取设计上下文、变量与截图，但不暴露写工具；本桥改为在已打开的文件里驱动 `figma.*` 插件 API。线协议、语义与被否掉的替代方案见[该 Agent Note](../../.agents/notes/proposed/architecture/2026-11-25-figma-plugin-bridge-write-protocol.zh.md)。

## 拓扑

```text
agent — MCP stdio → relay (ws://localhost:3846) → plugin UI iframe → plugin main → figma.*
```

relay 拥有信封、运行令牌、幂等缓存与一条串行队列。插件拥有全部 `figma.*` 调用，它从不直接与 agent 通信。

## 运行 relay

```sh
node plugins/figma-bridge/relay.mjs
```

relay 会打印运行令牌（同时保存在 `~/.tomato/storages/figma-bridge/token`），并在两个回环地址上监听，可通过 `ws://localhost:3846` 访问。`FIGMA_BRIDGE_PORT` 与 `FIGMA_BRIDGE_TOKEN_FILE` 分别覆盖端口与令牌位置。

## 安装 Figma 侧

1. Figma 菜单 → Plugins → Development → Import plugin from manifest…
2. 选择 `figma-plugin/manifest.json`。
3. 在要编辑的文件中运行该插件。
4. 粘贴运行令牌并点击 Connect。manifest 带一个开发用插件 id，`figma.clientStorage` 才能记住令牌，后续运行无需再填。去掉该 id 时 Figma 拒绝 client storage，每次运行都要重填。

插件 UI 只持有到 relay 的一条 WebSocket。同一时刻只绑定一个插件连接；第一个连接关闭前，第二个 hello 会被拒绝。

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

改完 patch 后重启应用。插件 UI 每三秒重试一次 relay，服务器被 manager 拉起后会自动连上。

## 工具

| 工具 | op | 结果 |
|---|---|---|
| `figma_file_bind` | `file.bind` | `fileKey`、`currentPageId`、`pages`、`capabilities` |
| `figma_page_create` | `page.create` | `pageId` |
| `figma_node_create` | `node.create` | `rootId`、`created[{path,nodeId}]` |
| `figma_node_update` | `node.update` | `nodeId` |
| `figma_node_delete` | `node.delete` | `deleted`、`missing` |
| `figma_variable_upsert` | `variable.upsert` | `tmpIdToId`、`created`、`updated` |

`figma_node_create` 接受一棵声明式树。spec 键：`type`、`name`、`box`、`layout`、`fill`、`stroke`、`strokeWidth`、`radius`、`text`、`style`、`font`、`children`。尺寸接受数字或 `FILL`/`HUG`；填充接受 `#RRGGBB`、`#RRGGBBAA` 或 `var:<collection>/<name>`。`dryRun: true` 只解析字体、样式与变量，不创建节点。

## 限制

- **Design 模式才可写，Dev Mode 只读。** manifest 同时声明两种编辑器，插件两边都能导入与运行；但 Figma 把 Dev Mode 设为只读。Dev Mode 下 `file.bind` 报告 `capabilities.writable: false`，所有写 op 以 `CAPABILITY_MISSING` 失败；要写入请把文件切回 Design 模式。
- **不能新建文件。** 插件无法创建 Figma 文件，REST API 也没有建文件端点。本地以已打开文件里的 `page.create` 为上限；真正的新文档需要人工复制模板或改用云端 MCP。
- **回滚无法删除页面。** `page.create` 之后失败会留下空页面，并在 `warnings` 中报告。
- **一次一个文件。** 已绑定的插件只看到它启动时所在的文档；切换文件需要在新文件中运行的插件重新 `file.bind`。
- **字体必须可用。** 样式或字体未获账号授权时，文本创建以 `FONT_UNAVAILABLE` 失败。
- **Plan 门控。** 不支持变量的 plan 上，`variable.upsert` 以 `CAPABILITY_MISSING` 失败。

## 不依赖 Figma 的验证

```sh
node plugins/figma-bridge/tests/smoke.mjs
```

冒烟测试在临时端口启动 relay，接入一个假插件，并通过 stdio 驱动 MCP 工具：错误令牌拒绝、工具列表、`file.bind`、`page.create`、`node.create` 重放与 `variable.upsert` 的临时 id 映射。