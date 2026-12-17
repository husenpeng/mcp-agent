# Figma bridge (figma-bridge)

English | [中文](README.zh.md)

Local read-and-write channel for Figma. The Dev Mode MCP server on `127.0.0.1:3845` reads design context, variables, and screenshots but exposes no write tools; this bridge reads the file's design system, renders nodes to PNG, and drives the `figma.*` plugin API in the open file. The wire protocol, semantics, and rejected alternatives live in [the Agent Note](../../.agents/notes/proposed/architecture/2026-11-25-figma-plugin-bridge-write-protocol.md).

## Topology

```text
agent — MCP stdio → relay (ws://localhost:3846) → plugin UI iframe → plugin main → figma.*
```

The relay owns the envelope, the run token, idempotency, and one serialized queue. The plugin owns every `figma.*` call and runs one op at a time; it never talks to the agent directly. An op that outlives its deadline is cancelled: the plugin removes the nodes that op had created, the caller gets `TIMEOUT`, and the queue waits for the plugin's answer before the next op. A success that arrives after the deadline is kept under the op's `idempotencyKey`, so a retry reads it instead of writing the tree twice.

## Run the relay

```sh
node plugins/figma-bridge/relay.mjs
```

The relay prints the run token (also stored at `~/.tomato/storages/figma-bridge/token`) and listens on both loopback addresses as `ws://localhost:3846`. `FIGMA_BRIDGE_PORT` and `FIGMA_BRIDGE_TOKEN_FILE` override the port and token location. `FIGMA_BRIDGE_OP_TIMEOUT_MS` (default 60000) sets the op deadline, `FIGMA_BRIDGE_CANCEL_GRACE_MS` (default 5000) how long the relay waits for the plugin's cancel acknowledgement before it resets the connection, and `FIGMA_BRIDGE_HEARTBEAT_MS` (default 10000) the ping interval; a plugin socket silent for three intervals is released, so a plugin that went away without a close frame is reported before the next op is sent.

## Install the Figma side

1. Figma menu → Plugins → Development → Import plugin from manifest…
2. Select `figma-plugin/manifest.json`.
3. Run the plugin in the file you want to edit.
4. Paste the run token and press Connect. The manifest carries a development plugin id so `figma.clientStorage` can remember the token; later runs connect without asking again. Without that id Figma refuses client storage and the token must be pasted each run.

The plugin UI holds one WebSocket to the relay. One plugin connection is bound at a time; a second live plugin is refused with status 4409, and a slot whose socket stopped answering heartbeats is released for the next plugin that connects. Each new connection tells the plugin main thread to cancel every op the previous connection sent. After editing `figma-plugin/main.js` or `ui.html`, run the plugin again in Figma; the desktop app loads the files from disk on every run.

## Register with the agent

```json
{ "mcpServers": { "figma-bridge": { "command": "node", "args": ["<checkout>/plugins/figma-bridge/relay.mjs"] } } }
```

A Tomato profile configures the same server through its `cordis.patch.yml`; use an absolute node path because the app does not inherit your shell `PATH`:

```yaml
- id: mcp-manager
  config:
    servers:
      figma-bridge:
        transport: stdio
        command: /absolute/path/to/node
        args: ['/absolute/path/to/plugins/figma-bridge/relay.mjs']
```

Keep the MCP row's `toolCallTimeoutMs` above `FIGMA_BRIDGE_OP_TIMEOUT_MS` plus `FIGMA_BRIDGE_CANCEL_GRACE_MS`, so the relay's `TIMEOUT` reaches the model before the client gives up. Restart the app after editing the patch. The plugin UI retries the relay every three seconds, so it reconnects once the manager spawns the server.

## Tools

