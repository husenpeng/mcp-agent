---
description: "Registers each robot's hidden agent preset, opens conversation Sessions, and executes queued robot runs through one composed Agent per run."
kind: "package-reference"
---

# @tomato/experimental-robot-runtime

English | [中文](README.zh.md)

## Summary

`@tomato/experimental-robot-runtime` composes every robot once and reuses that composition for conversation and automation. It registers a hidden `robot:<id>` agent preset whose child row `@tomato/robot-agent` contributes the mission prompt section and the resolved tool and skill filters; any standard Session prompt then resumes the same composition through the agent-preset registry. It opens conversation Sessions through `ctx.robotConversations`, drives queued runs from [`@tomato/experimental-robot-local`](../robot-local/README.md) through one Agent per run, and provides the per-robot memory namespace for robot Sessions.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Mount the plugin after `@tomato/experimental-robot-local`, a `@tomato/agent-loop` factory, and `@tomato/agent-preset-registry` in the same composition. It requires `agentDefaultModel`, `agents`, `robots`, `sessionProjections`, and `sessions`; conversations additionally read the optional `agentPresets` and `sessionController` services, and the memory namespace resolver registers only when `memory` is mounted.

- `pauseTimeoutMs` bounds how long a paused run waits for human input before it settles as `cancelled`; it defaults to 30 minutes.
- `ctx.robotConversations.prepare(robot)` resolves and registers the hidden preset. `ctx.robotConversations.open(robot)` creates one ordinary Session bound to that preset, records the `plugin:robot/conversation` link, applies the specification's model, and applies its permission preset.
- A queued run is claimed when it is `queued`; the runtime creates its own Session bound to the same preset, reports `running`, drives turns, and settles the run as `succeeded`, `failed`, or `cancelled`.
- `waiting` means the run is paused for a correction: the Agent, its Session, and the run stay alive, and the next correction continues the same Session.
- Cancelling a run settles it in the provider and aborts the Agent owned by that run; the standard Session stop does the same from the conversation composer.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

**Composition.** `prepare` resolves the robot's bound specification against the live deployment on every call: the first workspace root, the skill catalog, the plugin inventory, the configured MCP servers, the registered tools, the selected model route or the deployment default, the specification's `goal.maxOutputTokens` output cap, and the permission catalog. It merges the specification's tool deny list with the memory tools a disabled `memory.enabled` switch removes, drops the baseline capabilities the preset mounts itself (`read`, `write`, `edit`, the platform shell, `web_search`, and `web_fetch`), renders the mission text with the specification's configured skills, passes the specification's network policy to the preset, and registers a hidden preset whose fingerprint still matches the previous registration, replacing the generation when the fingerprint or the bound revision changed. A registration failure stays readable through the preset registry's diagnostic, so the page reports why a robot cannot compose instead of silently falling back to the default composition.

The same registration mounts the compaction group beside the baseline row: `compaction-basic`, `command-compact`, and `tool-result-pruner`, isolated the way the shipped presets isolate their compaction services. A Web composition leaves those rows to agent presets, so a preset that omitted them would replay one ever-growing history until the routed model refused it with `CONTEXT_WINDOW_EXCEEDED`.

**Conversations.** `open` calls the Session controller's `create` with the resolved working directory and the hidden preset id, appends `plugin:robot/conversation` to the new Session, flushes it, selects the specification's model when one is named, and applies the permission preset. The hidden preset is registered on first use, so a cold conversation's next message resolves it through the agent-preset registry; the page calls `prepare` before it renders the conversation. A legacy run Session without an agent preset stays readable and refuses input.

**Runs.** Each run creates its own Session under `robot-run-<uuid>` when the provider holds none, or resumes the Session already recorded on the run. The Agent mounts the same hidden preset, so a run and a conversation of one robot share the mission, the mounted baseline capabilities, the tool and skill filters, and the permission preset. The specification's tool allow/deny lists become one restriction; a selected MCP server contributes only its `mcp__<server>__*` tools, and an empty list contributes none. A selected skill, plugin, or MCP server that the deployment cannot resolve, a model route it does not advertise, or a permission preset its catalog does not register fails before the Agent exists.

**Turns.** The runtime listens to committed `session/event` events for that Agent only. The last assistant text becomes the run output; the last `turn/end` reason decides the outcome: `completed` succeeds, `error` fails with the provider code and message, `aborted` settles as `cancelled`, and any other reason fails with its kind. After each idle turn the runtime reads the run record: a `waiting` run keeps its Agent and waits for the next write, a terminal run releases the Agent without settling again, and any other non-terminal state settles the run with the turn outcome. A pause that outlives `pauseTimeoutMs` settles the run as `cancelled`. Failures never escape as unhandled rejections.

**Memory namespace.** When `memory` is mounted, the runtime registers a namespace resolver. A robot conversation uses `robot:<id>`, keeps profile records visible, and scopes its workspace records to the directory that run works in; other Sessions fall back to the preset id their header or projection records, so a subagent of a robot shares the same namespace. The memory service then stores, recalls, and injects records under that identity without any tool-memory changes.

**Claims.** Queued runs are found by a load scan and by `domain/changed` writes for the `tomato_robot` `runs` table afterwards. In-process bookkeeping prevents the same run from being claimed twice. Unloading the plugin disposes every Agent it still owns and unregisters the presets it registered.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [`@tomato/experimental-robot`](../robot/README.md) — the service definition, types, and `ctx.robotConversations` seam.
- [`@tomato/robot-agent`](../robot-agent/README.md) — the preset child that contributes the mission and filters.
- [`@tomato/experimental-robot-local`](../robot-local/README.md) — the durable specification and run registry this runtime consumes.
- [Robot platform](../../../docs/subsystems/robot.md) — specifications, revisions, conversations, lifecycle, and agent-to-agent fields.
- [Robot platform product architecture](../../../.agents/notes/proposed/architecture/2026-10-29-robot-platform-product-architecture.md) — runtime, A2A, memory, and delivery decisions.

