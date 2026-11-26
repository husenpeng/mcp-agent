---
kind: upgrade-guide
description: "Tomato Rbot conversations are ordinary Sessions with a hidden agent preset; later messages stay in the same Session, the robot page uses the standard Chat surface, and memory grants now use a per-robot namespace."
---

# Robot conversations

English | [中文](guide.zh.md)

## Change

A robot conversation is now one ordinary Session. The Rbot page lists a robot's conversation Sessions, opens a new one through `robot.openConversation`, and renders the selected one through the standard Chat body and composer; a later message in the same window continues that Session instead of starting a new run. Model selection, attachments, queueing, steering, commands, and stop therefore behave as they do in workspace chat.

Every robot Session is bound to a hidden agent preset `robot:<robotId>`. `robot.prepareConversation` registers and validates the composition, and `robot.openConversation` creates the Session, records `plugin:robot/conversation`, applies the specification's model, and applies its permission preset. The runtime registers the same preset for trigger runs, so a run and a conversation of one robot share the mission prompt section, tool filter, and skill restriction. Robot sessions require the agent-preset registry that the Web bundle mounts; a deployment without it reports `robot/conflict` rather than opening an uncomposed Session.

The Rbot page no longer shows a separate run list or the custom run composer. Existing run Sessions that carry only the `robotRun` projection stay listed as **Previous run** and remain readable, but they have no agent preset, so their composer is blocked and they cannot be continued. New interactive conversations are not recorded as runs; trigger runs keep their run records.

The specification's memory fields now take effect when the deployment mounts `@tomato/experimental-muse-bundle`. A robot Session uses the `robot:<robotId>` memory namespace, profile records are hidden from it, and its `memory_write` refuses a `profile` scope. `memory.read`, `memory.write`, and a recalling `memory.recall` must all be present for the memory tools; `robot.capabilities` adds `memoryAvailable` so the editor can explain a deployment without the memory service. `memory.retentionDays` is not enforced yet.

## Migration

1. Upgrade the robot bundle and the Web client together. A profile that mounts `@tomato/experimental-robot-app` needs the Web bundle's `agent-preset-registry` row; both are part of the shipped Web composition, so no manual step is required there.
2. Existing run Sessions remain readable as **Previous run** and read-only. Start a new conversation to keep working with the robot; no stored data is rewritten or deleted.
3. API callers that created runs for interactive use should call `robot.prepareConversation` before opening a conversation and `robot.openConversation` to create one. `robot.start` remains the automation entry and still creates a run-bound Session.
4. To enable robot memory, mount the Muse bundle and fill `memory.read`, `memory.write`, and a recalling `memory.recall` in the specification. A deployment without the Muse bundle keeps the fields stored but unused.
5. The `robots.run` client slot and the `RunDetailActions` exports are removed. A custom client that rendered them should render the standard Conversation through the `conversation.embedded` factory instead.