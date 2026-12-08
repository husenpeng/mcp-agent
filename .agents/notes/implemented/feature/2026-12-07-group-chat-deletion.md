# Agent Note: A group chat deletes its own records and nothing of its members'

Status: implemented

English | [中文](2026-12-07-group-chat-deletion.zh.md)

## Problem

A room was the one durable conversation nobody could remove: `ctx.rooms` published, posted, paused, resumed, approved, and ended episodes, but never deleted, so a misconfigured team — or one used once for a test — stayed in the Tomato Team list forever with its whole log. A person could only work around it by editing the storage file.

Deletion is not one table. One room's records live in `tomato_room` (the room row, its specification revisions, the visible log, episodes, guard snapshots, approvals, read cursors) and in `tomato_room_work` (the work tickets, their seats, and the member inputs the room retracts on each wake). The chat text a person actually reads, though, sits in each member's own Session (`room-<room>-<member>`), a different durable log with its own lifetime.

## Decision

- `Rooms.remove(id)` deletes one room with every record it produced in both domains, then emits `room/changed` so an open page follows. A room that does not exist is left alone, so a repeated delete resolves.
- A room that still owns work refuses with `RoomDeletionRefusedError`: a member turn running, wakes queued, or the `paused` or `tripped` state. Those records are the ones the owner is about to write, so deleting them would either resurrect the room or lose the turn that just finished. The Remote maps the refusal to `room/busy` with its reason, so the page reports the condition in its own words instead of the provider's.
- Member Sessions are untouched. A member's Session is that member's conversation, with its own history, tools, and lifetime; the person asked to delete a group chat, not to erase what each Agent did. Those Sessions therefore stay in the session list as ordinary transcripts.
- The page puts one delete control on each group-chat row — named after the chat, hidden until hover or focus — and confirms once in a dialog that states the chat name and member count. After a successful delete it opens the neighbouring chat, or the empty state.
- No model-facing tool deletes a room. `tool-work-team` keeps its five member tools; removal is a human act on a human surface.

## Alternatives considered

**Purge the member Sessions too.** The full erase is what "delete everything" sounds like, but it would need a session delete capability that neither `session-persistence` nor the Session Remote has, and it would destroy transcripts the person may still want. The rule chosen keeps the room a container of its members' work rather than the owner of it.

**Archive instead of delete.** An `archived` room state already exists and stops posting and waking. It keeps every record, which is the opposite of what was asked, and the list would still show the room.

**Delete while a turn runs, then cancel.** The turn's own writes would land in a room whose rows are gone: the provider would either recreate part of the room or drop the result silently. Refusing until the turn settles keeps the log consistent and tells the person what to do.

## Consequences

- A deleted room's member Sessions remain openable from the session list, and their transcripts still mention room messages; a person who wants those gone has to remove the sessions by hand.
- A paused or tripped room cannot be deleted until it is resumed, which is one extra step the page explains.
- `tomato_room_work` loses the room's tickets, so the ticket view of any still-open window empties on the next read.
- The room identity is gone rather than tombstoned: `room(id)` answers `undefined` and a later publication creates a new room.

## Verification

`remove.spec.ts` covers the cascade (room, log, work, and the durable medium read back after reopening), a neighbour that keeps its log, the idempotent delete of an unknown room, and refusals for a paused room and a room whose member turn is still running. `controller.host.spec.ts` covers `remove` and the `room/busy` mapping. `work-team-delete.client.spec.tsx` covers the row control, the confirmation copy, deleting and selecting the neighbour, the localized refusal, and cancelling.