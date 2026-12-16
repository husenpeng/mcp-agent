# Agent Note: Real-time streaming Computer Use mode (CUA Live)

Status: proposed

English | [中文](2026-12-16-cua-live-realtime-mode.zh.md)

## Problem

Tomato Harness's existing [native CUA stack](../../implemented/architecture/2026-09-17-experimental-cua-object-api.md) operates as a turn-based loop: the model requests an accessibility tree or single-window PNG screenshot, waits for a complete LLM turn, dispatches one or a few actions, and repeats. That model excels at precise background accessibility control, but it cannot match interactive desktop collaboration where a person speaks or types across applications while watching the agent act in near real time.

Three structural limits keep the current stack turn-based: `@tomato/llm` only models request-response streams without full-duplex audio/video sessions; `cua-macos` captures one window per call behind a single capture slot and enforces per-application consent dialogs that interrupt cross-application tasks; and no native overlay, physical-pointer preemption, or action-level dual-model safeguard exists for rapid foreground execution.

## Proposal

Add an optional **CUA Live** real-time streaming mode alongside the existing turn-based `cua` / `cua_run_code` tools, exposed through `@tomato/cua-bundle` without modifying or degrading turn-based CUA. The architecture splits into three experimental package responsibilities and reuses the single signed macOS Swift helper.

### Package topology

1. **`@tomato/realtime-llm`** (Service Seam) + providers **`@tomato/realtime-llm-gemini`** and **`@tomato/realtime-llm-openai`**: own full-duplex WebSocket multimodal sessions (`connect`, `sendAudio`, `sendFrame`, `sendText`, `interrupt`, tool-call events, and reconnection handoff) independently of `@tomato/llm`'s request-response stream contract.
2. **`@tomato/cua-live`** (orchestrator): owns live session lifecycle, event-driven frame pushing, primary-to-fallback model switching, two-stage real-time safeguards, `plugin:cua-live/run` session logging, and summary injection back into the host Session.
3. **Extended `@tomato/experimental-cua-macos` + `@tomato/cua` + `@tomato/cua-bundle` + `apps/desktop`**: reuse the existing signed `TOMATO Computer Use.app` helper (adding `SCStream` hot-frame ring buffer, `AVAudioEngine` with VoiceProcessingIO AEC, click-through `NSWindow` overlay, `CGEventTap` preemption, and configurable-speed foreground HID), extend the Computer Use detail page with model configuration and privacy controls, and wire Desktop global shortcuts and tray entry points.

### Model configuration and dual-trigger fallback

The Computer Use detail page in `@tomato/cua` gains a **CUA Live Models** section backed by volatile profile settings and dynamic `provider` + `model` selectors (matching the route-selector pattern in `@tomato/experimental-muse-insights`):

- **Primary visual-control model (`primary`)**: selects a credential-ready route registered on `ctx.realtimeLlm` (Gemini Multimodal Live API or OpenAI Realtime API).
- **Secondary fallback models (`fallback`)**: an ordered list of backup routes that accepts either another `ctx.realtimeLlm` route or a fast vision HTTP model registered on `ctx.llm` (such as `gpt-6.1-terra`, `gemini-4-neon`, or `DeepSeek-V4.1-Flash`).
- **Secondary risk-review model (`reviewer`)**: an optional fast lightweight model on `ctx.llm` for semantic safety checks so review traffic does not contend with the primary live socket; omitted falls back to the first eligible backup or session model.
- **Floating control bar badge**: displays the active route, indicates degraded fallback state, and allows quick switching during a live session.

Fallback uses a **dual-trigger policy**:

1. **Availability failover (session-level)**: when `primary` fails to connect, hits rate limits, drops past retry bounds, or lacks credentials, `@tomato/cua-live` advances through `fallback` with per-route failure cooldowns. A realtime backup resumes full-duplex mode seamlessly; a vision HTTP backup transparently shifts into an event-driven frame-plus-text/transcribed-voice fast loop and surfaces a degraded badge on the floating bar.
2. **Capability assist (single-step precision grounding)**: when `primary` produces two consecutive actions with no observable screen change or missed targets, `@tomato/cua-live` invokes the strongest vision model in `fallback` on the latest hot frame to return precise target coordinates, then hands control back to `primary`.

### Capture, consent, audio, and multi-display scope

