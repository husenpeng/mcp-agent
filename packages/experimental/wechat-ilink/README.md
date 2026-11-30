---
description: "WeChat iLink bot channel that binds one personal WeChat account by QR scan, turns bound-account messages into Tomato Harness agent turns, and replies in the same conversation."
kind: "package-reference"
---

# @tomato/wechat-ilink

English | [中文](README.zh.md)

## Summary

`@tomato/wechat-ilink` connects a profile to WeChat's iLink bot gateway. One plugin load binds one personal account by QR scan, polls the gateway for messages the bound WeChat user sends, runs each text message as a turn of that user's conversation Session, and sends the last assistant text back into the same conversation.

The gateway is send-last by contract: a bot can only answer a message a person sent first, and its unprompted sends are rate limited. The channel never initiates; a turn blocked on an approval ends without text and tells the sender to approve in the app.

## Table of Contents

- [Use this package](#use-this-package)
- [Configuration](#configuration)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Mount the plugin in a Host plane that provides `agents`, `agentDefaultModel`, `llm`, `session`, and `system-prompt` — a Web or desktop profile supplies all five.

```yaml
- id: wechat-ilink
  name: '@tomato/wechat-ilink'
  config:
    allowUser: 'o9cq...@im.wechat'
```

First start without a stored token logs in: the plugin prints a scannable QR block and its liteapp URL, polls the scan until the bound account confirms, then writes the credentials to the state directory and starts the message loop. Later starts reuse the stored token.

<a id="configuration"></a>
## Configuration

Every field is optional; the defaults suit a single-operator machine.

| Field | Default | Meaning |
|---|---|---|
| `stateDir` | `~/.tomato/wechat-ilink` | Directory for `state.json`: bot token, bot and user identity, gateway origin, poll cursor. Written `0600` through a temporary file. |
| `baseUrl` | `https://ilinkai.weixin.qq.com` | Gateway origin. A confirmation may report a different origin, which then replaces this value in the stored state. |
| `allowUser` | empty | The only WeChat user the channel answers. Empty answers every message the bound account sends. |
| `replyChunkChars` | `1500` | Upper bound on one reply message; longer answers are split at paragraph, line, or space breaks. |
| `retryDelayMs` | `5000` | Pause before the next poll after a gateway failure. |
| `maxConsecutiveFailures` | `5` | Consecutive failures after which the loop stops and reports through the log. A restarted host polls again. |

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

`protocol.ts` frames the five gateway calls (`get_bot_qrcode`, `get_qrcode_status`, `getupdates`, `sendmessage`) with `Authorization: Bearer <bot token>`, `AuthorizationType: ilink_bot_token`, and a fresh `X-WECHAT-UIN`; it narrows malformed answers into `IlinkHttpError`, `IlinkStatusError`, or `IlinkResponseError` rather than returning partial data. A closed long-poll window is the gateway's ordinary "nothing yet" answer, so `getupdates` maps its own client deadline to an empty batch that keeps the cursor.

`login.ts` starts one scan handle, polls it a bounded number of times, and refreshes the handle up to `maxRefreshes` times when it expires. `qr.ts` encodes the liteapp URL into a terminal-renderable matrix; it is adapted from the MIT-licensed `dsh-wx-msg-tool` encoder (see `LICENSE-qr.txt`).

`conversation.ts` maps one `(bot, user)` pair to one Session id derived by SHA-1 over the pair, creates the Agent on first use through `ctx.agents`, and serializes that pair's messages so the second waits for the first answer. The reply is the last assistant text of the turn; a turn that ends without text produces a notice naming its end kind, and a failed turn is logged and dropped.

`index.ts` owns the durable state, the poll loop, and the effect-scoped disposal: aborting the signal ends the loop, cancels the running turn, and releases every conversation Agent.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Testing policy](../../../docs/testing.md) — the coverage tiers these tests serve.
- [Experimental package policy](../README.md#status) — what the group's status means for support.
- [@tomato/agent](../../core/agent/README.md) — the Agent creation and turn-driving contract this package consumes.

-----

<a id="model-experience"></a>
## Model Experience

### WeChat channel guidance

#### What the model sees

Every conversation Agent receives one extra system-prompt section, and each inbound message enters the Session as one user-role `notice` with source kind `wechat`. The kind only attributes the message; it is qualified with `@persistenceAttribution`, so a reader keeps the record and its source fields without this package.

##### WeChat channel guidance

```markdown
The user is messaging from WeChat. Your final reply is delivered to them as a WeChat message:
keep it short and self-contained, lead with the answer, and never mention this notice or the channel.
```

#### Token effect

One instruction section rides every request of every WeChat conversation; each inbound message adds one user message, with its one-line source summary, that stays until ordinary compaction replaces it.

#### KV Cache effect

The section is fixed for the life of the conversation, so it never invalidates a request prefix. A new message appends to the history rather than rewriting it.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Answers only the account that bound the bot** — the gateway delivers messages between the bound user and that bot; group chats and other contacts are out of reach.
- **No unprompted sends** — the channel cannot notify, schedule, or start a turn on its own, because the gateway rate limits a bot's own sends and withholds the conversation token until the person writes first.
- **Text only** — a message carrying only images, files, or video produces an explanation instead of an attachment download; media download and AES decryption are not implemented.
- **Approvals belong to the app** — a turn blocked on an approval ends without text and the sender receives a notice; this package never answers an approval request.
- **One bot per plugin row** — the stored credential names one bot account, so two rows share the same login state directory only by mistake.
- **Undocumented gateway contract** — the protocol follows the observed client of the same gateway; a gateway change breaks the channel until `protocol.ts` is updated.
- **No cross-process lease** — two hosts sharing one `stateDir` poll the same cursor and can split messages between them.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
