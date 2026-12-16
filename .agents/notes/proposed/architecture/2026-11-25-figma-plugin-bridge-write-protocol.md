# Agent Note: Figma plugin-bridge write protocol

Status: proposed

English | [中文](2026-11-25-figma-plugin-bridge-write-protocol.zh.md)

## Problem

The design bot reads Figma through the local Dev Mode MCP server at `127.0.0.1:3845`: design context, variables, and screenshots. That server exposes no write tools — no `use_figma`, no `create_new_file` — so writing to a canvas needs a second channel that drives the `figma.*` plugin API inside an open file.

The plugin sandbox splits the problem in two. The main sandbox holds the `figma` global and has no network; the UI iframe has network access and reaches the main sandbox only through `postMessage`. A relay process is therefore the only place where an agent-facing interface and the plugin can meet.

One capability is out of reach on this path. A plugin cannot create a Figma file: `figma.createPage()` adds a page to the open file, and the documented REST file endpoints read files, nodes, images, and metadata — the writes there are comments and variables. A local protocol that advertises `create_new_file` cannot implement it.

Without one agreed envelope, every canvas operation becomes a one-off script, and the read vocabulary (MCP tools) and the write vocabulary drift apart.

## Proposal

Add a local relay with two faces: MCP tools toward the agent, and one WebSocket toward the Figma plugin. The relay owns the protocol; the plugin owns `figma.*` execution. The port is configuration with a default of `3846`, clear of the Dev Mode server on `3845`.

### Topology

```text
agent / model
  │ MCP stdio: figma_file_bind, figma_design_system, figma_page_create, figma_node_create, …
  ▼
relay process — WS server on localhost:3846
  │ envelope v1
  ▼
plugin UI iframe ──postMessage──▶ plugin main ──▶ figma.*
```

Every MCP tool maps to one `op`. The MCP layer does no translation beyond argument validation and capability filtering; the meaning of an op is defined here, once.

### Envelope

```json
// request
{ "v": 1, "id": "01J9Z8Q3K7", "op": "node.create", "args": {}, "dryRun": false }

// control, relay → plugin, when an op outlives its deadline
{ "v": 1, "id": "01J9Z8Q3K7", "op": "cancel", "args": { "id": "01J9Z8Q3K7" } }

// reply
{ "v": 1, "id": "01J9Z8Q3K7", "ok": true, "result": {}, "warnings": [] }
{ "v": 1, "id": "01J9Z8Q3K7", "ok": false,
  "error": { "code": "FONT_UNAVAILABLE", "message": "Inter/Medium is not available",
             "retryable": false, "detail": { "path": "/children/0" } } }
```

`id` is minted by the relay, so a retry that arrives after a timeout is distinguishable from a fresh request. `v` is the protocol version; the relay refuses a plugin that reports a different version at handshake.

The WebSocket opens with one handshake before any op:

```json
{ "v": 1, "id": "01J9Z8Q3K7", "op": "hello",
  "args": { "token": "<run token>", "protocol": 1, "pluginVersion": "0.2.0" } }
```

Any other message before a successful `hello` closes the connection with status 4401.

### Operations

| op | purpose | arguments | result |
|---|---|---|---|
| `file.bind` | Bind the open file and report what the plugin can do | — | `fileKey`, `fileName`, `currentPageId`, `pages[]`, `capabilities` |
| `design.system` | List what the spec vocabulary references by name | `include?`, `query?` | variable collections with variables and per-mode values, text, paint, and effect styles, components and component sets; each list capped at 400 entries |
| `page.create` | Add a page to the open file | `name`, `index?` | `pageId` |
| `node.create` | Create one declarative tree, or sibling trees, under a parent | `parentId`, `spec` (tree or array) | `rootId`, `rootIds[]`, `created[{path,nodeId}]` |
| `node.update` | Patch properties on one node or apply one patch to many | `nodeIds[]`, `props` | `updated[]` |
| `node.delete` | Remove nodes by id | `nodeIds[]` | `deleted`, `missing` |
| `node.read` | Summarize existing nodes for audits | `nodeIds[]`, `depth?` | `roots[]` with id, name, type, box, text, fill, layout, and children |
| `node.export` | Render nodes to PNG | `nodeIds[]`, `scale?` | `exports[]` plus one base64 image per node, returned to the agent as MCP image content |
| `variable.upsert` | Bulk-create or update collections, modes, variables, and per-mode values | `collections`, `variables`, `values` | `tmpIdToId` |

