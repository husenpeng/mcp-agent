# tomato-im-token

[English](README.md) | 中文

让你的登录状态在飞书和达人两个功能之间共用，并在过期前自动续期。

- 打开飞书或达人功能时自动准备登录
- 过期前自动刷新，不用重复登录
- 两个功能共用同一份登录，任一处刷新后另一处立即生效

启用后无需额外操作，登录状态在后台维护。

## 本地联调

- `IM_BFF_BASE_URL`：换 JWT 打到的 BFF 源（本地如 `http://127.0.0.1:3000`，对应 `POST /api/v1/creator-mcp/token`）；未设置时回退桌面壳注入的 `TOMATO_WEB_URL`。
- BFF 侧需要 `IM_SERVICE_API_BASE_URL` 指向本地 im_service（如 `http://127.0.0.1:8013`）与内部令牌；im_service 侧需要 `CREATOR_MCP_JWT_SECRET` 才能签发，本地直跑时显式注入即可。