-----

<a id="model-experience"></a>
## Model Experience

### Robot mission prompt section

#### What the model sees

One section named `robot:mission` at order `-500` per mounted preset generation, built from the bound specification; the last three headings appear only when their list is non-empty.

##### Robot mission section

```markdown
## Robot mission
<mission>

## Success criteria
- <criterion>

## Stop conditions
- <condition>

## Output acceptance
- <acceptance>
```

#### Token effect

Adds the mission text and one bullet per listed success criterion, stop condition, and acceptance item to every model request of the robot.

#### KV Cache effect

The section is stable for one preset generation. Publishing a revision, rebinding, or changing a resolved capability list registers a new generation, so the next cold Agent starts a new request prefix; an already live Agent keeps the generation it mounted.

### Tool admission and memory grants

#### What the model sees

Only tools admitted by `capability.tools` and the selected MCP servers are visible: a non-empty `allow` list restricts the model to those names, `deny` removes names, and `mcp__<server>__*` tools appear only for servers named in `capability.mcpServers`. A non-empty `capability.skills` list narrows the skill catalog. `memory.enabled: false` denies the five `memory_*` tools; other memory fields remain stored for compatibility and do not gate admission.

#### Token effect

Reduces tool schema tokens by omitting denied tools; enabling memory adds the memory tool schemas and the injected snapshot from `@tomato/experimental-tool-memory`.

#### KV Cache effect

Changing either list changes the visible tool schemas and invalidates reuse from the first changed schema token.

### Context condensation

#### What the model sees

Once the latest request prices above 80% of the routed model's context window, `compaction-basic` replaces the older region of the robot's own history with one summary framed as a compaction record, keeping the newest turns verbatim; `tool-result-pruner` shortens any single tool result over 8 KiB to its first 4 KiB and last 1 KiB. A provider-confirmed overflow forces one reduction even below the threshold.

#### Token effect

Every later request of that Session sends the summary instead of the replaced region, so a long robot conversation stays inside the routed window instead of growing until the provider refuses the request; each compaction adds one hidden summarization request priced against the same model.

#### KV Cache effect

The replacement changes the request prefix from the compacted region onward, so the next request misses the KV cache after that point. A conversation that never reaches the threshold keeps the prefix it had.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Presets are process-local** — the runtime registers a robot's hidden preset on first use; a Host restart must prepare the robot again before a cold conversation can resume, and an entry that prompts without preparing fails with `agent-preset/not-found`.
- **Live Agents keep their generation** — rebinding or editing a robot registers the next generation, but an Agent that is already running keeps the composition it mounted.
- **No planning loop** — `GoalSpec.strategy` is not interpreted; the runtime drives turns until the run settles but never re-plans on its own to keep going.
- **Model availability is checked at preparation** — the selected route is verified before an Agent exists; a route the deployment removes later fails the next model request.
- **No budget enforcement** — token, time, cost, and tool-call budgets are recorded in the specification but not enforced; `goal.maxOutputTokens` is the one output limit the model request applies, and it bounds each request rather than the run. A conversation's history is bounded by the mounted compaction group, not by the specification's budget.
- **Compaction rows follow the deployment** — the preset names `@tomato/compaction-basic`, `@tomato/command-compact`, and `@tomato/compaction-tool-result-pruner`; a deployment that does not install them reports the composition as unusable instead of running without compaction.
- **Single-process claim** — two hosts sharing one storage backend could execute the same queued run; there is no cross-process lease.
- **Memory requires the Muse bundle** — the memory service and tools are mounted by `@tomato/experimental-muse-bundle`; without them the robot's memory switch has no effect.
- **Only `memory.enabled` changes robot memory** — `memory.read`, `memory.write`, `memory.recall`, and `memory.retentionDays` remain persisted for older specifications but are not interpreted; the robot always uses its exclusive `robot:<id>` namespace and the deployment's memory policy. An explicit `memory.enabled: false` closes the memory surface — no memory snapshot, turn capture, or dreaming — while recorded failure lessons are still injected and earlier records are not deleted.
- **No agent-to-agent transport** — A2A specification fields stay stored.
- **Baseline capabilities come from the preset** — the robot preset mounts `read`, `write`, `edit`, the platform shell, `web_search`, `web_fetch`, and the app, project, and user skill catalogs through their own packages; a deployment that mounts no `fs`, `shell`, `web`, or `skills` provider reports the composition as unusable instead of running without them.
- **Configured skills are a priority, not a filter** — the runtime verifies them and names them in the mission text, but the session catalog still lists every app, project, and user skill so the robot can fall back to another one.
- **Only the web tools follow the network policy** — `capability.network` decides whether `web_search` and `web_fetch` mount; it does not confine a shell command's own network calls. `capability.sandbox` remains stored, and the permission preset is the enforced confinement.
- **Mounting is deployment work** — the runtime never starts an MCP server or installs a skill; it only withholds tools and names the deployment already provides.
- **No triggers or scheduler** — runs arrive only through the provider's `start`; cron, event, webhook, and dependency triggers belong to `@tomato/experimental-robot-triggers`.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>