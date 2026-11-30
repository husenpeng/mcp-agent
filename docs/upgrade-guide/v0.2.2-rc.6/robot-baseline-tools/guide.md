---
kind: upgrade-guide
description: "Every Tomato Rbot now composes file read/write/edit, the platform shell, the deployment skill catalog, and — when its network policy allows it — web search and fetch in its own preset, so those capabilities no longer depend on the deployment's agent plane."
---

# Robot capability baseline

English | [中文](guide.zh.md)

## Change

Every robot now composes one capability baseline in its own preset: `read`, `write`, and `edit`; the platform shell (`bash`, or `pwsh` on Windows); the deployment skill catalog with the `skill` loader; and, unless its network policy is `none`, `web_search` and `web_fetch`. The preset mounts them through `@tomato/tool-fs`, `@tomato/tool-bash` or `@tomato/tool-pwsh`, `@tomato/tool-skill`, and `@tomato/tool-web`, each with its package defaults. Before this release the preset composed only `@tomato/robot-agent`: a host-plane deployment such as the TUI profile handed robots tools implicitly, while the Web and Desktop profiles gave robots no file, shell, web, or skill tools at all.

A new `robot:capability-ladder` prompt section tells the model how to close a capability gap: load the configured skills first, then look for another local capability in the skill catalog, the tools already mounted, or the workspace, then — when the network policy allows web access — search the web and name what the user must install or authorize, and finally report the capability it could not find instead of claiming the work.

`capability.network` now decides whether the web tools mount: `none` leaves them out, while `allowlist` and `any` mount them, and no per-robot host allowlist exists yet. New specifications default to `any`. `capability.tools.allow` and `deny` still filter only the surrounding catalog, and `capability.skills` is now a priority rather than a filter: the mission text names those skills first, and the catalog still lists every deployment skill so the ladder can find a fallback. A deployment that mounts no `fs`, `shell`, `web`, or `skills` provider reports its robot compositions as unusable; the shipped Web and Desktop profiles mount all four.

## Migration

1. Upgrade the robot bundle. Existing revisions stay unchanged, and their robots compose the new baseline on their next run.
2. A specification stored with `capability.network: none` keeps that value and gets no web tools. To give an existing robot the web baseline, set its network field to `any` or `allowlist` and publish the revision.
3. A profile that disabled the `fs`, `shell`, `web`, or `skills` providers now reports an unusable robot composition. Re-enable them, or stop using robots in that profile.
4. A robot that relied on `capability.skills` to hide the rest of the catalog loses that restriction. The catalog is the deployment-level one; the robot preset does not scan project-local skill directories.
5. The baseline rows keep the package defaults of `tool-fs`, `tool-web`, and `tool-skill`; no specification field selects their configuration.
6. A denied baseline capability no longer removes it, and an allow list that names only baseline capabilities stops narrowing the surrounding catalog. Review such robots before their next run.