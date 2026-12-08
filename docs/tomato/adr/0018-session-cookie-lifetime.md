# 0018. 网关会话 cookie 按 auth_service 绝对上限持久化

- 状态：Accepted
- 日期：2026-11-30
- 影响范围：`packages/tomato/gateway`

## 背景

[ADR 0001](0001-local-gateway-and-auth.md) 把本地网关的 `tomato_session` 写成**会话级** cookie：浏览器关掉，登录态就没了。这条决策落地时 auth_service 对飞书登录仍按默认档（12 小时滑动 / 24 小时绝对上限）签发会话，会话级 cookie 与服务端上限差不多同时到期，差别不明显。

公司侧随后把飞书登录改到「记住我」档（滑动 7 天 / 绝对上限 30 天，见 client-monorepo ADR-0008），BFF 自己的 `session_id` 也按 30 天持久化。此时本地网关的会话级 cookie 成了短板：服务端会话还有效，浏览器一关就要求重新登录。auth_service 仍是会话有效性与吊销的唯一权威，cookie 只是信封。

## 决策

- `/api/auth/callback` 写 `tomato_session` 时同时带 `Max-Age` 与 `Expires`，寿命由新增配置 `sessionCookieMaxAgeMs` 决定，默认 `2592000000`（30 天），与 auth_service 记住我档的绝对上限一致。
- 其余属性不变：`HttpOnly`、`SameSite=Lax`、`Secure` 跟随监听协议、`Path=/`。
- 登出仍写 `Max-Age=0` 清除；`/api/auth/session` 校验为无效时也清除 cookie。
- Desktop 不读这个 cookie 的寿命：主进程回调后读取一次值存 `safeStorage`，之后按 `X-Tomato-Session` 校验；持久化配置只影响浏览器侧。

## 备选方案

- **保持会话级**：服务端 30 天、浏览器一次重启就掉，登录体验与 BFF 侧不一致，否决。
- **按登录方式分别设寿命（默认档仍会话级）**：本地网关拿不到会话档位，只有 cookie 里的不透明 id；再加一次探测查询会把每次回调变成两次 auth_service 调用，而服务端反正会拒绝过期会话，收益为零。
- **把 sessionId 写 localStorage**：XSS 可直接读，否决（同 ADR 0001）。

## 后果

- Web 与 Desktop 都在重启后保留登录态，寿命由 auth_service 会话决定；cookie 过长只会让浏览器多带一个已被服务端拒绝的 id，下一次 `/api/auth/session` 失败即清除，无安全影响。
- 配置大于服务端上限不延长登录，只是多带一次无效 cookie；小于上限会提前要求登录，属于部署失误。
- loopback 监听默认 `Secure` 关闭，与之前一致。

## 验证

- `packages/tomato/gateway/tests/plugin.spec.ts`：回调响应默认写 `Max-Age=2592000`，声明 `sessionCookieMaxAgeMs` 时按配置写。
- `apps/web/tests/account-gateway.e2e.ts`：登录 handoff 端到端仍然通过。
- 浏览器验收：登录后关闭浏览器再打开，`/api/auth/session` 仍返回 `signed-in`；auth_service 侧吊销后下一次请求回到 `signed-out`。

## 未决

无。