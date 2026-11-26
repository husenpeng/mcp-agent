# Agent Note：微信 iLink 机器人通道

Status: implemented

[English](2026-11-22-wechat-ilink-bot-channel.md) | 中文

## Problem

希望在微信里工作的人想直接从聊天触达 Tomato Harness 的 agent，而不是打开应用。个人微信没有官方机器人 API，可行的路线都依赖协议逆向，且每次客户端升级就失效：已归档的网页协议、锁定单个应用版本的 Windows 客户端 hook、依赖窗口结构的 UI 自动化。三者都会让账号承担风险，也都无法在微信升级后存活。

## Decision

[`@tomato/wechat-ilink`](../../../../packages/experimental/wechat-ilink/README.zh.md) 挂载一行 Host 插件，把一个个人的机器人账号绑定到微信的 iLink 网关（`https://ilinkai.weixin.qq.com`）——这是客户端以 HTTP/JSON 访问的机器人端点。该行长轮询 `ilink/bot/getupdates`，把每条文本消息作为一轮运行，并用 `ilink/bot/sendmessage` 在提供该消息 `context_token` 的会话内回复。

本包拥有四个源码模块，各负一责。`protocol.ts` 封装四个调用，并把每个应答收敛为 `IlinkHttpError`、`IlinkStatusError` 或 `IlinkResponseError`，因此格式异常的应答永远不会变成部分数据；长轮询窗口关闭映射为保留游标的空批次。`login.ts` 驱动扫码句柄直到已绑定的账号确认，句柄过期时按有界次数刷新。`conversation.ts` 把一个 `(bot, user)` 对映射为由两者身份派生出的 Session id，首次使用时通过 `ctx.agents` 创建其 Agent，并把该对的消息串行排队。`index.ts` 拥有持久状态、循环，以及 effect 作用域的回收——中止循环并释放每个会话 Agent。

通道在进程内驱动 Agent，而不是走 SDK 或 ACP：这一行运行在已经挂载 `agents`、`agentDefaultModel` 与 `system-prompt` 的同一 Host 内，为每个会话单独启动运行时既会复制模型配置，又会为每个聊天多一个进程。回答取该轮最后的助手文本，从持久 Session 日志读出；没有文本的轮次会明确告知发送者，而不是静默丢弃。

`qr.ts` 改编自 MIT 许可的 `dsh-wx-msg-tool` 编码器，其矩阵绘制网关返回的 liteapp 链接；许可证随源码一同保留为 `LICENSE-qr.txt`。

## Alternatives considered

**Windows 客户端 hook（WeChatFerry、wxauto）。** 收消息覆盖面更广，但 hook 锁定单个微信版本、升级即失效，并违反平台条款。网关是文档化的端点且能在客户端更新后存活，因此不值当为此强制引入隔离。

**通过 `@tomato/sdk-client` 或 ACP 驱动运行时。** 进程隔离很有吸引力，但每个会话都需要自己的运行时进程与模型路由配置，而 SDK 转发的批准请求在微信侧没有可以放心交给远端发送者输入的应答方。进程内 Agent 保持单一配置与单一审批路径。

**由通道主动推送（定时简报、主动通知）。** 网关对机器人主动发送限流，并且在对方先发消息前不下发会话 token；推送功能恰好在最需要时失败。通道因此只做回答。

**把原始事件转给 `ctx.webhookRuntime`。** 该运行时为每次投递创建一个 Workspace Session 且从不等待回复，这对期望原地得到回答的聊天是错误的形状。桥接因此维护自己的会话身份。

## Consequences

一行 profile 插件把微信聊天变成 agent 会话，重启后仍接回同一 Session，因为 id 由机器人与用户身份派生，而不是依赖存储的计数器。代价是通道不能主动发起：通知、定时简报以及回应第二位联系人都无法做到，直到平台开放。卡在审批上的轮次不产生文本，需要审批的用户必须回到应用，发送者会被告知这一点。协议依据网关观察到的客户端实现，网关变更会中断通道，直到更新 `protocol.ts`。媒体下载、群聊与跨进程租约尚未实现。

## Verification

[`protocol.spec.ts`](../../../../packages/experimental/wechat-ilink/tests/protocol.spec.ts) 钉住请求封装、消息投影、状态与 HTTP 失败、长轮询关闭的映射以及登录确认。[`login.spec.ts`](../../../../packages/experimental/wechat-ilink/tests/login.spec.ts) 钉住确认、有界刷新、取消与失败上报。[`reply.spec.ts`](../../../../packages/experimental/wechat-ilink/tests/reply.spec.ts) 钉住切分与两条提示。[`conversation.spec.ts`](../../../../packages/experimental/wechat-ilink/tests/conversation.spec.ts) 对着脚本化 provider 通过生产循环驱动真实 Agent：一条消息得到一条回复、同一会话的第二条消息等待第一条、两个微信用户得到不同 Session、回收时释放每个 Agent。[`loader-composition.spec.ts`](../../../../packages/experimental/wechat-ilink/tests/loader-composition.spec.ts) 通过真实 Loader 加载发布行，并观察到扫码登录、轮询以及携带入站 `context_token` 的回复。
