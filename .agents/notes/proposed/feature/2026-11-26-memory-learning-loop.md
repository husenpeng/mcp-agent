# Agent Note: Memory learning loop — failure pitfalls, learned capture, and transcript dreaming

Status: proposed

English | [中文](2026-11-26-memory-learning-loop.zh.md)

## Problem

The Muse memory layer stores a lot and learns little. Three symptoms reported in use trace to specific mechanisms, and the store on one Host on 2026-11-26 measures each of them.

**Repeated tool failures never become usable memory.** The fs guard error `cannot modify "<path>": file has not been read — read the file, then retry` ([error.ts](../../../../packages/fs/tool-fs/src/error.ts)) is stored as 119 episodes across 29 Sessions, yet the store holds zero `pitfall` records. Five steps lose it:

- [`normalizeFailure`](../../../../packages/experimental/tool-memory/src/observations.ts) replaces a path only when a `:line` suffix follows it, so the quoted path stays in the text and the 119 episodes carry 95 distinct first facts.
- [`retryLesson`](../../../../packages/experimental/tool-memory/src/lessons.ts) pairs a failure only with a later success of the same tool on the same target, fingerprints the target, and writes the generic narrative "check the retry arguments or environment" instead of the step that fixed it (a `read` of the same path).
- [`promote()`](../../../../packages/experimental/memory/src/index.ts) groups first facts by 80 % word containment, which differing paths defeat, and creates a pitfall only when three Sessions agree and every member is a `lesson`. The groups that did form became per-file `project/edit-<digest>` fact candidates whose value is the raw error with its path; most of those records no longer exist after candidate pruning and eviction, and the rest wait for a confirmation nobody will give.
- The dream worklist ([worklist.ts](../../../../packages/experimental/memory-dream/README.md#understand-the-implementation)) skips `failure` episodes and counts repeated facts by exact lowercase string, so differing paths never reach `minRepeatedFactEvidence`.
- Only active `pitfall` records reach the snapshot, and with model episode capture enabled, failed calls are not captured at all.

**Turn-end capture restates the person.** [`CAPTURE_SYSTEM`](../../../../packages/experimental/tool-memory/src/capture.ts) requires every candidate to quote a person message and forbids tool activity as evidence, and the parser drops any candidate whose quote is not found. By construction a candidate can only repeat what the person just said, and nothing the agent learned from the environment can be captured. The prompt has no durability test, so task requirements and bug reports ("block sending until the latest messages load", "the demo workspace picker is broken") are stored as workspace constraints and facts. The store holds 135 candidates against 14 active records, and the turn-tail card asks the person to confirm each high-value candidate as soon as the turn ends, which means confirming their own sentence.

**Dreaming only rearranges what is already stored.** [`collect.ts`](../../../../packages/experimental/memory-dream/README.md#understand-the-implementation) reads summary episodes and [`render.ts`](../../../../packages/experimental/memory-dream/README.md#understand-the-implementation) renders records, so a run never sees a Session's events and cannot discover a correction, a recurring failure, or a working approach. With the bundle's `applyMode: candidates`, every merge, proposal, and promotion becomes another candidate, so each run lengthens the backlog it should shrink; `maxChunksPerRun: 1` and a gate on new episodes rather than new Sessions make the run frequent and narrow.

**Observation cards are mostly noise.** Of 13,890 episodes, 11,717 are `command` cards from successful shell calls, most with `exit 0` as the only fact. They consume the per-project episode cap and the history ranking without stating anything about the project.

[claude-mem](https://github.com/thedotmack/claude-mem) and Claude Code's Auto Memory with Auto Dream ([overview](https://institute.sfeir.com/en/articles/claude-code-dream-auto-dream-memory-consolidation)) share one design that this layer lacks: the agent writes what it learned without asking, idle-time consolidation searches recent transcripts for high-signal patterns (corrections, explicit saves, recurring mistakes) and then merges, resolves contradictions, absolutizes dates, and prunes the index, and the person reviews the result rather than every entry. Anthropic describes dreaming as surfacing "recurring mistakes, workflows that agents converge on, and preferences" from past sessions ([ZDNET](https://www.zdnet.com/article/your-claude-agents-can-dream-now-how-anthropics-new-feature-works)).

## Proposal

Four phases, each a separate PR in the order P1, P4, P2, P3. P1 and P4 are deterministic and change no prompt; P2 and P3 change model-visible text and need recorded-session snapshots. P1 and P4 are shipped; P2 and P3 are not built yet.

### P1 — Failure signatures become pitfalls (shipped)

1. **Failure signature.** A failed call's signature is its tool plus `error.info.code` when the failure carries one (for example `FS_NOT_OBSERVED`), otherwise the failure text normalized by an extended `normalizeFailure`: quoted strings, paths, URLs, hex ids, and counts become placeholders, and a position keeps its line number, so `cannot modify <path>: file has not been read — read the file, then retry` is one signature in every project. The code path matters because one code covers three differently worded messages — "edit requires reading … first", "cannot modify …: file has not been read", "cannot overwrite existing … without reading it first" — which text normalization alone would never group. The target is evidence, never identity.
2. **Recovery.** The per-turn call buffer records every call, not only same-tool pairs. When a failure on target T is followed by a success of the same tool on T, the recovery is the ordered set of distinct successful tools called on T in between (for this error, `read`), or `changed-arguments` when none were. The lesson states it directly: `When edit fails with "code:FS_NOT_OBSERVED" (recovery: read), read the same target first, then retry.` The parenthesized recovery is also what the hint reads back, so the record needs no separate machine field.
3. **Storage without a schema change.** A lesson episode's fingerprint is `sha256(signature, recovery, sessionId)`, so a Session stores one lesson per signature, and its concepts carry `sig-<8 hex>` and `recover-<recovery>`. Cross-Session counting groups by those tags exactly instead of by word containment. The episode domain stays at version 2.
4. **Promotion.** `promote()` in [@tomato/experimental-memory](../../../../packages/experimental/memory/README.md) no longer promotes `lesson` or `failure` episodes at all; it keeps only the record layer's own rules. [@tomato/experimental-tool-memory](../../../../packages/experimental/tool-memory/README.md) owns the pitfall rule and writes the record: a signature stated by at least `pitfallMinSessions` (default 3) distinct Sessions with the same recovery becomes one `constraint` with entity `pitfall`, key `pitfall-<8 hex>`, the lesson's stated sentence as value, and **status `active`**. It states how the harness's own tools behave, claims nothing about the person, and is reproducible from logged tool results, so it does not wait for confirmation; `/memory forget` removes it. An identical stored statement only gains `promotedTo` marks instead of a new version, which is why the value is the sentence rather than a statement with a repetition count. `pitfallMaxActive` (default 10) bounds the workspace by value: the lowest-value unpinned pitfall gives up its place, and a workspace holding only pinned pitfalls keeps what a person kept.
5. **Just-in-time hint.** In `tools/post-execute`, a failure whose signature matches an active pitfall returns that pitfall as one `additionalContexts` `notice` message carrying `experimental-memory` as its source, once per signature per Session, so it is a logged user message the log reconstructs. The hint is skipped when the failure text already names every recovery tool the record states, so this fs error, which already says "read the file", gets no duplicate. Config: `pitfallHints` (default `true`).

### P4 — Store only observations that state something (shipped)

`buildObservationCard` keeps failures, non-zero exits, and file changes, and drops a successful command whose only fact is an exit code. Failures still feed P1 through the in-memory call buffer, which never depended on stored cards. Existing command cards age out through `episodeRetentionDays`; P3 may prune them earlier. Config: `observationKeepRoutineCommands` (default `false`).

### P2 — Capture records what was learned

- **Two evidence kinds.** A person candidate keeps the quote rule. A learned candidate cites a `toolCallId` of a successful call in the same turn instead of a quote; the parser rejects an id that is absent, failed, or outside the turn. Learned candidates are workspace scope only, kind `fact` or `decision`. Assistant prose remains inadmissible, so the model still cannot cite itself; a tool result is an observation of the environment, not a claim by the model.
- **Durability.** Every candidate carries `horizon`: `task`, `project`, or `person`. The prompt defines the test ("would this still hold and help in an unrelated task two weeks from now?") and the parser drops `task`. Corrections ("不是这样", "don't", "should instead") are named as the highest-priority signal.
- **No per-turn confirmation.** A quote containing an explicit save marker (`记住`, `以后都`, `always`, `from now on`) activates in either scope, generalizing today's profile-only `captureProfileActive`. Everything else stays a candidate for P3 to decide. `announceCandidates` defaults to `false`; the turn-tail card asks only about a `proposalFor` conflict.
- **Idle cadence.** Capture runs once per idle window instead of once per turn: after the last `turn/end` plus `captureIdleMs` (default 20 s), aborted by `turn/start`, covering every turn since the Session's capture cursor in one request bounded by `captureMaxInputBytes`. The cursor is a field of the existing `plugin:tool-memory/turn-capture` record (`fromSeq`/`toSeq` already identify the range), so recovery after restart reads the last record instead of a new store.

### P3 — Dreaming reads the transcripts

The run keeps its four-phase shape but gains the phase it lacks and a tiered apply policy.

1. **Orient** (unchanged): records, pitfalls, candidate backlog, cursor.
2. **Gather signal** (new, deterministic): for each Session in the window, read events through `sessionQuery` and extract bounded excerpts of (a) person messages that correct the preceding assistant turn, matched by a configured marker list; (b) explicit save statements that capture missed; (c) failure signatures that have not reached `pitfallMinSessions` or lack a recovery; (d) commands that succeeded in several Sessions after failing in earlier ones. Each becomes a target with the `seq` range it came from. The full transcript is never rendered.
3. **Consolidate**: new targets `candidate-review` (every candidate older than `candidateReviewDays`, default 3, replacing the single-evidence stale rule) and `stale-path` (a record whose value names a project path that no longer exists, checked with the fs service). New plan operations `accept` (activate a candidate, citing evidence) and `retire` (forget an active workspace record, citing a contradiction or a missing path). The prompt also asks for absolute dates.
4. **Prune and report**: `applyMode: tiered` becomes the bundle default. Applied without confirmation: prunes, exact-duplicate merges inside one workspace, `accept` of a workspace candidate with a verified quote or two evidence episodes, `retire` for a missing path, and pitfall activation. Held for a person: anything in profile scope and any `proposal` that replaces an active value. The run writes `plugin:memory-dream/run` as today plus a `report` listing applied and held operations; the turn-tail card shows the report once, on the first turn after the run, replacing per-turn candidate prompts.

Gate: `minNewSessions` (default 5) replaces `minNewEpisodes`; `minIntervalHours` stays 24; `maxChunksPerRun` defaults to 3.

### Existing data

P1 leaves the per-file `project/edit-*` candidates in place; P3's first `candidate-review` pass prunes them because their value is a raw failure. No migration code is written for them.

### Supersession

This note partially supersedes three implemented notes; all stay active and get a cross-link when the corresponding phase lands: [Muse post-turn capture](../../implemented/feature/2026-11-03-muse-turn-capture.md) (P2 admits tool evidence and activates explicit workspace statements), [on-by-default memory and idle dreaming](../../implemented/feature/2026-11-22-memory-default-on-idle-dreaming-and-value-eviction.md) (P2 retires the per-turn card, P3 replaces `candidates` with `tiered`), and [dream promotion idempotency](../../implemented/bug-fix/2026-11-24-dream-promotion-idempotency.md) (P3 adds operations under the same idempotency rules). It extends the proposed [file-exploration lessons](2026-11-05-file-exploration-lessons-as-memory.md) and [long-term memory](2026-11-05-long-term-memory-for-muse-and-robots.md) notes.

## Alternatives considered

**Compress every tool call with a model, as claude-mem does.** `episodeCapture` already offers this and stays off by default: one request per call costs more than the whole turn on cheap models, and the failure facts that matter here are already in the tool result. Signatures and recovery are deterministic, so P1 needs no request.

### Why not keep every promoted rule waiting for a person?

The earlier notes rejected direct activation because an unverified paraphrase of a person must not reach later Sessions. A pitfall is not a paraphrase of anyone: it is a count of logged tool outcomes with a recovery the logs show worked. Requiring confirmation for it produced the current state, where the store holds zero pitfalls after 119 occurrences. Person-scoped and value-replacing changes still wait.

**Fix this error in the fs tool instead.** Making `edit` read implicitly would remove the observation guard, which is a safety invariant: the guard exists so a model never overwrites content it has not seen. The error message already names the remedy; the memory layer's job is to stop the model from hitting it repeatedly, and the same mechanism covers errors whose message does not.

**Write Markdown memory files like Claude Code.** The record store already carries owner, scope, version history, value scoring, and an index; a file per project would lose account isolation and versioning. The idea taken from Auto Dream is the process — transcript signal search, consolidation, a bounded index — not the file format.

**Group failures by embedding similarity.** Vector similarity would group paraphrases but also unrelated errors that share vocabulary, and it depends on an optional provider. Error codes and normalized text are exact, cheap, and testable.

**Keep per-turn capture.** Per-turn capture sees one turn and pays one request each time; most turns state nothing durable. An idle batch sees the arc of the work, which is what the `horizon` test needs.

**Use `full` apply mode in dreaming.** `full` deletes records the model chose, including profile records and active values. The tiered policy applies only operations whose evidence is checkable and holds the rest.

## Acceptance criteria

- **P1:** Through the real `tools/post-execute` waterfall, an `edit` failing with `FS_NOT_OBSERVED` on three different paths in three Sessions, each followed by `read` and a successful `edit`, yields exactly one active `pitfall` record whose value names `read`; two Sessions yield none; the same failure on a fourth path updates no new record. The pitfall appears in a later Session's snapshot. A failure without a known pitfall adds no context; a matching failure whose text lacks the recovery adds one logged context message once per Session. `promote()` no longer writes `project/*` records from lesson or failure episodes. `normalizeFailure` unit tests cover quoted Windows and POSIX paths, URLs, and ids.
- **P4:** A successful `bash` with exit 0 and no file change stores no card; a non-zero exit, a failure, and an `edit` each store one.
- **P2:** A recorded-session snapshot shows the new capture system text and input. A tool-evidence candidate citing a failed or foreign call is dropped; a `task` horizon candidate is dropped; an explicit save quote activates a workspace record; a turn without these produces no turn-tail question. Two quick turns followed by idle produce one capture request covering both.
- **P3:** A recorded-session snapshot shows the gather-signal excerpts and the new operations. A correction in one Session's transcript yields a planned record with its seq range as evidence; `tiered` applies a workspace `accept` and holds a profile change; the report appears once in the next turn tail. The gate counts Sessions.
- Package READMEs (both languages), the config catalog, and the persistence catalog for any new plugin-record field change in the PR that introduces them; coverage stays at 100 %.

## Risks

- **Auto-activated pitfalls can be wrong.** A signature can recover by coincidence, for example a retry that succeeded because a file changed underneath. The three-Session threshold, the stated recovery, the `maxPitfalls` cap, and `/memory forget` bound the damage; the hint is labeled as remembered history, not an instruction.
- **Tool evidence widens what capture can store.** A learned fact can be true only for the branch or environment of that Session. The `horizon` test and dreaming's `stale-path` and `retire` operations are the correction path; profile scope stays person-only.
- **Fewer confirmations means less human review.** People who relied on the per-turn card see changes only in the dream report. `announceCandidates: true` restores the card.
- **Dropping command cards removes "what ran" from history.** Turn summaries and failure cards still carry it; deployments that want the cards set `observationKeepRoutineCommands: true`.
- **Transcript reading costs tokens and time on idle Hosts.** Excerpts are bounded per signal and per chunk, the gate requires five new Sessions and 24 hours, and a new turn aborts the run as today.
- **Correction markers are lexical.** A correction without a listed marker is missed, and a marker in an unrelated sentence yields a target the model may decline; the list is configuration, not code.
