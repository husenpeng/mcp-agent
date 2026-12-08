---
kind: upgrade-guide
description: "Every Tomato Rbot now composes file read/write/edit, the platform shell, the deployment skill catalog, and — when its network policy allows it — web search and fetch in its own preset, so those capabilities no longer depend on the deployment's agent plane."
---

# Robot capability baseline

English | [中文](guide.zh.md)

## Change

Every robot now composes one capability baseline in its own preset: `read`, `write`, and `edit`; the platform shell (`bash`, or `pwsh` on Windows); the app, project, and user skill catalogs with the `skill` loader; and, unless its network policy is `none`, `web_search` and `web_fetch`. The baseline survives inherited preset filters, including MCP-server allow lists, because the preset mounts them through `@tomato/tool-fs`, `@tomato/tool-bash` or `@tomato/tool-pwsh`, `@tomato/tool-skill`, and `@tomato/tool-web`. Before this release the preset composed only `@tomato/robot-agent`: the TUI profile handed robots tools implicitly, while the Web and Desktop profiles gave them no file, shell, web, or skill tools.

The robot bundle re-enables the host `skill-filesystem` row the Web bundle leaves to presets, so one catalog of app-provided, project, and user skills serves the robot conversation, its install check, and the editor's skill choices. A new `robot:capability-ladder` prompt section then tells the model how to close a gap: load the configured skills first, look for another local capability in that catalog, the mounted tools, or the workspace, search the web when the policy allows it and name what the user must install or authorize, and finally report what it could not find instead of claiming the work.

`capability.network` now decides whether the web tools mount: `none` leaves them out, while `allowlist` and `any` mount them, and no per-robot host allowlist exists yet. New specifications default to `any`. `capability.tools.allow` and `deny` still filter only the surrounding catalog, and `capability.skills` is a priority rather than a filter: the mission text names those skills first, while the catalog lists every app, project, and user skill so the ladder can find a fallback. A deployment without the `fs`, `shell`, `web`, or `skills` providers reports its robot compositions as unusable.

## Migration

1. Upgrade the robot bundle. Existing revisions stay unchanged and compose the new baseline on their next run.
2. A specification stored with `capability.network: none` keeps that value and gets no web tools; set the field to `any` or `allowlist` and publish the revision to add them.
3. A profile that disabled the `fs`, `shell`, `web`, or `skills` providers reports an unusable robot composition. Re-enable them, or stop using robots in that profile.
4. A robot that relied on `capability.skills` to hide the rest of the catalog loses that restriction. That catalog now includes project and user skills, so a workspace or home-directory skill becomes loadable without a specification change.
5. The baseline rows keep the package defaults of `tool-fs`, `tool-web`, and `tool-skill`; no specification field selects their configuration.
6. A denied baseline capability no longer removes it, and an allow list that names only baseline capabilities stops narrowing the surrounding catalog. Review such robots before their next run.
