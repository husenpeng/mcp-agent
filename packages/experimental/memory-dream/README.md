---
description: "Background four-phase memory consolidation agent (Orient, Gather, Consolidate, Prune) gated per workspace by time, activity, and a file-based CAS lock, for maintainers running or configuring dreaming."
kind: "package-reference"
---

# @tomato/memory-dream

English | [中文](README.zh.md)

## Summary

Consolidate stored long-term memory in the background using a sandboxed four-phase tool-calling agent modeled on Claude Code AutoDream: orient over current memories and candidates, gather recent signal from episodes, narrow session-transcript searches, and read-only workspace verification, consolidate duplicates and contradictions directly, and prune stale entries within the pinned budget. Scheduling evaluates a cost-ordered gate cascade per `(owner, workspace)` at turn boundaries, coordinates concurrent Host processes with a file-based CAS lock, and keeps its per-workspace state in the `tomato_memory_dreams` storage domain. It requires `@tomato/experimental-memory`, `@tomato/session-query`, `@tomato/storage-domain`, and a model route.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)
-----

<a id="use-this-package"></a>
## Use this package

Enable the optional `@tomato/memory-dream` plugin after `@tomato/experimental-memory`. The Muse bundle mounts it in `full` mode; any other composition adds it explicitly. `/memory dream status` reports the current workspace's gate status, `/memory dream run` triggers an immediate consolidation, and `/memory dream dry-run` previews changes in `report` mode; all three come from `@tomato/experimental-tool-memory`, which looks the service up optionally.

### When it runs

The service watches `session/event` for `turn/end` and runs a cost-ordered five-gate cascade for that Session's `(owner, workspace)`: `enabled` (in-memory), not already running in this process (in-memory), at least `minIntervalHours` elapsed since the workspace's last completed run, `scanThrottleMs` elapsed since the previous activity scan when the time gate already passed, and activity meeting either `minNewSessions` new workspace sessions or `minNewEpisodes` new workspace episodes since the watermark, followed by acquiring the workspace's file-based CAS lock. Once started, a background run completes independently without aborting when a new user turn starts, and is bounded only by `maxSteps`, `maxTotalTokens`, `timeoutMs`, and plugin disposal. An agent namespace is judged on its own episodes alone — one recorded episode is real work, so a robot consolidates automatically instead of only on request — and it consolidates under `robotMaxTotalTokens`, with the namespace purpose stated in the system prompt. A run that exhausts its step or token budget before applying any memory mutation keeps the previous watermark and releases the cooldown so the same unit is retried instead of skipped. When background consolidation modifies stored memories, it appends a lightweight notice to the triggering Session; runs with zero applied changes stay silent.

### Configuration

| Field | Default | Meaning |
|---|---|---|
| `enabled` | `true` | Whether automatic background consolidation is enabled |
| `applyMode` | `full` | `full` commits consolidations directly; `report` records dry-run intents without mutating stored memory |
| `provider` / `model` | none | Explicit route; must be paired. Absent reads the triggering Session's last request header |
| `reasoningEffort` | none | Optional adapter-owned reasoning effort forwarded to dream calls |
| `minIntervalHours` | `24` | Hours between completed consolidations of the same workspace |
| `minNewSessions` | `5` | New workspace sessions since the watermark needed to satisfy the activity gate |
| `minNewEpisodes` | `8` | New workspace episodes since the watermark needed to satisfy the activity gate |
| `scanThrottleMs` | `600000` | Minimum milliseconds between activity scans after the time gate has passed |
| `lockStaleMs` | `3600000` | Age in milliseconds after which a held cross-process lock file is reclaimed |
| `lockDir` | `<tomatoHome>/memory/locks` | Directory holding per-workspace CAS lock files |
| `maxSteps` | `12` | Maximum model steps in one consolidation run |
| `maxTokensPerStep` | `4096` | Output-token cap per model step |
| `maxTotalTokens` | `100000` | Uncached prompt plus output token cap across all steps in one run; cached prefix reads are not charged |
| `robotMaxTotalTokens` | `60000` | Same uncached-input-plus-output budget for one run over an agent namespace; capped by `maxTotalTokens` |
| `timeoutMs` | `180000` | Wall-clock deadline for one consolidation run in milliseconds |
| `pinnedBudget` | `20` | Target upper bound on pinned workspace records kept in the startup snapshot |

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation details — click to expand</summary>