| Tool | Op | Result |
|---|---|---|
| `figma_file_bind` | `file.bind` | nullable `fileKey`, `fileKeySource`, `diagnostics`, `currentPageId`, `pages`, `capabilities` |
| `figma_design_system` | `include`, `query` → `design.system` | variable collections with variables and per-mode values, text, paint, and effect styles, components and component sets; each list is capped at 400 entries with a `truncated` flag |
| `figma_ds_snapshot` | optional `out` | pages through every COMPONENT via `design.snapshot` (no 2000-item cap), verifies the bound file equals the locked `rules.json project.workingFile`, writes the complete `.cache/ds-snapshot.json` through `scripts/ds-snapshot-cache.py`, and returns `{snapshot, file_name, stats, truncated}` |
| `figma_page_create` | `page.create` | `pageId` |
| `figma_node_create` | `parentId`, `spec`, `dryRun`, optional `insertIndex` → `node.create` | `rootId`, `rootIds`, `created[{path,nodeId}]`, `warnings` |
| `figma_node_update` | `nodeId` or `nodeIds`, `props` → `node.update` | `updated`, `missing`, `warnings` |
| `figma_node_patch` | `patches: [{nodeId, props}]` → `node.patch` | one transaction applying distinct props to each node: `updated`, `missing`, `warnings` |
| `figma_node_delete` | `nodeIds` → `node.delete` | `deleted`, `missing`, `warnings` |
| `figma_nodes_read` | `nodeIds`, `depth` → `node.read` | `roots[]` with id, name, type, box, text, fill, layout, and children; `missing` |
| `figma_export` | `nodeIds`, `scale` → `node.export` | PNG image blocks beside an `exports[]` summary |
| `figma_variable_upsert` | `variable.upsert` | `tmpIdToId`, `created`, `updated` |

`figma_node_create` takes one declarative tree or an array of sibling trees, optionally inserted at `insertIndex`. Spec keys: `type` (`FRAME`, `TEXT`, `RECTANGLE`, `ELLIPSE`, `LINE`, `COMPONENT`, `INSTANCE`, `SVG`, `CLONE`), `name`, `box {x,y,w,h}` with numbers or `FILL`/`HUG`, `layout {mode, gap, padding, align, wrap}`, `fill` and `stroke` (`#RRGGBB`, `#RRGGBBAA`, `var:<name>`, `style:<paint style name>`, `none`, or `{gradient, angle}`), `imageFill {image|base64|imageHash, scaleMode FILL|FIT|CROP|TILE}`, `strokeWidth`, `strokeAlign`, `dashPattern`, `radius`, `opacity`, `clipsContent`, `effects`, `effectStyle`, `children`. Text nodes also take `text`, `size`, `font {family, style}`, `style` (a text style name), `textAlign`, `lineHeight`, `letterSpacing`, and `textCase`; an `INSTANCE` takes `componentId` or `component`, and updates/patches also accept `swapComponentId` / `swapComponent` and `componentProperties`. `SVG` nodes take `svg` markup (explicit width, height, viewBox), `asComponent`, `vectorFill` / `vectorStroke`, and `svgColorBind` (`{"#RRGGBB": "var:<name>"}`). `imageFill.image` may be a workspace-relative path, an http(s) URL, or a data URI; the relay resolves it to base64 PNG/JPEG/GIF bytes (≤5MB) before the plugin calls `figma.createImage`, while local paths are restricted to the workspace, OS temp dir, and the bridge image cache. Layout applies before box, so a numeric size pins an auto-layout node and `FILL` stretches it inside an auto-layout parent. `dryRun: true` resolves explicit fonts, styles, variables, and local component references and returns planned paths with `validation: "references-only"` without creating nodes. It rejects invalid references and supported structural errors, but does not invoke style setters or guarantee that Figma accepts every property or layout during a write.

In strict preflight mode (default), `relay.mjs` runs the workspace `scripts/figma-preflight.py --strict` before every create/update/patch and attaches `.cache/ds-snapshot.json` when present, so literal colors, hand-drawn pseudo controls, unknown components/variables, off-scale type/spacing/radius, missing auto layout, annotation copy, and unbound SVG colors are rejected before any Figma request. Set `FIGMA_BRIDGE_PREFLIGHT_MODE=lenient` or `off` only for tests or an explicit escape hatch, and `FIGMA_BRIDGE_DS_SNAPSHOT` to override the snapshot path. The relay also reads `rules.json project.workingFile` (default `Tomato design system`) and verifies `file.bind.fileName` before every write, page create, variable upsert, or snapshot refresh; a mismatch fails with `PREFLIGHT: PROJECT_FILE_MISMATCH`. `FIGMA_BRIDGE_PROJECT_FILE` overrides the expected file (an empty value disables the guard for tests).

A design run reads `figma_design_system` first, so fills name real variables, styles reuse the file's paint and effect styles, and `INSTANCE` nodes place the file's components and icons instead of redrawn glyphs. After writing a screen, `figma_export` returns the rendered PNG for review and `figma_nodes_read` confirms sizes, children, and text.

