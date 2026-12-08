# Agent Note: Room members run the tools their deployment mounts, and the durable Session decides resume or create

Status: implemented

English | [中文](2026-12-07-room-member-spec-tool-narrowing.zh.md)

## Problem

A room member turn failed with `member turn failed: session "room-room-…-supervisor" already exists`, and every later wake repeated it. The first failure was hidden: the member's `setup` called `tools.restrict()` with the tool names its robot revision allowed, and `restrict` refuses any name the calling scope cannot see. That list mixed two kinds of name that may not exist here — scope-local room tools such as `room_post`, and a baseline such as `read`/`glob`/`grep` that this deployment never mounted — so the member turn died inside `setup`, after the Session had been created and seeded.

The second failure was the fallback. `memberAgent` treated every `agents.resume()` rejection as "not stored yet" and created the Session under the same derived id (`room-<room id>-<member id>`). Because the first attempt had already materialized the log, `sessions.create` rejected with `already exists`, and that collision replaced the real cause in the room log. The member could then never recover: each wake re-ran the same failing `setup` on resume, fell into the same create, and reported the same collision.

## Decision

- `capabilityOf` restricts a member to the global tools this deployment registers. Names the host has no registration for — a robot specification written against another deployment, or a room tool, which is scope-local and never restrictable — are reported once to the Host log through `ctx.logger.warn` and dropped.
- A specification that names tools still whitelists: an allow list whose every name was dropped restricts the member to no global tool, rather than being read as "no restriction" and widening it to every tool. A specification that names no tools at all is unchanged: no restriction is applied.
- `memberAgent` creates a member Session only when the persistence backend has nothing stored under that id. The discrimination is the persistence contract's `SessionPersistenceNotFoundError` class name, because installed bundles do not share error-class identity; any other resume rejection is rethrown and becomes the member turn failure, so the operator sees what actually failed instead of a collision.

## Alternatives considered

**Fail open when no named tool is mounted.** Dropping the whole whitelist would leave the member with every global tool. A specification's allow list is a limit the operator wrote down, so silently removing the limit is a widening the room must not perform.

**Validate the specification when the room is published.** The mismatch is between a robot revision and the deployment it happens to run in, not between two fields of the specification, so publication cannot see it: the same room may legitimately run under a host that mounts more or fewer tools. Reporting at the member turn keeps the decision where the information exists.

**Repair the persisted Session on collision.** Continuing the failed attempt would require deciding what a half-built member Session means — reseeding, adopting, or forking — for an id whose history is an artifact of a bug. Resuming the stored Session after the cause is fixed is the same work, and the identity stays honest.

## Consequences

- A robot specification may name tool sets that only some deployments mount; the room still starts and the Host log names what was ignored.
- A member whose named tools are all absent now runs with no global tool instead of failing the turn, which surfaces as the member reporting it cannot act; the operator fixes the specification or the deployment, not the room log.
- A failing `setup` surfaces as the member turn failure with its own reason, and the persisted member Session is resumed once the cause is fixed instead of being shadowed by a create collision.
- Room tool names never reach `tools.restrict()`, so a specification cannot accidentally mask the member's own tools through a whitelist that names them.

## Verification

`capability.spec.ts` covers the mounted-name filter with the dropped names reported, the whitelist that survives as `allow: []`, a resume failure reported without a create, and the create path for an id nothing is stored under. The package's other specs were asserting the reviewed behavior of two older defects — a request accepted only by a reviewer member, which the supervisor fallback replaced; and one delivery per human message, which is now the work turn plus its self-review plus acceptance — and were updated to the shipped flow, including a case for the waiting branch a room reaches only with neither reviewer nor supervisor. The whole package suite is green, as are the sibling room schema and robot suites; the member Session's successful-resume directory move keeps no focused case here because it belongs to the concurrent directory work in the same provider.