# Work Autoswap (tomato-work-bridge)

English | [中文](README.zh.md)

Dispatch tasks to any local work app (Claude Code / Codex / Qwen / Gemini / OpenAI-compatible API / Doubao / Tongyi) and present them as team tickets. A shared engine and declarative descriptors make adding a work a data-only change. The settings page also provides a **WeChat iLink** quick-reply channel.

## Installation

```sh
tomato plugin --profile <name> add <tarball-path-or-npm-spec>
```

Alternatively, place the package in the profile's `node_modules`, add `- id: work-bridge / name: tomato-work-bridge` to `cordis.patch.yml`, and append `tomato-work-bridge` to `tomato.profile.bundles` in the profile's `package.json`.

After activation, **Work Autoswap** appears in the left navigation and opens the ticket board.

## Interface

Two independent surfaces share one host plugin:

- **Main panel · Work Autoswap** (sidebar entry, warm red accents on white):
  - The ticket toolbar combines the workspace, session title, SSE status, and close action without a standalone hero header.
  - Left · Work roster: flat navigation rows show local brand SVG icons, names, transports, and status. The selected row uses the work's brand color, and the roster collapses to an icon-only rail.
  - Center · Ticket flow: one ticket represents one dispatch. Running tickets expand to show progress and collapse when settled. The composer supports attachment drag-and-drop, permission/model selects, and a gradient send button.
  - Loading and empty states: switching Work shows a centered white card with the current brand icon, name, and a real loading indicator; failures remain in the card with retry. The empty conversation and its `.eg` glyph share a white background.
  - Uninstalled CLI: a dedicated installation view replaces the conversation and composer. **Install with Agent Work** selects a ready CLI agent, runs the descriptor's real global npm installation with full access scoped to that one task, streams actual engine activity over SSE, supports cancellation, and detects the target binary again before reporting success. The page restores current jobs after a reload or SSE reconnect, shows real failures with retry, and also provides manual command copying and an official documentation link.
  - Signed-out CLI or HTTP work: selecting the roster row opens a prerequisite account-connection view, with no separate roster login button. Narrow windows use the toolbar's Work selector instead of the hidden roster. CLI works open the official login command in a visible system terminal or accept an API Key. HTTP bearer works collect the endpoint and credential, then validate the credential against the real models endpoint. The conversation opens only after `detectWork` reports ready. OAuth authorization remains with the user and the CLI; installation agents never handle account passwords or tokens.
  - Desktop GUI: absent or unconfirmed applications use a dedicated connection view instead of the composer. It rechecks availability, opens the detected official app, and records or revokes an explicit user login confirmation. After confirmation the ticket board opens, and the capabilities column offers **Manage GUI connection** to reopen the connection view. Detection proves availability only; opening the app does not change account state, and `gui-confirmed` is not promoted to `ready`. After confirmation, a dispatch creates a harness Agent session that drives the official app through computer-use (cua) to enter the task and extract the answer; results are unverified and first use requires macOS Accessibility / Screen Recording consent.
  - Right · Details: collapsible sections for capabilities, changed files (click to edit), API configuration, model sync, and usage. The CLI installation and account-connection views temporarily hide this column.
- **Settings · WeChat iLink** (`settings.section`): transparent background over the settings panel fill, with all colors using `--dsw-*` semantic tokens for light and dark themes. A title and description header matches other settings sections (15px title / 13px description / 20px spacing), followed by:
  - **Connection card**: status dot, bot/user identity, answered count, and unbind/QR actions on one row. The host renders the QR code at `/api/workbridge/ilink/qr` and replaces it when it expires.
  - **Conversation details** (after connection): expandable question-and-answer cards with sender, time, result label (answered/failed/unanswered), incoming bubble, and reply bubble. The host retains the latest 200 exchanges in `ilink/history.json` (0600), and the client refreshes every 8 seconds.
  - **Answer model**: address, model, API Key, and persona fields with labels above layer-1 inputs, matching the Models section. The persona textarea grows with its content; the fixed-height input rules are declared before the equal-specificity textarea overrides so source order keeps the taller container. The settings page does not render the ticket board.

## Shared engine

- Eight built-in descriptors cover cli, http, and gui transports.
- Protocol events normalize each work's native events to {init,delta,tool,usage,result,error}.
- Unified permission levels map to work-specific arguments; capabilities control widget visibility.
- Automatic routing, one-hop fallback (no fallback for auth/quota/credential failures), and a first-output watchdog.
- Sessions and tasks persist in the profile's `storages/work-bridge` directory. Installation and login jobs live in the Host process; installation agent tasks use the same persisted task and session logs as ordinary dispatches. Work credentials are stored in the private `config.json` with 0600 permissions.
- Authentication detection rereads descriptor-owned API Key and OAuth credential files on every probe. HTTP bearer credentials require a successful models response. Empty API-key placeholders are not injected into CLI subprocesses, so they cannot mask OAuth credentials managed by the CLI itself.
- Installation tasks have a 10-minute process timeout, do not use `sudo`, do not change npm's global prefix or other work settings, and never infer success from the agent's text alone. Their subprocesses drop ambient environment variables containing `KEY`, `SECRET`, `TOKEN`, or `PASSWORD` before the descriptor adds its required credential. A successful agent result is followed by an independent `detectWork` version check.

## Implementation

