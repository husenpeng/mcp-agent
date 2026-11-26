---
kind: upgrade-guide
description: "The plugin markets are a built-in part of the Web composition; the selectable plugin-markets bundle is retired and the Plugins page no longer lists it."
---

# Plugin markets built into the Web composition

English | [中文](guide.zh.md)

## Change

The Web composition mounts the plugin markets' host half (`@tomato/plugin-tomato-market`) and its market tabs (`@tomato/client-ui-tomato-market`) directly. The selectable bundle layer that also mounted the host half is retired: selecting it registered the `/api/tomato-market` Fetch route twice, so the bundle's own entry failed to activate. The Plugins page no longer lists the markets as a switchable plugin; the General market and Marketing market tabs remain on every Web and Desktop profile.

## Migration

1. No manual step is required: on the next launch, app-boot removes `@tomato/plugin-tomato-market` and the former `tomato-market` name from stored profile bundle lists. The market tabs keep working because the Web composition mounts them.
2. A profile patch or script that inserted the market bundle's row should drop it; the composition already provides the same row.
3. The package no longer declares `tomato.bundle`. Tooling that treated it as an installable bundle should treat it as a built-in plugin of the Web composition.