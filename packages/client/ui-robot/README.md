---
description: "Tomato Rbot page: a card gallery of robots and hireable templates, a guided creation flow, the specification editor, a robot's conversation rail, and the standard Chat surface for each conversation."
kind: "package-reference"
---
# Robot UI

English | [中文](README.zh.md)

## Summary

`@tomato/client-ui-robot` is the Tomato Rbot plugin. It registers the `robots` panel with a gallery of robots and hireable templates, a guided creation flow, and the specification editor. For a selected robot it lists conversation Sessions and renders each through the shared embedded Conversation: the standard Chat body and composer, so model selection, attachments, queueing, steering, commands, and stop match workspace chat. Each conversation is one ordinary Session bound to the robot's hidden preset. Registry and conversation calls go through `ctx.robotRuns`; the plugin holds no transport state.

## Table of Contents

- [Use this package](#use-this-package)
- [Dev Note](#dev-note)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## Use this package

Mount the plugin in a browser assembly that also mounts `@tomato/api-robot-controller`, `@tomato/client-ui-conversation`, and a `@tomato/experimental-robot` provider whose runtime serves `ctx.robotConversations`. It requires `slots`, `locale`, `layout`, `robotRuns`, `sessions`, `conversation`, `uiWorkspace`, `uiConversation`, `remote`, `remote.permissionPresets`, and `remote.session`; `remote` is listed next to its namespaces because the editor reads them through the gateway service.

Creation is a guided three-step flow: what the robot does on every run, its name and one-line description, then its success criteria and a preview of the draft. The first step offers example missions from the deployment's domain and requires a real answer; the name must be non-empty and unique among robots; criteria are optional. The preview names the Workspace directory the robot will start in (and can change it through the folder picker) and states that every advanced block keeps its general default, and the final button publishes the specification and instantiates it. The flow never publishes the placeholder name or mission from [`emptyRobotSpec()`](../../experimental/robot/src/spec.ts); an unfinished draft returns to the step that needs an answer, and a provider rejection stays on the flow with its message.

Editing an existing robot opens the configuration page: a sticky top bar with the installation preflight, Save draft, and Install and enable; identity and task, capability, and runtime cards; and a separate advanced page holding every other block at its default. Six checks cover the name, task description, success criteria, published skill references, working directory, and permission preset; Install and enable stays disabled until all six pass, while Save draft publishes an incomplete revision without installing it. List fields are pickers over `robot.capabilities` and the registry and accept no hand-written names, so a removed skill is flagged with its replacement instead of silently failing installation. The page shows a picked model from the same `session/modelCatalog` catalog the composer reads, plus the optional `goal.maxOutputTokens` per-reply cap; the advanced page provides a visual weekly cron picker, tool-call and timeout budgets, cost guardrails, memory namespaces, and peer subagents; deployment-owned values such as reasoning steps, daily budget, memory quota, and subagent depth stay read-only. Resource pickers edit a pending selection and commit only on confirm, so cancel leaves the form untouched. A deployment without the Muse bundle reports the memory service as unavailable in the field hint.

Conversation creation is offered only while the access snapshot allows `session/create`. It calls `uiWorkspace.startSession` with a short creation request, so the Session opens as if the user asked in their own words and the bundled `robot-creation` skill interviews one question at a time, follows the bundled `grilling` method, confirms the draft, and calls `robot_create`. A successful call renders its own transcript row with the created robot's name and an **Open robot** button that selects the robot and opens this panel. The page is reached from the sidebar icon.

With no robot selected, the page shows a card gallery: a search box that matches names, descriptions, and template categories; an all, running, or idle filter; the user's robots with state, description, and conversation count; and the registered templates. The plus button on a template card calls `hire` with the active locale and opens the new robot; a failed hire shows its message under the gallery. Cards draw role artwork selected by the robot's first recognized skill and fall back to the name's first grapheme.

The run area is two panes. The left rail shows the robot's avatar, name, running or idle state, and — for a specification that declares skills, plugins, or MCP servers — an installed or not-installed tag; its toolbar offers **Install** and **Delete** beside **Edit**, and a **New conversation** button sits below the identity. Installing verifies the declared dependencies and records the result; a failure stays in the rail with the missing names. Deleting asks once, then removes the robot instance and returns to the gallery while its specifications and conversations stay on the Host. The rail lists the robot's conversation Sessions newest first, from the `robotConversation` summary projection with an `agentPreset` prefix fallback while the projection cache is cold; each row shows its title (or **New conversation** while blank), running state, and time. Selecting a robot calls `prepareConversation` first; a failure replaces the conversation pane with the report and a retry, so the composer is never reachable for a composition the Host cannot mount. **New conversation** reuses an existing blank conversation instead of accumulating empty rows, otherwise it calls `openConversation` and selects the returned Session.

The right pane is the standard conversation: the selected Session's Chat body with Markdown answers and tool cards, and the standard composer with its model seat, attachment seat, queue, steer, commands, and stop. The page retains the Session under the `robotConversation` reference source only while it is selected and releases it on unmount; a Session the Client cannot resolve still shows the rail row and reports the unavailable transcript instead of failing the page. A legacy run Session that carries only the `robotRun` projection has no agent preset; it stays listed as **Previous run**, renders read-only, and raises a composer block explaining that a new conversation is needed to continue.

<a id="dev-note"></a>
## Dev Note

The page selection store projects `useRobotPage`, including the gallery's search text, filter, the `create` view, and the selected conversation Session; the store instance also supplies the PropsStore `actions`. The creation flow keeps its draft and current step in component state, so leaving it discards the draft instead of publishing anything. Registry data is the `robotRuns` snapshot replaced by whole `robot.watch` frames; conversations come from the Session catalog, and the gallery count is computed from the same rows. The Workspace browser excludes Sessions whose summary carries the `robotConversation` projection, and legacy Sessions whose summary carries `robotRun`.

<a id="model-experience"></a>
## Model Experience

### Conversation mission

#### What the model sees

The page itself adds nothing. A robot conversation's model sees the `robot:mission`, `robot:clarify-requirements`, and `robot:capability-ladder` system-prompt sections that `@tomato/robot-agent` contributes to the robot's hidden agent preset, plus the tool and skill filters that preset applies.

#### Token effect

One prompt section per conversation Agent, sized by the specification text the editor writes; enabling memory adds the memory tool schemas and the injected snapshot from `@tomato/experimental-tool-memory`.

#### KV Cache effect

The section is stable for one preset generation. Publishing and rebinding a new revision registers a new generation, so the next cold Agent starts a fresh cache; an already live Agent keeps its mounted generation.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- The page needs the agent-preset registry and the runtime's `ctx.robotConversations`; a deployment without either reports the composition failure instead of opening a plain Session. A Host restart empties the process-local preset, so reselecting the robot prepares it again before the next message.
- A legacy run Session is read-only, because it has no agent preset for a standard resume.
- Robot memory needs the Muse bundle; without it the specification's memory fields have no effect.
- A blank conversation the user abandons stays in the Session catalog like any other blank Session; the page reuses it but does not delete it.
- The rail does not yet offer conversation rename or delete.
- The gallery state dot still follows the robot's trigger-run state; an interactive conversation that is running shows in the rail, not on the gallery card.