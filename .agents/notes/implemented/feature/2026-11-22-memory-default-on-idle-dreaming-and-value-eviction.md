# Agent Note: On-by-default memory retrieval, idle dreaming, and value-based eviction

Status: implemented

English | [中文](2026-11-22-memory-default-on-idle-dreaming-and-value-eviction.zh.md)

## Problem

The Muse memory layer shipped with every capability present but most of it off. Semantic retrieval needed a separately enabled embedding provider, dreaming stayed disabled and had no trigger beyond `/memory dream run`, and a finished turn produced candidates that nobody was asked about. The data confirmed the result on one Host after two weeks: 51 of 61 stored records were candidates that would never reach a context, 10,921 episodes accumulated in twelve days with three thousand in a single project, and no dream run had ever happened.

Eviction used time alone. Candidates were pruned by age, and a full project dropped its oldest observation card, so a valuable but quiet statement could lose its place to a noisy recent one. The consolidation worklist ranked repeated failure messages as its first targets, which the memory service itself refuses to promote, and dreaming ran in `report` mode whose operations were reported as applied.

## Decision

- **Retrieval is on by default.** The Muse bundle mounts the HTTP embedding provider enabled, pointed at a loopback Ollama endpoint. An unreachable endpoint pauses after the provider's failure threshold and search falls back to lexical ranking, so the state is never worse than before.
- **Dreaming is on and runs only while the Host is idle.** The bundle enables the row with `applyMode: candidates`. `@tomato/memory-dream` listens to `session/event`: `turn/start` clears the idle timer and aborts a running consolidation, and the last `turn/end` arms `idleDelayMs` (20 s). When the timer fires with no turn in flight and `isDue(view)`, one cycle runs against the Session that just ended. An interrupt leaves the cursor in place, so the same chunk retries in a later window. `/memory dream run` stays available during a turn.
- **Eviction ranks by value, not by age.** [`recordValue`](../../../../packages/experimental/memory/src/value.ts) scores 0–100 from activation, pinning, scope, kind, evidence, quote verification, structural neighbours, recency, persisted search hits, a derived-identity penalty, and a pending proposal. `episodeValue` scores summaries above observations and weights fact count, narrative, promotion, type, recency, and hits. At a capacity limit the service evicts the lowest-value candidates first, an active record only below `MIN_ACTIVE_EVICTION_VALUE` (40), and never a pinned record; episodes drop the lowest-value observation before any summary. Retention days remain an absolute upper bound rather than the only rule. Candidates below `candidateMinValue` (20) are pruned after `candidateGraceHours` (72). Hit persistence, the per-state caps, and the candidate lifecycle that replaces the in-process counter are decided in [the directory note](2026-12-03-memory-progressive-disclosure.md).
- **A finished turn asks about its best candidates.** `@tomato/experimental-tool-memory` writes `plugin:tool-memory/candidates` with the turn, at most three candidates changed since the previous announcement, ranked by value, and each candidate's score, subject to `announceCandidates` and `announceMinValue` (25). Only statements changed since the previous announcement are asked about again, and a pending replacement proposal is always asked. The browser half of `@tomato/experimental-muse-insights` registers a `conversation.chat.turnTail` card that asks the person whether each statement should be remembered and settles it with `/memory confirm` or `/memory dismiss` through the Session command endpoint, so confirmation costs no model request and reopens no Turn.
- **Consolidation policy follows the service's own rules.** Dreaming never builds a repeated-fact target from a failure episode or a `failed:`/`error:` fact, `report` mode returns the distinct `reported` status instead of claiming `applied`, a chunk whose reply holds no valid JSON adds its reason to the outcome notes while a valid zero-operation plan is noted as `no operations planned` and keeps its own notes ([dream promotion idempotency](../bug-fix/2026-11-24-dream-promotion-idempotency.md)), and the worklist thresholds and per-chunk token budget became `Config` fields.

## Alternatives considered

- **Keep eviction on age.** Rejected: measured stores show valuable quiet statements and low-value fresh noise side by side, and age cannot tell them apart.
- **Ask candidates through a model turn.** A turn-end follow-up written by the model costs one request per turn and reopens the conversation. The card reaches the person with the same command path and no request.
- **Ask every candidate every turn.** Rejected: a backlog would repeat itself each turn and train people to ignore the card. Only statements changed since the last announcement are asked about again.
- **Enable dreaming in `full` mode.** Rejected: merges delete records and promotions write constraints. `candidates` keeps every proposal waiting for a person, which matches the record layer's quote rule.
- **Run dreaming on a timer regardless of turns.** Rejected: a consolidation request would compete with a live turn for the same model route and could delay an answer.

## Consequences

- A deployment without a reachable embedding endpoint pays one paused provider and keeps lexical search; the state survives until the cooldown expires.
- An idle Host issues one dream request per processed chunk, bounded by `maxTokensPerChunk`, `maxChunksPerRun`, and `maxTargetsPerChunk`. A turn that starts mid-cycle aborts the call and keeps the cursor.
- Eviction can remove an active record below 40 when a workspace is full; pinned records and anything above that floor still make the write fail with `workspace-full`.
- Usage hits persist on the record; [the directory note](2026-12-03-memory-progressive-disclosure.md) owns the per-state caps that replace the in-process counter.
- A candidate changed while the Host is idle may be asked about on the next turn; statements that never change remain reachable through `/memory due` and `memory_search`.

## Verification

- `pnpm exec vitest run packages/experimental/memory/tests packages/experimental/memory-dream packages/experimental/tool-memory packages/experimental/muse-bundle packages/experimental/muse-insights` covers value scoring, candidate eviction and grace pruning, episode victim ordering, the idle state machine (timer arm, cancel, abort, cursor retention, dispose), failure-fact exclusion, the `reported` status, the announcement threshold and change gate, the turn-tail card actions and failure copy, and the composed bundle rows.
- `pnpm run gen-config-catalog` records the new fields, and `pnpm run verify-config-catalog` fails until the generated pages match them.
- The bundle composition test boots the real profile Loader and asserts the enabled embedding, dream, and memory rows.

A proposed [memory learning loop](../../proposed/feature/2026-11-26-memory-learning-loop.md) would replace the per-turn candidate card with one dream-run report and replace `applyMode: candidates` with a tiered policy; this note stays current for the shipped defaults until that lands.
