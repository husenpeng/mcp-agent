# tomato-im-creator

把 im_service 的 `/mcp/creator` 接入 Harness，暴露 `kol_history_query` 与 `creator_upstream_call`（只读）。
鉴权 `Authorization: Bearer ${credential:imMcpToken}`，与 `tomato-im-feishu` 共用同一枚短期 JWT。

默认映射到测试环境 BFF `https://test.tomatoai.vip/api/v1/im-mcp/creator`；
可用 `TOMATO_IM_MCP_BASE_URL` 覆盖（只写 origin，不含路径）（im_service 的 MCP 基址）。