`file.bind` has no `file.create` counterpart. Locally, "new file" is `page.create` in the open document; producing a genuinely new document is a human duplicate of a template or the cloud MCP, and both stay outside this protocol.

`variable.upsert` deliberately mirrors the REST `POST /v1/files/:key/variables` body — `variableCollections`, `variableModes`, `variables`, `variableModeValues` — so the same mental model carries to a future cloud implementation.

### Instruction bodies

`node.create` takes a tree, not a sequence of node calls. Paths in the result let the agent address what it created without pre-assigning ids:

```json
{ "op": "node.create",
  "args": {
    "parentId": "0:1",
    "spec": {
      "type": "FRAME", "name": "Home / Hero",
      "box": { "x": 0, "y": 0, "w": 1440, "h": 900 },
      "layout": { "mode": "VERTICAL", "gap": 32, "padding": [64, 80],
                  "align": ["CENTER", "MIN"] },
      "fill": "#0E0E10", "radius": 0,
      "children": [
        { "type": "INSTANCE", "name": "Logo", "component": "Tomato logo", "box": { "w": 28, "h": 28 } },
        { "type": "TEXT", "name": "Eyebrow", "text": "TOMATO AI DESIGN",
          "style": "Heading/XL", "box": { "w": "FILL" } },
        { "type": "FRAME", "name": "Card", "box": { "w": "FILL", "h": 240 },
          "radius": 16, "fill": "var:Semantic/surface/card",
          "effects": [{ "type": "DROP_SHADOW", "color": "#00000026", "offset": { "x": 0, "y": 8 }, "radius": 24 }] }
      ]
    }
  } }
```

```json
{ "ok": true,
  "result": { "rootId": "12:3", "rootIds": ["12:3"],
               "created": [ { "path": "/", "nodeId": "12:3" },
                            { "path": "/children/0", "nodeId": "12:4" } ] } }
```

The spec vocabulary is closed and shared with `node.update`:

| key | values |
|---|---|
| `type` | `FRAME`, `TEXT`, `RECTANGLE`, `ELLIPSE`, `COMPONENT`, `INSTANCE`, `LINE`; an `INSTANCE` also takes `componentId` (node id or component key) or `component` (exact name) |
| `box` | `x`, `y`, `w`, `h` in px; `w`/`h` also accept `"FILL"` or `"HUG"`, mapped to `layoutSizing*`; a text node maps them to its auto-resize mode |
| `layout` | `mode`, `gap`, `padding` (`number`, `[h,v]`, `[t,r,b,l]`, or `{top,right,bottom,left}`), `align` (one word for both axes, `[primary,counter]`, or `{primary,counter}`), `wrap`; applied before `box` so a numeric size pins an auto-layout node |
| `fill`, `stroke` | `#RRGGBB`, `#RRGGBBAA`, `var:<name>`, `style:<paint style name>`, `none`, `{gradient: [{at, color}], angle}`, or an array of those |
| `strokeWidth`, `strokeAlign`, `radius`, `opacity`, `clipsContent` | `radius` is a number or `[tl,tr,br,bl]` |
| `effects`, `effectStyle` | shadow and blur effect specs, or the name of an effect style in the file |
| `text`, `style`, `font`, `size` | `text` sets `characters`; `style` names a text style in the file; `font {family, style}` and `size` override it; `textAlign`, `lineHeight`, `letterSpacing`, and `textCase` complete the text properties |
| `children` | nested specs, same vocabulary |

`variable.upsert` uses temporary ids that the result maps to real Figma ids:

```json
{ "op": "variable.upsert",
  "args": {
    "collections": [ { "tmpId": "c1", "name": "Semantic", "modes": ["Light", "Dark"] } ],
    "variables": [
      { "tmpId": "v1", "collection": "c1", "name": "color/bg/default", "type": "COLOR" },
      { "tmpId": "v2", "collection": "c1", "name": "space/4", "type": "FLOAT" } ],
    "values": [
      { "variable": "v1", "mode": "Light", "value": "#FFFFFF" },
      { "variable": "v1", "mode": "Dark", "value": "#0E0E10" },
      { "variable": "v2", "mode": "Light", "value": 16 } ]
  } }
```

