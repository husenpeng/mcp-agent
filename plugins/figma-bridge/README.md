# Figma bridge (figma-bridge)

English | [中文](README.zh.md)

Local write channel for Figma. The Dev Mode MCP server on `127.0.0.1:3845` reads design context, variables, and screenshots but exposes no write tools; this bridge drives the `figma.*` plugin API in the open file instead. The wire protocol, semantics, and rejected alternatives live in [the Agent Note](../../.agents/notes/proposed/architecture/2026-11-25-figma-plugin-bridge-write-protocol.md).

## Topology

```text
agent — MCP stdio → relay (ws://localhost:3846) → plugin UI iframe → plugin main → figma.*
```

The relay owns the envelope, the run token, idempotency, and one serialized queue. The plugin owns every `figma.*` call; it never talks to the agent directly.

## Run the relay

```sh
node plugins/figma-bridge/relay.mjs
```

The relay prints the run token (also stored at `~/.tomato/storages/figma-bridge/token`) and listens on both loopback addresses as `ws://localhost:3846`. `FIGMA_BRIDGE_PORT` and `FIGMA_BRIDGE_TOKEN_FILE` override the port and token location.

## Install the Figma side

1. Figma menu → Plugins → Development → Import plugin from manifest…
2. Select `figma-plugin/manifest.json`.
3. Run the plugin in the file you want to edit.
4. Paste the run token and press Connect. The manifest carries a development plugin id so `figma.clientStorage` can remember the token; later runs connect without asking again. Without that id Figma refuses client storage and the token must be pasted each run.

The plugin UI holds one WebSocket to the relay. One plugin connection is bound at a time; a second hello is refused until the first closes.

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

Restart the app after editing the patch. The plugin UI retries the relay every three seconds, so it reconnects once the manager spawns the server.

## Tools

| Tool | Op | Result |
|---|---|---|
| `figma_file_bind` | `file.bind` | `fileKey`, `currentPageId`, `pages`, `capabilities` |
| `figma_page_create` | `page.create` | `pageId` |
| `figma_node_create` | `node.create` | `rootId`, `created[{path,nodeId}]` |
| `figma_node_update` | `node.update` | `nodeId` |
| `figma_node_delete` | `node.delete` | `deleted`, `missing` |
| `figma_variable_upsert` | `variable.upsert` | `tmpIdToId`, `created`, `updated` |

`figma_node_create` takes one declarative tree. Spec keys: `type`, `name`, `box`, `layout`, `fill`, `stroke`, `strokeWidth`, `radius`, `text`, `style`, `font`, `children`. Sizes accept numbers or `FILL`/`HUG`; fills accept `#RRGGBB`, `#RRGGBBAA`, or `var:<collection>/<name>`. `dryRun: true` resolves fonts, styles, and variables without creating nodes.

## Limits

- **Design mode writes; Dev Mode only reads.** The manifest declares both editors so the plugin can be imported and run either way, but Figma makes Dev Mode read-only. In Dev Mode, `file.bind` reports `capabilities.writable: false` and every write op fails with `CAPABILITY_MISSING`; switch the file to Design mode to write.
- **No new file.** A plugin cannot create a Figma file, and the REST API has no create-file endpoint. Locally, `page.create` in the open file is the ceiling; a genuinely new document needs a human duplicate of a template or the cloud MCP.
- **Rollback cannot remove a page.** A failure after `page.create` leaves the empty page behind and reports it in `warnings`.
- **One file at a time.** The bound plugin sees only the document it was launched in; switching files needs a fresh `file.bind` from the plugin in that file.
- **Fonts must exist.** Text creation fails with `FONT_UNAVAILABLE` when a style or font is not licensed to the account.
- **Plan gating.** Variables are absent on plans without them; `variable.upsert` then fails with `CAPABILITY_MISSING`.

## Verify without Figma

```sh
node plugins/figma-bridge/tests/smoke.mjs
```

The smoke spawns the relay on an ephemeral port, connects a fake plugin, and drives the MCP tools over stdio: bad-token rejection, tool listing, `file.bind`, `page.create`, `node.create` replay, and `variable.upsert` temp-id mapping.