# tomato-rea-browser-policy

English | [中文](README.zh.md)

Reverse-analysis browser policy for the TOMATO REA robot. Limits the `rea-chrome` chrome-devtools-mcp surface to the hostname the user asked to analyze and to the read/interaction operations a webpage teardown needs.

## What it does

- Mounts `rea-chrome`, an attach-mode `chrome-devtools-mcp` server that connects to the user's logged-in Chrome at `http://127.0.0.1:9222` (`--remote-debugging-port=9222`).
- Registers `rea_bind_target`: the session binds once to the hostname of the URL the user named; the binding lasts until the agent is disposed.
- Filters every `mcp__rea-chrome__*` call through `tools/pre-execute`: navigation stays on the bound host, `evaluate_script` rejects write-shaped scripts, and names outside the analysis set deny unconditionally — there is no approval path.

## Model Experience

Adds one tool (`rea_bind_target`) and one prompt section. All browser tools become callable only after a successful bind; every denial returns a reason the model can act on.
