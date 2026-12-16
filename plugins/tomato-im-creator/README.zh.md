# tomato-im-creator

[English](README.md) | 中文

在对话里查达人。

- 按条件查询达人，查看历史合作记录
- 读取营销后台的达人相关数据
- 查询都是只读的，不会修改任何数据

所有结果都按你的账号权限返回；登录状态与飞书功能共用。

## 本地联调

- `IM_BFF_BASE_URL`：前端 BFF 源（本地如 `http://127.0.0.1:3000`）。MCP 行未设置 `IM_MCP_BASE_URL` 时会拼成 `…/api/v1/im-mcp/<mount>`；令牌行用它换 JWT。
- `IM_MCP_BASE_URL`：im_service 的 MCP 根（本地如 `http://127.0.0.1:8013/mcp`）。设置后 MCP 客户端直连 im_service（`…/mcp/<mount>/`），绕过 BFF 的登录中间件——BFF 只负责换令牌。
- 三个变量都不设置时走远端 `https://test.tomatoai.vip`。