```json
{ "ok": true,
  "result": { "tmpIdToId": { "c1": "VariableCollectionId:1:2", "v1": "VariableId:1:3" },
              "created": 2, "updated": 0 } }
```

### Semantics

- **Idempotency.** The relay caches `idempotencyKey → result` for ten minutes. A replay returns the cached result and creates nothing. A result that reaches the relay after the caller already received `TIMEOUT` is cached the same way, so the retry reads what the plugin wrote instead of writing it twice.
- **Cancellation.** An op that outlives its deadline (`FIGMA_BRIDGE_OP_TIMEOUT_MS`, default 60000) fails with `TIMEOUT` at once, and the relay sends `cancel` for its id. The plugin stops the build at the next node, removes every node that op created, and answers `CANCELLED`. The queue does not advance until that answer arrives; a plugin that stays silent past the cancel grace (`FIGMA_BRIDGE_CANCEL_GRACE_MS`, default 5000) loses its connection.
- **Atomicity.** One op is one unit. The plugin records every node it created in order and removes them in reverse on failure or cancel. Pages are the exception: the plugin API offers no page deletion, so a failed `page.create`-and-populate leaves an empty page and reports it in `warnings`.
- **Serialization.** The plugin main sandbox is single-threaded and runs one op at a time in arrival order. The relay queues every op behind the previous one and advances only when the plugin has answered, so a slow op never overlaps with its successor. A `batch`-style op is not part of v1 because a declarative tree already covers the common multi-node case.
- **Lookup answers beat Figma's timeout.** Figma leaves an unresolved `getNodeByIdAsync` pending for ten seconds and then rejects it as an internet-connection error; the plugin sandbox has no network of its own, so that text never describes the fault. The plugin answers each lookup after `LOOKUP_TIMEOUT_MS` (2000), retries it once, and holds one op to `LOOKUP_OP_BUDGET_MS` (20000) of lookup time. A batch lists the ids it could not resolve in `missing` with the reason in `warnings` and still applies the rest, and a call that resolves none of its ids fails with `NODE_UNRESOLVED`.
- **Plugin slot.** One plugin connection is bound at a time; a second live plugin is refused with status 4409. The relay pings the bound socket every `FIGMA_BRIDGE_HEARTBEAT_MS` (default 10000) and releases a socket silent for three intervals, so a plugin that went away without a close frame is reported before the next op is sent, and its slot is free for the plugin that reconnects. Every new UI connection tells the plugin main thread to cancel the ops the previous connection sent.
- **Capability gating.** `file.bind` reports `capabilities` from the live editor: whether variables exist on this plan, the editor type, whether the editor is writable (Dev Mode is read-only), and the page limit. The relay rejects write ops from a read-only editor with `CAPABILITY_MISSING`. Nothing is silently skipped.
- **Geometry, color, and text.** Geometry is px numbers. Colors are hex strings or `var:` references, converted to Figma's 0–1 RGBA inside the plugin; `style:` references bind a paint style by name. Text is created only after `figma.loadFontAsync` succeeds; an unavailable style or font fails the op with `FONT_UNAVAILABLE` and the path that requested it, after one retry of a failed load.
- **Dry run.** `dryRun: true` resolves the spec — parent existence, style, font, variable, and component references, and the shape of layout and effect blocks — and returns the planned paths without creating a node.

Error codes are a closed set: `UNAUTHENTICATED`, `NOT_BOUND`, `NODE_NOT_FOUND`, `NODE_UNRESOLVED`, `CAPABILITY_MISSING`, `FONT_UNAVAILABLE`, `VARIABLE_CONFLICT`, `PLAN_LIMIT`, `TIMEOUT`, `CANCELLED`, `PLUGIN_DISCONNECTED`.

### Security

The WebSocket listener binds the IPv4 and IPv6 loopback addresses and nothing else; the plugin manifest allowlists `ws://localhost:3846` because Figma rejects IP literals in `allowedDomains`. Any page in a browser can open a socket to a localhost port, so the run token is the write gate: the relay generates it at first start, keeps it in its data directory, and closes a connection that does not present it within two seconds. Tokens are compared in constant time. One plugin connection is active at a time; a second `hello` is closed with status 4409 unless the bound socket has been silent for two heartbeat intervals, in which case that slot is released first.

