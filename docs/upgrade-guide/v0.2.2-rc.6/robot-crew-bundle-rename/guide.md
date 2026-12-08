---
kind: upgrade-guide
description: "The optional crew bundle ships as `@tomato/robot-crew-bundle`; the `@tomato/experimental-` name is retired and is removed from a profile that still lists it."
---

# Crew bundle renamed

English | [中文](guide.zh.md)

## Change

The optional bundle that contributes the crew workflow — the storage-backed crew provider, its Remote transport, the crew controller, the agent crew tool, and the crew page with the canvas and group-chat tab — now ships as `@tomato/robot-crew-bundle`. It was `@tomato/experimental-robot-crew-bundle`. Its package directory, rows, configuration, and behavior are unchanged, and the public release family carries the new npm name.

The experimental tier reserves the `@tomato/experimental-` prefix for the packages that predate the naming policy; a newer package keeps an unprefixed name so a later promotion does not rename it. The installation now treats `@tomato/experimental-robot-crew-bundle` as retired, so a profile that still lists it drops that entry on its next open instead of failing to resolve a bundle that no longer exists.

## Migration

1. Replace `@tomato/experimental-robot-crew-bundle` with `@tomato/robot-crew-bundle` in every profile that lists it. The installation removes the retired name on open; it does not rename the entry for you.
2. Install or upgrade the package: the renamed one is the public release member, and the old npm name receives no further releases.
3. A profile that enabled the crew workflow through Plugins re-selects **Robot Crew**, which records the new name. Nothing else about the workflow changes: existing crew records, runs, and the collaboration room stay where they are.