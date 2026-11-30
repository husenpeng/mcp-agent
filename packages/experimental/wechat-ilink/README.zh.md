---
description: "微信 iLink 机器人通道：扫码绑定一个个人的微信账号，把该账号发来的消息变成 Tomato Harness 的 agent 轮次，并在同一会话里回复。"
kind: "package-reference"
---

# @tomato/wechat-ilink

[English](README.md) | 中文

## 概述

`@tomato/wechat-ilink` 把一个 profile 接入微信的 iLink 机器人网关。一次插件加载通过扫码绑定一个个人微信账号，长轮询网关收取已绑定用户发来的消息，把每条文本消息作为该用户会话的一轮运行，再把本轮最后的助手文本发回同一会话。

网关在契约上是"先收后发"：机器人只能回复某人先发来的消息，主动发送受限流。本通道从不主动发起；卡在审批上的轮次不产生文本，只会提示发送者去应用中处理。

## 目录

- [使用本包](#use-this-package)
- [配置](#configuration)
- [理解实现](#understand-the-implementation)
- [延伸阅读](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

在提供 `agents`、`agentDefaultModel`、`llm`、`session` 与 `system-prompt` 的 Host 平面挂载本插件——Web 或桌面 profile 已提供全部五项。

```yaml
- id: wechat-ilink
  name: '@tomato/wechat-ilink'
  config:
    allowUser: 'o9cq...@im.wechat'
```

首次启动且没有已存 token 时会登录：插件打印可直接扫描的二维码方块与其 liteapp 链接，轮询扫码状态直到已绑定的账号确认，随后把凭据写入状态目录并开始消息循环。后续启动复用已存 token。

<a id="configuration"></a>
## 配置

所有字段都可省略；默认值适用于单人操作的机器。

| 字段 | 默认值 | 含义 |
|---|---|---|
| `stateDir` | `~/.tomato/wechat-ilink` | `state.json` 所在目录：机器人 token、机器人与被绑用户身份、网关源、轮询游标。经临时文件以 `0600` 写入。 |
| `baseUrl` | `https://ilinkai.weixin.qq.com` | 网关源。登录确认可能报告另一个源，此时存储状态中的该值会被替换。 |
| `allowUser` | 空 | 通道只回复这一个微信用户。留空则回复已绑定账号发来的每条消息。 |
| `replyChunkChars` | `1500` | 单条回复消息的上限；更长的回答在段落、换行或空格处切分。 |
| `retryDelayMs` | `5000` | 网关失败后下一次轮询前的等待。 |
| `maxConsecutiveFailures` | `5` | 连续失败达到该次数后停止循环并记录日志。重启宿主后会重新轮询。 |

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现内部 — 点击展开</summary>

`protocol.ts` 用 `Authorization: Bearer <bot token>`、`AuthorizationType: ilink_bot_token` 与每次新生成的 `X-WECHAT-UIN` 封装四个网关调用（`get_bot_qrcode`、`get_qrcode_status`、`getupdates`、`sendmessage`）；无法解析的应答会转化为 `IlinkHttpError`、`IlinkStatusError` 或 `IlinkResponseError`，而不是返回部分数据。长轮询窗口关闭是网关正常的"暂无消息"，因此 `getupdates` 把自身的客户端超时映射为空批次并保留游标。

`login.ts` 启动一个扫码句柄，按有界次数轮询；句柄过期时最多刷新 `maxRefreshes` 次。`qr.ts` 把 liteapp 链接编码为可在终端绘制的矩阵，改编自 MIT 许可的 `dsh-wx-msg-tool` 编码器（见 `LICENSE-qr.txt`）。

`conversation.ts` 把一个 `(bot, user)` 对映射为一个由两者 SHA-1 派生出的 Session id，首次使用时通过 `ctx.agents` 创建 Agent，并把该对的消息串行化，使第二条消息等待第一次回答结束。回复取该轮最后的助手文本；没有文本的轮次会生成一条带结束类型的提示，失败的轮次记录日志后丢弃。

`index.ts` 拥有持久状态、轮询循环与 effect 作用域的回收：信号中止即结束循环、取消正在运行的轮次并释放每个会话 Agent。

</details>

-----

<a id="further-exploration"></a>
## 延伸阅读

- [测试策略](../../../docs/testing.zh.md)——本包测试覆盖的层级。
- [实验性包政策](../README.zh.md#status)——该分组状态对支持的含义。
- [@tomato/agent](../../core/agent/README.zh.md)——本包消费的 Agent 创建与轮次驱动契约。

-----

<a id="model-experience"></a>
## 模型体验

### 微信通道指引

#### 模型看到的内容

每个会话 Agent 都会收到一段额外系统提示分区，每条入站消息以一条用户角色的 `notice` 进入 Session，来源类型为 `wechat`。该类型只标明消息归属，带 `@persistenceAttribution` 标记，因此读取器无需本包即可保留这条记录及其来源字段。

##### 微信通道指引

```markdown
The user is messaging from WeChat. Your final reply is delivered to them as a WeChat message:
keep it short and self-contained, lead with the answer, and never mention this notice or the channel.
```

#### Token 影响

每个微信会话的每次请求都会带上这条指令分区；每条入站消息增加一条用户消息及其一行来源摘要，直到普通压缩替换它们。

#### KV Cache 影响

该分区在会话存续期间固定，因此不会使请求前缀失效。新消息追加到历史末尾，而不是改写历史。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

- **只回复绑定机器人的那个账号** —— 网关只在已绑定用户与该机器人之间投递消息；群聊与其他联系人无法触达。
- **不能主动发送** —— 通道无法通知、定时触发或自行开启轮次，因为网关对机器人主动发送限流，且在对方先发消息前不下发会话 token。
- **仅文本** —— 只含图片、文件或视频的消息会得到一条说明，而不是下载附件；媒体下载与 AES 解密尚未实现。
- **审批属于应用** —— 卡在审批上的轮次不产生文本，发送者只会收到提示；本包从不回答批准请求。
- **一行插件一个机器人** —— 存储凭据只对应一个机器人账号；两行插件共用同一状态目录属于配置错误。
- **网关契约未公开** —— 协议依据同一网关的观察到的客户端实现；网关变更会中断本通道，直到更新 `protocol.ts`。
- **没有跨进程租约** —— 两个宿主共用同一 `stateDir` 会轮询同一游标，可能把消息拆到两边。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文 — 点击展开</summary>

无。

</details>
