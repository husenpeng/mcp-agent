# tomato-im-token

用桌面会话向 company BFF（`/api/v1/creator-mcp/token`）换一枚 im_service 用户级短期 JWT，
写入共享 credential `imMcpToken`。`tomato-im-feishu` 与 `tomato-im-creator` 的 MCP 行通过
`${credential:imMcpToken}` 引用同一个值，因此两个插件共用一个 token。

- 刷新时机：浏览器访问 `/api/imtoken`，以及有会话后的 `refreshIntervalMs` 定时；
- 过期余量 `expirySkewMs` 默认 60s；
- 401 时由 MCP manager 重新解析 credential，本插件下一次刷新写入新值后自动重连。

默认 BFF 源：`https://test.tomatoai.vip`，可用 `TOMATO_WEB_URL` 覆盖。