Per-workspace state (`lastRunAt`, `watermark`, `lastStatus`, `lastSummary`, `lastMutations`) lives in the `workspaces` table of `tomato_memory_dreams` version 2 (`compatibleVersions: [1]` opens legacy v1 global-cursor documents without error). Multi-process safety uses one lock file per `(owner, workspace)` whose `mtime` stores the last consolidation timestamp and whose body holds the active PID: acquisition writes the PID and re-reads to confirm CAS ownership, successful `full` runs clear the PID and stamp `mtime`, and failed, aborted, or dry-run executions clear the PID and rewind `mtime` via `utimes` so the time gate is not consumed. The consolidation agent runs directly over `ctx.llm.prepareCall` without registering a Session on `ctx.sessions`, preventing recursive `session/event` loops and sidebar noise. Its toolset exposes memory inspection and mutation (`dream_memory_overview`, `dream_list_episodes`, `dream_memory_save` with optional `occurredAt`, `dream_memory_confirm`, `dream_memory_delete`, `dream_memory_pin`, `dream_memory_link`), narrow workspace-scoped transcript search (`dream_search_sessions`, `dream_read_session_snippet`), and read-only workspace verification confined by `realpath` containment (`dream_workspace_glob`, `dream_workspace_grep`, `dream_workspace_read`); workspace tools are omitted automatically when no readable directory exists. If the model returns text without calling any tool on step 1, the loop injects one nudge to call `dream_memory_overview` and skips without advancing the cooldown if no tool is ever called; once 75% of the token budget or the final 3 steps are reached, the loop injects a checkpoint prompt to finish Phase 3/4 writes cleanly. Every run logs its route, system prompt, initial prompt, bounded tool trace, and structured outcome under `plugin:memory-dream/run` (version 2). `dream_memory_overview` renders inside its own 16,000-character section budget: active workspace records and unconfirmed candidates are listed first, profile records fall back to a compact `id` and `entity/key` index when full values do not fit, and recent summaries fill the remaining space; omitted lines are counted explicitly instead of being cut mid-line.

</details>

-----

<a id="model-experience"></a>
## Model Experience

### Dream agent loop

#### What the model sees

A bounded multi-step tool-calling conversation starting with a fixed four-phase system prompt (Orient, Gather, Consolidate, Prune & Index) and a short workspace header. The model calls only the sandboxed dream tools (memory, narrow workspace session search, and read-only workspace file inspection) and finishes with a concise plain-text summary. The exact prompt, tool trace, route, and outcome are logged as `plugin:memory-dream/run`; only a short `notice`-form context message is appended to the triggering Session when background `full` consolidation applies at least one change.

#### Token effect

Independent of conversation turns: up to `maxSteps` model calls per run, capped by `maxTokensPerStep`, `maxTotalTokens`, and `timeoutMs`. `maxTotalTokens` charges only uncached prompt tokens and completions, so re-sending the append-only prefix as cache reads does not consume it; a step whose estimated prompt plus completion would not fit the route's declared context window is refused before it is sent. General tool outputs are truncated at `MAX_TOOL_OUTPUT_CHARS` (8000 characters), and the memory overview uses its own 16,000-character section budget, keeping context bounded even on large workspaces.

#### KV Cache effect

Within one consolidation run, the system prompt, tool declarations, and prior tool-call prefix remain append-only across steps, allowing providers that support prompt caching to reuse earlier steps of the same run.

## Known Limitations and Deferred Work

- A run needs a model route with tool-calling support; a Session without a request header and no configured `provider`/`model` skips the run instead of guessing.
- Automatic runs are driven by `turn/end` events: a Host that never processes a Session turn does not consolidate on its own. `/memory dream run` remains the manual entry point.
- Read-only workspace verification uses the local host filesystem rooted at `view.workspace.path`; remote or virtual workspaces without a local directory run memory and session-transcript consolidation without workspace file tools.

### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