- Host: function plugin; `ctx.connection.fetch.register` registers owner-only `/api/workbridge/*` routes and SSE. `/icon` serves only descriptor-owned SVG assets from the packaged local bundle. `/install` starts or joins a real installation, `/installations` restores job state, and the existing `/cancel` route stops the underlying agent process. `/auth/start` opens the official login terminal and starts credential polling, `/auth` restores login job state, and `/auth/cancel` stops waiting without closing the user's terminal. GET and POST handlers for the same exact path share one registration because the connection registry rejects duplicate paths. `/work` probes only the selected Work while `/apps` probes the roster in parallel; each SSE client and its keepalive timer close on request abort or plugin disposal. `/gui/open` launches only the detected official bundle, while `/gui/confirm` validates availability before persisting or revoking the user's confirmation in the private configuration.
- Client: `__ModuleLoader__` factory; `slots.inject('main')` registers the keyed ticket panel and `sidebar.panellist` navigation icon (ticket-box glyph). `settings.section` registers the iLink channel and chat-bubble navigation icon.
- Styles: Tomato light tokens (bg-base #fff, hero-gradient 135deg #FF0000→#FF9253, cta #FF2828→#FD795C, bubble #FFE9E9, and a neutral layer-2 roster background).

## Settings integration

After the bundle is installed in a profile and added to `tomato.profile.bundles`, the settings page exposes a section (`settings.section` id=work-bridge, order=6, label **WeChat iLink**) and its navigation icon (`settings.section.icon`, only for `work-bridge`).

- **Settings icon**: a chat bubble with two text lines drawn to the shell icon geometry (16 viewBox, 1.3 stroke), matching Account / Permissions / General. Other rows keep their shell icons; the plugin does not override them.
- **Content spacing**: the section owns its title/description header and leaves 20px before the cards, matching Developer / Mobile. The options column's outer 24px inset comes from the settings shell.
- The main keyed panel and sidebar entry remain. The panel's top-right **×** returns to the conversation through `ctx.layout.selectPanel(null)`.

### WeChat iLink channel

The channel binds **your own WeChat account** (iLink bot, confirmed by QR scan). The gateway is send-last: the bot replies only after someone messages it, so WeChat receives immediate short replies from the answer model rather than ticket dispatches.

- The host process owns binding, long polling, and replies (`ilink-channel.mjs`). Credentials are stored in the profile storage's `ilink/state.json` (0600).
- Each incoming text message (and a fixed text-only notice for other message types) goes to the answer model (OpenAI-compatible `/chat/completions`, using either the profile gateway credential or a separate API Key). Replies are split every 1500 characters and written back to the same session.
- On login expiry (`errcode -14`), the token is cleared and the card prompts for another scan. Five consecutive polling failures stop the consumer loop; restarting the host resumes it.
- See `ilink.mjs` for protocol details (get_bot_qrcode / get_qrcode_status / getupdates / sendmessage). The QR encoder comes from the MIT-licensed `dsh-wx-msg-tool` (`LICENSE-qr.txt`).
- Protocol facts learned live: `getupdates` names the inbound array **`msgs`** (the legacy `msg_list` name is also accepted), and the bound owner's own messages arrive with `from_user_id` equal to the stored `userId` — they are the intended input, not echoes; only the bot's own id is filtered.
- The answer-model endpoint must include its version path (e.g. `https://host/v1`); a bare relay origin answers the SPA HTML page with HTTP 200, which `chatReply` reports as a configuration error instead of a JSON parse crash.

### WeChat commands and the Tomato AI task bridge

The bound owner can configure the channel and dispatch work from WeChat itself (`ilink-commands.mjs`): `/帮助`, `/人设`, `/模型`, `/地址`, `/密钥`, `/配置`, `/历史`, `/task`, `/任务`. Commands are owner-only; other senders' text always goes to the answer model.

`/task <prompt>` creates an ordinary harness Session through `ctx.agents.create` with the deployment default model and the full tool/skill surface (`ilink-tomato.mjs`), captures the final assistant answer via `session/event`, and delivers it back to WeChat. Each task gets its own workspace under `storages/work-bridge/workspaces/wechat/` and runs with the `workspace-write` permission preset; jobs are recorded in `ilink/jobs.json`. The session stays durable for desktop review.

**Multi-turn context (phase B):** `ilink-answer.mjs` builds up to 6 prior answered text turns per sender from the durable history and passes them as OpenAI-style prior messages, so follow-ups remember earlier turns. Failures, non-text notices, and other senders' exchanges never enter a sender's context. Each historical message is capped at 600 characters to bound tokens.

**Group chat (phase C):** `ilink-groups.mjs` gates non-owner group messages behind a per-group policy stored in `ilink.json` under `groups`. An unconfigured group is silent; the owner enables it with `/群 开启 <group_id>` and picks a trigger (`mention` default, `prefix`, or `all`) plus an optional group persona that overrides the global one for that group's replies. `/群 列表` shows configured groups. Direct chats are unaffected. Group detection uses the inbound `group_id`; mentions read `at_bot_username_list` with an `@…` text fallback.

**Reload constraint:** the bridge needs the plugin entry to inject `agents`, `agentDefaultModel`, `workspaceRegistry`, `permissionPresets`, and `sessionTitle`. Changing `inject` requires an application restart — HMR replaces dependency modules but never re-runs the entry's service declarations. Command/config/persona changes hot-reload; the task bridge activation and the sender-aware answer wiring do not.

## Verification

- `node --test tests/*.test.mjs`: verifies answered/failed iLink exchanges, client copy isolation to the zh/en dictionaries, matching dictionary keys, complete `t()` keys, installation, verification, and official login commands for every CLI descriptor, and installation orchestration with isolated task doubles: success requires target detection, concurrent starts share one job, original agent errors and cancellation surface honestly, retry works, an agent's success text cannot bypass verification, and installation subprocesses exclude unrelated ambient credentials and empty API-key placeholders. Authentication tests cover terminal launch, duplicate starts, cancellation, timeout, retry, and fresh API Key/OAuth detection. GUI tests cover shell-free launch requests, unavailable targets, no account-state change on open, explicit confirmation, persistence, and revocation.
