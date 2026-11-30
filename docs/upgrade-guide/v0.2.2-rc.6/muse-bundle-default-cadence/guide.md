---
kind: upgrade-guide
description: "The Muse bundle now ships the insights row at a four-hour recap rhythm, so a fresh profile folds new evidence into the recap and repeats its notice every four hours instead of two."
---

# Muse bundle ships a four-hour recap rhythm

English | [中文](guide.zh.md)

## Change

The Muse bundle's `cordis.patch.yml` now sets `recapNoticeMinutes: 240` and `summaryIntervalMinutes: 240` on the `optional-muse-insights` row. A fresh profile therefore folds new evidence into the day's recap, refreshes unfinished tasks, and repeats the recap popup every four hours; the previous composition used the package default of two hours for the summary run.

The package defaults stay `240` (`recapNoticeMinutes`) and `120` (`summaryIntervalMinutes`), and they apply only to a profile whose row omits those fields. A profile that stores its own cadence keeps it, because the bundle patch applies before the profile patch.

## Migration

1. Nothing is required for an existing profile that already stores a cadence: its `cordis.patch.yml` still wins for that row.
2. To keep the two-hour summary run of the previous composition, set `summaryIntervalMinutes: 120` on the row and save it from the Configure page or the profile patch.
3. A profile that still names `recapIntervalMinutes` or `taskIntervalMinutes` fails at load, because this release rejects undeclared fields; follow the [config-keys guide](../muse-insights-config-keys/guide.md) before relying on this default.
4. Expect a new profile's first summary run shortly after startup, then one every four hours while the Host runs.

Verify the row reports `recapNoticeMinutes: 240` and `summaryIntervalMinutes: 240` in a fresh profile, and that a profile storing `summaryIntervalMinutes: 120` still refreshes the recap every two hours.