---
description: "Deterministic self-evolution signals — unresolved repeated tool failures, skill-load tracking, and per-turn skill outcomes — for maintainers wiring the second phase of memory-driven curation."
kind: "package-reference"
---

# @tomato/evolve-detector

English | [中文](README.zh.md)

## Summary

Record what a finished turn proved without a model call: which failure signatures repeated inside the Session without meeting a success on their targets, which skills the turn loaded, and how the calls after each load fared. The same listener folds every tool failure and turn-ending anomaly into a cross-Session issue list, so a failure that recurs in another Session becomes one durable row. `@tomato/evolve-curator` reads the first through `/evolve scan`; the per-skill rows are its evidence. Nothing here writes a skill, a rule, or a memory record, and nothing here reaches a model.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Mount it after `@tomato/experimental-tool-memory`, whose failure-signature identity it reuses, and after `@tomato/storage-domain`. The Muse bundle mounts it beside `@tomato/evolve-curator`, which owns the `/evolve` command over these rows.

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
| `issueWindowHours` | `336` | Hours an issue row keeps counting occurrences before the row starts over |
| `maxIssuesPerTurn` | `30` | Most issue events one turn contributes; the rest are dropped oldest-first |

### Reading the issues

An issue is one failure identity with its recurrence: a tool failure, a turn-ending anomaly (`error`, `max-tokens`, `orphaned`, and a `hook` cancellation), or a plugin's own failed run (`runtime`). The identity keeps the source, the tool, the structured code, and a normalized detail — numbers, quoted names, paths, font families, and Figma style setters become placeholders — so one code that covers several causes (`INTERNAL`, `CAPABILITY_MISSING`) still yields distinct rows. A tool failure opens its row at the second occurrence in one Session or across two Sessions inside the window; a turn-ending anomaly opens it on the first. The row then moves `tracking → open`. Two further states are a person's verdicts through `/evolve`: a recurrence after `fixed` turns the row into `regression`, while `ignored` keeps counting occurrences and references but never reopens. A row older than `issueWindowHours` starts over as `tracking` whatever its state was. `renderIssues` prints the open and regressed rows of one workspace; `renderFixPrompt` renders one row as the first user message of a fix Session, so a client can start that Session without recomputing the issue; it names an attributed owner repository when the caller passes one, for a failure whose fix belongs outside the workspace that observed it. The text around the data in both is Chinese; the tool name, the code, and the detail stay as recorded.

### Reading the rows

The detector registers no command and no tool. `@tomato/evolve-curator` renders the rows through `/evolve scan` and `/evolve skills`, and this package exports the pure renderers those subcommands call: `renderScan(rows, workspace)` aggregates unresolved rows by signature for one workspace, and `renderSkillTotals(rows)` sums outcome rows per skill. Both read the `tomato_evolve` domain, so they answer from what earlier Host runs recorded, not only the live Session. Their headings and labels are Chinese; the values they list are the rows' own.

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

None, as the detector only appends log-only plugin records and storage rows; it injects no prompt section and registers neither tool nor command.

#### KV Cache effect

None; a replayed Session stays valid without the two ignorable records, and nothing the detector stores enters a model request.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferled-work"></a>

- **Target identity is the primary argument** — a call's target is read from `file_path`, `path`, `command`, `pattern`, `url`, or `id`, falling back to the whole argument JSON. A tool whose object lives in another field (`fill` by `uid`, `evaluate_script` by `function`) gets a distinct target per argument set, so a success with different arguments does not resolve the earlier failure. The signature grouping itself stays correct; only the "resolved by a later success" test narrows.
- **Same Session for the skill evidence** — the unresolved rows that feed curation still count inside one Session; only the issue list aggregates across Sessions, and it keeps counts, not the per-Session evidence curation reads.
- **No curation** — the rows are evidence. Turning them into a skill or rule, with the review that change needs, belongs to the second phase.

<a id="dev-note"></a>
### Dev Note

Tests live in `tests/`: `detect.spec.ts` exhausts the pure grouping and aggregation rules; `issues.spec.ts` exhausts the issue identity, lifecycle, renderers, and fix prompt; `composition.spec.ts` mounts the production storage stack (`StorageJson` + `StorageDomain`) and asserts the records and, through a mounted curator, the persisted rows read back by `/evolve`.
