# tomato-im-feishu

[English](README.md) | 中文

在对话里直接使用飞书，不用切换应用。

- 查看和发送飞书消息
- 查询群聊、成员与你有权限查看的飞书内容
- 所有操作都按你本人的飞书权限执行，看不到你没权限的内容

首次使用需要登录一次飞书；登录状态会自动保持，飞书和达人两个功能共用这份登录。

## 本地联调

- `IM_BFF_BASE_URL`：前端 BFF 源（本地如 `http://127.0.0.1:3000`）。MCP 行未设置 `IM_MCP_BASE_URL` 时会拼成 `…/api/v1/im-mcp/<mount>`；令牌行用它换 JWT。
- `IM_MCP_BASE_URL`：im_service 的 MCP 根（本地如 `http://127.0.0.1:8013/mcp`）。设置后 MCP 客户端直连 im_service（`…/mcp/<mount>/`），绕过 BFF 的登录中间件——BFF 只负责换令牌。
- 三个变量都不设置时走远端 `https://test.tomatoai.vip`。