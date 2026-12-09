# tomato-im-feishu

把 im_service 的 `/mcp/feishu` 接入 Harness。鉴权 `Authorization: Bearer ${credential:imMcpToken}`，
与 `tomato-im-creator` 共用同一枚用户级短期 JWT（由 `tomato-im-token` 刷新）。

依赖环境变量：`TOMATO_IM_MCP_BASE_URL`（im_service 的 MCP 基址，如 `http://127.0.0.1:8013`）。
