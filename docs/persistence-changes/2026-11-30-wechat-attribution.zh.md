---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-11-30-wechat-attribution

[English](2026-11-30-wechat-attribution.md) | 中文

## 概述

新增 `wechat` 归属来源类型。每条入站的微信消息记录为一条 user 角色的 `notice`，其 source 带有机器人、微信用户、消息标识和一行摘要。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-11-30-wechat-attribution
baseline: false
changes:
  - root: "event:agent/inbox/spliced"
    previous: "2026-11-20-upstream-sync-persistence"
    after: "611f6aff5f9b5be85cde794760468a6fb2b8a19876c657c07c81b41eb89fa520"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-11-20-upstream-sync-persistence"
    after: "f5a31704dc9bdac7752ddcb078e9f860caedc991f7a891b430963a5d34a727a8"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-11-20-upstream-sync-persistence"
    after: "8483a7dfe2e53f9c64d64f25b9dd4221f1ff74aefa6182eb074e4e341dd2c4ee"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-11-20-upstream-sync-persistence"
    after: "34a65dacbb3091135fe081401ab50b58fb5aef30e5d364dfb2dca21eda0d44b9"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

已有记录仍然有效且含义不变：该类型是新增的，此前的记录都不带它。读取器只要看到 `source` 是带有非空字符串 `kind` 的对象，就接受这条 user 或 developer 消息，并原样保留 source 的其余字段；这条规则早于该类型存在。因此在该类型之前发布的读取器会像接受任何生产者自定义类型一样接受 `wechat` 来源并保留其元数据，内嵌同一来源的标题请求、developer 消息和拼接收件箱行也遵循这条规则。`@tomato/wechat-ilink` 之外没有任何代码读取该类型，包内也只用它标明消息归属并识别消息以抑制重复。生产者用 `@persistenceAttribution` 标记该类型，把这一承诺记录在案。

<a id="verification"></a>
## 验证

pnpm exec vitest run packages/experimental/wechat-ilink：36 个测试通过，其中包括一个不挂载生产者的 Session 通过 Session.create 和 adoptSessionEvent 接受并原样保留带 wechat 来源的消息。pnpm exec vitest run packages/session/session-format-v3-to-v4 packages/session/session-persistence-jsonl packages/session/session-title-llm packages/core/session：1841 个测试通过，1 个跳过；v3 到 v4 的来源测试保留直接来源类型及其元数据。pnpm run persistence-review，以微信渠道包落地之前的清单为基准：四个根发生变化，每个都只是新增了 wechat 归属类型。

<a id="dev-note"></a>
## 开发备注

无。
