---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-11-30-wechat-attribution

English | [中文](2026-11-30-wechat-attribution.zh.md)

## Summary

Adds the `wechat` attribution source kind. Each inbound WeChat message is recorded as a user-role `notice` whose source carries the bot, the WeChat user, the message identity, and a one-line summary.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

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
## Compatibility

Existing records remain valid and keep their meaning: the kind is new, so no earlier record carries it. A reader admits a user or developer message whose `source` is an object with a non-empty string `kind` and keeps every other source field as written; this rule predates the kind. A reader released before the kind therefore admits a `wechat` source as it admits any producer-defined kind and preserves its metadata, and the title request, the developer message, and the spliced inbox rows that embed the same source follow that rule. Nothing outside `@tomato/wechat-ilink` reads the kind, and the package uses it only to attribute the message and identify it for duplicate suppression. The producer qualifies the kind with `@persistenceAttribution`, which records that promise.

<a id="verification"></a>
## Verification

pnpm exec vitest run packages/experimental/wechat-ilink: 36 tests passed, including a Session that mounts no producer admitting and preserving a wechat-sourced message through Session.create and adoptSessionEvent. pnpm exec vitest run packages/session/session-format-v3-to-v4 packages/session/session-persistence-jsonl packages/session/session-title-llm packages/core/session: 1841 tests passed, 1 skipped; the v3 to v4 source tests preserve direct source kinds and their metadata. pnpm run persistence-review, with the inventory before the WeChat channel package landed as the base: four roots changed, each only by the added wechat attribution kind.

<a id="dev-note"></a>
## Dev Note

None.
