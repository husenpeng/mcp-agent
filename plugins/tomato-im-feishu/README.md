# tomato-im-feishu

English | [中文](README.zh.md)

Use Feishu inside the conversation without switching apps.

- Read and send Feishu messages
- Look up group chats, members, and Feishu content you have permission to view
- Every operation runs with your own Feishu permissions, so content you cannot view stays hidden

The first use asks you to sign in to Feishu once; the session is kept automatically, and the Feishu and creator features share it.

## Local development

- `IM_BFF_BASE_URL`: the front-end BFF origin (locally `http://127.0.0.1:3000`). When `IM_MCP_BASE_URL` is unset, the MCP row builds `…/api/v1/im-mcp/<mount>` from it; the token row exchanges it for a JWT.
- `IM_MCP_BASE_URL`: the MCP root of im_service (locally `http://127.0.0.1:8013/mcp`). When set, the MCP client connects to im_service directly (`…/mcp/<mount>/`) and bypasses the BFF login middleware; the BFF only exchanges the token.
- With none of the three variables set, the remote `https://test.tomatoai.vip` is used.