# Agent Note: Literal edits run without a prior observation

Status: implemented

English | [中文](2026-12-14-literal-edit-observation-guard.zh.md)

## Problem

`@tomato/fs-observation-policy` refused every `edit` of a target the session had not observed with `FS_NOT_OBSERVED`. Content the session never read through the `read` tool therefore could not be edited at all — a file a skill script generated, a formatter rewrite, a child agent's write, or anything a `bash` command produced. The only recovery was a `read` first, which a delegated or resumed session must repeat, and the refusal landed mid-workflow: the generator wrote the file and the next edit failed.

## Decision

`fs/edit-intent` returns no guard for an unseen target, so the provider runs its unconditional literal edit. A confirmed-present observation supplies its version as the compare-and-swap basis, and a confirmed-absent target still refuses with `FS_NOT_FOUND`. `fs/write-intent` and `fs/delete-intent` keep the prior-observation requirement.

One validated config field, `editRequiresObservation` (default `false`), restores the `FS_NOT_OBSERVED` refusal. The `fs-policy-reject` and `apply-patch-rejected` recorded scenarios set it, because the refusal is the scenario. The shipped value of the `fs-observation-policy` row itself stays with [Shipped filesystem mutation defaults](2026-10-29-shipped-fs-mutation-defaults.md).

A strict refusal does not end the edit. The tool re-reads the target once through the provider, records that observation, and retries the same literal replacement, so a strict deployment returns a result instead of a recovery instruction; only a second refusal surfaces. `tool-fs`'s `recoverUnobservedEdit` (default `true`) controls the retry, and the `fs-policy-reject` scenario turns it off because the refusal is that scenario's content.

The distinction is the operation. A literal edit names the text it replaces, and the provider matches that text against current content inside its own lock, so an unread target either matches exactly or is left unchanged. A whole-file write names nothing about the previous content, and a delete removes content nobody read; both keep the guard.

## Alternatives considered

**Record observations for what a shell command touches.** The shell reports streams, not file effects, so the paths a generator script created cannot be recovered from the command or its output, and a workspace-wide before/after scan would turn every `bash` call into a repository diff.

**Drop the guard from `write` as well.** A whole-file write replaces content the session never saw; the case that motivated this change ends in a literal edit, and overwriting a file stays available after a `read`.

**Remove the policy from the shipped composition.** Disabling the row also drops stale-version protection for files the session did read, which the recorded policy scenarios and the `write` guard still rely on.

## Consequences

- A session edits text it never read. Because no observation exists, an unread edit cannot fail `FS_STALE_VERSION`: a rewrite that happened outside the session stays undetected until the tool reads the file.
- Uniqueness of `old_string` is the only anchor for an unread target, so a stale or narrowed `old_string` can replace text inside a file whose surrounding content the session never read.
- The read-before-write refusal and the guarded-create recovery flow are unchanged. A strict edit refusal reaches the model only when `recoverUnobservedEdit` is off or the retry is refused again.
- The automatic re-read satisfies a strict policy without showing the model the content it read; the literal anchor remains the only evidence of the replaced text.
- The `edit` guidance in the system prompt still recommends reading first; the policy no longer enforces it.

## Testing

- `packages/fs/fs-observation-policy/tests/policy.spec.ts` pins the unseen, present, and absent decisions and both values of `editRequiresObservation`.
- `packages/fs/tool-fs/tests/integration.spec.ts` drives both deployments through the tool registry against the local backend: the shipped default edits an unread file while `write` still refuses; the strict deployment re-reads once and applies the edit; disabling `recoverUnobservedEdit` restores the refusal; and a policy that keeps refusing is read once and reported.
- `fs-policy-reject` runs with `editRequiresObservation: true` and `recoverUnobservedEdit: false`; `apply-patch-rejected` runs with the strict policy, which `apply_patch` does not recover through.
