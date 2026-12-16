---
description: "The open-issue worklist at the top of the Trajectory view: the detector's visible issue rows with their recurrence and the model-written cause and suggestion, plus the person's Ignore and Fix decisions."
kind: "package-reference"
---

# @tomato/client-ui-evolve-issues

English | [中文](README.zh.md)

## Summary

Open the **Trajectory** tab of a Session to see the issues `@tomato/evolve-detector` recorded from earlier runs: one row per visible issue, newest occurrence first, with the model-written title, suspected cause, and suggested fix, and an **Ignore** or **Fix** action beside each row. The list appears only while the detector's storage domain is open and at least one issue is visible; otherwise the view is unchanged.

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

The package ships with the Muse bundle beside the detector and the curator. The Host half needs the `typert` registry and reads `storageDomain` when it is present, so the service also activates in a profile that never loaded the detector; the panel then stays hidden. The browser half needs the Remote carrier, the slot registry, the locale service, and the Workspace and Session services the Fix action starts a Session through.

Each row shows the curator's title, or the detector's one-line summary when no title was written, then how often the issue occurred, in how many Sessions, and in which workspace directory. A `regression` row carries a **Regression** badge. **Ignore** moves the row out of the list without touching anything else. **Fix** marks the row fixed and queues the detector's fix prompt as the first user message of a Session in the issue's own workspace when that workspace is registered, otherwise in the current Session behind a note naming the directory. Both actions reload the list; a refused or failed action leaves an in-place notice, and a failed first read shows a **Retry** action.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The Host half is one `TypertRemoteService` (`evolveIssues`) with three methods over the detector's `issues` table: `list` returns `available: false` while the domain is not open, otherwise the `open` and `regression` rows newest first, bounded to 50, each mapped to a view item carrying the detector-rendered summary line; `ignore` and `fix` refuse a missing or invisible row with `not-found` or `not-visible`, otherwise rewrite the row's state to `ignored` or `fixed`, and `fix` returns `renderFixPrompt(row, owner)` with the attributed workspace path: the deployment's `fixWorkspace` config when it is set, otherwise the row's newest workspace. `fixWorkspace` exists because a desktop app's own defects belong to its source repository, not to whatever workspace happened to observe the failure. The browser half mounts the generated Remote contribution itself, because the central `@tomato/api-remotes` assembly cannot depend on an experimental package, then registers the panel into the Trajectory view's `conversation.trajectory.issues` list slot through `ctx.slots.inject`. The inject face closes over the calling Session's id and returns three callbacks: `loadIssues` and `ignoreIssue` unwrap the Remote result, and `fixIssue` first asks the Host, then starts the fix Session through `uiWorkspace.connectWorkspace` and `openSession` or, for an unregistered workspace, queues the prompt prefixed with the localized note into the current Session; every launch failure is logged and answered as `launch-failed`. The panel keeps the loaded rows, the in-flight row, and the notice as local state and renders nothing until the first read settles.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [ui-trajectory](../../client/ui-trajectory/README.md) — the view that declares the `conversation.trajectory.issues` slot the panel registers into.
- [evolve-detector](../evolve-detector/README.md) — the issue rows, their lifecycle, the summary line, and the fix prompt this package reads.
- [evolve-curator](../evolve-curator/README.md) — the model-written title, suspected cause, and suggested fix each row shows.
- [ui-workspace](../../client/ui-workspace/README.md) — the Workspace navigation the Fix action starts a Session through.
- [muse-bundle](../muse-bundle/README.md) — the optional bundle that composes this package with the detector and the curator.

-----

<a id="model-experience"></a>
## Model Experience

Indirectly, through the Fix action, which queues the detector-rendered fix prompt as one user message of a Session; the list, the row copy, and the Ignore decision stay client-side and never enter a model request.

#### KV Cache effect

None directly; this package neither assembles nor sends a provider request. A Fix click appends one user message to the Session it opens or to the current one, which the Session log records like any other prompt.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Fix launches only into a registered Workspace or the current Session** — an issue whose workspace is not registered is sent to the current Session behind a note naming the directory; the panel never registers the Workspace itself.
- **The list is a snapshot per read** — rows refresh on mount and after each action; a failure recorded while the panel is open appears only after the next read.
- **No editing of the model-written narrative** — the title, cause, and suggestion are shown as the curator wrote them; rewriting them belongs to the curator's `/evolve` command.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

Tests live in `tests/`: `host.spec.ts` mounts the production storage stack (`StorageJson` + `StorageDomain`), opens the detector's domain, and drives the three Remote methods through a real Cordis Context; `panel.client.spec.tsx` renders the panel with stub callbacks and asserts the copy, the actions, and the reload after each action; `apply.client.spec.ts` mounts the browser half against a slot registry and asserts the registration, the inject face, and the teardown.

</details>