- **Session-level full-screen consent + privacy blocklist**: starting a CUA Live session requests one explicit session-level grant to view and control the active display, leaving existing turn-based per-app grants untouched. `SCStream` excludes windows belonging to a configurable privacy blocklist (password managers, Keychain, and user-selected apps) via `SCContentFilter(display:excludingWindows:)`.
- **Hot-frame buffer with event-driven push**: `SCStream` continuously refreshes an in-memory latest frame in the Swift helper so frame reads stay single-digit milliseconds without cold-starting `SCShareableContent`, while `@tomato/cua-live` pushes frames upstream only on events (speech start/end, action settled, focused window or display change, or explicit model refresh) to avoid paying token costs for static screens. Session duration and token ceilings trigger graceful summary handoff and transparent WebSocket reconnection before provider connection limits expire.
- **Native audio with hardware AEC**: the Swift helper owns microphone capture and assistant audio playback through `AVAudioEngine` with VoiceProcessingIO echo cancellation so voice barge-in works even when the Tomato main window is minimized. The Computer Use permission page adds a `Microphone` status and request row beside Accessibility and Screen Recording.
- **macOS first, cross-platform protocol**: initial native implementation targets macOS (`liveSession: true` capability advertisement); Windows keeps turn-based CUA and hides live entry points until its provider implements the capability. On multi-display setups, a live session locks to the display containing the cursor at launch and exposes a one-click switch-display control on the floating bar.

### Execution, preemption, overlay, and two-stage safeguards

- **Action layer**: foreground visual-coordinate HID actions (`move`, `click`, `double_click`, `drag`, `scroll`, `press_key`, `type_text`) with user-adjustable cursor speed form the hot path, paired with low-latency native helpers (`paste` for CJK and long text, `focus_app`, and single-point `inspect_element_at(x, y)` without full accessibility tree traversal).
- **Native preemption and overlay**: a `CGEventTap` in the Swift helper tags synthetic events with `eventSourceUserData` so any physical mouse movement immediately yields control to the human and double-pressing `Esc` terminates the live run. A non-activating click-through `NSWindow` renders screen annotations (`overlay_annotate`: circles, boxes, arrows, labels) and a compact interactive floating control bar (status/waveform, quick text input for voice/text switching, cursor-speed slider, model badge, switch-display, mute, stop).
- **Two-stage real-time safeguards**: Stage 1 runs locally at zero network latency using deterministic rules, sensitive shortcut detection (such as `Cmd+Return` in mail/chat or `Cmd+Backspace`), model-declared `irreversible: true` flags, and single-point AX inspection of the target control (`Send`, `Delete`, `Pay`, `Confirm`, `Merge`). Safe actions execute immediately while an asynchronous background monitor watches the action transcript for goal drift. When Stage 1 flags a risky action, execution pauses synchronously and asks `reviewer` with the current frame and original user intent; if `reviewer` still flags risk, the overlay displays an inline confirmation bar (voice "continue" or `Return` approves; mouse movement or `Esc` cancels).

### Session persistence and privacy boundary

A live run lives inside the active host Session without replacing the standard turn loop. Raw screen frames and microphone PCM audio stay strictly in memory and are never written to disk (except an optional single-frame evidence capture when Stage 2 safeguards block an action). Structured run metadata — user voice/text transcripts, executed action traces with target summaries, safeguard verdicts, and the closing summary — persists as `plugin:cua-live/run` (`ignorable: true`), and one concise summary message is appended to the host Session so subsequent turns and memory systems retain continuity.

### Phased delivery plan

- **M1 (macOS Swift helper foundation)**: `SCStream` hot-frame cache with privacy blocklist, `AVAudioEngine` + AEC, click-through `NSWindow` overlay + compact floating bar, `CGEventTap` physical preemption + double-`Esc`, configurable-speed foreground HID, and `inspect_element_at`.
- **M2 (Realtime model seam)**: `@tomato/realtime-llm` service definition plus Gemini Live and OpenAI Realtime providers with reconnect and failover tests.
- **M3 (Orchestrator, fallback, and safeguards)**: `@tomato/cua-live` event-driven frame scheduler, dual-trigger `primary` -> `fallback` switching, Stage 1 + Stage 2 safeguard pipeline, and `plugin:cua-live/run` persistence.
- **M4 (Settings UI, Desktop entry points, and verification)**: Computer Use detail page model/privacy/microphone UI, Desktop global hotkey and menu-bar launch, chat composer Live trigger, and dev Desktop verification.

