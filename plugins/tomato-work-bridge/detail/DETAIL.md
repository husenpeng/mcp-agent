# Work Autoswap

Dispatch tasks to local CLI and HTTP works, presented as a team ticket board. GUI works provide an official-app connection handoff and, once confirmed, execute by driving the official app through computer-use. Settings also offers the WeChat iLink quick-reply channel.

## Overview

- **Work roster**: Claude Code, Codex, Qwen Code, Gemini CLI, OpenAI-compatible API, Doubao Work, Tongyi, custom web work. Each shows its transport and readiness.
- **GUI connection**: open the detected official desktop app, record or revoke the user's explicit login confirmation, and keep that confirmation separate from execution readiness.
- **Ticket flow**: one ticket = one dispatch. Live progress, automatic routing, one-hop fallback on failure, usage accounting.
- **Workspace awareness**: each work owns a workspace; a folder picker switches it; changed files open in an editor and save back.
- **Session permissions**: read-only / workspace-write / auto / full-access, mapped to each work's native flags.
- **WeChat iLink** (Settings): bind your personal WeChat by QR code; the answer model replies to incoming messages instantly, with configurable endpoint / model / API key.

## Design

Warm red gradient on white, following the Tomato hero page. Tomato red marks only the current work and the primary action.

## Adding a work

Add one descriptor (data). No engine or UI change.