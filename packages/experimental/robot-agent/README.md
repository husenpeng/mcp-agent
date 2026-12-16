---
description: "Agent-preset child plugin that composes one robot's mission, capability baseline, skill catalog, tool filter, and network policy for every Agent that mounts its hidden preset."
kind: "package-reference"
---

# @tomato/robot-agent

English | [中文](README.zh.md)

## Summary

Composes one robot into every Agent mounting the robot's hidden `robot:<id>` preset. The child row adds the `robot:mission`, `robot:clarify-requirements`, and `robot:capability-ladder` sections, mounts the capability baseline — file `read`/`write`/`edit` with `glob`/`grep` discovery, the platform shell, the web tools when the network policy allows, the app, project, and user skill catalogs with the `skill` loader, `ask_user_question` when the deployment mounts the question service, and the deployment's prior-session search tools — and narrows the surrounding tool catalog. The same composition reaches run Agents and Agents a client resumes for a robot conversation. It adds no storage or transport.

## Table of Contents

- [Use this package](#use-this-package)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## Use this package

The `@tomato/experimental-robot-runtime` row registers this plugin inside a hidden preset; do not mount it alone, because a preset scope supplies the Agent composition it contributes to:

```yaml
- id: robot-runtime
  name: '@tomato/experimental-robot-runtime'
```

The runtime builds the row configuration from the robot's bound specification and the live deployment: the mission section text, the resolved tool allow list (empty unless MCP tools or an explicit allow list must narrow the catalog), the deny list (the specification's forbidden tools plus the memory tools a disabled memory grant removes), and the outbound network policy. The runtime drops the baseline capability names from both lists, because the row always mounts them; an allow list that names only baseline capabilities therefore leaves the surrounding catalog unfiltered, and the baseline itself stays the same. The plugin requires `systemPrompt` and `tools`.

| Field | Meaning |
|---|---|
| `robotId` | Robot the preset belongs to; carried for diagnostics |
| `promptText` | `robot:mission` section text rendered from the bound specification revision |
| `allow` | Tool names the Agent keeps besides the baseline; omitted or empty leaves the catalog unfiltered |
| `deny` | Tool names the Agent must not use; a baseline name has no effect |
| `network` | `none` leaves the web tools out; `allowlist` and `any` mount them. Defaults to `any` |

The row mounts its baseline capabilities through `@tomato/tool-fs`, `@tomato/tool-fs-search` (which requires an explicit paging choice, so the row states the shipped bundles' `sampleOverCapGlobResults: false`), `@tomato/tool-bash` (or `@tomato/tool-pwsh` on Windows), `@tomato/tool-web`, `@tomato/tool-skill`, `@tomato/tool-ask-user`, `@tomato/tool-session-query` (when `sessionQuery` is mounted), `@tomato/tool-goal` and `@tomato/command-goal` (when `goals` is mounted), `@tomato/tool-todo` (with `allowParallelInProgress: true` when `sessionProjections` is mounted), and `@tomato/tool-subagent` (`spawn` and `fork`) with `@tomato/tool-subagent-control` (when `subagents` is mounted), each keeping its own package defaults, so a deployment that composes agent tools per preset still gives every robot the same file, shell, web, and skill capabilities. A deployment that mounts no `fs`, `shell`, `web`, or `skills` provider cannot activate those rows; the preset registry then reports the robot composition as unusable instead of running a robot that quietly lost a baseline capability. A specification's `capability.skills` is a priority, not a filter: the runtime names those skills in the mission text, and the skill catalog lists every app-provided, project, and user skill so the capability ladder can find a fallback. The host catalog carries that local discovery: the robot bundle re-enables the host `skill-filesystem` row, so one catalog serves the robot conversation, the install check, and the specification editor's skill choices.

The `robot:clarify-requirements` section carries the requirement interview into the composition itself: every task settles its object, deliverable, limits, and acceptance with the user one question at a time before the robot acts, and the text names the bundled `grilling` skill so a robot whose catalog lists it loads the full method. The interview text is code, not configuration, so it reaches every robot in every deployment, including one whose catalog carries no bundled skills. The `ask_user_question` tool turns each question into the form card the Chat surface renders; a Session with no answerer rejects the call with `NO_PROVIDER`, which the section answers by asking in plain text.

Every registration is a Cordis effect of the preset scope, so removing the preset generation lifts all three sections, the baseline rows, and the tool restriction. The preset scope is the parent of the Agents that mount the generation, so every contribution is inherited by each of them and by Agents they delegate to.

<a id="model-experience"></a>
## Model Experience

### Robot composition

#### What the model sees

One `robot:mission` section, one `robot:clarify-requirements` section, and one `robot:capability-ladder` section per mounted preset generation, the baseline tool schemas and their prompt guidance — including `ask_user_question` where the question service is mounted — the session skill catalog, and only the surrounding tool schemas that survive the filter.

#### Token effect

The sections are sized by the specification's mission, configured skills, success criteria, stop conditions, and output acceptance, plus the fixed interview and ladder text. The baseline adds the file, shell, web, and skill schemas on every robot, and the skill catalog lists the app, project, and user skills. The tool filter can only remove surrounding schemas and descriptions.

#### KV Cache effect

The composition is stable for one registered generation. Rebinding or editing the robot registers a new generation, so the next cold Agent starts a new prompt prefix; an already live Agent keeps the generation it mounted.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- The plugin composes one generation per robot, not one per revision: a rebind replaces the registered composition, and a live Agent keeps the previous generation until it is recreated.
- Memory grants only remove the memory tools; the existing tool-memory snapshot injection is not suppressed by them.
- The baseline rows keep their package defaults; a deployment that tunes `tool-fs` or `tool-web` in its own composition does not tune the robot copy, and a specification cannot change them.
- `network: allowlist` mounts the web tools but enforces no host list, because no per-robot host allowlist exists yet; use `none` to remove web access.
- `network: none` removes the `web_search` and `web_fetch` tools; it does not confine network calls a shell command makes, which follow the mounted sandbox and permission policy.
- `capability.skills` no longer restricts the catalog: a robot can load any skill the catalog lists, which is what the capability ladder needs to find a fallback.
- Local discovery depends on the host `skill-filesystem` row: a profile that composes the robot bundle without it keeps the app-provided skills only.
- The requirement interview is fixed in the package: no specification field or deployment setting tunes or disables it, and a robot whose mission is fully specified by its own input still reads the same text.
- The interview reaches the user only through the conversation the Agent runs in. A triggered run nobody is watching has no one to answer, so the section asks the model to name its open questions and assumptions in the run's answer instead.
- `ask_user_question` mounts only where the deployment offers `userQuestions`; a profile without that service keeps the plain-text interview, and a Session whose conversation no Client displays rejects the call with `NO_PROVIDER`.

<a id="dev-note"></a>
### Dev Note

`tools.restrict` requires a scoped context and names only tools that exist outside the rows the same preset mounts. The runtime registers the preset on first use, after the client or a trigger reaches the robot, so the deployment's global catalogs are active before the restriction list is validated. A restriction in this scope cannot name the rows the same preset mounts, which is why the runtime removes the baseline names from the filter instead of passing them through.