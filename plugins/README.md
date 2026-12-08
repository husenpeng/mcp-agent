# plugins/

English | [中文](README.zh.md)

Standalone plugin sources. One directory is the workspace package the shipped bundles mount; the others are third-party plugins an owner installs into a profile.

| Directory | Content |
|---|---|
| [`ds-bot/`](ds-bot/FORK.md) | DS Bot 0.2.3 adapted for Tomato (Apache-2.0, community plugin) |
| [`tomato-campaign/`](tomato-campaign/README.md) | Tomato Campaign adaptation copy |
| [`tomato-market/`](tomato-market/README.md) | The plugin markets' Host half: reads the open Tomato plugin catalog and the curated marketing catalog, and hands every install to the Plugins page's own dialog (MIT). Its tabs are `@tomato/client-ui-tomato-market` |
| [`figma-bridge/`](figma-bridge/README.md) | Local write channel for Figma: an MCP relay plus a Figma development plugin that drives the `figma.*` API. It cannot create files |
| [`e2e-eval-bundle/`](e2e-eval-bundle/README.md) | Private E2E evaluation bundle shipped as an optional plugin: three deterministic tools that judge one run against fixed gates, write the report with its raw evidence, and roll the baseline forward |

Installation is described in each directory. `tomato-market` is a workspace package checked by the repository's tests, type checks, and bilingual pairing; `tomato-work-bridge` and `e2e-eval-bundle` are workspace members that also stay outside the TypeScript package tier; the other copies are installed only when wanted.
