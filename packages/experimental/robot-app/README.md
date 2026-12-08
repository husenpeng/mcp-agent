---
description: "The Tomato Rbot bundle: robot registry, run executor, triggers, Remote controller, sidebar roster, guided creation flow, specification editor, and a conversation surface separate from workspace chats."
kind: "package-bundle"
---
# Robot App

English | [中文](README.zh.md)

## Summary

`@tomato/experimental-robot-app` mounts Tomato Rbot as one optional bundle: `@tomato/experimental-robot-local` stores specifications, robots, and runs; `@tomato/experimental-robot-runtime` registers each robot's hidden `@tomato/robot-agent` preset and executes queued runs through one Agent per run; `@tomato/experimental-robot-triggers` starts cron and event runs; the template packages add hireable starting points; `@tomato/api-robot-controller` exposes the registry over the `robot` Remote namespace; `@tomato/client-ui-robot` renders the gallery, roster, editor, and Chat surface; `@tomato/experimental-tool-robot` adds the creation tools; the bundle ships the `robot-creation` and `grilling` skills and restores the host `skill-filesystem` row the Web bundle leaves to presets, so runs read app, project, and user skills. Profiles without the bundle are unchanged.

## Table of Contents

- [Use this package](#use-this-package)
- [Create a robot](#create-a-robot)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## Use this package

Add `@tomato/experimental-robot-app` to a profile's bundle list (or install it from the official optional-bundle catalog). The Host rows need a storage backend through `@tomato/storage-domain`, an Agent factory, the Session projection registry, the agent-preset registry the Web bundle already mounts, and, for cron triggers, `@tomato/schedule`. The bundle also re-enables the base `skill-filesystem` row, because a robot's conversation, install check, and editor skill choices need project and user skills in the host catalog; a profile that composes the bundle after the Web bundle keeps that row. The browser row renders only where `ctx.robotRuns` is mounted. Robot conversations hide their Sessions from the Workspace browser through the `robotConversation` projection.

<a id="create-a-robot"></a>
## Create a robot

The robot page creates a robot through a guided three-step flow: what it does on every run, its name and description, then optional success criteria and a preview. Only name and task goal are required; the flow prefills the Workspace directory the page is viewing and lets the user change it from the preview. The flow publishes the specification and instantiates it in place, and refuses the placeholder name or mission from `emptyRobotSpec()`, so an unfinished draft cannot become a robot that runs a stub task. Every other block — position and authority, triggers, budgets, tools and limits, input/output, memory, and agent-to-agent settings — stays at the general default, and the editor offers them under Advanced after creation.

Conversation creation starts a new Session in the current Workspace with a short creation request. The `robot-creation` skill turns that into a one-question-at-a-time interview (the `ask_user_question` tool renders each question as a form card when the deployment has it) and follows the bundled `grilling` method for it, writes the one-line description itself, shows the four-field draft, and waits for confirmation before calling `robot_create`. When the user names skills, plugins, or MCP servers, the skill passes them to the tool; a later change to those lists uses `robot_update`, and the robot must be installed on its page before the first run. The tool publishes the specification and instantiates it, so the robot appears in the roster when the call returns; a successful call also renders a transcript row naming the robot and offering **Open robot**. The skill ships with this bundle and is registered as a bundled skill, so it is available in any Workspace rather than only in this repository. `robot_create` requires a live top-level agent and a human message in the open turn, and rejects a placeholder name or mission instead of publishing a stub.

Hiring a template from the gallery publishes a user-owned specification copied from the template in the page language and instantiates it; the robot then edits and runs like any other.

<a id="model-experience"></a>
## Model Experience

### Run mission

#### What the model sees

Each run's Agent receives the `robot:mission` section built from the specification's configured skills, mission, success criteria, stop conditions, and output acceptance text, the `robot:clarify-requirements` section that settles every task's requirements with the user before the robot acts, the `robot:capability-ladder` section, the capability baseline tool schemas, the session skill catalog, and the allow/deny tool restriction, all under the configured permission preset. The page and the Remote namespace add no other model-visible input.

#### Token effect

The prompt sections are sized by the specification text; the baseline schemas and skill catalog are fixed for the composition.

#### KV Cache effect

The section is stable for one revision; a new revision changes the prefix and starts a fresh cache on the next run.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Run leases, budgets, A2A transport, approvals, tasks, and memory views are not implemented.
- The runtime consumes the mission, configured skills, tool restrictions, selected MCP servers, the first workspace root, the network policy (it decides whether the web tools mount), and the permission preset; memory, sandbox, data-class, credential, and agent-to-agent fields are stored but not enforced.
- MCP servers are mounted by the deployment as `@tomato/mcp-client` rows; a robot can select only servers the deployment already configured, and the runtime never starts one.
- Cron and event triggers can start paid model runs; the bundle is opt-in for that reason.
- Robot conversations need the agent-preset registry; without it the controller reports the composition failure instead of opening a Session.
- Robot memory needs `@tomato/experimental-muse-bundle`; without it the specification's memory fields have no effect.
- `robot_create` and `robot_update` collect the four basic fields and the skill, plugin, and MCP lists; triggers, tools, permissions, budgets, memory, and agent-to-agent settings remain editor-only.
- Installation verifies declared dependencies and records the result; it never installs a plugin package. A missing plugin is reported with its name and installed from Settings → Plugins.
- Conversation creation opens a workspace Session rather than staying inside the robot page; the created row's **Open robot** action is the path back.

<a id="dev-note"></a>
### Dev Note

The bundle owns composition only: `cordis.patch.yml` inserts the feature rows, and no shipped profile template selects it, so installing the bundle is the opt-in. The page row is inert without a Web host and renders only while `ctx.robotRuns` is mounted; the runtime writes the `robotRun` and `robotConversation` projections that keep robot Sessions out of the workspace session list.