### Prior art

`plugins/tomato-work-bridge/` already ships a Cordis plugin with a relay-style transport, an auth module, and descriptor declarations. The Figma relay should reuse that structure rather than introduce a second plugin layout.

## Alternatives considered

**Use the cloud Figma MCP for writes.** The hosted MCP has `use_figma` and `create_new_file`, but it is a different server with different authentication, different file scoping, and no view of the open Dev Mode session. Keeping it as the documented fallback for file creation preserves the local path as the default for canvas edits.

**Let the plugin UI talk to the agent directly.** The UI iframe cannot speak MCP, and embedding an HTTP client and protocol version in shipped plugin code forces every protocol change through plugin reinstallation.

**Write through the REST API.** REST has no create-file endpoint, variables writes are Enterprise-only, and it cannot see Dev Mode selection or live editor state. It also duplicates authentication the desktop session already holds.

**One op per node, imperatively.** Per-node calls are chatty, cannot be atomic, and multiply the retry surface. A declarative tree keeps one op per design intent.

**One `apply` op for everything.** A single op loses error attribution and idempotency granularity, and makes partial success unauditable.

**HTTP polling instead of WebSocket.** Polling adds latency and ordering work for a channel that is request/reply already.

**A longer deadline instead of cancellation.** A relay that only waits longer still has to give up on a slow document, and the plugin then finishes the build with nobody waiting for the reply; the next retry writes the tree a second time. Cancelling with rollback keeps the canvas and the caller's view of it the same.

## Acceptance criteria

1. With the plugin open, `file.bind` returns `fileKey`, `currentPageId`, and `capabilities`; with no plugin connected, it returns `PLUGIN_DISCONNECTED` at once instead of hanging.
2. `node.create` with two nested children returns a `nodeId` for every path, and `node.read` shows the requested name, size, layout, and fill on each node.
3. Replaying the same `idempotencyKey` creates no new nodes and returns the first result byte-for-byte.
4. An op that fails or is cancelled after creating nodes leaves no created nodes behind; a failed `page.create` reports the leftover page in `warnings`.
5. `variable.upsert` creates the collection, modes, and per-mode values; a second identical run reports `created: 0` and `updated` equal to the number of changed entities.
6. A connection without a valid token is closed before any op executes, and a second live plugin is closed with 4409.
7. On a file whose plan lacks variables, `variable.upsert` fails with `CAPABILITY_MISSING`.
8. An op past its deadline returns `TIMEOUT`, the plugin receives `cancel` and removes what that op created, and the next op is not sent before the plugin answers; a success that arrives late is replayed by its idempotency key on retry.
9. A bound plugin socket silent for three heartbeat intervals is released, and the next `hello` binds.
10. `node.export` returns one PNG image block per frame, and `design.system` lists the variable, style, and component names that `var:`, `style:`, and `INSTANCE` references accept.

## Risks

**File creation stays manual.** The bot cannot open a blank document on its own. The workflow needs a template file the human duplicates, or a switch to the cloud MCP; both are outside this protocol.

**Plan and editor gating.** Variables require a paid plan and the plugin API mirrors plan limits such as the Starter page cap. Capability gating keeps these failures loud, but the bot's usable vocabulary varies by file.

**Localhost exposure.** The token gate stops writes, but any local process can probe the port and observe that a relay is running.

**No page deletion.** A failed multi-step page workflow can leave empty pages that the user must delete by hand.

**Font and style availability.** Text creation depends on fonts licensed to the account; a missing font blocks the whole op rather than degrading to a default.

**Local components only.** `INSTANCE` and `design.system` see the open file; a published library component needs its node key, and a name lookup across libraries is not part of this protocol.

**Cancel depends on the plugin UI.** After a reset, the plugin main thread learns about the cancelled ops only when the UI reconnects. If Figma never reopens the UI, a build that was already running can finish on the canvas.

**Throughput.** Serialized ops cap batch speed, and a slow op blocks its successors for at most its deadline plus the cancel grace. Large canvas generations must arrive as few large trees, not many small ops.
