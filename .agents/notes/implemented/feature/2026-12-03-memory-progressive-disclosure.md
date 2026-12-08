# Agent Note: Memory directory with progressive disclosure and persisted activity

Status: implemented

English | [中文](2026-12-03-memory-progressive-disclosure.zh.md)

## Problem

Every turn injected the full text of every active profile memory and every pinned workspace memory, within 4096 bytes, and appended a subject index that repeated the same keys. A workspace with more than a few dozen active memories either overflowed into `(N more memories omitted; use memory_search.)` or spent the budget on records the request never needed. Activity was the other half of the same problem: search hits lived only in the Host process, so the value score that drove eviction forgot every use on restart, an active record stayed active forever, and 127 of 140 records in the main workspace waited as candidates because only a person could activate them.

## Decision

The turn snapshot is a directory plus the records the request hits. `MemoryService.directory(view, maxChars)` renders one line per active record — `entity / key — <first sentence, 40 characters>` — pinned records first, then the remaining records by value; values never enter the directory. `@tomato/experimental-tool-memory` injects that directory (5000 characters), then up to five full records ranked by relevance to the turn's first human message (3000 characters), and calls `markUsed(view, ids)` so each injected record counts as a use. The subject index is off by default because the directory carries the same keys with a summary attached. The project history block is unchanged.

The directory is derived on every turn from the records the service already holds in memory; it costs no file read and no model call, and it lags another Host process by at most `refreshIntervalMs`. A read-only Markdown mirror is written beside the index so a person can read the directory, but the file is never a source of truth.

Activity is persisted on the record: `hits` and `lastUsedAt` are written whenever `recall()` or the relevant-records block returns a record, and `recordValue()` reads them instead of the in-process counter. Caps follow the activity score: at most 200 active and 100 candidate records per workspace (300 in total, down from 1000), 100 profile records, 20 pinned, and 1000 episodes per workspace with 90-day retention. When the active cap is reached the lowest-value unpinned active record is demoted to candidate; when the candidate cap is reached the lowest-value candidate is deleted.

Lifecycle rules run on every write and once per view after activation, so existing data settles gradually rather than in one sweep. A candidate stated at least twice without a pending replacement proposal becomes active on its own; a candidate nobody confirmed for 30 days is deleted; an active record with no use for 90 days that is not pinned becomes a candidate again and carries `demotedAt`, which lets `recall()` keep returning it so a demoted record stays searchable and can be reconfirmed. A dismissed candidate never activates on its own, because a later restatement must not override the person's dismissal. Evicted records and episodes are deleted; no cold archive is configured.

## Alternatives considered

**Keep full-text injection and raise the byte budget.** The budget is per turn, so a larger number only delays the overflow and spends it on records unrelated to the request; the directory plus hit-based details keeps the per-turn cost flat as the store grows.

**A hand-edited `MEMORY.md` as the loaded source.** Loading a file is as fast as rendering from memory, so the file buys editability at the price of two-way sync between tool writes and file edits. The mirror file gives the readability without a second source of truth.

**Auto-activate every candidate and archive the rest with a cold archive.** Activating single-statement captures would promote one-off remarks, and a cold archive adds a store nobody reads back; the restated-twice rule and deletion keep the store to what was used or repeated.

**One-time sweep of existing data at upgrade.** Lowering the episode cap from 3000 to 1000 would delete thousands of episodes at the first activation; settling on write spreads the same outcome over normal use.

## Consequences

- Records that fall out of the directory are still found by `memory_search`; the model calls `memory_get` with an id from the directory for a value it needs.
- A record the person wants always visible must be pinned; an unpinned record disappears from the directory only when higher-value records fill it.
- The memory domain is version 6; a release that reads version 5 rejects records that carry the new fields, so the upgrade guide names the files to remove before a downgrade.
- Snapshot text changes once per Session after the upgrade, so provider prefix caches miss once per Session.
- Episodes keep no persisted hit count, so `episodeValue` no longer rewards use; the previous reward was already lost on restart.
- The 2026-11-22 note's in-process hit signal and the 2026-11-03 note's default for `projectIndex` are superseded by this decision; both notes link here.
