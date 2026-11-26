---
description: "Offline memory consolidation: chunk stored memory records and history, ask one bounded model call per chunk for a merge/proposal/promotion plan, and apply it while no turn is in flight, for maintainers running or configuring dreaming."
kind: "package-reference"
---

# @tomato/memory-dream

English | [中文](README.zh.md)

## Summary

Consolidate what the memory service stored: collect the episode window since the last run, assemble Session summary chains, build a worklist of merge, proposal, and promotion targets, and ask one model call per chunk for a validated plan applied under the configured mode. A scheduled run starts only after the quiet interval that follows the last turn and aborts the moment a new turn starts, so consolidation never competes with conversation. It requires `@tomato/experimental-memory` and a model route, and keeps its cursor in the `tomato_memory_dreams` storage domain.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)
-----

<a id="use-this-package"></a>
## Use this package

Enable the optional `@tomato/memory-dream` plugin after `@tomato/experimental-memory`. The Muse bundle mounts it; any other composition adds it explicitly. `/memory dream status` reports whether a run is due, and `/memory dream run` starts one at any time — including during a turn; both commands come from `@tomato/experimental-tool-memory`, which looks the service up optionally.

### When it runs

The service watches `session/event`. `turn/start` increments the in-flight count, clears a pending idle timer, and aborts a running consolidation; `turn/end` decrements it, and the last one arms a timer for `idleDelayMs`. When the timer fires with no turn in flight and a due worklist, one cycle runs for the Session that just ended, so the run record lands in a real Session log. A turn that starts mid-run aborts the in-flight model call: the run reports `skipped` with reason `interrupted by a new turn`, and the cursor keeps its place so the same chunk is retried in a later idle window. Disposal clears the timer and the controller.

### Configuration

| Field | Default | Meaning |
|---|---|---|
| `enabled` | `true` | Whether the automatic idle scheduler may run |
| `idleDelayMs` | `20000` | Quiet time after the last turn ends before an automatic run starts |
| `applyMode` | `report` | `report` records what a run would do, `candidates` writes proposals as candidates, `full` merges and promotes directly |
| `provider` / `model` | none | Explicit route; both or neither. Absent reads the triggering Session's last request header |
| `maxTokens` | `1500` | Output-token cap per call |
| `maxTokensPerChunk` | `4000` | Estimated input tokens one chunk may carry |
| `timeoutMs` | `30000` | Deadline per call |
| `maxTargetsPerChunk` | `12` | Worklist targets in one chunk |
| `maxPlanOps` | `12` | Plan operations accepted from one reply |
| `maxChunksPerRun` | `1` | Chunks one run processes |
| `minIntervalHours` | `24` | Hours between runs |
| `minNewEpisodes` | `8` | New episodes needed before a run is due |
| `staleCandidateDays` | `30` | Age at which a lone-evidence candidate becomes a worklist target |
| `minRepeatedFactEvidence` | `2` | Episode repetitions before a fact becomes a promotion target |
| `pinnedBudget` | `20` | Pinned workspace records above which the pin list becomes a target |
| `maxChainChars` | `10000` | Summary-chain length before a chain counts as a backfill gap |

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation details — click to expand</summary>

A run reads the cursor from the dream domain's global slot, collects the Sessions in the window since `watermark`, and assembles their summary chains. Backfill gaps and the worklist of consolidation targets are derived from the memory service's records and episodes; repeated-fact targets exclude failure observations and `failed:`/`error:` facts, matching the memory service, which never promotes a failed observation. Targets are chunked — targets sharing records stay in one connected chunk — and each chunk becomes one request whose reply is parsed into a plan; operations naming ids the chunk did not carry are dropped, and the plan is applied under `applyMode`. In `report` mode every operation reports `reported` instead of `applied`, so a dry run cannot look like a stored change. A reply with no valid JSON adds a `chunk <i>: <reason>` note; a valid plan with no operations adds `chunk <i>: no operations planned` and keeps the plan's own notes. A promotion is idempotent: a current record under the same `(scope, entity, key)` identity that already states the value only receives the source-episode marks, newer conflicting evidence supersedes that record (keeping its kind, as a candidate), and older conflicting evidence is archived onto it without a write; every applied promotion marks its source episodes `promotedTo` so the worklist stops resurfacing the same fact. `targetsCovered` counts the targets in the chunks a run processed, and `targetsPending` counts the targets the cursor position it leaves still faces. The cursor, the target digest, and the run time advance only after the run settles; an interrupted run leaves them untouched, so it resumes at the same chunk.

</details>

-----

<a id="model-experience"></a>
## Model Experience

### Dream request

#### What the model sees

One request per processed chunk, carrying a fixed consolidation instruction, the rendered targets and their records or episodes, and the Session summary chains. The reply is a JSON plan whose operations name ids the chunk carried. The exact request, replies, route, and outcome are logged as `plugin:memory-dream/run`, so the input a run saw is reconstructable from the Session log. Operation statuses belong to the run report, not to the reply: `report` mode marks every planned operation `reported`, so a dry run cannot be read as a stored change.

#### Token effect

Separate from the turn: one request per chunk, bounded by `maxTokensPerChunk`, `maxTargetsPerChunk`, `maxTokens`, and `maxChunksPerRun`; nothing enters the conversation. An idle run aborted by a new turn stops that request and does not start another.

#### KV Cache effect

None; each chunk is its own request, and the shared system text is the only stable prefix within one run.

## Known Limitations and Deferred Work

- A run needs a model route; a Session without a request header and no configured `provider`/`model` skips the run instead of guessing.
- Backfill detection never authors a missing summary: gaps are reported, and summary content still comes from the capture path.
- `maxChunksPerRun` defaults to `1`, so a large worklist takes several runs to cover.
- Automatic runs are driven only by turn boundaries: there is no timer or schedule outside a Session, so a Host that never sees `session/event` never consolidates on its own. `/memory dream run` remains the manual entry point and may run while a turn is in flight.
- An interrupted run keeps the same chunk and retries it at a later idle window; repeated interruptions can starve a worklist that a person does not run manually.

### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>