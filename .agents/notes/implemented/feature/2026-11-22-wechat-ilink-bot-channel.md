# Agent Note: WeChat iLink bot channel

Status: implemented

English | [中文](2026-11-22-wechat-ilink-bot-channel.zh.md)

## Problem

A user who works from WeChat wants to reach a Tomato Harness agent from that chat instead of opening the app. Personal WeChat has no official bot API, so the only routes are protocol reverse engineering that breaks on every client release: the archived web protocol, Windows client hooks that pin one app version, and UI automation that depends on window structure. All three put the account at risk and none survives a WeChat update.

## Decision

[`@tomato/wechat-ilink`](../../../../packages/experimental/wechat-ilink/README.md) mounts one Host row that binds one bot account to WeChat's iLink gateway (`https://ilinkai.weixin.qq.com`), a documented bot endpoint that the client reaches over HTTP/JSON. The row long-polls `ilink/bot/getupdates`, runs each text message as a turn, and answers with `ilink/bot/sendmessage` inside the conversation that supplied the message's `context_token`.

The package owns four source modules, each with one responsibility. `protocol.ts` frames the four calls and narrows every answer into `IlinkHttpError`, `IlinkStatusError`, or `IlinkResponseError`, so a malformed answer never becomes partial data; a closed long-poll window maps to an empty batch that keeps the cursor. `login.ts` drives the QR handle until the bound account confirms, refreshing an expired handle a bounded number of times. `conversation.ts` maps one `(bot, user)` pair to a Session id derived from both identities, creates its Agent through `ctx.agents` on first use, and queues the pair's messages behind each other. `index.ts` owns the durable state, the loop, and effect-scoped teardown that aborts the loop and releases every conversation Agent.

The channel drives Agents in-process rather than through the SDK or ACP, because the row runs inside the same Host that already mounts `agents`, `agentDefaultModel`, and `system-prompt`; spawning a separate runtime per conversation would duplicate model configuration and add a process per chat. The answer is the last assistant text of the turn, read from the durable Session log, and a turn that ends without text is reported to the sender rather than silently dropped.

`qr.ts` is adapted from the MIT-licensed `dsh-wx-msg-tool` encoder, whose matrix draws the liteapp URL that the gateway returns; the licence travels with the source as `LICENSE-qr.txt`.

## Alternatives considered

**Windows client hooks (WeChatFerry, wxauto).** Broad receive coverage, but the hook pins one WeChat build, breaks on upgrade, and violates the platform terms. The gateway is documented and survives client updates, so the hook route is not worth the isolation it would force.

**Driving the runtime through `@tomato/sdk-client` or ACP.** Attractive for process isolation, but every conversation would then need its own runtime process and its own model route configuration, and the approval requests the SDK forwards have no WeChat-side answerer that is safe to trust with a remote sender's input. The in-process Agent keeps one configuration and one approval story.

**Pushing from the channel (scheduled briefings, proactive notices).** The gateway rate limits a bot's own sends and withholds the conversation token until the person writes first; a push feature would fail exactly when it is most wanted. The channel therefore only answers.

**Forwarding raw events to `ctx.webhookRuntime`.** That runtime creates a Workspace Session per delivery and never waits for a reply, which is the wrong shape for a chat that expects an answer in place. The bridge keeps its own conversation identity instead.

## Consequences

One profile row turns a WeChat chat into an agent conversation, and a restart resumes the same Session because the id derives from the bot and user identities rather than from a stored counter. The cost is a channel that cannot initiate: notifications, scheduled briefings, and answers to a second person stay out of reach until the platform offers them. A turn blocked on an approval ends without text, so a user who needs one must return to the app; the sender is told that explicitly. The protocol follows the observed client of the gateway, so a gateway change breaks the channel until `protocol.ts` is updated. Media downloads, group chats, and cross-process leases are not implemented.

## Verification

[`protocol.spec.ts`](../../../../packages/experimental/wechat-ilink/tests/protocol.spec.ts) pins request framing, message projection, status and HTTP failures, the closed long-poll mapping, and the login confirmation. [`login.spec.ts`](../../../../packages/experimental/wechat-ilink/tests/login.spec.ts) pins confirmation, bounded refresh, cancellation, and failure reporting. [`reply.spec.ts`](../../../../packages/experimental/wechat-ilink/tests/reply.spec.ts) pins splitting and the two notices. [`conversation.spec.ts`](../../../../packages/experimental/wechat-ilink/tests/conversation.spec.ts) drives real Agents through the production loop against a scripted provider: one message becomes one reply, a conversation's second message waits for the first, two WeChat users get different Sessions, and teardown releases every Agent. [`loader-composition.spec.ts`](../../../../packages/experimental/wechat-ilink/tests/loader-composition.spec.ts) loads the shipped row through the real Loader and observes the QR login, the poll, and the reply carrying the inbound `context_token`.
