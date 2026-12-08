# Agent Note: Issue panel in the Trajectory tab

Status: implemented

English | [中文](2026-12-02-evolve-issue-panel.zh.md)

## Problem

`@tomato/evolve-detector` folded every tool failure and turn-ending anomaly into durable issue rows, but the only ways to see them were the `/evolve issues` command text and a system-prompt section, and the command listed just the calling Session's workspace. A person who opened a Session in another workspace read "no open issues" while rows existed, had no surface to dismiss one, and could not turn a row's collected evidence into a fix without copying it by hand. The command, the prompt section, and the model-written narratives were also English, while the rest of the product spoke the person's language.

## Decision

The Trajectory tab renders an `conversation.trajectory.issues` list slot directly under its toolbar. `@tomato/client-ui-evolve-issues` occupies it with one item per visible issue: the model-written title or the Chinese summary line, occurrence count, Session count, workspace directory name, suspected cause, and suggested fix, with an Ignore and a Fix button. The list covers every workspace, tagged by directory name, because the issue rows are one Host-wide worklist and the earlier workspace filter was what hid them.

The package's Host half is a `TypertRemoteService` (`evolveIssues`) with `list`, `ignore`, and `fix`, following the ui-trajectory precedent of a Client package owning a small Host service. It reads the `tomato_evolve` domain through `storageDomain` and reports `available: false` when the detector is not mounted, so the panel is absent rather than empty on a profile without the Muse bundle. Because the package is experimental, the release-package `@tomato/api-remotes` assembly cannot import its generated Remote contribution; the browser half mounts it with `ctx.remote.$mount` and registers the panel only after the `remote.evolveIssues` service exists, as `client-ui-stats` and the Muse insights panel do. The package is composed by `@tomato/experimental-muse-bundle` beside the detector and curator rather than by the web-app bundle.

Issue lifecycle gains `ignored`. Ignore sets it; a recurrence keeps the row ignored, while a `fixed` row that recurs becomes `regression` as before. Reusing `fixed` for Ignore would have made every ignored issue return as a regression on its next occurrence, which is the opposite of ignoring it.

Fix marks the row `fixed`, then opens a Session in the issue's workspace with `renderFixPrompt(row)` as its first prompt and sends it. The row leaves the list at once; a failed fix that recurs brings it back as `regression`, so the person does not have to remember to reopen it. When the workspace is not registered in the Client, the prompt is sent in the current Session with a line naming the target directory.

All detector and curator output is Chinese: the summary lines, `/evolve` replies, the prompt section header, and the issue narratives the model writes. Field names, JSON keys, command verbs, and stored values stay as they were.

## Alternatives considered

**Keep the panel workspace-scoped like `/evolve issues`.** This would have reproduced the confusion that prompted the change; a directory tag gives the same information without hiding rows.

**Put the Remote methods on `@tomato/evolve-curator`.** The curator is a function plugin; a Remote service is a class with its own lifecycle, and the Client package that consumes it already owns a Host half. Keeping the service beside its only consumer leaves the curator free of Client-facing transport.

**Launch the fix from the Host.** The Client already resolves workspaces to Session targets and navigates to the Session it opens; duplicating that in the Host would have bypassed the navigation and the workspace registration check.

**Leave the row open until the fix Session succeeds.** Nothing observes whether a fix succeeded, so the row would stay in the list until the person dismissed it manually, and a recurrence would carry no new meaning.

## Consequences

- `/evolve issues` stays workspace-scoped; the panel and `/evolve issues` can disagree when a Session's workspace differs from an issue's.
- Ignored rows are hidden from every surface and return only through storage; the `issueWindowHours` window resets an ignored row to `tracking` like a `fixed` one.
- A Fix click whose Session cannot be created leaves the row `fixed`; the person sees the launch failure in the Client log and the issue returns on its next occurrence.
- The new package is experimental and depends on `@tomato/evolve-detector`; the Muse bundle composes it, and it is listed in the experimental naming exceptions.
- The prompt section text change alters every model request prefix once, so provider prefix caches miss once per Session after the upgrade.
