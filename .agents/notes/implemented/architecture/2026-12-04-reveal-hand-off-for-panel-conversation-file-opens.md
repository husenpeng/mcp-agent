# Agent Note: A Chat that reveals its own Session hands files to the Sidebar waiting for it

Status: implemented

English | [中文](2026-12-04-reveal-hand-off-for-panel-conversation-file-opens.zh.md)

## Problem

Clicking a file address in a tool row of a robot conversation failed with `sidebarRight: no session surface is mounted`, shown in Chat's file-open dialog. The robots page draws its conversation through the shared embedded Conversation inside a global main panel, so that conversation is on screen while the right Sidebar draws no surface for its Session: the Sidebar names the on-screen Session from the Session selection *and* the main panel, and a global panel makes that `undefined`. `openResource` refuses to write into a surface nobody draws — by design — so the gesture had nowhere to land and the Chat surfaced the refusal as product copy.

## Decision

The Chat that produced the reference reveals its own Session first, and the Sidebar settles the file on the surface that commit draws.

- `@tomato/client-ui-chat` builds the file address as before. When the Sidebar draws a Session — this Chat's own, or one it is shown beside, such as the parent Session of a subagent chat tab — the file opens there as it always has. When it draws no Session at all, the Chat selects its own as the Conversation through `ctx.uiWorkspace.openSession` and hands the address to the new navigation entry `ctx.sidebarRight.openResourceWhenMounted(sessionId, address, options)`, so the file lands in that Session's Sidebar rather than a column nobody draws.
- `openResourceWhenMounted` claims the address at the gesture, so an address no type will open still throws then, exactly as `openResource` does. A Session already on screen with a minted store takes the open at once; otherwise the claim waits inside the controller.
- The seat reports its own commit through the injected `settleQueuedOpens`, and the controller settles the queue there — the first moment that Session's surface exists. A queued open is dropped when another Session takes the screen, when the Session's store adoption is released, or on plugin unload, so a gesture the user walked away from never springs back later.
- The rule lives in `openChatFile` (`packages/client/ui-chat/src/client/file-open.ts`) rather than inside the View's inject face, so the decision is testable without a rendered Chat.

## Alternatives considered

**Open the file with the operating system's default application.** The Host already owns `session/openWorkspacePath`, and this is the smallest change. It leaves the product for every file a robot mentions, is refused on remote and Web peers where the Host has no desktop, and contradicts the standing rule that files open beside the conversation that produced them.

**Give the robots page a file-preview surface of its own.** This keeps the page's place but invents a viewer with one consumer, duplicating Document Preview's loading, renderer selection, and refresh rules.

**Let the Sidebar follow panel-hosted Sessions.** The deeper fix would be a seam by which a global panel declares the Session it displays, so the column draws that Session's surface. That changes what `uiSession.adapter.current` means for every consumer and turns one surface per Session into one per displayed conversation; the reveal hand-off solves the same gesture without redefining the on-screen Session.

## Consequences

- A file click in a panel-hosted conversation navigates to that Session's full Conversation. The robot page's rail of conversations stays one navigation back, and the file tab waits for it.
- `ISidebarRight` gains one method and the panel seat gains one injected callback; `openResource` keeps throwing for callers with no Session on screen, so wiring mistakes stay loud.
- The Tab domain records a queued open exactly as a direct one: one history entry, with `params` such as a line reference delivered unchanged.

## Verification

`sidebarRight`'s controller spec covers the immediate open, the queue and its settlement, the refused address, gesture order, and every drop path (another Session takes the screen, no Session on screen, the store released); the plugin's apply spec covers the reveal sequence end to end, and its seat spec covers settlement driven by the drawn surface. `ui-chat`'s `openChatFile` spec covers revealing only when the Sidebar draws another Session, the working-directory fallback, and the line parameter. `pnpm run typecheck` and the GUI suites are green.