# tomato-im-creator

English | [中文](README.zh.md)

Find creators from the conversation.

- Query creators by criteria and see their past collaborations
- Read creator data from the marketing back office
- Every query is read-only and changes no data

Results follow your own account permissions; the sign-in is shared with the Feishu features.

## Local development

- `IM_BFF_BASE_URL`: the front-end BFF origin (locally `http://127.0.0.1:3000`). When `IM_MCP_BASE_URL` is unset, the MCP row builds `…/api/v1/im-mcp/<mount>` from it; the token row exchanges it for a JWT.
- `IM_MCP_BASE_URL`: the MCP root of im_service (locally `http://127.0.0.1:8013/mcp`). When set, the MCP client connects to im_service directly (`…/mcp/<mount>/`) and bypasses the BFF login middleware; the BFF only exchanges the token.
- With none of the three variables set, the remote `https://test.tomatoai.vip` is used.