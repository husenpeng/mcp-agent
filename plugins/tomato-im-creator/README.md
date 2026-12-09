# tomato-im-creator

把 im_service 的 `/mcp/creator` 接入 Harness，暴露 `kol_history_query` 与 `creator_upstream_call`（只读）。
鉴权 `Authorization: Bearer ${credential:imMcpToken}`，与 `tomato-im-feishu` 共用同一枚短期 JWT。

依赖环境变量：`TOMATO_IM_MCP_BASE_URL`（im_service 的 MCP 基址）。