`file.bind` reports the document seen by the connected plugin, not a cloud URL binding. `fileKeySource: "unavailable"` accompanies `fileKey: null` when the API does not expose the key; `diagnostics` explains that local operations still use page/node ids. Figma restricts [`fileKey`](https://raw.githubusercontent.com/figma/plugin-typings/master/plugin-api.d.ts) to authorized private plugins and Figma-owned resources. Saving a document to the cloud does not grant this development plugin that permission. Supply the file URL separately to other tools that require a cloud file key.

`capabilities.dynamicPageApi: true` confirms that the running main script uses the [dynamic-page style APIs](https://developers.figma.com/docs/plugins/updates/page/7/) and loads pages before component traversal. If the marker is absent, rerun the plugin in Figma to load the script from disk; the plugin version remains `0.4.0`.

## Limits

- **Design mode writes; Dev Mode only reads.** The manifest declares both editors so the plugin can be imported and run either way, but Figma makes Dev Mode read-only. In Dev Mode, `file.bind` reports `capabilities.writable: false` and every write op fails with `CAPABILITY_MISSING`; switch the file to Design mode to write.
- **No new file.** A plugin cannot create a Figma file, and the REST API has no create-file endpoint. Locally, `page.create` in the open file is the ceiling; a genuinely new document needs a human duplicate of a template or the cloud MCP.
- **Rollback cannot remove a page.** A failure after `page.create` leaves the empty page behind and reports it in `warnings`.
- **One file at a time.** The bound plugin sees only the document it was launched in; switching files needs a fresh `file.bind` from the plugin in that file.
- **Local components only.** `INSTANCE` and `figma_design_system` load each page before synchronous component traversal without switching the selected page. Names must match exactly and uniquely; component sets require a variant id. A key must identify a component already in this file; external published libraries are not imported.
- **Fonts must exist.** Text creation fails with `FONT_UNAVAILABLE` when a style or font is not licensed to the account; the plugin retries one failed load before reporting it.
- **Plan gating.** Variables are absent on plans without them; `variable.upsert` and the variables section of `figma_design_system` then report `CAPABILITY_MISSING`.
- **A stalled node lookup is answered, not forwarded.** Figma leaves an unresolved `getNodeByIdAsync` pending for ten seconds and then reports it as an internet-connection error. The plugin answers after `LOOKUP_TIMEOUT_MS` (2 s) per attempt, retries once, and holds the whole op to a 20 s lookup budget; an id it cannot resolve is reported in `missing` with a `NODE_UNRESOLVED` reason in `warnings`, and the other ids in that call still apply. Instance child ids (`I<instance>;<source>`) are the usual stale case, so take them from a fresh `figma_nodes_read`.
- **Page loads keep Figma's deadline.** The bridge bounds `getNodeByIdAsync` lookups; `page.loadAsync()` still waits on Figma, so a stalled page load can still surface Figma's own ten-second connection wording.
- **A reset cancels in-flight ops.** When the plugin does not acknowledge a cancel, the relay drops the connection; the plugin removes the cancelled op's nodes when its UI reconnects. If Figma never reopens the plugin UI, a build that was already running can finish on the canvas.

## Verify without Figma

```sh
node --test plugins/figma-bridge/tests/plugin-main.mjs
node plugins/figma-bridge/tests/smoke.mjs
```

The main-thread regressions execute `figma-plugin/main.js` through UI request/reply messages against a simulated Figma host that rejects synchronous style setters and requires page loading. They directly assert model-visible binding diagnostics and plans, applied styles, component enumeration and instance creation, rejection diagnostics, rollback, and the stale-id and stalled-lookup paths. They do not validate rendering or contact a live Figma document.

The smoke spawns the relay on an ephemeral port, connects a fake plugin, and drives the MCP tools over stdio: bad-token and second-plugin refusal, tool listing, `file.bind`, `page.create`, `node.create` replay, sibling arrays, multi-node `node.update`, the design-system, read, and export pass-throughs, a timeout whose cancel is acknowledged, a late success replayed by its idempotency key, a cancel that is not acknowledged, and a plugin socket released by the heartbeat. `tests/live-check.mjs` runs the same tools against the open Figma file; `FIGMA_LIVE_WRITE=1` writes, reads back, exports, and removes one probe frame.
