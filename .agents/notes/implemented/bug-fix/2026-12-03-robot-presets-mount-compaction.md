# Agent Note: Robot presets mount the compaction group

Status: implemented

English | [中文](2026-12-03-robot-presets-mount-compaction.zh.md)

## Problem

A robot preset registered one child row, `@tomato/robot-agent`, and that row mounts only capability rows: file read/write/edit, the platform shell, the web tools a network policy allows, the skill catalog, and the question tool. The Web composition ([`packages/bundle/web-app/cordis.patch.yml`](../../../../packages/bundle/web-app/cordis.patch.yml)) disables the host-plane `compaction-basic`, `command-compact`, and `tool-result-pruner` rows and leaves them to agent presets, where the shipped `standard`, `ptc`, `cordis`, and `minimal` presets each mount them. A robot preset therefore had no compaction at all, and a robot conversation replays its whole history on every turn: one TOMATO AI DESIGN conversation reached a 1,022,208-token cached prompt plus 850 uncached input tokens against the routed model's 1,000,000-token window, after which turns 21, 22, 25, and 26 each ended with `CONTEXT_WINDOW_EXCEEDED`. The session carries no `compaction/*` event, while ordinary Sessions on the same host record them, so the failure is the composition, not the compaction backend. Retrying cannot help: the Session's surface is already over the window, and the same oversized prefix is replayed.

## Decision

The [host-plane ownership note](../architecture/2026-08-10-host-plane-ownership-after-presets.md) already splits this seam: the token meter stays host-plane, and each preset selects its own compaction backend. A robot preset selected none, so its Agents never compacted.

`RobotComposition` registers the capability row and one compaction group row per robot ([`ROBOT_COMPACTION_GROUP`](../../../../packages/experimental/robot-runtime/src/composition.ts)): a `cordis:group` that isolates `compaction` and `toolResultPruner`, and holds `@tomato/compaction-basic`, `@tomato/command-compact`, and `@tomato/compaction-tool-result-pruner` with their package defaults. Conversations and runs mount the same hidden preset, so every robot composes compaction without a per-robot specification field, and a deployment that lacks one of the three packages reports the preset as unusable instead of running without compaction. Automatic pressure compaction starts at 80% of the routed window and retains the newest 16% verbatim; a provider-confirmed overflow forces one reduction below that threshold.

## Alternatives considered

**Mount the rows inside `@tomato/robot-agent`.** The baseline row mounts capability plugins rather than presets' isolated groups, so the compaction services would publish into the root realm and the registry would report the mount as leaking services; the preset is also where the shipped compositions own this group.

**Re-enable the host-plane rows in the Web bundle.** Host-plane compaction would apply to Sessions whose preset already mounts its own backend, producing two engines over one Session, and the Web bundle disables those rows for that reason.

**Require the robot specification to select compaction.** The specification would gain a capability every conversation needs, and a robot published without it would fail exactly the way this defect did — silently, after the window is exhausted.

**Summarize with a fixed auxiliary model.** Reusing the routed request envelope through `compaction-basic` keeps the summarization priced and cached like the conversation's own route, and a second model choice would need a deployment-level default this package cannot own.

## Consequences

Long robot conversations now condense instead of growing without bound; each compaction adds one hidden summarization request against the routed model, and the replacement point invalidates KV-cache reuse after it. A conversation that is already over the window cannot be rescued by this change — its surface predates the mount — so the operator starts a new conversation. Deployments that compose robot presets must install the three packages; the preset's diagnostic names the missing row instead of degrading.

## Verification

`packages/experimental/robot-runtime/tests/compaction-composition.spec.ts` mounts the registered rows through the real registry and Loader and asserts that `compaction` and `toolResultPruner` resolve inside the preset's isolated realm and stay absent from the root store; `packages/experimental/robot-runtime/tests/runtime.spec.ts` asserts that every registered robot preset carries the compaction group beside its capability row.