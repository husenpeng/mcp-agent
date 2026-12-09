# tomato-im-feishu

把 im_service 的 `/mcp/feishu` 接入 Harness。鉴权 `Authorization: Bearer ${credential:imMcpToken}`，
与 `tomato-im-creator` 共用同一枚用户级短期 JWT（由 `tomato-im-token` 刷新）。

默认映射到测试环境 BFF `https://test.tomatoai.vip/api/v1/im-mcp/feishu`；
可用 `TOMATO_IM_MCP_BASE_URL` 覆盖（只写 origin，不含路径）（im_service 的 MCP 基址，如 `http://127.0.0.1:8013`）。
