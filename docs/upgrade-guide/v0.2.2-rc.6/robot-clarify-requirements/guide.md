---
kind: upgrade-guide
description: "Every robot Agent now carries a `robot:clarify-requirements` prompt section that settles a task's object, deliverable, limits, and acceptance with the user before the robot acts, asking through `ask_user_question` and following the bundled grilling method."
---

# Robot requirement interview

English | [中文](guide.zh.md)

## Change

Every Agent a robot preset composes now receives a `robot:clarify-requirements` system-prompt section at order `-490`, between the specification's `robot:mission` and `robot:capability-ladder` sections. The section makes the requirement interview part of the composition: the robot asks one question at a time and waits for the answer, walks decisions in dependency order, offers the answer it would choose, looks facts up in the workspace, specification, and web rather than asking for them, and starts only after the user confirms the requirement.

The text lives in `@tomato/robot-agent`, next to the ladder, instead of a skill file, so a robot keeps it in a deployment whose catalog carries no bundled skills. When the catalog does list the bundled `grilling` skill, the section tells the robot to load that skill and follow its method.

Each question goes through the `ask_user_question` tool, which the robot preset mounts whenever the deployment offers the question service; the Chat surface renders it as a form card and the turn waits for the answer. A Session no Client displays rejects that call with `NO_PROVIDER`, and the section then asks the same question in plain text.

A task that already states its object, its deliverable, and its acceptance is still acted on: the robot restates that understanding in one line and starts. A run nobody can answer names each open question and the assumption it would have made, then does only the work those assumptions cannot spoil.

No specification field selects this behavior, and no deployment setting tunes or disables it. Robots keep their stored revisions, tools, and missions.

## Migration

1. Upgrade the robot bundle. Existing specifications keep their revisions and gain the section on their next run or conversation; no republish or reinstall is needed.
2. Expect a robot's first task to arrive with clarifying questions, rendered as form cards where the conversation is on screen. Answer them there; the robot restates the agreed requirement before it works.
3. A triggered run nobody answers replies with its open questions and assumptions. Nothing retries it automatically; start a conversation to settle the questions, or refine the mission so a run needs no interview.
4. A profile without the question service keeps the plain-text interview: the tool row activates only where `userQuestions` is mounted, so nothing else changes.
5. Prompt-prefix caches keyed to the previous robot prompt change once per robot, because the section adds a fixed prefix before the model's first request.
6. A deployment that pins the exact robot prompt text in a fixture or snapshot updates that text with this release.