---
description: "The observed-file filesystem policy plugin for deployments and maintainers choosing or debugging guarded write, delete, and edit behavior."
kind: "package-reference"
---

# @tomato/fs-observation-policy

English | [中文](README.zh.md)

## Summary

`@tomato/fs-observation-policy` makes filesystem tools require an agent to read a file before overwriting or deleting it, and rejects a mutation when the file has changed since that read with a clear instruction to re-read and retry. A literal `edit` needs no prior read: it is anchored to the text it replaces, so an unread file cannot lose content the way a whole-file write can, and a file the session did read still guards the edit with its version. Choose it for deployments that want read-before-write safety; resumed sessions must read targets again because observations are not persisted.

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

`fs/delete-intent` requires a present observation: unseen sources fail with `FS_NOT_OBSERVED`, confirmed-absent sources fail with `FS_NOT_FOUND`, and present sources supply their observed version. Patches reuse `fs/edit-intent` for their update operations and move sources; move destinations reuse `fs/write-intent`.

Load this plugin alongside a `ctx.fs` backend and the `@tomato/tool-fs` tools when a deployment wants the model to read a file before it can overwrite or delete it. The plugin injects no service; it only listens for the `fs/*` events the tools dispatch. [`@tomato/base`](../../bundle/base/cordis.patch.yml) mounts its `fs-observation-policy` row, so base-backed profiles carry the guard; a deployment that wants the bare provider sets `disabled: true` on that row.

### Minimal composition

Load a backend, then this plugin, then the tools. The policy listener should be the first decider registered for the `fs/*`-intent slots.

```yaml
- name: '@tomato/fs-local'
- name: '@tomato/fs-observation-policy'
- name: '@tomato/tool-fs'
```

### What changes for the model

With the policy mounted, `write` creates new files but refuses to overwrite an existing file that the session has not read, `delete` refuses an unread target, and a file that changed since it was read fails with `FS_STALE_VERSION`. `edit` replaces the unique literal match of a file the session never read, and uses the observed version as its compare-and-swap basis once the session did read it. Absence is recorded too: reading a missing file marks it confirmed absent, so a later `write` may recreate it through the guarded-create flow. A session resumes with no observed state, so it must re-read files before guarded mutations succeed again.

### Configuration

| Field | Default | Effect |
|---|---|---|
| `editRequiresObservation` | `false` | `true` refuses a literal edit of a target the session never observed with `FS_NOT_OBSERVED`, restoring read-before-edit. |

A literal edit is a replacement anchored to the text it names: the provider matches `old_string` against current content under its own lock, so an unread file either matches exactly or fails without changing. That is why the guard covers whole-file replacement and deletion by default while a literal edit only gains the version check once the session observed the file.

### Failures and recovery

An unread write, delete, or strict edit fails with code `FS_NOT_OBSERVED` and policy reason `<verb> requires reading "<path>" first`; a mutation of a target observed absent fails with `FS_NOT_FOUND`. The `edit` tool answers a first strict refusal with one re-read of the target and a retry of the same literal edit, so a refusal reaches the model only when `recoverUnobservedEdit` is off on its `tool-fs` row or the retry is refused again. The tools normalize unread policy and provider failures to `cannot modify "<path>": file has not been read — read the file, then retry` while preserving the code and original cause. Following the remedy on an externally deleted file records absence, so the next guarded write can recreate it without clobbering a concurrent creator.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

