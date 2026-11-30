---
description: "Deterministic self-evolution signals — unresolved repeated tool failures, skill-load tracking, and per-turn skill outcomes — for maintainers wiring the second phase of memory-driven curation."
kind: "package-reference"
---

# @tomato/evolve-detector

English | [中文](README.zh.md)

## Summary

Record what a finished turn proved without a model call: which failure signatures repeated inside the Session and never met a success on their targets, which skills the turn loaded, and how the calls after each load fared. `/evolve scan` lists the first for the calling workspace; the per-skill rows are the evidence a later curation and retirement phase acts on. Nothing here writes a skill, a rule, or a memory record.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Mount it after `@tomato/experimental-tool-memory`, whose failure-signature identity it reuses, and after `@tomato/storage-domain`. The Muse bundle does not include it; add the row explicitly.

```yaml
- id: optional-evolve-detector
  name: '@tomato/evolve-detector'
  config:
    unresolvedThreshold: 2
```

| Field | Default | Meaning |
|---|---|---|
| `unresolvedThreshold` | `2` | Failures one signature needs inside one Session before it counts as unresolved |
| `maxUnresolvedPerSession` | `20` | Most unresolved signatures one turn records; the rest are dropped oldest-first |
| `maxCallsPerTurn` | `2000` | Most tool calls one turn buffers; a longer turn stops recording further calls |

### Commands

| Command | Output |
|---|---|
| `/evolve scan` | Every unresolved signature recorded in the calling Session's workspace, newest message first, with its session and failure counts |
| `/evolve skills` | Per-skill outcome totals across every recorded turn: loads, tool calls, failures, aborted turns |

Both read the detector's own storage domain, so they answer from what earlier Host runs recorded, not only the live Session.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation details — click to expand</summary>

The detector buffers one turn's tool calls from `tools/post-execute` (root calls only; nested calls inside a script count only through their outer call). A call is a failure when its result is an error whose code is neither `ABORTED` nor `ABORTED_BEFORE_DISPATCH`; a cancellation says nothing about the signature. Each failure carries the identity `@tomato/experimental-tool-memory` derives from the tool name and error code, or the normalized message when the code is absent, so a pitfall that package promotes and an unresolved signature this package reports never disagree about what failed.

On `turn/end`, `scanUnresolved` groups failures by signature and keeps a group when it reached `unresolvedThreshold` and no tool later succeeded on any of its targets. "Success on a target" is any tool succeeding there, matching `tool-memory`'s switched-tool recovery: once something worked, the Session found a route. The same turn's `skill` calls become outcome rows; each row counts the tool calls made after that load, the load call itself excluded. Both results are recorded as plugin records in the Session log, then written to the `tomato_evolve` domain under the caller's `header.cwd`, so the rows exist for a later phase before that phase ships.

The domain uses the `per-record` layout and path-safe keys; every key segment is encoded so a signature that carries a message cannot break the file name.

</details>

-----

<a id="model-experience"></a>
## Model Experience

None, as the detector only appends log-only plugin records and storage rows; it injects no prompt section, registers no tool, and `/evolve` writes its text to the composer.

#### KV Cache effect

None; a replayed Session stays valid without the two ignorable records, and nothing the detector stores enters a model request.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferled-work"></a>

- **Target identity is the primary argument** — a call's target is read from `file_path`, `path`, `command`, `pattern`, `url`, or `id`, falling back to the whole argument JSON. A tool whose object lives in another field (`fill` by `uid`, `evaluate_script` by `function`) gets a distinct target per argument set, so a success with different arguments does not resolve the earlier failure. The signature grouping itself stays correct; only the "resolved by a later success" test narrows.
- **Same Session only** — a signature that repeats across Sessions but never twice inside one is not reported here; `@tomato/experimental-tool-memory`'s pitfalls own that cross-Session case.
- **No curation** — the rows are evidence. Turning them into a skill or rule, with the review that change needs, belongs to the second phase.

<a id="dev-note"></a>
### Dev Note

Tests live in `tests/`: `detect.spec.ts` exhausts the pure grouping and aggregation rules; `composition.spec.ts` mounts the production storage stack (`StorageJson` + `StorageDomain`) and asserts the records, the persisted rows, and the commands through real registries.
