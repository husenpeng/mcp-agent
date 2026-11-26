---
description: "Agent-preset child plugin that composes one robot's mission prompt and tool and skill restrictions for every Agent that mounts its hidden preset."
kind: "package-reference"
---

# @tomato/robot-agent

English | [中文](README.zh.md)

## Summary

Composes one robot into every Agent that mounts the robot's hidden `robot:<id>` preset. The child row registers the `robot:mission` prompt section and narrows the global tool and skill catalogs to the robot's resolved capability lists. A robot runtime registers the row with a hidden preset for each robot; the same composition then reaches a run Agent and any Agent a client resumes for a robot conversation. The plugin adds no tool, storage, or transport of its own.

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

The runtime builds the row configuration from the robot's bound specification and the live deployment: the mission section text, the resolved global tool allow list (empty unless MCP tools or an explicit allow list must narrow the catalog), the deny list (the specification's forbidden tools plus the memory tools a disabled memory grant removes), and the skill allow list. The plugin requires `systemPrompt` and `tools`; the skill registry is optional and only read when `skills` is non-empty.

| Field | Meaning |
|---|---|
| `robotId` | Robot the preset belongs to; carried for diagnostics |
| `promptText` | `robot:mission` section text rendered from the bound specification revision |
| `allow` | Global tool names the Agent keeps; omitted or empty leaves the catalog unfiltered |
| `deny` | Global tool names the Agent must not use |
| `skills` | Skill names the Agent may load; empty leaves the catalog unfiltered |

Every registration is a Cordis effect of the preset scope, so removing the preset generation lifts the section and both restrictions. The preset scope is the parent of the Agents that mount the generation, so all three contributions are inherited by each of them and by Agents they delegate to.

<a id="model-experience"></a>
## Model Experience

### Robot composition

#### What the model sees

One `robot:mission` system-prompt section per mounted preset generation, and only the tool schemas and skill catalog that survive the two filters.

#### Token effect

The section is sized by the specification's mission, success criteria, stop conditions, and output acceptance. The tool and skill filters can only remove schemas and descriptions, never add them.

#### KV Cache effect

The composition is stable for one registered generation. Rebinding or editing the robot registers a new generation, so the next cold Agent starts a new prompt prefix; an already live Agent keeps the generation it mounted.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- The plugin composes one generation per robot, not one per revision: a rebind replaces the registered composition, and a live Agent keeps the previous generation until it is recreated.
- Memory grants only remove the memory tools; the existing tool-memory snapshot injection is not suppressed by them.

<a id="dev-note"></a>
### Dev Note

`tools.restrict` and `skills.restrict` require a scoped context and name only tools or skills that exist when the preset registers. The runtime registers the preset on first use, after the client or a trigger reaches the robot, so the deployment's global catalogs are active before the restriction list is validated.