This section explains the design decisions behind the policy plugin and points at the code that realizes them; the observable behavior is fully covered in [Use this package](#use-this-package).

### Design concept

The plugin is built on two ideas:

- **Event gate, not method service.** The plugin influences the world only through the `fs/*` events, so it registers no `ctx.fsPolicy` service and has no public methods. Removing it cannot break `@tomato/tool-fs` at a service-injection boundary — the tool falls through to the bare provider.
- **Observed state is a prior-observation record.** A weak owner-to-target map holds three logical states — unseen, confirmed absent, or present at a version. The plugin performs no filesystem I/O of its own; it converts recorded state into the provider's optional guard, and the provider performs the atomic freshness check.

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | The four `fs/*` listeners and the observed-state gate |
| [`src/types.ts`](src/types.ts) | The opaque event actor shape from which the owner session is derived |

### Decision flow

`fs/write-intent` maps unseen or absent state to guarded creation and present state to guarded replacement. `fs/edit-intent` maps present state to its version guard, absent state to `FS_NOT_FOUND`, and unseen state to the provider's unconditional edit — or, under `editRequiresObservation`, to `FS_NOT_OBSERVED`. `fs/delete-intent` refuses unseen state with `FS_NOT_OBSERVED`. `fs/observed` synchronously records presence/version or absence for the opaque owner and target. All four listeners and the recorded state are released on disposal.

### Single-slot, first-wins

Each intent slot holds exactly one decider: this plugin fully decides and never calls `next()`. The slot is first-wins by registration order — this plugin owning it is the default-deployment convention, not an event-enforced invariant. Layered permission, audit, or sandbox interception belongs on the `tools/execute` waterfall instead.

### Lifecycle

Observed state is dropped on plugin disposal (HMR safety) and is never persisted across sessions — a resumed session starts with no observations.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

Read these pages when the package-level contract is not enough. They move from the policy to the contract, tools, and backends it composes with.

- [Filesystem subsystem](../../../docs/subsystems/filesystem.md) — exhaustive provider contract, policy events, and error taxonomy.
- [@tomato/fs](../fs/README.md) — the `ctx.fs` contract and the `fs/*` event vocabulary.
- [tool-fs](../tool-fs/README.md) — the model-facing tools that dispatch the `fs/*` events.
- [fs-local](../fs-local/README.md) — the host-filesystem backend this policy guards.
- [fs-sandbox](../fs-sandbox/README.md) — the sandbox-enforcing backend this policy composes with.
- [Fsspec-style seam-split reference](../fs/README.md) — why the policy is an event plugin rather than a provider method.

-----

<a id="model-experience"></a>
## Model Experience

### Filesystem tool outcome

#### What the model sees

This plugin adds no prompt or schema. It rejects an unread write, delete, or strict edit with code `FS_NOT_OBSERVED` and policy reason `<verb> requires reading "<path>" first`; a mutation of a target observed absent returns `FS_NOT_FOUND`. A literal edit of an unobserved target runs unguarded, so it either replaces its unique match or fails the literal match itself. Guarded mutations whose positive observation is stale propagate the provider-owned `FS_STALE_VERSION` error. [`@tomato/tool-fs`](../tool-fs/README.md) owns the model-facing error wrapper: it normalizes every `FS_NOT_OBSERVED` source to `cannot modify "<path>": file has not been read — read the file, then retry`, while `FS_STALE_VERSION` retains the provider reason and adds `— re-read the file, then retry`; both preserve the code and original cause. Following the stale remedy on an externally deleted target records absence: the next guarded write may recreate it with `createIfAbsent`, while the provider atomically preserves any concurrent creator.

#### Token effect

Zero tokens on allowed operations beyond the ordinary tool result. A denial adds the small retained error result and avoids any success payload.

#### KV Cache effect

Append-only; newly visible content follows the reusable request prefix and does not invalidate existing KV Cache entries.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>


These limits define when the policy is a poor fit or needs special operational care. They are current package constraints, not a general filesystem comparison or a task backlog.

- **Observed state does not survive a session resume** — persistence of the record is deferred, so a resumed session must re-read files before guarded writes and edits.
- **Actors without an agent session can never satisfy the policy** — their deletions throw `FS_NOT_OBSERVED` and their writes always resolve `createIfAbsent`, so a non-agent caller cannot overwrite or delete an existing file through the gate.
- **Direct `ctx.fs` reads emit no `fs/observed`** — a file read outside the `read` tool stays unseen, so its edits carry no compare-and-swap basis and its guarded writes and deletions still refuse until the tool reads it.
- **A literal edit does not prove the caller saw the rest of the file** — a unique `old_string` is the only anchor, so an edit can replace text inside a file whose surrounding content the session never read.
- **Authorization is version freshness, not view completeness** — any windowed read authorizes a full-file overwrite of an unchanged file, deliberately weaker than a full-view rule ([seam-split reference](../fs/README.md)).

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
