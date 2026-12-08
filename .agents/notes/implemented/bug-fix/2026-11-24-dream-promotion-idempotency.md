# Agent Note: Dream promotion idempotency and newer-evidence overwrite

Status: implemented

English | [中文](2026-11-24-dream-promotion-idempotency.zh.md)

## Problem

A real-API dreaming test over the app's 2026-11-23 sessions showed the same fact promoted on every run. [`apply.ts`](../../../../packages/experimental/memory-dream/README.md#understand-the-implementation) wrote the promotion through `remember()` but never marked the source episodes `promotedTo`, so the repeated-fact worklist target resurfaced each run; and its duplicate guard used `duplicates()`, which by design excludes the record a same-`(entity, key)` write would replace, so an existing promotion never blocked the next one. Each run therefore spent one model call and appended another superseding version of the same candidate.

## Decision

The memory service owns the episode mark: [`markEpisodesPromoted(view, episodeIds, recordId)`](../../../../packages/experimental/memory/src/index.ts) marks the view's own episodes, skips unknown or foreign ids, and returns the newly-marked count. Dream's promotion resolves the current record under the same `(scope, entity, key)` write identity first, then branches: an identical normalized value only links the source episodes to that record (no write); a conflicting value whose newest episode `createdAt` is newer than the record's `updatedAt` supersedes it through `remember()`, keeping the record's kind and candidate status; older conflicting evidence is rejected and archived onto the standing record. The user directed the overwrite semantics: a later "I do not like watermelon" replaces the stored "I like watermelon", while the replacement stays a candidate a person confirms. The same change keeps a zero-operation plan's notes in the run report (`no operations planned` instead of `no valid plan`) and counts `targetsCovered` from the targets a processed chunk actually carries, with `targetsPending` the work the cursor position it leaves still faces.

## Alternatives considered

**Reuse `memory.promote()` from dream.** Rejected: its lexical grouping and derived `project/<concept>-<digest>` / `pitfall` keys are a different policy from applying the model's plan with its own entity and key.

**Leave older conflicting episodes unmarked.** Rejected: the target would resurface every run with no resolution path. Archiving them onto the newer standing record follows `promote()`'s precedent of linking members to a reused record and stops the churn while the newer statement stays authoritative.

**Case-insensitive value equality.** Rejected: `normalizeStatement` is the service's canonical equality, already used by `remember()`'s evidence bump; a second equality rule would drift from it.

## Consequences

A promoted fact stops resurfacing and a full run shrinks the worklist instead of churning versions. A superseded active record becomes a candidate awaiting confirmation, and the old version remains in history (`validTo`/`supersededBy`), so the trust model and the audit trail are unchanged. Run reports keep the model's explanations for empty plans and count connected-component chunks accurately. Coverage: the consolidation and service specs of `memory-dream`, the memory service spec, and a real-API regression over an isolated copy of the app's today sessions.