## Alternatives considered

**Keep everything inside the turn-based `@tomato/cua` loop with faster screenshots.** Reusing single-shot turns avoids a new WebSocket seam, but it cannot deliver native voice barge-in, sub-second continuous feedback, or interrupt-mid-sentence collaboration. Keeping turn-based CUA intact while adding an opt-in live stack preserves precision background automation without capping interactive speed.

**Stream constant-FPS video frames unconditionally.** Fixed-rate streaming simplifies scheduling, but static screens burn multimodal token budgets rapidly and hit provider WebSocket duration limits early. Event-driven frame push backed by a hot `SCStream` ring buffer preserves instant visual freshness at a fraction of the token cost.

**Render the overlay in Electron instead of the Swift helper.** An Electron transparent window would reuse React components, but it fails in `tomato web`, introduces macOS fullscreen Space and focus-stealing issues, and separates hit-testing from the `CGEventTap` preemption loop. Hosting both in the Swift helper keeps preemption, annotation, and audio unified across Web and Desktop hosts.

**Enforce existing per-application consent dialogs inside Live mode.** Prompting on every app switch breaks real-time cross-app tasks. Separating session-level full-display consent with a privacy blocklist protects password managers and private windows while keeping turn-based per-app grants unchanged.

**Synchronously run the secondary reviewer model on every click.** Blocking every pointer event on a second LLM round trip adds 300–1500 ms per click and destroys real-time responsiveness. A zero-latency local Stage 1 filter plus synchronous Stage 2 review only on flagged boundaries and asynchronous drift checks balances speed and safety.

**Ship a separate second Swift helper bundle.** Separating binaries would isolate live code, but macOS 27.3 tightens third-party control permissions and forces users through multiple system dialogs. Extending the single signed helper keeps permission setup unified.

## Acceptance criteria

- Enabling CUA Live in `@tomato/cua-bundle` on macOS exposes global shortcut, menu-bar, and composer entry points while leaving existing `cua` / `cua_run_code` tests and behavior unchanged; non-macOS hosts hide live entry points cleanly.
- The Computer Use detail page persists and hot-applies `primary`, `fallback`, and `reviewer` routes, privacy blocklist entries, and displays `Microphone` alongside `Accessibility` and `Screen Recording`.
- During an active live run, windows on the privacy blocklist are absent from captured frames, physical mouse movement yields control immediately with zero false triggers from synthetic events, and double-`Esc` terminates the session cleanly.
- Simulated `primary` connection failure or rate limit automatically fails over to `fallback` (both realtime and vision-HTTP targets) with a visible floating-bar status badge; two consecutive no-op actions invoke single-step `fallback` coordinate grounding.
- Stage 1 rules and single-point AX flag irreversible actions (`Send`/`Delete`/`Pay`), synchronously invoke `reviewer`, and pause with an overlay confirmation bar before dispatch when risk is confirmed; ordinary safe clicks incur no reviewer round-trip latency.
- Completed live runs persist `plugin:cua-live/run` (`ignorable: true`) and inject a summary into the host Session without writing raw video frames or audio buffers to disk.

## Risks

**Upstream realtime API limits and cost.** Gemini Live and OpenAI Realtime enforce session duration limits and charge higher multimodal rates than text APIs; event-driven frame push, explicit session budgets, and automatic reconnect handoff mitigate but do not eliminate upstream throttling or API schema drift.

**macOS 27.3+ permission friction.** Stricter macOS privacy prompts around Accessibility, Screen Recording, and Microphone can still interrupt first-time setup; keeping one signed helper and unified guidance minimizes repeated prompts.

**Residual false negatives in Stage 1 screening.** Local rules and single-point AX cannot recognize every destructive action inside custom-drawn canvas UIs where accessibility labels are missing; asynchronous trajectory monitoring and instant physical-mouse preemption serve as defense in depth.

**Native helper complexity.** Adding `SCStream`, `AVAudioEngine`, `NSWindow` overlay, and `CGEventTap` increases surface area inside `TOMATO Computer Use.app`; strict module isolation and clean teardown when a live session ends are required so live failures never destabilize turn-based CUA connections.
