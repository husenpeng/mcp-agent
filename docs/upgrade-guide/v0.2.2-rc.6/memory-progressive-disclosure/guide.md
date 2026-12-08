---
kind: upgrade-guide
description: "The memory snapshot becomes a directory plus relevant records, memory defaults and the memory storage domain change (version 6), repeated candidates activate on their own, and idle active memories demote."
---

# Memory directory, persisted activity, and new memory limits

English | [中文](guide.zh.md)

## Change

The per-turn memory snapshot no longer injects every active profile memory and every pinned workspace memory in full. It injects a directory of one line per active memory — `entity / key — summary`, pinned first, ranked by value, within `maxDirectoryChars` (5000) — followed by up to `maxRelevantRecords` (5) full records relevant to the turn's first message within `maxRelevantBytes` (3000). `maxSnapshotBytes` now defaults to 9024 and bounds the three blocks together; `projectIndex` defaults to `false`. A read-only mirror of the directory is written under `<harness home>/memory/directories/`. The snapshot header text changed, so a provider prefix cache misses once per Session.

`@tomato/experimental-memory` records `hits`, `lastUsedAt`, and `demotedAt` on each memory, which raises the `tomato_memory` domain to version 6. Defaults changed: `maxRecordsPerWorkspace` 1000 → 300, `maxEpisodesPerWorkspace` 500 → 1000. New fields: `maxActivePerWorkspace` (200), `maxCandidatesPerWorkspace` (100), `candidateRetentionDays` (30), `idleDemoteDays` (90). `@tomato/experimental-tool-memory` gains `maxDirectoryChars`, `maxRelevantBytes`, and `directoryMirror` (true).

A candidate stated twice without a replacement proposal becomes active without confirmation, unless the person dismissed it. A candidate unconfirmed for 30 days is deleted. An active memory with no use for 90 days becomes a candidate again and stays searchable. Records and episodes evicted at a cap are deleted; no cold archive is written. Existing data settles on the next write to its workspace rather than in one sweep.

## Migration

1. Upgrade and restart the Host; the memory domain migrates on activation and old records read with `hits: 0`.
2. Set `maxEpisodesPerWorkspace` in the desktop profile from 3000 to 1000, or remove the override to take the default.
3. Pin the workspace memories that must stay in the directory; unpinned memories leave the directory only when higher-value memories fill it, and remain available through `memory_search`.
4. Run `/memory` after a few Sessions: candidates stated twice are now active, and candidates older than 30 days disappear from the list.
5. Expect the first turn of each Session to miss the provider prefix cache once; the snapshot text changed.
6. Before downgrading to a release that reads domain version 5, remove records carrying `hits`, `lastUsedAt`, or `demotedAt` from `~/.tomato/storages/tomato_memory/records/`, or delete that directory to rebuild memories from scratch.
