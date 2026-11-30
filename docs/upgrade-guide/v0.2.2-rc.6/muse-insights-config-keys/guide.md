---
kind: upgrade-guide
description: "The Muse insights row now refuses configuration fields it does not declare, so a profile that still sets a renamed cadence key fails at load instead of running on defaults."
---

# Muse insights rejects undeclared config keys

English | [中文](guide.zh.md)

## Change

`@tomato/experimental/muse-insights` now fails to activate when its row's `config` names a field the package does not declare. The Loader merges undeclared keys into a resolved config instead of rejecting them, so a stale row previously kept running on defaults while its `cordis.patch.yml` showed values the service never read; a cadence set that way could not take effect.

The failure names the offending field. An unknown field is reported as `muse-insights: unknown config key "<field>"`. The two cadence keys replaced by the [rc.4 cadence guide](../../v0.2.1-rc.4/muse-insights-cadence/guide.md) are reported as `muse-insights: config key "recapIntervalMinutes" was renamed to "recapNoticeMinutes"` and the same message for `taskIntervalMinutes` and `summaryIntervalMinutes`.

The row's Configure page stages only declared fields, so a save from that page never produces this failure.

## Migration

1. Rename `recapIntervalMinutes` → `recapNoticeMinutes` and `taskIntervalMinutes` → `summaryIntervalMinutes` in every `cordis.patch.yml` or overlay that still sets them; the [rc.4 cadence guide](../../v0.2.1-rc.4/muse-insights-cadence/guide.md) defines what each one paces.
2. Remove every other field the row does not declare. The [configuration catalog](../../../config-catalog.md#tomatoexperimental-muse-insights) lists the accepted fields.
3. Reload the profile and confirm the row activates. A row that still names a removed field stays inactive and appears in the startup warning with the message above, naming the field that replaced it.

Verify the Muse recap row activates with the new keys, and that a deliberately misspelled key keeps it inactive with the message instead of leaving a running row on defaults.