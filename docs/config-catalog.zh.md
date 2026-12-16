<!-- 由 scripts/gen-config-catalog.ts 生成——请勿手工编辑。
     运行 `pnpm run gen-config-catalog` 重新生成。 -->

# 插件配置目录

[English](config-catalog.md) | 中文

每个 `config:` 块均可由 `cordis.yml` 条目设置：针对每个可加载的 harness 包，原样列出其 `apply` 函数或服务构造函数接收的配置声明（包括 JSDoc），并附上所有引用类型——包内类型直接粘贴，其他类型则提供链接。粘贴的内容是插件声明的完整配置类型——运行时 schema 有意排除的字段是仅供运行时使用的 seam（其自身的 JSDoc 会如此说明），不能通过 `cordis.yml` 设置。这是以**部署**为轴的参考文档——插件作者所依据的连接方式请参阅各[子系统页面](subsystems/core.zh.md)中的生成 `cordis-surface` 区域，面向模型的工具 schema 请参阅[工具目录](tool-catalog.zh.md)，而 [subsystems/](subsystems/core.zh.md) 则记录了这些声明所引用的类型。

本文件的两种语言版本都由源代码（`scripts/gen-config-catalog.ts`）生成，并通过 `pnpm run verify-config-catalog`（`doc-sync` 的一部分）验证新鲜度——请勿手工编辑。声明块使用 `ts config-catalog` 围栏（doc-typecheck 会跳过它，因为单独引用导入项的声明无法独立编译）。生成器还会将运行时 schemastery schema 与粘贴的声明进行交叉核对——每个经 schema 验证的键（包括嵌套键）都必须能在声明的配置类型中找到——因此，粘贴内容无法隐藏加载器接受的字段。

每个包的条目用三个标识符标注：`inject` 列出插件注入的服务键，其 `cordis.yml` 树还必须加载这些服务的提供者；`refs` 列出声明引用、但未粘贴在此处的类型；`source` 链接到声明配置的源文件。范围限定为 harness 层级（`packages/`）；配置树还可能加载的 vendored cordis 插件（控制台日志记录器等）固定为上游源代码（参见 [vendoring policy](../vendor/README.md)），未收录于此目录。

<!-- BEGIN GENERATED config-catalog:@tomato/account-gateway -->
<a id="tomatoaccount-gateway"></a>

## `@tomato/account-gateway`

- `inject`: `tomatoAccount`
- `source`: [`packages/tomato/account-gateway/src/index.ts:20`](../packages/tomato/account-gateway/src/index.ts)

```ts config-catalog
/** Provider configuration. */
export interface Config {
  /** Usage page opened from the account surface. */
  usageUrl?: string
  /** Top-up page opened from the account surface. */
  topUpUrl?: string
}
```
<!-- END GENERATED config-catalog:@tomato/account-gateway -->

<!-- BEGIN GENERATED config-catalog:@tomato/acp -->
<a id="tomatoacp"></a>

## `@tomato/acp`

- `inject`: `agents` · `llm` · `sessionPersistence` · `sessions`
- `refs`: `Stream` (`@agentclientprotocol/sdk`)
- `source`: [`packages/acp/acp/src/index.ts:74`](../packages/acp/acp/src/index.ts)

```ts config-catalog
/** Plugin config: the provider/model selection used for each ACP-created agent. */
export interface AcpConfig {
  /** Provider route for created agents. */
  provider?: string
  /** Model name for created agents. */
  model?: string
  /** Maximum summaries returned by one session/list page. */
  sessionListPageSize?: number
  /** Runtime-only transport override; production uses stdio. */
  stream?: Stream
}
```
<!-- END GENERATED config-catalog:@tomato/acp -->

<!-- BEGIN GENERATED config-catalog:@tomato/action-cards -->
<a id="tomatoaction-cards"></a>

## `@tomato/action-cards`

- `inject`: `tools` · `agents` · `sessionProjections` · `remoteAccess`
- `refs`: `z` (`zod`)
- `source`: [`packages/experimental/action-cards/src/index.ts:23`](../packages/experimental/action-cards/src/index.ts)

```ts config-catalog
/** Validated card limits after schema defaults. */
export type Config = z.infer<typeof Config>
```
<!-- END GENERATED config-catalog:@tomato/action-cards -->

<!-- BEGIN GENERATED config-catalog:@tomato/agent-default-model -->
<a id="tomatoagent-default-model"></a>

## `@tomato/agent-default-model`

- `refs`: `Volatile` (`@tomato/cordis`)
- `source`: [`packages/core/agent-default-model/src/index.ts:24`](../packages/core/agent-default-model/src/index.ts)

```ts config-catalog
/** Default model selection supplied by plugin configuration. */
export interface Config {
  /** Registered provider route. */
  provider: Volatile<string>
  /** Provider-owned model id. */
  model: Volatile<string>
  /** Adapter-owned reasoning effort; omission follows the provider default. */
  reasoningEffort: Volatile<string | undefined>
}
```
<!-- END GENERATED config-catalog:@tomato/agent-default-model -->

<!-- BEGIN GENERATED config-catalog:@tomato/agent-instructions -->
<a id="tomatoagent-instructions"></a>

## `@tomato/agent-instructions`

- `inject`: `agents` · `workingDirectory`
- `source`: [`packages/context/agent-instructions/src/config.ts:18`](../packages/context/agent-instructions/src/config.ts)

```ts config-catalog
/** User-facing workspace instruction loader configuration. */
export interface Config {
  /** Directory entries that identify the project root while walking upward from the current working directory. */
  projectRootMarkers?: string[]
  /**
   * UTF-8 byte cap on the instruction content of each chain (user-global,
   * project) within one rendered baseline or dynamic batch. The reminder frame,
   * per-file headings, the intro, and the budget notice are scaffolding and are
   * added on top, so a message can exceed this cap by that overhead; non-positive
   * or non-finite disables loading.
   */
  maxBytes: number
  /** Maximum UTF-8 bytes read from one instruction file; larger files are ignored. */
  maxSourceBytes?: number
  /**
   * Ordered same-directory project candidates; every existing file loads, with
   * per-directory trimmed-content duplicates collapsed to the earliest candidate.
   */
  instructionFileCandidates?: string[]
  /**
   * Ordered same-directory local-overlay candidates loaded after the base files
   * under the same per-directory trimmed-content dedup; empty disables the overlay.
   */
  localInstructionFileCandidates?: string[]
}
```
<!-- END GENERATED config-catalog:@tomato/agent-instructions -->

<!-- BEGIN GENERATED config-catalog:@tomato/agent-loop -->
<a id="tomatoagent-loop"></a>

## `@tomato/agent-loop`

- `inject`: `agents` · `sessions` · `llm` · `tools` · `systemPrompt` · `sessionProjections`
- `refs`: [`AgentOptions`](subsystems/core.zh.md) · [`SessionId`](subsystems/core.zh.md) · `Volatile` (`@tomato/cosmokit`)
- `source`: [`packages/core/agent-loop/src/index.ts:252`](../packages/core/agent-loop/src/index.ts)

```ts config-catalog
/** Agent-loop plugin configuration. */
export interface Config {
  /**
   * Maximum parallel-safe calls in flight per agent step. `1` is serial;
   * omission defaults to {@link DEFAULT_MAX_PARALLEL_TOOL_CALLS}.
   */
  maxParallelToolCalls: Volatile<number>
  /** Agents created or resumed at plugin startup; a resumed agent records its configured route as the Session's model selection. */
  agents: (AgentOptions & {
    /** Stable config label used in logs and as the fresh combined-id prefix. */
    id: string
    /** Optional stable identity; remounts resume its materialized history, while first use creates it fresh. */
    sessionId?: SessionId
    /** Optional workspace for a fresh session. */
    cwd?: string
    /** Persisted session to resume instead of creating a fresh session. */
    resumeSessionId?: SessionId
  })[]
}
```
<!-- END GENERATED config-catalog:@tomato/agent-loop -->

<!-- BEGIN GENERATED config-catalog:@tomato/agent-preset -->
<a id="tomatoagent-preset"></a>

## `@tomato/agent-preset`

- `inject`: `agentPresets`
- `refs`: [`PresetDefinition`](../packages/preset/agent-preset-registry/src/index.ts)
- `source`: [`packages/preset/agent-preset/src/index.ts:9`](../packages/preset/agent-preset/src/index.ts)

```ts config-catalog
/** Definition submitted to the preset registry. */
export type Config = PresetDefinition
```
<!-- END GENERATED config-catalog:@tomato/agent-preset -->

<!-- BEGIN GENERATED config-catalog:@tomato/agent-preset-registry -->
<a id="tomatoagent-preset-registry"></a>

## `@tomato/agent-preset-registry`

- `inject`: `loader` · `sessionProjections` · `agents`
- `refs`: `Volatile` (`@tomato/cordis`)
- `source`: [`packages/preset/agent-preset-registry/src/preset.ts:13`](../packages/preset/agent-preset-registry/src/preset.ts)

```ts config-catalog
/** Registry selection policy. */
export interface Config {
  /** Deployment default when the caller omits a preset. */
  default: string
  /** User-selected default; edited through Settings. */
  selectedDefault: Volatile<string | undefined>
}
```
<!-- END GENERATED config-catalog:@tomato/agent-preset-registry -->

<!-- BEGIN GENERATED config-catalog:@tomato/agent-team -->
<a id="tomatoagent-team"></a>

## `@tomato/agent-team`

- `inject`: `agents` · `sessions` · `sessionPersistence` · `sessionProjections` · `subagents`
- `source`: [`packages/team/agent-team/src/types.ts:136`](../packages/team/agent-team/src/types.ts)

```ts config-catalog
/** Team-service defaults and deployment limits. */
export interface Config {
  /** Enable new roots without a saved selection before their first step; defaults to false. Resumes retain saved mode. */
  readonly defaultEnabled?: boolean
  /** Maximum non-deleted tasks retained by one Team. */
  readonly maxTasks?: number
}
```
<!-- END GENERATED config-catalog:@tomato/agent-team -->

<!-- BEGIN GENERATED config-catalog:@tomato/agent-tool-presentation -->
<a id="tomatoagent-tool-presentation"></a>

## `@tomato/agent-tool-presentation`

- `inject`: `tools`
- `source`: [`packages/core/agent-tool-presentation/src/index.ts:25`](../packages/core/agent-tool-presentation/src/index.ts)

```ts config-catalog
/**
 * Plugin config.
 * @deprecated Select the native or PTC executor plugin directly instead of configuring a mode.
 */
export interface Config {
  /**
   * The form this agent's model sees. `native` sends every visible schema,
   * `ptc` sends only `run_code` plus a generated SDK.
   * Required rather than defaulted: the deployment default is what a preset
   * without this row already gets, so an omitted value would mean the row was
   * composed for nothing.
   */
  mode: 'native' | 'ptc'
}
```
<!-- END GENERATED config-catalog:@tomato/agent-tool-presentation -->

<!-- BEGIN GENERATED config-catalog:@tomato/api-gateway -->
<a id="tomatoapi-gateway"></a>

## `@tomato/api-gateway`

- `inject`: `typert` · `remoteAccess`
- `source`: [`packages/api/gateway/src/index.ts:158`](../packages/api/gateway/src/index.ts)

```ts config-catalog
/** Gateway transport configuration. */
export interface Config {
  /** WebSocket Ping interval from 1 through 2,147,483,647 milliseconds. @default 2000 */
  readonly websocketHeartbeatIntervalMs?: number
  /** Buffered uplink frame bytes one logical stream may hold before it fails with `gateway/uplink-overflow`. @default 262144 */
  readonly streamInboxBytes?: number
  /** Per-message compression for the Remote stream WebSocket; `'none'` disables the extension. @default 'deflate' */
  readonly websocketCompression?: 'none' | 'deflate'
}
```
<!-- END GENERATED config-catalog:@tomato/api-gateway -->

<!-- BEGIN GENERATED config-catalog:@tomato/api-job-controller -->
<a id="tomatoapi-job-controller"></a>

## `@tomato/api-job-controller`

- `inject`: `jobs` · `typert`
- `source`: [`packages/api/job-controller/src/index.ts:35`](../packages/api/job-controller/src/index.ts)

```ts config-catalog
/** Job Controller deployment policy. */
export interface Config {
  /** Coalescing window after a registry commit before the next rows or output read, in milliseconds (default 100). */
  readonly observeFlushMs?: number
  /** Soft byte budget per observation output frame (default 65536); one larger chunk ships whole. */
  readonly observeMaxFrameBytes?: number
}
```
<!-- END GENERATED config-catalog:@tomato/api-job-controller -->

<!-- BEGIN GENERATED config-catalog:@tomato/api-session-controller -->
<a id="tomatoapi-session-controller"></a>

## `@tomato/api-session-controller`

- `inject`: `agentDefaultModel` · `agents` · `attachments` · `fileUploads` · `fs` · `llm` · `remoteAccess` · `sessions` · `sessionProjections` · `sessionQuery` · `typert` · `typertGateway` · `workspaceRegistry`
- `source`: [`packages/api/session-controller/src/index.ts:110`](../packages/api/session-controller/src/index.ts)

```ts config-catalog
/** Session Controller deployment policy. */
export interface Config {
  /** Override platform desktop-opener detection. */
  readonly nativeOpen?: boolean
  /** Positive integral milliseconds of list work before yielding between complete rows. */
  readonly listWorkSliceMs?: number
}
```
<!-- END GENERATED config-catalog:@tomato/api-session-controller -->

<!-- BEGIN GENERATED config-catalog:@tomato/api-settings-controller -->
<a id="tomatoapi-settings-controller"></a>

## `@tomato/api-settings-controller`

- `source`: [`packages/api/settings-controller/src/index.ts:35`](../packages/api/settings-controller/src/index.ts)

```ts config-catalog
/** Host integrations replaceable by direct unit tests. */
export interface SettingsControllerInternals {
  /** Host text-editor integration used to open the settings document. */
  readonly openTextFile?: (path: string, signal: AbortSignal) => Promise<void>
}
```
<!-- END GENERATED config-catalog:@tomato/api-settings-controller -->

<!-- BEGIN GENERATED config-catalog:@tomato/api-system-monitor-controller -->
<a id="tomatoapi-system-monitor-controller"></a>

## `@tomato/api-system-monitor-controller`

- `inject`: `typert`
- `source`: [`packages/api/system-monitor-controller/src/index.ts:45`](../packages/api/system-monitor-controller/src/index.ts)

```ts config-catalog
/** Deployment policy for sampling cost. */
export interface Config {
  /** Sampling interval in milliseconds (default 1000; clamped to 250–10,000). */
  readonly intervalMs?: number
  /** Process rows per frame, highest CPU first (default 6; 0–50). */
  readonly processLimit?: number
  /** Deadline for one platform probe in milliseconds (default 2000). */
  readonly commandTimeoutMs?: number
}
```
<!-- END GENERATED config-catalog:@tomato/api-system-monitor-controller -->

<!-- BEGIN GENERATED config-catalog:@tomato/api-terminal-controller -->
<a id="tomatoapi-terminal-controller"></a>

## `@tomato/api-terminal-controller`

- `inject`: `subprocess` · `sandboxPolicy` · `workingDirectory` · `typert`
- `source`: [`packages/api/terminal-controller/src/index.ts:32`](../packages/api/terminal-controller/src/index.ts)

```ts config-catalog
/** Deployment limits and an optional shell profile. */
export interface Config {
  /** Explicit shell profile; omission uses the execution environment's default shell. */
  readonly shell?: {
    /** Executable path or PATH name, verified by the subprocess provider. */
    path: string
    /** User-visible profile name. */
    name: string
    /** Arguments passed to the interactive shell. */
    args: string[]
  } | undefined
  /** Executable names or paths checked for the new-terminal shell selector. */
  readonly shellCandidates: string[]
  /** Maximum retained terminals and pending allocations per Session. */
  readonly maxTerminals: number
  /**
   * Maximum running Agent-controlled terminals and pending Agent allocations per Session; `maxTerminals` still bounds
   * every terminal, including exited ones and failed allocations awaiting cleanup.
   */
  readonly maxAgentTerminals: number
  /** Maximum terminal width in columns. */
  readonly maxCols: number
  /** Maximum terminal height in rows. */
  readonly maxRows: number
  /** Screen history rows retained for reconnecting clients. */
  readonly scrollback: number
  /** Maximum queued UTF-8 frame bytes per output follower and in the Client input buffer. */
  readonly maxBufferedBytes: number
  /** Maximum raw UTF-8 bytes per input command and across unacknowledged Client input. */
  readonly maxInputBytes: number
  /** Provider process-termination grace period in milliseconds. */
  readonly disposeGraceMs: number
  /** Continuous confirmed idle time without window holds before reclamation; zero disables reclamation. */
  readonly unattendedTimeoutMs: number
  /** Interval between unattended shell and process observations. */
  readonly activityPollIntervalMs: number
  /** Delay before retrying failed owned terminal cleanup. */
  readonly cleanupRetryMs: number
}
```
<!-- END GENERATED config-catalog:@tomato/api-terminal-controller -->

<!-- BEGIN GENERATED config-catalog:@tomato/api-workspace-controller -->
<a id="tomatoapi-workspace-controller"></a>

## `@tomato/api-workspace-controller`

- `inject`: `remoteAccess` · `typert` · `workspaceRegistry`
- `source`: [`packages/api/workspace-controller/src/index.ts:37`](../packages/api/workspace-controller/src/index.ts)

```ts config-catalog
/** First-use directory policy for the Host account. */
export interface Config {
  /** Override the system Documents directory with a fully qualified path. */
  documentsDirectory?: string
  /** Maximum duration of the operating system's Documents lookup. */
  documentsLookupTimeoutMs?: number
}
```
<!-- END GENERATED config-catalog:@tomato/api-workspace-controller -->

<!-- BEGIN GENERATED config-catalog:@tomato/api-workspace-files -->
<a id="tomatoapi-workspace-files"></a>

## `@tomato/api-workspace-files`

- `inject`: `fs` · `sandboxPolicy` · `sessions` · `typert`
- `source`: [`packages/api/workspace-files/src/index.ts:74`](../packages/api/workspace-files/src/index.ts)

```ts config-catalog
/** Deployment caps on one page, one listing, or one search. */
export interface Config {
  /**
   * Inclusive byte cap on one page's text and on one byte window.
   *
   * A page above this fails; it is not shortened, because a silently cut page
   * reads as the whole page. A byte window asking for more is refused the same
   * way. The file itself has no size cap: a caller pages through it.
   */
  readonly maxBytes: number
  /** Inclusive byte cap on a complete-file read; larger files are refused, never truncated. */
  readonly maxFileBytes: number
  /** Default and largest page size in lines; a request asking for more is refused. */
  readonly maxLines: number
  /** Cap on returned directory entries; the rest is dropped and reported cut. */
  readonly maxEntries: number
  /** Budgets on one search's matches, listed files, deadline and ripgrep process. */
  readonly search: SearchLimits
}

/** Deployment budgets on one search's results, listed files and process. */
export interface SearchLimits {
  /** Cap on returned matches; additional matches report truncation after the bounded scan. */
  readonly maxResults: number
  /** Cap on files considered from rg output; an extra file terminates rg and reports the search incomplete. */
  readonly maxEntries: number
  /** Search process termination grace in milliseconds. */
  readonly graceMs: number
  /** Search deadline in milliseconds; expiry rejects rather than returning partial results. */
  readonly timeoutMs: number
  /** Byte cap on retained search-process stderr diagnostics. */
  readonly stderrMaxBytes: number
}
```
<!-- END GENERATED config-catalog:@tomato/api-workspace-files -->

<!-- BEGIN GENERATED config-catalog:@tomato/attachment-local -->
<a id="tomatoattachment-local"></a>

## `@tomato/attachment-local`

- `source`: [`packages/attachment/attachment-local/src/index.ts:65`](../packages/attachment/attachment-local/src/index.ts)

```ts config-catalog
/** Local attachment backend configuration. */
export interface Config {
  /** Explicit harness home; omitted follows `TOMATO_HOME`, then `~/.tomato`. */
  tomatoHome?: string
  /** Maximum encoded bytes accepted for one submitted image. Default: 50 MiB. */
  maxImageBytes?: number
  /** Maximum image count accepted in one submitted message. Default: 20. */
  maxImagesPerMessage?: number
  /** Maximum aggregate encoded image bytes accepted in one submitted message. Default: 200 MiB. */
  maxMessageImageBytes?: number
  /** Maximum intrinsic width multiplied by height accepted for one submitted image. Default: 64,000,000. */
  maxImagePixels?: number
  /** Maximum intrinsic width and maximum intrinsic height accepted for one submitted image. Default: 65,535px. */
  maxImageDimension?: number
  /** Total-pixel budget of the stored provider-independent normalized image. */
  normalizedImageMaxPixels?: number
  /** Long-edge pixel cap of the stored provider-independent normalized image, applied after the total-pixel budget. */
  normalizedImageMaxDimension?: number
  /**
   * Encoded-byte target of the stored provider-independent normalized image;
   * the smallest quality-ladder output is kept when no quality fits.
   */
  normalizedImageMaxBytes?: number
  /** Maximum simultaneous normalization or request-image transformations in this service instance. */
  imageCompressionConcurrency?: number
}
```
<!-- END GENERATED config-catalog:@tomato/attachment-local -->

<!-- BEGIN GENERATED config-catalog:@tomato/bash-local -->
<a id="tomatobash-local"></a>

## `@tomato/bash-local`

- `inject`: `subprocess`
- `refs`: `Volatile` (`@tomato/cordis`)
- `source`: [`packages/shell/bash-local/src/index.ts:41`](../packages/shell/bash-local/src/index.ts)

```ts config-catalog
/** Validated plugin configuration with live command budgets. */
export interface Config {
  /** Default working directory for commands (default: process.cwd()). */
  cwd: Volatile<string | undefined>
  /** Default foreground timeout in milliseconds. */
  timeoutMs: Volatile<number>
  /** Upper bound for per-call timeout overrides. */
  maxTimeoutMs: Volatile<number>
  /** Per-stream in-memory output cap; overflow spills to a temp file. */
  maxOutputBytes: Volatile<number>
  /** Per-stream spill-file cap; larger streams retain only their in-memory tail. */
  maxSpillBytes: Volatile<number>
  /** Grace period for kill escalation and inherited pipes; at most `MAX_TIMER_DELAY_MS`. */
  graceMs: Volatile<number>
}
```
<!-- END GENERATED config-catalog:@tomato/bash-local -->

<!-- BEGIN GENERATED config-catalog:@tomato/bash-sandbox -->
<a id="tomatobash-sandbox"></a>

## `@tomato/bash-sandbox`

- `inject`: `subprocess` · `sandbox` · `sandboxPolicy`
- `refs`: [`LocalConfig`](#tomatobash-local)
- `source`: [`packages/shell/bash-sandbox/src/index.ts:36`](../packages/shell/bash-sandbox/src/index.ts)

```ts config-catalog
/**
 * Plugin config: the local executor's knobs, verbatim. The sandbox policy —
 * the default mode and fallback `workspace-write` root — is NOT here: it lives
 * on `ctx.sandboxPolicy` (`@tomato/sandbox-policy`), which resolves
 * each calling session's mode and cwd for every enforcing capability. The runner
 * choice is likewise the `ctx.sandbox` provider's config, not this executor's.
 */
export type Config = LocalConfig
```
<!-- END GENERATED config-catalog:@tomato/bash-sandbox -->

<!-- BEGIN GENERATED config-catalog:@tomato/client-connection -->
<a id="tomatoclient-connection"></a>

## `@tomato/client-connection`

- `inject`: `credentials`
- `source`: [`packages/client/connection/src/index.ts:96`](../packages/client/connection/src/index.ts)

```ts config-catalog
/** Browser authentication, request limits, and connection recovery configuration. */
export interface ConnectionConfig {
  /** Browser recovery timing, injected into each served page. */
  recovery?: ConnectionRecoveryConfig
  /**
   * Authorities this deployment serves beyond loopback: exact `host:port`, or
   * port-less `host` matching any port. The fence accepts loopback and the
   * listener's own bind IP independently; other remote authorities require
   * an entry here. A non-canonical or non-bare authority fails plugin load.
   */
  trustedHosts?: string[]
  /** Absolute browser and API cookie lifetime in days. Default: 30. */
  cookieMaxAgeDays?: number
  /** Maximum buffered JSON body for every `/api` request. Default: 300 MiB. */
  maxRequestBodyBytes?: number
}

/** Timing for generation readiness and automatic reconnection. */
export interface ConnectionRecoveryConfig {
  /** First-retry delay cap in ms; actual delay is 50–100% of the cap. Default: 500. */
  backoffBaseMs?: number
  /** Finite growth factor of at least 1 per failed attempt; 1 keeps a fixed cap. Default: 2. */
  backoffFactor?: number
  /** Maximum retry delay cap in ms; retries continue at this cap. Default: 10000. */
  backoffMaxMs?: number
  /**
   * Delay before reporting a slow handshake, without cancelling it. Default: 3000.
   * Omitted when readiness, failure, cancellation, or the hard deadline occurs first.
   */
  generationReadyWarnMs?: number
  /** Deadline in ms for readiness, including physical connection setup. Default: 15000. */
  generationReadyTimeoutMs?: number
}
```
<!-- END GENERATED config-catalog:@tomato/client-connection -->

<!-- BEGIN GENERATED config-catalog:@tomato/client-hmr -->
<a id="tomatoclient-hmr"></a>

## `@tomato/client-hmr`

- `inject`: `clientModules` · `webServer`
- `source`: [`packages/client/hmr/src/index.ts:30`](../packages/client/hmr/src/index.ts)

```ts config-catalog
/** Plugin config, validated by the same-named schemastery schema. */
export interface Config {
  /** Bundle stat-poll interval in milliseconds (default 500, the build-side watcher's polling default). */
  pollIntervalMs?: number
}
```
<!-- END GENERATED config-catalog:@tomato/client-hmr -->

<!-- BEGIN GENERATED config-catalog:@tomato/client-product-analytics -->
<a id="tomatoclient-product-analytics"></a>

## `@tomato/client-product-analytics`

- `inject`: `account` · `productTelemetry`
- `refs`: `Volatile` (`@tomato/cordis`)
- `source`: [`packages/client/product-analytics/src/index.ts:15`](../packages/client/product-analytics/src/index.ts)

```ts config-catalog
/** Application-owned collection policy; no user settings surface. */
export interface Config {
  /** Live application collection policy; ordinary Web does not mount this service. */
  enabled: Volatile<boolean>
  /** Running Desktop release, absent when unavailable. */
  appVersion?: string
  /** Maximum execution time per static environment query, in milliseconds. */
  environmentQueryTimeoutMillis: number
  /** Maximum captured bytes per environment query output stream. */
  environmentQueryMaxOutputBytes: number
}
```
<!-- END GENERATED config-catalog:@tomato/client-product-analytics -->

<!-- BEGIN GENERATED config-catalog:@tomato/client-shortcuts -->
<a id="tomatoclient-shortcuts"></a>

## `@tomato/client-shortcuts`

- `source`: [`packages/client/shortcuts/src/config.ts:5`](../packages/client/shortcuts/src/config.ts)

```ts config-catalog
/** Fixed shortcut sequence settings. */
export interface Config {
  /** Maximum interval between independent Escape presses for stopping a reply, in milliseconds. */
  stopSequenceMs: number
}
```
<!-- END GENERATED config-catalog:@tomato/client-shortcuts -->

<!-- BEGIN GENERATED config-catalog:@tomato/client-ui-evolve-issues -->
<a id="tomatoclient-ui-evolve-issues"></a>

## `@tomato/client-ui-evolve-issues`

- `inject`: `typert`
- `source`: [`packages/experimental/client-ui-evolve-issues/src/index.ts:25`](../packages/experimental/client-ui-evolve-issues/src/index.ts)

```ts config-catalog
/** Deployment config for the issue worklist. */
interface Config {
  /**
   * Repository every fix Session opens in. Empty keeps the workspace the
   * failure was observed in, which is right only when that workspace owns the
   * failing code; a desktop app's own defects belong to its source repository.
   */
  fixWorkspace: string
}
```
<!-- END GENERATED config-catalog:@tomato/client-ui-evolve-issues -->

<!-- BEGIN GENERATED config-catalog:@tomato/client-ui-plugin-manager -->
<a id="tomatoclient-ui-plugin-manager"></a>

## `@tomato/client-ui-plugin-manager`

- `source`: [`packages/client/ui-plugin-manager/src/index.ts:15`](../packages/client/ui-plugin-manager/src/index.ts)

```ts config-catalog
/** Registry-probe deadline and process-local cache policy. */
export interface Config {
  /** Whether the dialog can compare the public npm registries. */
  registryProbeEnabled: boolean
  /** Deadline for the parallel HTTPS probes, including response cleanup. */
  registryProbeTimeoutMs: number
  /** Lifetime of a winning registry or unavailable result. */
  registryProbeCacheTtlMs: number
}
```
<!-- END GENERATED config-catalog:@tomato/client-ui-plugin-manager -->

<!-- BEGIN GENERATED config-catalog:@tomato/client-ui-settings-account -->
<a id="tomatoclient-ui-settings-account"></a>

## `@tomato/client-ui-settings-account`

- `refs`: `Volatile` (`@tomato/cordis`)
- `source`: [`packages/client/ui-settings-account/src/index.ts:9`](../packages/client/ui-settings-account/src/index.ts)

```ts config-catalog
/** Public contact options and live device-local onboarding progress. */
export interface Config extends ContactConfig {
  /** Onboarding progress format version. */
  version: Volatile<1>
  /** Last accepted onboarding page. */
  step: Volatile<OnboardingStep>
  /** Selected work scenario. */
  purpose?: Volatile<OnboardingPurpose | null | undefined>
  /** Selected transcript detail. */
  process?: Volatile<OnboardingProcess | null | undefined>
  /** Completion reason, absent until completion. */
  completion?: Volatile<'completed' | 'skipped' | 'api-key' | null | undefined>
  /** Selected usage detail. */
  usage: Volatile<'compact' | 'detailed'>
  /** Selected developer-tool visibility. */
  developerTools: Volatile<boolean>
}

/** Questionnaire destination and bonus notice timings shared by Host and Client. */
export interface ContactConfig {
  /** HTTPS questionnaire URL; override for a test form. */
  contactFormUrl: string
  /** Questionnaire source option; empty until Harness is supported by the form. */
  contactSource: string
  /** First delay before retrying a failed bonus acknowledgement. */
  bonusAckRetryDelayMs: number
  /** Ceiling for the acknowledgement retry backoff. */
  bonusAckRetryMaxDelayMs: number
}

/** Persisted steps; a native top-up page leaves the durable step at credit. */
export type OnboardingStep = 'welcome' | 'credit' | 'purpose' | 'process' | 'done'

/** Work scenarios offered by the desktop introduction. */
export type OnboardingPurpose = 'office' | 'development' | 'both'

/** Work-detail mode applied to Chat when onboarding completes. */
export type OnboardingProcess = 'compact' | 'standard' | 'detailed'
```
<!-- END GENERATED config-catalog:@tomato/client-ui-settings-account -->

<!-- BEGIN GENERATED config-catalog:@tomato/client-ui-settings-models -->
<a id="tomatoclient-ui-settings-models"></a>

## `@tomato/client-ui-settings-models`

- `source`: [`packages/client/ui-settings-models/src/onboarding-config.ts:6`](../packages/client/ui-settings-models/src/onboarding-config.ts)

```ts config-catalog
/** Onboarding options after schema defaults are applied. */
export interface Config {
  /** Offer the browser API-key step when no native shell owns credential onboarding. */
  credentialOnboarding: boolean
}
```
<!-- END GENERATED config-catalog:@tomato/client-ui-settings-models -->

<!-- BEGIN GENERATED config-catalog:@tomato/client-ui-sidebar-documentpreview -->
<a id="tomatoclient-ui-sidebar-documentpreview"></a>

## `@tomato/client-ui-sidebar-documentpreview`

- `source`: [`packages/client/ui-sidebar-documentpreview/src/config.ts:5`](../packages/client/ui-sidebar-documentpreview/src/config.ts)

```ts config-catalog
/** Transient Office conversion reuse within one Client connection. */
export interface Config {
  /** Retained PDF limits; pending conversions share cancellation by reader lifetime. */
  office: {
    /** Maximum retained completed PDFs. */
    maxCachedEntries: number
    /** Maximum retained PDF bytes, counted by each binary buffer's byteLength. */
    maxCachedBytes: number
    /** Maximum unsettled Host conversion RPCs, including cancellation teardown. */
    maxPending: number
    /** Maximum readers including source and renderer metadata lookups. */
    maxReaders: number
  }
  /** Browser spreadsheet parser and dense cell allocation limits. */
  excel: {
    /** Maximum source file bytes. */
    maxBytes: number
    /** Maximum combined rectangular cell area across worksheets. */
    maxCells: number
    /** Maximum parser Worker lifetime in milliseconds. */
    timeoutMs: number
  }
}
```
<!-- END GENERATED config-catalog:@tomato/client-ui-sidebar-documentpreview -->

<!-- BEGIN GENERATED config-catalog:@tomato/client-ui-theme -->
<a id="tomatoclient-ui-theme"></a>

## `@tomato/client-ui-theme`

- `refs`: `Volatile` (`@tomato/cordis`)
- `source`: [`packages/client/ui-theme/src/index.ts:20`](../packages/client/ui-theme/src/index.ts)

```ts config-catalog
/** Runtime preferences projected to the browser. */
export interface Config {
  /** Browser palette preference. */
  preference: Volatile<ThemePreference>
  /** Browser font size in pixels. */
  fontSize: Volatile<number>
  /** Code-block font size in pixels. */
  codeFontSize: Volatile<number>
  /** Sidebar terminal font size in pixels. */
  terminalFontSize: Volatile<number>
  /** Interface and body text font list; `''` keeps the built-in stack. */
  textFontFamily: Volatile<string>
  /** Code font list; `''` keeps the built-in stack. */
  codeFontFamily: Volatile<string>
  /** Sidebar terminal font list; `''` keeps the built-in stack. */
  terminalFontFamily: Volatile<string>
}

/** Theme preference persisted by the product Appearance row. */
export type ThemePreference = typeof THEME_PREFERENCES[number]
```
<!-- END GENERATED config-catalog:@tomato/client-ui-theme -->

<!-- BEGIN GENERATED config-catalog:@tomato/client-ui-trajectory -->
<a id="tomatoclient-ui-trajectory"></a>

## `@tomato/client-ui-trajectory`

- `inject`: `sessions` · `typert`
- `source`: [`packages/client/ui-trajectory/src/index.ts:25`](../packages/client/ui-trajectory/src/index.ts)

```ts config-catalog
/** Count limit for each live Session's transient tool results. */
export interface Config {
  /** Maximum retained results per Session, including values awaiting a result event. */
  maxResultsPerSession: number
}
```
<!-- END GENERATED config-catalog:@tomato/client-ui-trajectory -->

<!-- BEGIN GENERATED config-catalog:@tomato/compaction-basic -->
<a id="tomatocompaction-basic"></a>

## `@tomato/compaction-basic`

- `inject`: `llm` · `tokenMeter` · `sessions`
- `source`: [`packages/compaction/compaction-basic/src/types.ts:46`](../packages/compaction/compaction-basic/src/types.ts)

```ts config-catalog
/** Basic compaction configuration with an optional exact-target policy table. */
export interface BasicCompactionConfig extends CompactionPolicyConfig {
  /** Exact provider/model overrides; duplicate targets fail plugin load. */
  modelPolicies?: ModelCompactPolicyConfig[]
  /** Enable automatic step-boundary pressure and overflow-recovery listeners. Defaults to `true`. */
  auto?: boolean
}

/** Policy fields shared by the default policy and exact model overrides. */
export interface CompactionPolicyConfig {
  /** Window fraction for pressure; capped at context window minus reserved output and `headroomTokens`. Defaults to `0.8`. */
  thresholdRatio?: number
  /** Additional pressure headroom beyond the routed output reservation. Non-negative integer; defaults to `65536`. */
  headroomTokens?: number
  /** Recent context retained as a fraction of context window minus reserved output tokens. Defaults to `0.16`. */
  retainRatio?: number
  /** Absolute recent-context budget; mutually exclusive with `retainRatio`. */
  retainTokens?: number
  /** Summary provider; set together with `summarizationModel`, or inherit the conversation target. */
  summarizationProvider?: string
  /** Summary model; set together with `summarizationProvider`, or inherit the conversation target. */
  summarizationModel?: string
  /** Provider generation cap for summarization. Defaults to the resolved `headroomTokens`; an explicit cap must be positive. */
  maxTokens?: number
  /** Extra attempts after the first compaction when pressure remains above threshold. Defaults to `1`. */
  compactionRetries?: number
  /** Maximum retries after canonical context overflow; `0` disables recovery. Defaults to `1`. */
  maxOverflowRetries?: number
}

/** Exact provider/model override merged over the default compaction policy. */
export interface ModelCompactPolicyConfig extends CompactionPolicyConfig {
  /** Registered provider route to match. */
  provider: string
  /** Exact routed model id to match within `provider`. */
  model: string
}
```
<!-- END GENERATED config-catalog:@tomato/compaction-basic -->

<!-- BEGIN GENERATED config-catalog:@tomato/compaction-tool-result-pruner -->
<a id="tomatocompaction-tool-result-pruner"></a>

## `@tomato/compaction-tool-result-pruner`

- `inject`: `tokenMeter`
- `source`: [`packages/compaction/compaction-tool-result-pruner/src/types.ts:5`](../packages/compaction/compaction-tool-result-pruner/src/types.ts)

```ts config-catalog
/** Character-budget policy for deterministic tool-result pruning. */
export interface ToolResultPruneConfig {
  /** Prune when total text exceeds this many Unicode code points. Defaults to `8192`. */
  thresholdChars?: number
  /** Maximum leading Unicode code points retained. Defaults to `4096`. */
  headChars?: number
  /** Maximum trailing Unicode code points retained. Defaults to `1024`. */
  tailChars?: number
}
```
<!-- END GENERATED config-catalog:@tomato/compaction-tool-result-pruner -->

<!-- BEGIN GENERATED config-catalog:@tomato/cordis-host-runner -->
<a id="tomatocordis-host-runner"></a>

## `@tomato/cordis-host-runner`

- `inject`: `tools`
- `source`: [`packages/extensions/cordis-host-runner/src/index.ts:103`](../packages/extensions/cordis-host-runner/src/index.ts)

```ts config-catalog
/** Runner configuration. */
export interface Config {
  /** Maximum synchronous VM evaluation time in milliseconds. */
  vmTimeoutMs?: number
  /** Maximum wait for a valid Client inspect response in milliseconds. */
  clientInspectTimeoutMs?: number
}
```
<!-- END GENERATED config-catalog:@tomato/cordis-host-runner -->

<!-- BEGIN GENERATED config-catalog:@tomato/credentials-local -->
<a id="tomatocredentials-local"></a>

## `@tomato/credentials-local`

- `source`: [`packages/credentials/credentials-local/src/index.ts:64`](../packages/credentials/credentials-local/src/index.ts)

```ts config-catalog
/** Plugin config: file location and hot-reload behavior. */
export interface Config {
  /** Credentials document path; defaults to `.credentials.yaml` under the harness home. */
  path?: string
  /** Harness home used when `path` is omitted; defaults to `$TOMATO_HOME` or `~/.tomato`. */
  tomatoHome?: string
  /** Watch the document and hot-publish external edits; defaults to true. */
  watch?: boolean
  /** Watcher write-settle window in milliseconds; defaults to 100. */
  debounceMs?: number
}
```
<!-- END GENERATED config-catalog:@tomato/credentials-local -->

<!-- BEGIN GENERATED config-catalog:@tomato/cua-live -->
<a id="tomatocua-live"></a>

## `@tomato/cua-live`

- `refs`: `Volatile` (`@tomato/cordis`)
- `source`: [`packages/experimental/cua-live/src/index.ts:45`](../packages/experimental/cua-live/src/index.ts)

```ts config-catalog
/** Volatile configuration for CUA Live, editable from the Computer Use detail page. */
export interface Config {
  /** Master switch for CUA Live inside `@tomato/cua-bundle`. */
  enabled?: boolean | Volatile<boolean>
  /** Primary visual-control realtime provider id (e.g. `gemini-live` or `openai-realtime`). */
  primaryProvider?: string | Volatile<string | undefined>
  /** Primary visual-control model id. */
  primaryModel?: string | Volatile<string | undefined>
  /** Ordered secondary fallback routes (supports realtime providers and vision HTTP routes on `ctx.llm`). */
  fallbackRoutes?: readonly CuaLiveModelRoute[] | Volatile<readonly CuaLiveModelRoute[]>
  /** Optional secondary reviewer provider id for Stage 2 semantic safety checks. */
  reviewerProvider?: string | Volatile<string | undefined>
  /** Optional secondary reviewer model id for Stage 2 semantic safety checks. */
  reviewerModel?: string | Volatile<string | undefined>
  /** Maximum model turns for one degraded HTTP fallback driver run. */
  fallbackMaxTurns?: number | Volatile<number>
  /** Wall-clock deadline for one degraded HTTP fallback driver run in milliseconds. */
  fallbackMaxDurationMs?: number | Volatile<number>
  /** Per-turn model output budget for the HTTP fallback driver. */
  fallbackMaxOutputTokens?: number | Volatile<number>
  /** Privacy blocklist (bundle IDs or app names) excluded from `SCContentFilter`. */
  privacyBlocklist?: readonly string[] | Volatile<readonly string[]>
  /** Whether to capture and stream microphone audio by default when Live starts. */
  enableAudio?: boolean | Volatile<boolean>
  /** Default foreground cursor speed multiplier (0.2–10.0). */
  cursorSpeed?: number | Volatile<number>
  /** Maximum session duration in milliseconds before graceful close. */
  maxSessionDurationMs?: number | Volatile<number>
  /** Maximum combined token budget for one live run before stopping. */
  maxTotalTokens?: number | Volatile<number>
  /** Consecutive no-op actions (unchanged frame digest) before triggering fallback vision grounding. */
  noopGroundingThreshold?: number | Volatile<number>
  /** Cooldown in milliseconds before retrying a failed route. */
  routeCooldownMs?: number | Volatile<number>
  /** Timeout in milliseconds for Stage 2 reviewer and fallback grounding calls. */
  auxiliaryTimeoutMs?: number | Volatile<number>
}

/** One provider/model pair selected in the Computer Use detail page. */
export interface CuaLiveModelRoute {
  /** Registered provider route id used for model requests. */
  readonly provider: string
  /** Exact model id inside the provider route. */
  readonly model: string
}
```
<!-- END GENERATED config-catalog:@tomato/cua-live -->

<!-- BEGIN GENERATED config-catalog:@tomato/cua-windows -->
<a id="tomatocua-windows"></a>

## `@tomato/cua-windows`

- `inject`: `computerUse` · `tools` · `systemPrompt` · `subprocess` · `agents`
- `refs`: [`CuaConfig`](../packages/experimental/cua/src/index.ts)
- `source`: [`packages/experimental/cua-windows/src/index.ts:32`](../packages/experimental/cua-windows/src/index.ts)

```ts config-catalog
/** Windows native waiting policy, alongside shared CUA resource limits. */
export interface Config extends CuaConfig {
  /** Windows PowerShell executable used to query WSL interoperation and the Windows architecture. */
  windowsPowerShellPath: string
  /** Milliseconds between application-readiness and clipboard-release observations. */
  pollIntervalMs: number
}
```
<!-- END GENERATED config-catalog:@tomato/cua-windows -->

<!-- BEGIN GENERATED config-catalog:@tomato/evolve-curator -->
<a id="tomatoevolve-curator"></a>

## `@tomato/evolve-curator`

- `inject`: `llm` · `sessionQuery` · `storageDomain` · `commands` · `systemPrompt`
- `refs`: `Volatile` (`@tomato/cordis`)
- `source`: [`packages/experimental/evolve-curator/src/index.ts:178`](../packages/experimental/evolve-curator/src/index.ts)

```ts config-catalog
/** The Loader-published form of {@link ConfigInput}, each field optionally a live reference. */
export interface Config {
  /** Whether idle runs may start. */
  enabled?: boolean | Volatile<boolean | undefined>
  /** Quiet time after the last turn ends before a run starts. */
  idleDelayMs?: number | Volatile<number | undefined>
  /** Hours between curation runs. */
  minIntervalHours?: number | Volatile<number | undefined>
  /** Hours between profile consolidations. */
  profileIntervalHours?: number | Volatile<number | undefined>
  /** Explicit route provider. */
  provider?: string | Volatile<string | undefined>
  /** Explicit route model. */
  model?: string | Volatile<string | undefined>
  /** Output-token cap per curation call. */
  maxTokens?: number | Volatile<number | undefined>
  /** Output-token cap per profile call. */
  profileMaxTokens?: number | Volatile<number | undefined>
  /** Deadline per model call. */
  timeoutMs?: number | Volatile<number | undefined>
  /** Most signatures one request carries. */
  maxSignatures?: number | Volatile<number | undefined>
  /** Most operations one reply may carry. */
  maxPlanOps?: number | Volatile<number | undefined>
  /** Most Sessions one profile window reads. */
  profileSessions?: number | Volatile<number | undefined>
  /** Most active and candidate skills the shared user root keeps. */
  maxGeneralSkills?: number | Volatile<number | undefined>
  /** Whether a run writes a new candidate as active without a person's decision. */
  autoAccept?: boolean | Volatile<boolean | undefined>
  /** Most open issues one narrative request carries. */
  maxIssues?: number | Volatile<number | undefined>
  /** Output-token cap per issue-narrative call. */
  issueMaxTokens?: number | Volatile<number | undefined>
  /** Most issue lines injected into the system prompt. */
  issueSummaryLines?: number | Volatile<number | undefined>
  /** Workspace a failure this plugin raises is attributed to. */
  ownerWorkspace?: string | Volatile<string | undefined>
}
```
<!-- END GENERATED config-catalog:@tomato/evolve-curator -->

<!-- BEGIN GENERATED config-catalog:@tomato/evolve-detector -->
<a id="tomatoevolve-detector"></a>

## `@tomato/evolve-detector`

- `inject`: `tools` · `agents` · `storageDomain`
- `source`: [`packages/experimental/evolve-detector/src/index.ts:89`](../packages/experimental/evolve-detector/src/index.ts)

```ts config-catalog
/** Deployment-owned detector bounds. */
export interface Config {
  /** Failures one signature needs inside one Session before it counts as unresolved. Defaults to 2. */
  unresolvedThreshold?: number
  /** Most unresolved signatures one Session keeps; the rest are dropped oldest-first. Defaults to 20. */
  maxUnresolvedPerSession?: number
  /** Most tool calls one turn buffers; a longer turn stops recording further calls. Defaults to 2000. */
  maxCallsPerTurn?: number
  /** Hours a row's occurrence count stays current before the row starts over. Defaults to 336. */
  issueWindowHours?: number
  /** Most issue rows one turn writes; the rest are dropped newest-first. Defaults to 30. */
  maxIssuesPerTurn?: number
}
```
<!-- END GENERATED config-catalog:@tomato/evolve-detector -->

<!-- BEGIN GENERATED config-catalog:@tomato/experimental-api-speech-to-text -->
<a id="tomatoexperimental-api-speech-to-text"></a>

## `@tomato/experimental-api-speech-to-text`

- `inject`: `speechToText` · `typert`
- `source`: [`packages/experimental/api-speech-to-text/src/index.ts:20`](../packages/experimental/api-speech-to-text/src/index.ts)

```ts config-catalog
/** Limits applied before decoding or calling a provider. */
export interface Config {
  /** Maximum decoded WAV bytes per request. */
  maxAudioBytes: number
  /** Maximum PCM recording duration in seconds. */
  maxDurationSeconds: number
}
```
<!-- END GENERATED config-catalog:@tomato/experimental-api-speech-to-text -->

<!-- BEGIN GENERATED config-catalog:@tomato/experimental-browser-use-chrome-devtools-mcp -->
<a id="tomatoexperimental-browser-use-chrome-devtools-mcp"></a>

## `@tomato/experimental-browser-use-chrome-devtools-mcp`

- `inject`: `browserUse` · `agents` · `tools` · `systemPrompt` · `workingDirectory`
- `refs`: `BrowserMcpConfig` (`@tomato/experimental-browser-use-runtime/mcp`)
- `source`: [`packages/experimental/browser-use-chrome-devtools-mcp/src/index.ts:15`](../packages/experimental/browser-use-chrome-devtools-mcp/src/index.ts)

```ts config-catalog
/** Fixed Chromium launch or existing-browser attachment settings. */
export type Config = BrowserMcpConfig
```
<!-- END GENERATED config-catalog:@tomato/experimental-browser-use-chrome-devtools-mcp -->

<!-- BEGIN GENERATED config-catalog:@tomato/experimental-browser-use-playwright-mcp -->
<a id="tomatoexperimental-browser-use-playwright-mcp"></a>

## `@tomato/experimental-browser-use-playwright-mcp`

- `inject`: `browserUse` · `agents` · `tools` · `systemPrompt` · `workingDirectory`
- `refs`: `BrowserMcpConfig` (`@tomato/experimental-browser-use-runtime/mcp`)
- `source`: [`packages/experimental/browser-use-playwright-mcp/src/index.ts:18`](../packages/experimental/browser-use-playwright-mcp/src/index.ts)

```ts config-catalog
/** Fixed Chromium launch or existing-browser attachment settings. */
export type Config = BrowserMcpConfig
```
<!-- END GENERATED config-catalog:@tomato/experimental-browser-use-playwright-mcp -->

<!-- BEGIN GENERATED config-catalog:@tomato/experimental-browser-use-stagehand-native -->
<a id="tomatoexperimental-browser-use-stagehand-native"></a>

## `@tomato/experimental-browser-use-stagehand-native`

- `inject`: `browserUse` · `agents` · `tools` · `systemPrompt`
- `refs`: `ModelConfig` (`@browserbasehq/stagehand`)
- `source`: [`packages/experimental/browser-use-stagehand-native/src/index.ts:28`](../packages/experimental/browser-use-stagehand-native/src/index.ts)

```ts config-catalog
/** Profile-owned browser connection and independent Stagehand model credentials. */
export interface Config {
  /** Native Stagehand model and credentials; independent of the Session model. */
  model: StagehandModelConfig
  /** Launch a fresh browser or attach to the configured existing endpoint. */
  mode: 'launch' | 'attach'
  /** CDP HTTP or WebSocket endpoint, required only for attach mode. */
  cdpEndpoint?: string
  /** Installed Chrome/Chromium executable used in launch mode. */
  executablePath?: string
  /** Hide an owned browser's window. */
  headless?: boolean
  /** Deadline for Chromium startup and Stagehand navigation/action operations. */
  operationTimeoutMs?: number
  /** Grace for native SDK cleanup before its connection Worker is terminated. */
  shutdownGraceMs?: number
}

/** Profile-owned model settings accepted by the pinned Stagehand SDK. */
export interface StagehandModelConfig {
  /** Provider-prefixed model name from Stagehand's supported model catalog. */
  modelName: ModelConfig['modelName']
  /** Explicit API key sent to Stagehand's browser extension. */
  apiKey: string
  /** Additional headers sent with the extension's model requests. */
  headers?: Record<string, string>
}
```
<!-- END GENERATED config-catalog:@tomato/experimental-browser-use-stagehand-native -->

<!-- BEGIN GENERATED config-catalog:@tomato/experimental-claude-code-mods -->
<a id="tomatoexperimental-claude-code-mods"></a>

## `@tomato/experimental-claude-code-mods`

- `inject`: `workingDirectory` · `agents`
- `source`: [`packages/experimental/claude-code-mods/src/index.ts:53`](../packages/experimental/claude-code-mods/src/index.ts)

```ts config-catalog
/** Plugin config: the limits mod hooks run under. */
export interface Config {
  /** A hook's own running-time limit in milliseconds (Claude Code: 10 seconds). */
  hookTimeoutMs?: number
  /** A `.catch` handler's running-time limit in milliseconds (Claude Code: 1 second). */
  catchTimeoutMs?: number
  /** Default `$.process.run` and `$.http.fetch` timeout in milliseconds (Claude Code: 30 seconds). */
  processTimeoutMs?: number
  /** Claude Code tool name → harness tool name entries added to the built-in alias table. */
  toolAliases?: Record<string, string>
  /** Columns the band above the prompt reports to `ui.render` as `bodyColumns` and `viewport.columns`. */
  bandColumns?: number
  /** Rows the band reports as `maxRows`. */
  bandRows?: number
}
```
<!-- END GENERATED config-catalog:@tomato/experimental-claude-code-mods -->

<!-- BEGIN GENERATED config-catalog:@tomato/experimental-client-ui-cot-translation -->
<a id="tomatoexperimental-client-ui-cot-translation"></a>

## `@tomato/experimental-client-ui-cot-translation`

- `inject`: `translator` · `typert` · `sessionController`
- `refs`: [`TranslationProvider`](subsystems/translation.zh.md) · `Volatile` (`@tomato/cordis`)
- `source`: [`packages/experimental/client-ui-cot-translation/src/index.ts:14`](../packages/experimental/client-ui-cot-translation/src/index.ts)

```ts config-catalog
/** Live preferences presented on the bundle's Plugins page. */
export interface Config {
  /** Explicit translation provider, defaulting to Bing. */
  provider: Volatile<CotTranslationPreferences['provider']>
  /** Target language code; auto follows the browser UI locale. */
  targetLanguage: Volatile<string>
}

/** Translation choices; auto targets the active browser UI language. */
export interface CotTranslationPreferences {
  /** Explicit provider selection; requests never fall back to another provider. */
  provider: TranslationProvider
  /** BCP 47 language code, or auto to follow the UI language. */
  targetLanguage: string
}
```
<!-- END GENERATED config-catalog:@tomato/experimental-client-ui-cot-translation -->

<!-- BEGIN GENERATED config-catalog:@tomato/experimental-client-ui-forge -->
<a id="tomatoexperimental-client-ui-forge"></a>

## `@tomato/experimental-client-ui-forge`

- `inject`: `forge` · `forgeSession` · `sessionProjections` · `workingDirectory` · `fs` · `subprocess` · `sandbox` · `sandboxPolicy` · `agents`
- `source`: [`packages/experimental/client-ui-forge/src/types.ts:381`](../packages/experimental/client-ui-forge/src/types.ts)

```ts config-catalog
/** Host settings of the forge panel Remote. */
export interface Config {
  /** Git executable name or absolute path in the Session's execution world. */
  gitCommand?: string
  /** Deadline in milliseconds for one Git command, including confinement. */
  gitTimeoutMs?: number
  /** Termination grace period in milliseconds for each Git process. */
  graceMs?: number
  /** Maximum captured bytes per Git output stream. */
  maxOutputBytes?: number
  /** Deadline in milliseconds for one provider sign-in probe. */
  readinessTimeoutMs?: number
  /** Most local branches listed as worktree bases, and most branches in each group of base branches listed for the `branch` scope. */
  maxBranches?: number
  /**
   * Prefix of the branch and checkout directory created for a Session worktree; the first eight
   * hexadecimal digits of the Session id's UUID, a hyphen, and four random hexadecimal digits follow it.
   */
  worktreePrefix?: string
  /** Largest diff, file read to show unchanged lines, or list of base branch refs, in bytes. */
  maxDiffBytes?: number
  /** Most untracked files a local diff or the local changes card includes. */
  maxUntrackedFiles?: number
  /** Most UTF-8 bytes of change request diffs kept in memory for later reads at the same head commit and base branch. */
  maxCachedDiffBytes?: number
  /** Most commits of the `branch` scope listed; a longer branch lists its newest ones. */
  maxCommits?: number
  /**
   * Globs of files in the `test` layer, which the changes view can hide, beside the built-in rules and checked before
   * them; matched against repository-relative paths with dot files included. A repository's `.gitattributes` overrides both.
   */
  testPaths?: string[]
  /**
   * Globs of files in the `interface` layer beside the built-in rules, matched like `testPaths`; checked after
   * `testPaths` and before the built-in rules.
   */
  interfacePaths?: string[]
  /** Most UTF-8 bytes, as JSON, of change request review threads kept in memory for later reads at the same head commit and update time. */
  maxCachedReviewBytes?: number
  /**
   * Age in milliseconds at which review threads kept in memory are read from the code host again; a GitHub pull
   * request's update time does not change when a thread is resolved.
   */
  reviewRefreshMs?: number
}
```
<!-- END GENERATED config-catalog:@tomato/experimental-client-ui-forge -->

<!-- BEGIN GENERATED config-catalog:@tomato/experimental-computer-use-cua-driver-mcp -->
<a id="tomatoexperimental-computer-use-cua-driver-mcp"></a>

## `@tomato/experimental-computer-use-cua-driver-mcp`

- `inject`: `computerUse` · `tools`
- `refs`: [`McpClient`](../packages/mcp/mcp-client/src/index.ts)
- `source`: [`packages/experimental/computer-use-cua-driver-mcp/src/index.ts:20`](../packages/experimental/computer-use-cua-driver-mcp/src/index.ts)

```ts config-catalog
/** Installed executable and MCP connection overrides. */
export interface Config {
  /** Executable path or PATH command; defaults to `cua-driver`. */
  command: string
  /** Arguments passed without a shell; defaults to `['mcp']`. */
  args: string[]
  /** Per-call timeout in milliseconds; omission uses the MCP client's default. */
  toolCallTimeoutMs?: number
  /** Reconnection overrides; defaults to the MCP client's policy. */
  reconnect: McpClient.ReconnectConfig
}
```
<!-- END GENERATED config-catalog:@tomato/experimental-computer-use-cua-driver-mcp -->

<!-- BEGIN GENERATED config-catalog:@tomato/experimental-cua-macos -->
<a id="tomatoexperimental-cua-macos"></a>

## `@tomato/experimental-cua-macos`

- `inject`: `computerUse` · `tools` · `systemPrompt` · `subprocess` · `agents`
- `refs`: [`CuaConfig`](../packages/experimental/cua/src/index.ts)
- `source`: [`packages/experimental/cua-macos/src/index.ts:34`](../packages/experimental/cua-macos/src/index.ts)

```ts config-catalog
/** Native preparation, source-build signing, operation bounds, and profile-local application grants. */
export interface Config extends CuaConfig {
  /** Interval in milliseconds between permission and position checks while the native guide is open. */
  permissionPollIntervalMs: number
  /**
   * Source-build signing: `ad-hoc` (default) binds grants to the code hash;
   * an object selects an existing certificate in an explicitly configured keychain.
   * Installed packages and `helperPath` keep their own signature.
   */
  sourceSigning: SourceSigning
}

/** Signature selected for source builds; certificates are created and unlocked by the developer. */
export type SourceSigning = 'ad-hoc' | {
  /** Existing codesign certificate name or SHA-1 fingerprint, without a leading dash or whitespace. */
  identity: string
  /** Absolute keychain path. */
  keychain: string
}
```
<!-- END GENERATED config-catalog:@tomato/experimental-cua-macos -->

<!-- BEGIN GENERATED config-catalog:@tomato/experimental-embeddings-http -->
<a id="tomatoexperimental-embeddings-http"></a>

## `@tomato/experimental-embeddings-http`

- `refs`: `Volatile` (`@tomato/cordis`)
- `source`: [`packages/experimental/embeddings-http/src/index.ts:18`](../packages/experimental/embeddings-http/src/index.ts)

```ts config-catalog
/** Deployment configuration of the HTTP embeddings provider. */
export interface Config {
  /** Base URL of the OpenAI-compatible API, for example `https://api.example.com/v1`; the provider appends `/embeddings`. */
  baseUrl: string
  /** Embedding model id the endpoint accepts. */
  model: string
  /** Credential reference (an environment-variable name) holding the bearer key; omitted sends no authorization. */
  apiKeyEnv?: string
  /** Vector length the endpoint returns; `0` or omitted defers to the first response. */
  dimensions?: number
  /** Whether memory search may use this provider; `false` leaves search lexical until re-enabled. */
  enabled?: boolean | Volatile<boolean | undefined>
  /** Deadline of one HTTP request. */
  timeoutMs?: number | Volatile<number>
  /** Texts per HTTP request. */
  batchSize?: number | Volatile<number>
  /** Characters kept from one text before it is sent. */
  maxInputChars?: number | Volatile<number>
  /** Consecutive failed calls that open the retry breaker. */
  failureThreshold?: number | Volatile<number>
  /** First breaker cooldown in milliseconds; later trips double it. */
  cooldownMs?: number | Volatile<number>
  /** Ceiling of the doubled breaker cooldown. */
  maxCooldownMs?: number | Volatile<number>
}
```
<!-- END GENERATED config-catalog:@tomato/experimental-embeddings-http -->

<!-- BEGIN GENERATED config-catalog:@tomato/experimental-focus -->
<a id="tomatoexperimental-focus"></a>

## `@tomato/experimental-focus`

- `inject`: `tools` · `agents` · `sessionProjections`
- `refs`: `Volatile` (`@tomato/cordis`)
- `source`: [`packages/experimental/focus/src/index.ts:38`](../packages/experimental/focus/src/index.ts)

```ts config-catalog
/** Focus policy for goal rounds; each field is live-editable. */
export interface Config {
  /** Consecutive identical failures of one call that trigger a reminder, at least 2. */
  repeatedFailureThreshold?: number | Volatile<number | undefined>
  /** Maximum distinct failures listed in the ledger. */
  maxLedgerEntries?: number | Volatile<number | undefined>
  /** Maximum characters of one failure message quoted in the ledger. */
  maxMessageChars?: number | Volatile<number | undefined>
  /** `*`-wildcard tool-name patterns that require approval before each call. */
  approvalTools?: string[] | Volatile<string[] | undefined>
  /** Ledger scope: goal rounds only, or every turn of the Session. */
  sessions?: string | Volatile<string | undefined>
}
```
<!-- END GENERATED config-catalog:@tomato/experimental-focus -->

<!-- BEGIN GENERATED config-catalog:@tomato/experimental-forge -->
<a id="tomatoexperimental-forge"></a>

## `@tomato/experimental-forge`

- `source`: [`packages/experimental/forge/src/types.ts:588`](../packages/experimental/forge/src/types.ts)

```ts config-catalog
/** Poll cadence and fetch deadline for watched change requests. */
export interface Config {
  /** Poll interval in milliseconds while checks run or mergeability is unknown. */
  activeIntervalMs?: number
  /** Poll interval in milliseconds for a closed request or an open request whose checks have settled. */
  idleIntervalMs?: number
  /** Largest delay in milliseconds between polls after consecutive failures. */
  maxBackoffMs?: number
  /** Deadline in milliseconds for one provider fetch. */
  fetchTimeoutMs?: number
}
```
<!-- END GENERATED config-catalog:@tomato/experimental-forge -->

<!-- BEGIN GENERATED config-catalog:@tomato/experimental-forge-github -->
<a id="tomatoexperimental-forge-github"></a>

## `@tomato/experimental-forge-github`

- `inject`: `forge`
- `source`: [`packages/experimental/forge-github/src/index.ts:14`](../packages/experimental/forge-github/src/index.ts)

```ts config-catalog
/** GitHub CLI executable, served hosts, and invocation limits. */
export interface Config {
  /** GitHub CLI executable name or absolute host path. */
  ghCommand?: string
  /** Host names this provider serves; list GitHub Enterprise hosts explicitly. */
  hosts?: string[]
  /** Deadline in milliseconds for one `gh` invocation. */
  timeoutMs?: number
  /** Maximum captured bytes per `gh` output stream and combined JSON bytes of one complete check read or review read. */
  maxOutputBytes?: number
  /**
   * Most review threads counted per pull request in one status read, which reports a lower bound past it, and read in
   * one review read, which reports itself truncated past it.
   */
  maxReviewThreads?: number
  /** Most commits one pull request commit listing returns; GitHub lists at most 250 commits of a pull request. */
  maxCommits?: number
  /** Most files whose viewed marks one read lists; GitHub lists at most 3,000 files of a pull request. */
  maxViewedFiles?: number
}
```
<!-- END GENERATED config-catalog:@tomato/experimental-forge-github -->

<!-- BEGIN GENERATED config-catalog:@tomato/experimental-forge-session -->
<a id="tomatoexperimental-forge-session"></a>

## `@tomato/experimental-forge-session`

- `inject`: `forge` · `sessions` · `sessionProjections`
- `source`: [`packages/experimental/forge-session/src/types.ts:91`](../packages/experimental/forge-session/src/types.ts)

```ts config-catalog
/** Deployment settings of `forgeSession`. */
export interface Config {
  /** Deadline in milliseconds for one change request lookup after a push. */
  discoveryTimeoutMs?: number
}
```
<!-- END GENERATED config-catalog:@tomato/experimental-forge-session -->

<!-- BEGIN GENERATED config-catalog:@tomato/experimental-inspector -->
<a id="tomatoexperimental-inspector"></a>

## `@tomato/experimental-inspector`

- `inject`: `webServer` · `connection`
- `source`: [`packages/experimental/inspector/src/index.ts:66`](../packages/experimental/inspector/src/index.ts)

```ts config-catalog
/** Host plugin configuration. Fetch capture is enabled by default. */
export interface Config extends Omit<InspectorOptions, 'clientOrigins'> {
  /** Browser origins allowed to open the Client ingest WebSocket. */
  clientOrigins?: string[]
}

/** User-facing Host options; every memory and lifecycle bound is configurable. */
export interface InspectorOptions {
  /** Loopback address used by the Worker HTTP and WebSocket endpoint. */
  readonly host?: '127.0.0.1'
  /** First port to bind; occupied ports advance until one is available. */
  readonly port?: number
  /** Additional exact browser origins admitted to the Client ingest socket. */
  readonly clientOrigins?: readonly string[]
  /** Whether to observe calls made through the current global fetch function. */
  readonly captureFetch?: boolean
  /** Maximum request-body prefix retained for one fetch. */
  readonly maxRequestBodyBytes?: number
  /** Maximum response-body prefix retained for one fetch. */
  readonly maxResponseBodyBytes?: number
  /** Maximum raw bytes encoded into one body observation. */
  readonly maxBodyChunkBytes?: number
  /** Maximum total request and response body bytes retained by the Worker. */
  readonly maxJournalBytes?: number
  /** Maximum active and completed fetch requests retained by the Worker. */
  readonly maxRetainedRequests?: number
  /** Maximum encoded bytes accepted in one source transport frame; values below 5121 leave no Cordis snapshot budget and fail. */
  readonly maxSourceFrameBytes?: number
  /** Maximum observation records accepted in one source batch. */
  readonly maxSourceRecordsPerFrame?: number
  /** Maximum records waiting in one producer queue. */
  readonly maxQueuedRecords?: number
  /** Maximum encoded bytes waiting in one producer queue. */
  readonly maxQueuedBytes?: number
  /** Maximum time allowed for the Worker to become ready. */
  readonly startupTimeoutMs?: number
  /** Grace period before a stopping Worker is terminated. */
  readonly stopTimeoutMs?: number
  /** Initial upper bound for randomized Client reconnect delay. */
  readonly clientReconnectBaseMs?: number
  /** Maximum upper bound for randomized Client reconnect delay. */
  readonly clientReconnectMaxMs?: number
  /** Deadline for one Worker-to-Client Runtime or Sources request. */
  readonly clientRuntimeTimeoutMs?: number
  /** Deadline for one non-CDP semantic query. */
  readonly queryTimeoutMs?: number
  /** Maximum live object handles retained per Client Runtime session. */
  readonly maxClientRuntimeObjects?: number
  /** Maximum descriptors returned by one Client property request. */
  readonly maxClientRuntimeProperties?: number
  /** Maximum encoded bytes read for one Client script or source map. */
  readonly maxClientSourceBytes?: number
  /** Maximum Context and Fiber nodes retained in one realm snapshot. */
  readonly maxCordisNodes?: number
  /** Disconnected Cordis snapshots retained after their live realm closes. */
  readonly maxDisconnectedCordisTrees?: number
}
```
<!-- END GENERATED config-catalog:@tomato/experimental-inspector -->

<!-- BEGIN GENERATED config-catalog:@tomato/experimental-memory -->
<a id="tomatoexperimental-memory"></a>

## `@tomato/experimental-memory`

- `inject`: `storageDomain`
- `refs`: `Volatile` (`@tomato/cordis`)
- `source`: [`packages/experimental/memory/src/index.ts:133`](../packages/experimental/memory/src/index.ts)

```ts config-catalog
/** Deployment limits for stored and recalled memory; Loader publishes each as a live reference. */
export interface Config {
  /** Maximum records one recall returns. */
  maxRecallResults?: number | Volatile<number>
  /** Maximum pinned records one workspace exposes. */
  maxPinnedRecords?: number | Volatile<number>
  /** Maximum UTF-8 bytes of one record value. */
  maxValueBytes?: number | Volatile<number>
  /** Maximum stored records, including candidates, per owner and workspace. */
  maxRecordsPerWorkspace?: number | Volatile<number>
  /** Maximum active records per owner and workspace; the lowest-value unpinned active record is demoted past it. */
  maxActivePerWorkspace?: number | Volatile<number>
  /** Maximum candidates per owner and workspace; the lowest-value candidate is deleted past it. */
  maxCandidatesPerWorkspace?: number | Volatile<number>
  /** Maximum stored profile records, including candidates, per owner. */
  maxProfileRecords?: number | Volatile<number>
  /** Weight of vector similarity in a blended search score; `0` disables semantic ranking. */
  semanticWeight?: number | Volatile<number>
  /** Candidates one semantic search embeds and reranks. */
  maxSemanticCandidates?: number | Volatile<number>
  /** Minimum cosine similarity for a record the lexical query does not match. */
  semanticFloor?: number | Volatile<number>
  /** Stored episodes per owner and project, including summaries. */
  maxEpisodesPerWorkspace?: number | Volatile<number>
  /** UTF-8 characters one episode may carry across its text fields. */
  maxEpisodeChars?: number | Volatile<number>
  /** Days an episode is retained before pruning. */
  episodeRetentionDays?: number | Volatile<number>
  /** Summaries one history injection considers. */
  historySummaries?: number | Volatile<number>
  /** Episodes one history injection considers. */
  historyEpisodes?: number | Volatile<number>
  /** Cached embedding vectors retained across owners and projects; `0` disables persistence. */
  maxEmbeddingVectors?: number | Volatile<number>
  /** Days a superseded record version is retained; `0` keeps every version. */
  versionRetentionDays?: number | Volatile<number>
  /** Most superseded versions retained per identity; the current version does not count. */
  maxVersionsPerRecord?: number | Volatile<number>
  /** Days a summary episode is retained; observations use `episodeRetentionDays`. */
  summaryRetentionDays?: number | Volatile<number>
  /** Value below which a candidate is pruned once it is older than `candidateGraceHours`. */
  candidateMinValue?: number | Volatile<number>
  /** Hours a candidate keeps its slot before a value below `candidateMinValue` may prune it. */
  candidateGraceHours?: number | Volatile<number>
  /** Days an unconfirmed candidate is kept before it is deleted. */
  candidateRetentionDays?: number | Volatile<number>
  /** Days without use or update before an unpinned active record is demoted to a candidate. */
  idleDemoteDays?: number | Volatile<number>
  /** Minimum milliseconds between medium change checks; `0` never re-reads another process's writes. */
  refreshIntervalMs?: number | Volatile<number>
  /** Milliseconds a write waits for another Host process's memory write lock. */
  writeLockTimeoutMs?: number | Volatile<number>
  /** Milliseconds after which an abandoned write lock file is stolen. */
  writeLockStaleMs?: number | Volatile<number>
  /** SQLite sidecar path for FTS5 retrieval; absent keeps the in-memory scan. */
  indexPath?: string
  /** Embeddings one outbox drain submits; defaults to 32. */
  indexEmbedBatch?: number
  /** Delay before retrying a failed outbox batch; defaults to 5000 ms. */
  indexEmbedRetryMs?: number
  /** Optional sqlite-vec extension path, without the platform suffix. */
  vecExtensionPath?: string
  /** Directory that receives pruned records as monthly JSONL; absent deletes them. */
  coldArchivePath?: string
  /** Months of monthly cold-archive files retained; defaults to 6. */
  coldArchiveRetentionMonths?: number
}
```
<!-- END GENERATED config-catalog:@tomato/experimental-memory -->

<!-- BEGIN GENERATED config-catalog:@tomato/experimental-muse-insights -->
<a id="tomatoexperimental-muse-insights"></a>

## `@tomato/experimental-muse-insights`

- `inject`: `sessionQuery` · `storageDomain` · `llm`
- `refs`: `Volatile` (`@tomato/cordis`)
- `source`: [`packages/experimental/muse-insights/src/index.ts:54`](../packages/experimental/muse-insights/src/index.ts)

```ts config-catalog
/** Generation and retention policy for the capability. Every field is live-editable. */
export interface Config {
  /** Minutes between recap popups; omission defaults to 240. */
  recapNoticeMinutes?: Volatile<number>
  /** Minutes between unfinished-task reminders; omission defaults to 240. */
  taskNoticeMinutes?: Volatile<number>
  /** Minutes between summary runs that refresh the day's recap and unfinished tasks; omission defaults to 120. */
  summaryIntervalMinutes?: Volatile<number>
  /** Seconds after activation before the first background run; omission defaults to 5. */
  initialDelaySeconds?: Volatile<number>
  /** Local days of Session creation retained as recap and task evidence; omission defaults to 7. */
  lookbackDays?: Volatile<number>
  /** Sessions read per recap or analysis, newest first; omission defaults to 20. */
  maxSessions?: Volatile<number>
  /** UTF-16 characters kept from one message; omission defaults to 700. */
  maxMessageChars?: Volatile<number>
  /** Messages retained per Session; omission defaults to 24. */
  maxMessagesPerSession?: Volatile<number>
  /** Maximum UTF-8 bytes of the prepared recap input; omission defaults to 48 000. */
  maxInputBytes?: Volatile<number>
  /** Output-token cap for one recap request; omission defaults to 4 096. */
  maxOutputTokens?: Volatile<number>
  /** End-to-end recap request deadline in milliseconds; omission defaults to 60 000. */
  timeoutMs?: Volatile<number>
  /** Retained unfinished tasks; omission defaults to 30. */
  maxTasks?: Volatile<number>
  /** Retained local days of recaps per owner; omission defaults to 30. */
  maxRecapDays?: Volatile<number>
  /** Explicit recap provider route; omission defaults to the deployment route. */
  provider?: Volatile<string | undefined>
  /** Explicit recap model id; always paired with `provider`. */
  model?: Volatile<string | undefined>
}
```
<!-- END GENERATED config-catalog:@tomato/experimental-muse-insights -->

<!-- BEGIN GENERATED config-catalog:@tomato/experimental-phone-use -->
<a id="tomatoexperimental-phone-use"></a>

## `@tomato/experimental-phone-use`

- `inject`: `tools`
- `source`: [`packages/experimental/phone-use/src/index.ts:31`](../packages/experimental/phone-use/src/index.ts)

```ts config-catalog
/** Plugin configuration. */
export interface Config {
  /** Deadline for one engine command; the Host cancels and fails it after this. */
  commandTimeoutMs: number
  /** Most elements one observation asks for. */
  observeMaxElements: number
  /** Most element lines either tool renders back to the model. */
  maxRenderElements: number
}
```
<!-- END GENERATED config-catalog:@tomato/experimental-phone-use -->

<!-- BEGIN GENERATED config-catalog:@tomato/experimental-phone-use-macos -->
<a id="tomatoexperimental-phone-use-macos"></a>

## `@tomato/experimental-phone-use-macos`

- `inject`: `subprocess`
- `source`: [`packages/experimental/phone-use-macos/src/index.ts:31`](../packages/experimental/phone-use-macos/src/index.ts)

```ts config-catalog
/** Plugin configuration. */
export interface Config {
  /** Absolute path to `apps/ios`; the packaged Desktop ships no sources, so it must be set explicitly there. */
  iosProjectDir: string
  /** Device to manage; omitted when exactly one phone is attached. */
  udid?: string
  /** Derived data directory for the runner build. */
  derivedDataDir?: string
  /** Renew when the provisioning profile has less than this many hours left. */
  renewBeforeHours: number
  /** Watch interval in milliseconds; 0 disables the loop. */
  checkIntervalMs: number
  /** Launch backoff stages in milliseconds. */
  launchBackoffMs: number[]
  /** Deadline for one xcodebuild invocation. */
  xcodebuildTimeoutMs: number
  /** How the Host reaches the runner: `usb` owns a usbmuxd relay, `vpn` dials out. */
  transport: 'usb' | 'vpn'
  /** Loopback port the USB relay listens on. */
  relayPort: number
  /** The repository's usbmuxd relay script; defaults to `<iosProjectDir>/tests/usbmux-relay.mjs`. */
  relayScript?: string
  /** Host base URL injected into the runner environment; `vpn` transport only. */
  hostBase?: string
  /** Host-side environment variable holding the runner credential. */
  credentialEnv: string
  /** This device's Host identity; `vpn` transport only. */
  deviceId?: string
}
```
<!-- END GENERATED config-catalog:@tomato/experimental-phone-use-macos -->

<!-- BEGIN GENERATED config-catalog:@tomato/experimental-ptc-runtime-python -->
<a id="tomatoexperimental-ptc-runtime-python"></a>

## `@tomato/experimental-ptc-runtime-python`

- `inject`: `sandbox` · `sandboxPolicy`
- `source`: [`packages/experimental/ptc-runtime-python/src/index.ts:45`](../packages/experimental/ptc-runtime-python/src/index.ts)

```ts config-catalog
/** Plugin config: every cap, changeable from `cordis.yml` (no hardcoded tunables). */
export interface Config {
  /**
   * RLIMIT_CPU in whole seconds (a positive integer — `setrlimit` in the child
   * rejects a float). The child sets the soft limit to `cpuSeconds` and the
   * hard limit to `cpuSeconds + 1`: the kernel delivers SIGXCPU at the soft
   * limit, which the host classifies as a `timeout`; the +1s hard limit is a
   * SIGKILL backstop for a program that traps SIGXCPU. Granularity is whole seconds.
   */
  cpuSeconds?: number
  /** Wall-clock ceiling in milliseconds; backstops CPU time for programs awaiting a promise nobody resolves. */
  maxWallMs?: number
  /**
   * RLIMIT_AS in mebibytes; caps address space so a runaway allocation fails
   * cleanly. Not applied on Darwin, where the dyld shared cache mapped into
   * every process at exec exceeds any practical cap and the kernel rejects
   * the call; `cpuSeconds` and `maxWallMs` still bound the run there. Bounds
   * `maxLogBytes`/`maxValueBytes` at load on EVERY platform (this static check
   * runs on Darwin too, where only the runtime `setrlimit` is skipped): each
   * budget times a worst-case Unicode expansion must fit this byte count minus a
   * fixed interpreter baseline, so a near-budget output cannot breach the address
   * space during the child's build-and-encode.
   */
  addressSpaceMb?: number
  /**
   * Shared byte budget for captured log text (host-side ledger). Bounded at load
   * against `addressSpaceMb`: the child builds and encodes a near-budget entry
   * under RLIMIT_AS with several copies live at once, so this cap times the
   * worst-case Unicode expansion must fit the address space left after the
   * interpreter baseline (see `addressSpaceMb`) — a load-time rejection, not a
   * runtime clamp. Also bounded at load by the host's configured heap like
   * `maxValueBytes` (see its JSDoc): the effective frame cap minus the frame
   * envelope.
   */
  maxLogBytes?: number
  /**
   * Byte cap for the completion value. Bounded at load against `addressSpaceMb`
   * the same way `maxLogBytes` is: the child builds and encodes a near-budget
   * value under RLIMIT_AS with several copies live at once, so this cap times the
   * worst-case Unicode expansion must fit the address space left after the
   * interpreter baseline. Both budgets are ALSO bounded at load by the host's
   * configured heap: the effective frame cap (the protocol cap, or a lower
   * heap-derived ceiling when the host heap cannot safely parse a near-cap
   * frame — see `hostFrameParseCeiling`) minus the frame envelope, so a budget
   * whose honest frame could OOM the host's own JSON.parse is rejected up
   * front.
   */
  maxValueBytes?: number
  /** SIGTERM→SIGKILL grace period on kill, matching bash-local's default. */
  graceMs?: number
  /**
   * Absolute path, relative path, or basename of a CPython 3.10+ interpreter.
   * Resolved and validated once at plugin load under a five-second force-kill
   * deadline; a basename searches `PATH`.
   */
  pythonBin?: string
}
```
<!-- END GENERATED config-catalog:@tomato/experimental-ptc-runtime-python -->

<!-- BEGIN GENERATED config-catalog:@tomato/experimental-robot-room-local -->
<a id="tomatoexperimental-robot-room-local"></a>

## `@tomato/experimental-robot-room-local`

- `inject`: `storageDomain`
- `source`: [`packages/experimental/experimental-robot-room-local/src/index.ts:46`](../packages/experimental/experimental-robot-room-local/src/index.ts)

```ts config-catalog
/** Deployment limits for room execution. */
export interface Config {
  /** Most members one room may run at the same time. */
  readonly maxConcurrentMembers?: number
  /** Agent preset mounted into every member before its room tools; empty disables it. */
  readonly memberPreset?: string
}
```
<!-- END GENERATED config-catalog:@tomato/experimental-robot-room-local -->

<!-- BEGIN GENERATED config-catalog:@tomato/experimental-robot-runtime -->
<a id="tomatoexperimental-robot-runtime"></a>

## `@tomato/experimental-robot-runtime`

- `inject`: `agentDefaultModel` · `agents` · `robots` · `sessionProjections` · `sessions`
- `refs`: `z` (`zod`)
- `source`: [`packages/experimental/robot-runtime/src/index.ts:54`](../packages/experimental/robot-runtime/src/index.ts)

```ts config-catalog
/** Validated run-execution limits. */
export type Config = z.infer<typeof Config>
```
<!-- END GENERATED config-catalog:@tomato/experimental-robot-runtime -->

<!-- BEGIN GENERATED config-catalog:@tomato/experimental-speech-to-text -->
<a id="tomatoexperimental-speech-to-text"></a>

## `@tomato/experimental-speech-to-text`

- `refs`: `Volatile` (`@tomato/cordis`)
- `source`: [`packages/experimental/speech-to-text/src/index.ts:20`](../packages/experimental/speech-to-text/src/index.ts)

```ts config-catalog
/** Live selection read before a transcription starts; `configure()` writes it through the profile. */
export interface Config {
  /** Registered provider selected when the caller omits an id. */
  defaultProvider: Volatile<string>
  /** Provider language hint selected when the caller omits one. */
  language: Volatile<string>
}
```
<!-- END GENERATED config-catalog:@tomato/experimental-speech-to-text -->

<!-- BEGIN GENERATED config-catalog:@tomato/experimental-speech-to-text-sensevoice -->
<a id="tomatoexperimental-speech-to-text-sensevoice"></a>

## `@tomato/experimental-speech-to-text-sensevoice`

- `inject`: `speechToText` · `subprocess`
- `source`: [`packages/experimental/speech-to-text-sensevoice/src/config.ts:6`](../packages/experimental/speech-to-text-sensevoice/src/config.ts)

```ts config-catalog
/** Local runtime, inference, and retention settings. */
export interface Config {
  /** Unique registration id; consumers select this exact id. */
  providerId: string
  /** Local model family; Whisper ships with the deployment instead of downloading. */
  family: 'sensevoice' | 'whisper'
  /** Absolute directory for verified ONNX models. */
  dataRoot: string
  /** Existing directory containing the selected ONNX model and tokens.txt; omission downloads verified files. */
  modelDirectory?: string | undefined
  /** Existing Silero VAD ONNX file; omission downloads the verified model. */
  vadModelPath?: string | undefined
  /** Weight precision; INT8 minimizes first-use download and model storage. */
  precision: 'int8' | 'fp32'
  /** Explicit Hugging Face-compatible origin; bypasses automatic selection and public fallback. */
  modelOrigin?: string | undefined
  /** Hugging Face-compatible origins compared before downloading each missing asset. */
  modelOrigins: string[]
  /** Deadline for concurrent HEAD probes, including redirects to the actual asset. */
  modelProbeTimeoutMs: number
  /** CPU intra-operation thread count. */
  threads: number
  /** Maximum speech segment length passed to the recognizer. */
  segmentSeconds: number
  /** Silero speech probability threshold. */
  vadThreshold: number
  /** Minimum speech duration retained by VAD. */
  minSpeechSeconds: number
  /** Silence separating two speech segments. */
  minSilenceSeconds: number
  /** Recording audio restored ahead of the first VAD segment, which cold start reports late; zero disables it. */
  vadOnsetPaddingSeconds: number
  /** Maximum decoded WAV bytes accepted by the private worker. */
  maxAudioBytes: number
  /** Deadline for runtime preparation and cold model loading. */
  prepareTimeoutMs: number
  /** Deadline for one inference after the worker is ready. */
  inferenceTimeoutMs: number
  /** Idle period before stopping the worker; zero keeps it warm. */
  idleTimeoutMs: number
  /** Maximum accepted running and waiting transcriptions. */
  maxPending: number
  /** Managed process termination grace period. */
  graceMs: number
  /** Maximum retained worker diagnostic bytes. */
  maxLogBytes: number
  /** Maximum transcript response bytes. */
  maxResponseBytes: number
  /** Minimum interval between intermediate download progress notifications. */
  progressIntervalMs: number
}
```
<!-- END GENERATED config-catalog:@tomato/experimental-speech-to-text-sensevoice -->

<!-- BEGIN GENERATED config-catalog:@tomato/experimental-subagent-oar -->
<a id="tomatoexperimental-subagent-oar"></a>

## `@tomato/experimental-subagent-oar`

- `inject`: `subagents`
- `source`: [`packages/experimental/subagent-oar/src/index.ts:25`](../packages/experimental/subagent-oar/src/index.ts)

```ts config-catalog
/** Native runtime selection and deployment settings for one provider instance. */
export interface Config {
  /** OAR default-runtime id; unknown ids fail during plugin activation. */
  runtime: string
  /** Name registered on ctx.subagents (default oar). */
  providerName?: string
  /** Native model id; omission preserves the runtime's model selection. */
  model?: string
  /** Native reasoning effort; unsupported choices fail during startup. */
  effort?: string
  /** Explicit entries applied after ambient credential scrubbing; null removes a value. */
  env?: Record<string, string | null>
  /** Native launch arguments, including permission settings; omission uses OAR defaults. */
  launchArgs?: string[]
  /** Optional turn deadline in milliseconds after startup; omission uses parent cancellation only. */
  timeoutMs?: number
}
```
<!-- END GENERATED config-catalog:@tomato/experimental-subagent-oar -->

<!-- BEGIN GENERATED config-catalog:@tomato/experimental-tool-memory -->
<a id="tomatoexperimental-tool-memory"></a>

## `@tomato/experimental-tool-memory`

- `inject`: `memory` · `tools` · `agents` · `commands` · `sessionProjections` · `llm`
- `refs`: `Volatile` (`@tomato/cordis`)
- `source`: [`packages/experimental/tool-memory/src/index.ts:211`](../packages/experimental/tool-memory/src/index.ts)

```ts config-catalog
/** Snapshot, write-justification, and query-expansion policy; each field is live-editable. */
export interface Config {
  /** Total UTF-8 bytes of one rendered memory snapshot; omitted, `maxDirectoryChars + maxRelevantBytes + 1024`. */
  maxSnapshotBytes?: number | Volatile<number | undefined>
  /** Most characters the memory directory block spends on one-line summaries. */
  maxDirectoryChars?: number | Volatile<number | undefined>
  /** Most active workspace memories the snapshot renders in full for relevance to the request; 0 disables the block. */
  maxRelevantRecords?: number | Volatile<number | undefined>
  /** Most UTF-8 bytes the relevant-records block spends on full record lines. */
  maxRelevantBytes?: number | Volatile<number | undefined>
  /** Whether the snapshot adds a subject index of this workspace's memories. */
  projectIndex?: boolean | Volatile<boolean | undefined>
  /** Whether each rendered snapshot also writes the memory directory to a read-only Markdown file. */
  directoryMirror?: boolean | Volatile<boolean | undefined>
  /** Directory that receives the mirror files; omitted, `<harness home>/memory/directories`. */
  directoryMirrorDir?: string | Volatile<string | undefined>
  /** Lowest lexical match a saved memory needs to join the relevant block, from 0 to 1. */
  minRelevantScore?: number | Volatile<number | undefined>
  /** Minimum user-perceived characters of a `user_quote` that can activate a write. */
  minQuoteChars?: number | Volatile<number | undefined>
  /** Whether `memory_search` asks a model for alternative wordings when the literal query matches too few records. */
  queryExpansion?: boolean | Volatile<boolean | undefined>
  /** Explicit expansion provider; omitted with `expansionModel` uses the calling agent's current model. */
  expansionProvider?: string | Volatile<string | undefined>
  /** Explicit expansion model; must be paired with `expansionProvider`. */
  expansionModel?: string | Volatile<string | undefined>
  /** End-to-end deadline of one expansion request in milliseconds. */
  expansionTimeoutMs?: number | Volatile<number | undefined>
  /** Output-token cap of one expansion request. */
  expansionMaxTokens?: number | Volatile<number | undefined>
  /** Maximum alternative wordings kept from one expansion. */
  maxAlternatives?: number | Volatile<number | undefined>
  /** Whether one bounded request captures durable statements from each finished turn as candidates. */
  capture?: boolean | Volatile<boolean | undefined>

  /** Whether a quote-verified profile statement from capture becomes active immediately. */
  captureProfileActive?: boolean | Volatile<boolean | undefined>
  /** Whether a quote-verified standing workspace rule (`constraint` / `decision`) becomes active immediately on new writes. */
  captureWorkspaceRulesActive?: boolean | Volatile<boolean | undefined>
  /** Maximum UTF-8 bytes of the tool activity sent to one capture request. */
  captureMaxToolBytes?: number | Volatile<number | undefined>
  /** Explicit capture provider; omitted with `captureModel` uses the finished turn's model. */
  captureProvider?: string | Volatile<string | undefined>
  /** Explicit capture model; must be paired with `captureProvider`. */
  captureModel?: string | Volatile<string | undefined>
  /** Reasoning effort for capture requests; `off` keeps a hybrid model cheap for review. */
  captureReasoningEffort?: string | Volatile<string | undefined>

  /** Maximum UTF-8 bytes of the person messages sent to one capture request. */
  captureMaxInputBytes?: number | Volatile<number | undefined>
  /** Output-token cap of one capture request. */
  captureMaxTokens?: number | Volatile<number | undefined>
  /** End-to-end deadline of one capture request in milliseconds. */
  captureTimeoutMs?: number | Volatile<number | undefined>
  /** Whether finished tool calls become project-history episodes. */
  episodeCapture?: boolean | Volatile<boolean | undefined>
  /** Tool names one episode capture observes; memory tools are always skipped. */
  episodeTools?: string[] | Volatile<string[] | undefined>
  /** Maximum UTF-8 bytes of the tool input sent to one episode capture. */
  episodeMaxInputBytes?: number | Volatile<number | undefined>
  /** Maximum UTF-8 bytes of the tool result sent to one episode capture. */
  episodeMaxResultBytes?: number | Volatile<number | undefined>
  /** Output-token cap of one episode capture. */
  episodeMaxTokens?: number | Volatile<number | undefined>
  /** End-to-end deadline of one episode capture in milliseconds. */
  episodeTimeoutMs?: number | Volatile<number | undefined>
  /** Share of eligible tool calls that start one episode capture, from 0 to 1. */
  episodeSampleRate?: number | Volatile<number | undefined>
  /** Most episode captures one Session starts; `0` means unlimited. */
  episodeSampleBudget?: number | Volatile<number | undefined>
  /** Maximum UTF-8 bytes of the injected project-history block. */
  maxHistoryBytes?: number | Volatile<number | undefined>
  /** Lowest lexical match a project episode needs to enter the history or index block, from 0 to 1. */
  minHistoryScore?: number | Volatile<number | undefined>
  /** Whether a broad glob is recorded as a deterministic project lesson. */
  lessonCapture?: boolean | Volatile<boolean | undefined>
  /** Path count at which a glob becomes a lesson. */
  lessonGlobMinPaths?: number | Volatile<number | undefined>
  /** Most lessons one Session records. */
  lessonMaxPerSession?: number | Volatile<number | undefined>
  /** Distinct Sessions a failure signature needs before it becomes a pitfall. */
  pitfallMinSessions?: number | Volatile<number | undefined>
  /** Most active pitfalls one workspace keeps; `0` keeps none. */
  pitfallMaxActive?: number | Volatile<number | undefined>
  /** Whether a failure matching a stored pitfall is answered with its recovery. */
  pitfallHints?: boolean | Volatile<boolean | undefined>
  /** Whether finished tool calls become deterministic observation cards without a model request. */
  observationCards?: boolean | Volatile<boolean | undefined>
  /** Tool names observation cards cover; memory tools are always skipped. */
  observationTools?: string[] | Volatile<string[] | undefined>
  /** Whether a successful command whose only outcome is exit code zero still stores a card. */
  observationKeepRoutineCommands?: boolean | Volatile<boolean | undefined>
  /** Most relevant episodes one memory index adds to the turn snapshot; 0 disables the index. */
  maxIndexCards?: number | Volatile<number | undefined>
  /** Maximum UTF-8 bytes of the memory index block. */
  maxIndexBytes?: number | Volatile<number | undefined>
  /** Whether the snapshot starts with the bytes it uses out of its budget. */
  budgetHeader?: boolean | Volatile<boolean | undefined>
  /** Most episodes one `memory_search` returns beside its records. */
  maxSearchEpisodes?: number | Volatile<number | undefined>
  /** Maximum UTF-8 bytes of one `memory_get` result. */
  maxGetBytes?: number | Volatile<number | undefined>
  /** Whether a finished turn announces the highest-value candidates for a decision. */
  announceCandidates?: boolean | Volatile<boolean | undefined>
  /** Lowest value score, 0 to 100, a candidate needs to be announced. */
  announceMinValue?: number | Volatile<number | undefined>
}
```
<!-- END GENERATED config-catalog:@tomato/experimental-tool-memory -->

<!-- BEGIN GENERATED config-catalog:@tomato/experimental-tool-subagent-oar -->
<a id="tomatoexperimental-tool-subagent-oar"></a>

## `@tomato/experimental-tool-subagent-oar`

- `inject`: `tools` · `subagents`
- `source`: [`packages/experimental/tool-subagent-oar/src/index.ts:12`](../packages/experimental/tool-subagent-oar/src/index.ts)

```ts config-catalog
/** Deployment-owned runtime choices exposed by the external delegation tool. */
export interface Config {
  /** Model-visible runtime aliases mapped to registered subagent provider names. */
  providers: Record<string, string>
  /** Model-facing tool name (default subagent_oar). */
  toolName?: string
}
```
<!-- END GENERATED config-catalog:@tomato/experimental-tool-subagent-oar -->

<!-- BEGIN GENERATED config-catalog:@tomato/experimental-translator -->
<a id="tomatoexperimental-translator"></a>

## `@tomato/experimental-translator`

- `source`: [`packages/experimental/translator/src/index.ts:25`](../packages/experimental/translator/src/index.ts)

```ts config-catalog
/** Routing and bounds for anonymous requests and independent native model translation. */
export interface Config {
  /** Provider selected when a consumer omits it. */
  provider: TranslationProvider
  /** Google-compatible anonymous translation endpoint. */
  googleEndpoint: string
  /** Bing-compatible Microsoft Edge browser translation endpoint. */
  bingEndpoint: string
  /** Deadline covering the request and complete response body, in milliseconds. */
  timeoutMs: number
  /** Maximum UTF-16 code units per request; at least two to admit one supplementary-plane character. */
  maxTextChars: number
  /** Maximum anonymous JSON-body bytes or paid assembled UTF-8 translation bytes. */
  maxResponseBytes: number
  /** Deadline for native admission and complete translation output, in milliseconds. */
  deepseekTimeoutMs: number
  /** Requested output-token cap for independent native Flash translation. */
  deepseekMaxOutputTokens: number
}

/** Explicit anonymous endpoint or native paid model route. */
export type TranslationProvider = AnonymousTranslationProvider | PaidTranslationProvider

/** Anonymous browser endpoint selected for one translation. */
export type AnonymousTranslationProvider = 'google' | 'bing'

/** Explicit native DeepSeek credential route selected for paid translation. */
export type PaidTranslationProvider = 'deepseek-official'
```
<!-- END GENERATED config-catalog:@tomato/experimental-translator -->

<!-- BEGIN GENERATED config-catalog:@tomato/experimental-worktree -->
<a id="tomatoexperimental-worktree"></a>

## `@tomato/experimental-worktree`

- `inject`: `workingDirectory` · `fs` · `subprocess` · `sandbox` · `sandboxPolicy` · `sessionProjections`
- `refs`: `Volatile` (`@tomato/cordis`)
- `source`: [`packages/experimental/worktree/src/index.ts:36`](../packages/experimental/worktree/src/index.ts)

```ts config-catalog
/** Worktree location, generated names, executables, subprocess resource limits, and the archive cleanup switch. */
export interface Config {
  /** Keep every checkout when its Session is archived; editable live from the Plugins page. */
  retainOnArchive: Volatile<boolean>
  /** Relative checkout pool inside the source repository. */
  directory?: string
  /** Prefix for automatically generated branch and checkout names. */
  namePrefix?: string
  /** Executable name or absolute execution-world path of a Git release that honors `GIT_NO_LAZY_FETCH`. */
  gitCommand?: string
  /** Node executable used for sandboxed directory allocation. */
  nodeCommand?: string
  /** Deadline in milliseconds for one command. */
  timeoutMs?: number
  /** Subprocess termination grace in milliseconds. */
  graceMs?: number
  /**
   * Maximum captured bytes per subprocess output stream; archive inspection
   * streams `git status`, and inspection and restoration stream the worktree
   * listing, so it bounds only their stderr.
   */
  maxOutputBytes?: number
}
```
<!-- END GENERATED config-catalog:@tomato/experimental-worktree -->

<!-- BEGIN GENERATED config-catalog:@tomato/file-reference-local -->
<a id="tomatofile-reference-local"></a>

## `@tomato/file-reference-local`

- `inject`: `agents` · `workingDirectory`
- `source`: [`packages/context/file-reference-local/src/index.ts:27`](../packages/context/file-reference-local/src/index.ts)

```ts config-catalog
/** Local file-reference discovery configuration. */
export interface Config {
  /** Maximum ranked candidates returned for one query. */
  maxResults?: number
  /** Maximum indexed files and directories per agent workspace. */
  maxEntries?: number
  /** Directory basenames never traversed or offered. */
  excludedDirectories?: string[]
}
```
<!-- END GENERATED config-catalog:@tomato/file-reference-local -->

<!-- BEGIN GENERATED config-catalog:@tomato/fs-local -->
<a id="tomatofs-local"></a>

## `@tomato/fs-local`

- `source`: [`packages/fs/fs-local/src/index.ts:51`](../packages/fs/fs-local/src/index.ts)

```ts config-catalog
/** Configuration for the local filesystem backend. */
export interface Config {
  /** Base directory for relative paths. Defaults to `process.cwd()`. */
  cwd?: string
  /**
   * Exclusive UTF-8 byte limit on each overwrite-diff side, capped by the
   * runtime's safe allocation/decode maximum. Defaults to 10 MiB.
   */
  diffBasisMaxBytes?: number
}
```
<!-- END GENERATED config-catalog:@tomato/fs-local -->

<!-- BEGIN GENERATED config-catalog:@tomato/fs-observation-policy -->
<a id="tomatofs-observation-policy"></a>

## `@tomato/fs-observation-policy`

- `source`: [`packages/fs/fs-observation-policy/src/index.ts:22`](../packages/fs/fs-observation-policy/src/index.ts)

```ts config-catalog
/** Plugin config (all optional — `Config` supplies the defaults). */
export interface Config {
  /**
   * Refuse a literal `edit` of a target this owner never observed. Defaults to
   * false: a literal edit is anchored to the text it replaces, so the provider
   * matches it against current content under its own lock, while a whole-file
   * `write` can replace content the owner never saw. Enable it to require the
   * read-before-edit contract.
   */
  editRequiresObservation?: boolean
}
```
<!-- END GENERATED config-catalog:@tomato/fs-observation-policy -->

<!-- BEGIN GENERATED config-catalog:@tomato/fs-sandbox -->
<a id="tomatofs-sandbox"></a>

## `@tomato/fs-sandbox`

- `inject`: `sandboxPolicy`
- `refs`: [`LocalConfig`](#tomatofs-local)
- `source`: [`packages/fs/fs-sandbox/src/index.ts:45`](../packages/fs/fs-sandbox/src/index.ts)

```ts config-catalog
/**
 * Plugin config: the local backend's knobs verbatim (`cwd` resolution default
 * and `diffBasisMaxBytes` overwrite-presentation bound). The sandbox default
 * (mode + `workspace-write` fallback root) is NOT here — `ctx.sandboxPolicy`
 * resolves each calling session for every enforcing capability.
 */
export type Config = LocalConfig
```
<!-- END GENERATED config-catalog:@tomato/fs-sandbox -->

<!-- BEGIN GENERATED config-catalog:@tomato/gateway -->
<a id="tomatogateway"></a>

## `@tomato/gateway`

- `inject`: `webServer` · `connection`
- `source`: [`packages/tomato/gateway/src/config.ts:24`](../packages/tomato/gateway/src/config.ts)

```ts config-catalog
/** Validated gateway configuration. */
export interface Config {
  /** auth_service base URL; empty keeps login unavailable. */
  authServiceUrl: string
  /** Company Web BFF base URL; empty keeps login unavailable. */
  companyWebUrl: string
  /** Browser-facing service table, keyed by the `service` path segment. */
  services: Record<string, ServiceEntry>
  /** Session-verification timeout, in milliseconds. */
  verifyTimeoutMs: number
  /** Generic upstream request timeout, in milliseconds. */
  requestTimeoutMs: number
  /** Buffered-body cap for services that inject a user id into JSON. */
  maxRequestBodyBytes: number
  /** Lifetime of one login attempt, in milliseconds. */
  stateTtlMs: number
  /** Absolute lifetime of the browser session cookie, in milliseconds. */
  sessionCookieMaxAgeMs: number
}

/** One browser-facing service the gateway may forward to. */
export interface ServiceEntry {
  /** Absolute HTTP(S) base URL; the browser never supplies a host. */
  baseURL: string
  /** Optional verified-user injection; the internal header is always set. */
  userIdInjection?: UserIdInjection
  /** Per-request timeout; omitted uses the gateway timeout. */
  timeoutMs?: number
  /** Buffered-body cap for body injection; omitted uses the gateway cap. */
  maxRequestBodyBytes?: number
}

/** Where the gateway adds the verified user id to an upstream request. */
export type UserIdInjection = 'query' | 'body' | {
  /** Request field carrying the id. */
  readonly in: 'query' | 'body'
  /** Parameter name the upstream reads. */
  readonly name: string
}
```
<!-- END GENERATED config-catalog:@tomato/gateway -->

<!-- BEGIN GENERATED config-catalog:@tomato/goal -->
<a id="tomatogoal"></a>

## `@tomato/goal`

- `inject`: `agents` · `sessionProjections`
- `source`: [`packages/goal/goal/src/index.ts:168`](../packages/goal/goal/src/index.ts)

```ts config-catalog
/** Deployment defaults for goal creation. */
export interface Config {
  /** Total rounds used when a create request omits its own cap. */
  defaultMaxGoalRounds?: number
}
```
<!-- END GENERATED config-catalog:@tomato/goal -->

<!-- BEGIN GENERATED config-catalog:@tomato/harness-dev-context -->
<a id="tomatoharness-dev-context"></a>

## `@tomato/harness-dev-context`

- `inject`: `systemPrompt` · `sessionProjections` · `webApp`
- `source`: [`packages/context/harness-dev-context/src/index.ts:37`](../packages/context/harness-dev-context/src/index.ts)

```ts config-catalog
/**
 * Plugin config: whether the model learns where the harness implementation lives.
 *
 * A packaged release sets this `false`: its runtime ships no documentation or authored source, and the file
 * tools refuse the installation tree, so naming the checkout would only invite inspection the release denies.
 * The Web GUI orientation stays in both cases.
 */
export interface Config {
  /**
   * Include the checkout path and the guidance about inspecting it. Defaults to `true`; `false` leaves the
   * Web GUI section and URL untouched.
   */
  sourceContext?: boolean
}
```
<!-- END GENERATED config-catalog:@tomato/harness-dev-context -->

<!-- BEGIN GENERATED config-catalog:@tomato/headless -->
<a id="tomatoheadless"></a>

## `@tomato/headless`

- `inject`: `agentDefaultModel` · `agents` · `sessions`
- `refs`: [`ApprovalPolicy`](subsystems/approval.zh.md)
- `source`: [`packages/bundle/headless/src/index.ts:48`](../packages/bundle/headless/src/index.ts)

```ts config-catalog
/** Plugin config: the task and run options resolved from this app's injected provider service. */
export interface Config {
  /** The prompt text for the single run; absent when the task arrives on stdin. */
  task?: string
  /** Exact Session identity to adopt; absent for a fresh random identity. An id with no stored Session fails. */
  sessionId?: string
  /** Whether stdout carries the machine-readable event stream instead of final text. */
  json?: boolean
  /** Permission preset applied before the task; an explicit CLI flag takes precedence. Omission keeps current policy. */
  permissionMode?: string
  /** Approval behavior applied after preset selection; an explicit CLI flag takes precedence. Omission keeps current policy. */
  approvalPolicy?: ApprovalPolicy
}
```
<!-- END GENERATED config-catalog:@tomato/headless -->

<!-- BEGIN GENERATED config-catalog:@tomato/hmr -->
<a id="tomatohmr"></a>

## `@tomato/hmr`

- `refs`: `ChokidarOptions` (`chokidar`)
- `source`: [`packages/boot/hmr/src/index.ts:56`](../packages/boot/hmr/src/index.ts)

```ts config-catalog
/** Module roots and watcher timing, with Chokidar deployment options. */
export interface HmrConfig extends ChokidarOptions {
  /** Directory resolved against the owning context's base URL. */
  base?: string
  /** Module watch roots; an empty list leaves only explicit configuration watches. */
  root: string[]
  /** Milliseconds for combining module changes. */
  debounce: number
  /** Glob patterns excluded from module watching. */
  ignored: string[]
}
```
<!-- END GENERATED config-catalog:@tomato/hmr -->

<!-- BEGIN GENERATED config-catalog:@tomato/hooks-claude-code -->
<a id="tomatohooks-claude-code"></a>

## `@tomato/hooks-claude-code`

- `inject`: `shell` · `agents` · `workingDirectory`
- `source`: [`packages/experimental/hooks-claude-code/src/index.ts:50`](../packages/experimental/hooks-claude-code/src/index.ts)

```ts config-catalog
/** Plugin config: where the CC hook config lives + substitution roots. */
export interface Config {
  /**
   * Path to a `hooks.json` or a settings file whose `hooks` key holds the config.
   * Process-level: read once at load, a relative path resolves against the process
   * launch cwd, so one config applies to the whole process.
   * TODO(per-session-hook-config): per-session discovery of a project-local
   * `hooks.json` from each `session/new.cwd`.
   */
  configPath: string
  /**
   * Replaces `${CLAUDE_PLUGIN_ROOT}` in command strings (the plugin's root dir).
   */
  pluginRoot?: string
  /**
   * Replaces `${CLAUDE_PROJECT_DIR}` in command strings AND is exported as the
   * `CLAUDE_PROJECT_DIR` env var for hook processes. When omitted, the env var
   * defaults per-run to the agent's current directory (the
   * same dir the hook runs in) — Claude Code always exports this var, and common
   * unmodified hooks reference `$CLAUDE_PROJECT_DIR` for project-relative paths.
   */
  projectDir?: string
  /** Default per-hook timeout in ms when a hook sets none (CC default: 600000). */
  defaultTimeoutMs?: number
  /** Character cap for the `hook/result` event's persisted stderr summary. */
  stderrSummaryMaxChars?: number
}
```
<!-- END GENERATED config-catalog:@tomato/hooks-claude-code -->

<!-- BEGIN GENERATED config-catalog:@tomato/hooks-codex -->
<a id="tomatohooks-codex"></a>

## `@tomato/hooks-codex`

- `inject`: `shell` · `agents` · `workingDirectory`
- `source`: [`packages/experimental/hooks-codex/src/index.ts:49`](../packages/experimental/hooks-codex/src/index.ts)

```ts config-catalog
/** Plugin config: where the Codex hooks.json lives + the model name for payloads. */
export interface Config {
  /**
   * Path to a Codex `hooks.json`. Process-level: read once at load, a relative
   * path resolves against the process launch cwd.
   * TODO(per-session-hook-config): per-session project-local discovery from each
   * `session/new.cwd`.
   */
  configPath: string
  /** The model name stamped on every payload (Codex includes `model` on each event). */
  model?: string
  /** Default per-hook timeout in ms when a hook sets none (Codex default: 600000). */
  defaultTimeoutMs?: number
  /** Character cap for the `hook/result` event's persisted stderr summary. */
  stderrSummaryMaxChars?: number
}
```
<!-- END GENERATED config-catalog:@tomato/hooks-codex -->

<!-- BEGIN GENERATED config-catalog:@tomato/host-directory-picker-browse -->
<a id="tomatohost-directory-picker-browse"></a>

## `@tomato/host-directory-picker-browse`

- `source`: [`packages/host/directory-picker-browse/src/index.ts:181`](../packages/host/directory-picker-browse/src/index.ts)

```ts config-catalog
/** Validated plugin configuration. */
export interface Config {
  /** Complete-result bound of one listing level; see {@link BrowseDirectoryPicker.Config}. */
  maxEntries: number
}
```
<!-- END GENERATED config-catalog:@tomato/host-directory-picker-browse -->

<!-- BEGIN GENERATED config-catalog:@tomato/host-frontend-static -->
<a id="tomatohost-frontend-static"></a>

## `@tomato/host-frontend-static`

- `inject`: `webServer` · `connection`
- `source`: [`packages/host/frontend-static/src/index.ts:34`](../packages/host/frontend-static/src/index.ts)

```ts config-catalog
/** Plugin config: the dist anchor. */
export interface Config {
  /** Absolute path of index.html inside the dist root. */
  distIndex: string
}
```
<!-- END GENERATED config-catalog:@tomato/host-frontend-static -->

<!-- BEGIN GENERATED config-catalog:@tomato/host-open-in-app -->
<a id="tomatohost-open-in-app"></a>

## `@tomato/host-open-in-app`

- `inject`: `webServer` · `connection` · `subprocess`
- `source`: [`packages/host/open-in-app/src/index.ts:50`](../packages/host/open-in-app/src/index.ts)

```ts config-catalog
/** Open-in-app host configuration. */
export interface Config {
  /**
   * Per-command deadline in milliseconds for catalog-resolution host
   * commands (`xcode-select`, the Windows registry reads).
   */
  readonly probeTimeoutMs: number
  /**
   * Per-command deadline in milliseconds for icon-extraction host commands
   * (`plutil`/`sips` on macOS, the PowerShell extraction on Windows).
   */
  readonly iconTimeoutMs: number
  /**
   * Early-failure watch window per launch, in milliseconds: a launcher still
   * running when the window closes counts as launched and keeps running, so
   * this bounds how long the open route holds a successful launch, not how
   * long an application may live.
   */
  readonly launchWatchMs: number
}
```
<!-- END GENERATED config-catalog:@tomato/host-open-in-app -->

<!-- BEGIN GENERATED config-catalog:@tomato/host-product-telemetry-otel -->
<a id="tomatohost-product-telemetry-otel"></a>

## `@tomato/host-product-telemetry-otel`

- `inject`: `otel`
- `source`: [`packages/host/product-telemetry-otel/src/index.ts:18`](../packages/host/product-telemetry-otel/src/index.ts)

```ts config-catalog
/** Collector routing, application identity, and bounded in-memory batch settings. */
export interface Config {
  /** Full HTTP(S) logs URL. */
  endpoint: string
  /** Collector routing header. */
  channel: string
  /** Resource service.name supplied by the application composition. */
  serviceName: string
  /** Resource service.version supplied by the application composition. */
  serviceVersion: string
  /** Omit to honor OTEL_EXPORTER_OTLP_LOGS_COMPRESSION / OTEL_EXPORTER_OTLP_COMPRESSION. */
  compression?: 'none' | 'gzip'
  /** Maximum records per export; must not exceed maxQueueSize. */
  maxExportBatchSize: number
  /** Maximum queued records; the SDK drops new records when full. */
  maxQueueSize: number
  /** Delay before exporting a partial batch. */
  scheduledDelayMillis: number
  /** Exporter HTTP deadline, including SDK transient-error retries. */
  timeoutMillis: number
  /** Processor deadline for one batch export. */
  exportTimeoutMillis: number
  /** Drain deadline; expiry cancels pending exports before disposal completes. */
  shutdownTimeoutMillis: number
}
```
<!-- END GENERATED config-catalog:@tomato/host-product-telemetry-otel -->

<!-- BEGIN GENERATED config-catalog:@tomato/host-webserver -->
<a id="tomatohost-webserver"></a>

## `@tomato/host-webserver`

- `source`: [`packages/host/webserver/src/index.ts:97`](../packages/host/webserver/src/index.ts)

```ts config-catalog
/** Web server listen, TLS, and response-compression config. */
export interface Config {
  /**
   * Listen address: a concrete IPv4 or IPv6 literal of one local interface,
   * for example the container's own Pod address from `hostname -i`. A loopback
   * literal (any address in 127/8, `::1`, or a mapped form of either) keeps the
   * server on this machine; any other literal serves the network that address
   * belongs to, over plain HTTP unless `tls` is set. The unspecified address —
   * IPv4 any, IPv6 any, and the IPv4-mapped forms of IPv4 any — is rejected at
   * load: it would expose the port on every interface at once.
   */
  host: string
  /** Listen port; zero requests an OS-assigned port. */
  port: number
  /**
   * Serve HTTPS with this certificate and key instead of plain HTTP. Both files
   * are read once, before the listener binds: an unreadable or empty file,
   * invalid PEM, or a key that does not match the certificate rejects
   * initialization rather than falling back to HTTP. The material is never
   * re-read, so replacing a certificate takes a reload. Omitted or null listens
   * over plain HTTP.
   */
  tls?: TlsConfig
  /** Response compression for socket-backed HTTP requests. @default 'none' */
  compression?: 'none' | 'gzip'
  /** Gzip DEFLATE level from 0 through 9. @default 1 */
  compressionLevel?: number
  /** Minimum known response length eligible for gzip; unknown-length streams are eligible. @default 1024 */
  compressionThresholdBytes?: number
}

/**
 * TLS material for the HTTPS listener: one certificate chain file and the
 * private key file it pairs with. Both hold PEM text and both resolve against
 * the process working directory.
 */
export interface TlsConfig {
  /** Certificate chain file, leaf certificate first, PEM, no passphrase. */
  certFile: string
  /** Private key file for the chain's leaf certificate; unencrypted PEM. */
  keyFile: string
}
```
<!-- END GENERATED config-catalog:@tomato/host-webserver -->

<!-- BEGIN GENERATED config-catalog:@tomato/image-evidence -->
<a id="tomatoimage-evidence"></a>

## `@tomato/image-evidence`

- `inject`: `attachments` · `llm` · `sessionProjections` · `storageDomain` · `systemPrompt` · `tools`
- `source`: [`packages/llm/image-evidence/src/config.ts:12`](../packages/llm/image-evidence/src/config.ts)

```ts config-catalog
/** Plugin configuration as written in the composition. */
export interface Config {
  /** Vision engines in priority order; an empty list disables the bridge. */
  engines?: VisionEngineRef[]
  /** Character cap applied to one image's evidence text. */
  maxChars?: number
  /** Evidence contract version; raising it retires every stored record. */
  contractVersion?: number
  /** Deadline for one engine call. */
  timeoutMs?: number
  /** How long one attachment stops retrying after every engine failed. */
  failureCooldownMs?: number
  /** Unused records older than this are pruned. */
  retentionDays?: number
  /** Total stored evidence bytes kept before least-recently-read records go. */
  maxCachedBytes?: number
  /** Byte cap for one `read_image` source. */
  maxImageBytes?: number
  /** Deadline for one `read_image` fetch or file read. */
  sourceTimeoutMs?: number
  /** Whether `read_image` may fetch loopback, private, or link-local URLs. */
  allowPrivateHosts?: boolean
}

/** One configured vision route: the provider and the model that reads images. */
export interface VisionEngineRef {
  /** Registered LLM provider route name. */
  readonly provider: string
  /** Model id within that route; it must accept image input. */
  readonly model: string
}
```
<!-- END GENERATED config-catalog:@tomato/image-evidence -->

<!-- BEGIN GENERATED config-catalog:@tomato/jobs-local -->
<a id="tomatojobs-local"></a>

## `@tomato/jobs-local`

- `source`: [`packages/jobs/jobs-local/src/index.ts:46`](../packages/jobs/jobs-local/src/index.ts)

```ts config-catalog
/** Configuration for the process-local job registry. */
export interface Config {
  /**
   * Maximum `running` plus `stopping` jobs per exact owner or in the shared unowned bucket;
   * omission defaults to 10.
   */
  maxConcurrentJobsPerOwner?: number
  /** Live ring retention per job in UTF-8 bytes; omission defaults to 262144. */
  retainBytes?: number
  /**
   * Ring retention kept after a job settles, in UTF-8 bytes; omission defaults to 16384.
   * Settlement keeps every byte the model cursor has not consumed on top of
   * this cap; the first terminal model read then trims to it.
   */
  settledRetainBytes?: number
  /** Poll interval for a job's pull sources, in milliseconds; omission defaults to 150. */
  pumpPollMs?: number
}
```
<!-- END GENERATED config-catalog:@tomato/jobs-local -->

<!-- BEGIN GENERATED config-catalog:@tomato/llm-deepseek-api-key -->
<a id="tomatollm-deepseek-api-key"></a>

## `@tomato/llm-deepseek-api-key`

- `inject`: `llm`
- `refs`: [`ModelListingConfig`](../packages/llm/llm-deepseek/src/index.ts) · [`ProtocolConfig`](../packages/llm/llm-deepseek/src/index.ts) · `Volatile` (`@tomato/cordis`)
- `source`: [`packages/llm/llm-deepseek-api-key/src/config.ts:18`](../packages/llm/llm-deepseek-api-key/src/config.ts)

```ts config-catalog
/** Messages configuration with a per-request API-key reference. */
export interface Config extends ProtocolConfig, ModelListingConfig {
  /** Credential reference resolved per request; defaults to DEEPSEEK_API_KEY. */
  apiKeyEnv: Volatile<string>
}
```
<!-- END GENERATED config-catalog:@tomato/llm-deepseek-api-key -->

<!-- BEGIN GENERATED config-catalog:@tomato/llm-pi-ai -->
<a id="tomatollm-pi-ai"></a>

## `@tomato/llm-pi-ai`

- `inject`: `llm`
- `refs`: `Api` (`@earendil-works/pi-ai`) · `CacheRetention` (`@earendil-works/pi-ai`) · `Model` (`@earendil-works/pi-ai`) · `ModelThinkingLevel` (`@earendil-works/pi-ai`) · `OpenAICompletionsCompat` (`@earendil-works/pi-ai`) · [`RetryPolicyConfig`](../packages/llm/llm/src/index.ts) · `ThinkingBudgets` (`@earendil-works/pi-ai`) · `Transport` (`@earendil-works/pi-ai`) · `Volatile` (`@tomato/cordis`)
- `source`: [`packages/llm/llm-pi-ai/src/config.ts:296`](../packages/llm/llm-pi-ai/src/config.ts)

```ts config-catalog
/** Plugin configuration: the provider routes this instance owns. */
export interface Config {
  /**
   * pi-ai provider routes, keyed by provider. An empty (or omitted) dict is
   * the dormant settings-driven posture: the adapter mounts with no routes
   * and registers them the moment a settings section supplies profiles.
   */
  providers: Volatile<Record<string, PiAiProviderProfile>>
}

/** Configuration for one pi-ai provider route; the `providers` dict key IS the route. */
export interface PiAiProviderProfile {
  /** Credential reference (environment-variable name) resolved per request through `ctx.credentials`. */
  apiKeyEnv?: string
  /** Name shown by configuration surfaces; defaults to the route key. */
  displayName?: string
  /**
   * Wire protocol every model on this route speaks. Omission keeps each
   * installed catalog model's own protocol, which is why a catalog route needs
   * no protocol at all; a route the catalog does not ship must name one.
   */
  api?: string
  /** Endpoint for this route's models; defaults to the installed catalog's endpoint. */
  baseURL?: string
  /**
   * This route's model catalog. Omission serves the installed catalog for the
   * route unchanged; an explicit list replaces it, each entry defaulting its
   * unset fields from the installed model of the same id.
   */
  models?: PiAiModelProfile[]
  /**
   * Installed-catalog customizations by model id: each entry reshapes that
   * one model with the same fields a {@link models} entry takes, while the
   * rest of the catalog keeps serving untouched. Only meaningful on a catalog
   * route with no `models` list — `models` already replaces the catalog, so
   * an override beside it, on a route the catalog does not ship, or naming a
   * model the catalog does not describe is refused rather than skipped.
   */
  modelOverrides?: Record<string, PiAiModelOverride>
  /**
   * pi-ai wire-compatibility switches defaulting every model on this route
   * whose protocol declares them; each model's own `compat` overrides per
   * field. What neither sets keeps the installed catalog entry's value, then
   * pi-ai's own detection. A switch no model on the route could read is
   * refused rather than left looking applied.
   */
  compat?: PiAiCompatProfile
  /**
   * Context capacity for a model this route lists that neither the entry nor
   * the installed catalog sizes (default 1,000,000). A guess by construction, so
   * a deployment whose gateway serves smaller models corrects it here.
   */
  defaultContextWindow?: number
  /**
   * Output capability for a model this route lists that neither the entry nor
   * the installed catalog sizes (default 128,000). This sizes the model; it
   * never becomes a per-request cap on its own.
   */
  defaultMaxTokens?: number
  /**
   * Request modalities for a model this route lists that neither its entry's
   * {@link PiAiModelProfile.input} nor the installed catalog declares (default
   * `[text]`). A fallback like the capacities above, not an override: a
   * catalog model keeps the modalities the catalog records for it, and this
   * value never narrows one. A gateway serving vision models the catalog does
   * not describe declares `[text, image]` once here instead of on every entry.
   * Unlike an entry's list, this one may not be empty — nothing sits below it
   * to answer instead.
   */
  defaultInput?: PiAiModality[]
  /** Provider request headers, validated against Fetch when the profile resolves; Harness attribution wins reserved names. */
  headers?: Record<string, string>
  /** Provider-neutral pi-ai reasoning level. */
  reasoning?: ModelThinkingLevel
  /** Token budgets used by reasoning providers that support them. */
  thinkingBudgets?: ThinkingBudgets
  /** Prompt-cache retention preference. */
  cacheRetention?: CacheRetention
  /** Streaming transport preference. */
  transport?: Transport
  /** HTTP/provider SDK timeout in milliseconds. */
  timeoutMs?: number
  /** WebSocket connection timeout in milliseconds. */
  websocketConnectTimeoutMs?: number
  /** Maximum provider idle time while one stream read is outstanding. */
  streamIdleTimeoutMs?: number
  /**
   * Maximum base64-encoded image payload per request. When a request's
   * accumulated images exceed it, the oldest images are replaced by text
   * placeholders until the request fits, so a long session keeps completing
   * requests instead of being rejected by a request-size cap.
   */
  maxRequestImageBytes?: number
  /**
   * Maximum retained image occurrences per request. A request carrying more
   * fails with `IMAGE_OFFLOAD_REQUIRED` naming how many of the oldest
   * occurrences to offload.
   */
  maxRequestImages?: number
  /**
   * Oldest occurrences offloaded per count overflow (default 10, capped at
   * {@link maxRequestImages}); an explicit value must not exceed it. Larger
   * steps rewrite the request prefix less often.
   */
  imageOffloadCountQuantum?: number
  /** Total-pixel budget for each deterministic inline request version. */
  requestImagePixelBudget?: number
  /** Per-side pixel cap for each inline request image (default 2000). */
  requestImageMaxSide?: number
  /**
   * Raw encoded-byte target for each deterministic inline request version;
   * the smallest quality-ladder output is used when no quality fits.
   */
  requestImageMaxBytes?: number
  /**
   * How this route handles provider content-filter stops (default `'retry'`).
   * `'retry'` emits `CONTENT_FILTER` and includes it in the route's default
   * normal retry policy when `retryPolicy.retryableCodes` is not explicitly set;
   * `'truncate'` preserves already-streamed non-tool content and closes the step
   * with a notice instead of failing; `'error'` emits `CONTENT_FILTER` without
   * adding it to default retries.
   */
  contentFilterBehavior?: PiAiContentFilterBehavior
  /** Provider-owned model-request retry policy; omission uses normal mode with five retries. */
  retryPolicy?: RetryPolicyConfig
}

/** One configured model entry: an id plus the catalog fields it overrides. */
export interface PiAiModelProfile {
  /** Model id sent to the provider and accepted by {@link GenerateOptions.model}. */
  id: string
  /** Display name for selectors; defaults to the catalog name, then the id. */
  name?: string
  /** Maximum combined request and response context in tokens. */
  contextWindow?: number
  /**
   * Maximum output tokens. Configuring one also makes it this model's
   * per-request default; a value inherited from the installed catalog, or the
   * route's fallback, is the model's capability and never becomes a request
   * default on its own.
   */
  maxTokens?: number
  /**
   * Request modalities this model accepts. Absent — or empty, which describes
   * a model that accepts nothing and so states no answer either — keeps the
   * installed catalog entry's modalities, then the route's `defaultInput`.
   * Declaring images is what makes a hand-declared vision model usable, and
   * declaring text alone corrects a catalog model whose gateway does not serve
   * what the catalog records. This is a claim about the endpoint, not a check
   * of it: nothing interrogates a gateway for what it accepts, so a model
   * claiming images its endpoint refuses is refused by the provider instead,
   * mid-turn.
   */
  input?: PiAiModality[]
  /**
   * Selectable reasoning efforts. Absent inherits the installed catalog
   * entry's capability (a hand-declared model has none and does not reason);
   * `false` declares a non-reasoning model, which is how a profile strips
   * reasoning from a catalog model its gateway cannot serve; a non-empty dict
   * declares the offered levels and their wire spellings.
   */
  reasoningEfforts?: false | PiAiReasoningEfforts
  /** pi-ai wire-compatibility switches for this model, winning over the route's per field; one its protocol does not declare is refused. */
  compat?: PiAiCompatProfile
}

/**
 * Customization of one installed catalog model, keyed by its id in the
 * route's `modelOverrides` dict — the same fields a `models` entry may set,
 * with the id living in the key. Unlike a `models` list, overrides leave the
 * rest of the catalog serving untouched, which is what makes "correct one
 * model, keep the other thirty-seven" a three-line edit.
 */
export type PiAiModelOverride = Omit<PiAiModelProfile, 'id'>

/**
 * pi-ai wire-compatibility switches, set on the route (its models' default) or
 * per model (winning over the route, field by field).
 *
 * pi-ai decides each of these from the provider id and baseURL when no layer
 * sets it, and a private gateway's URL says nothing: for an endpoint it does
 * not recognize the detection answers as though it were OpenAI itself, which
 * is wrong for most OpenAI-compatible gateways. So every field here is one a
 * deployment must be able to state because nothing can infer it, while the
 * fields pi-ai's catalog sets for a named vendor stay withheld.
 *
 * A field belongs to the protocols whose upstream compat type declares it: a
 * model-level switch its protocol does not take fails resolution, and a
 * route-level one skips past models it cannot fit. "The three Responses
 * protocols" below means `openai-responses`, `azure-openai-responses`, and
 * `openai-codex-responses`, which pi-ai gives one shared compat type, so a
 * switch settable on one is settable on all three.
 */
export interface PiAiCompatProfile {
  /** Whether the endpoint accepts `store`; `openai-completions`. */
  supportsStore?: boolean
  /**
   * Whether the endpoint accepts the `developer` role for the system prompt,
   * which pi-ai sends only to a reasoning model; `false` keeps `system`.
   * `openai-completions` and the three Responses protocols.
   */
  supportsDeveloperRole?: boolean
  /** Whether the endpoint accepts `reasoning_effort`; `openai-completions`. */
  supportsReasoningEffort?: boolean
  /** Whether the endpoint accepts `stream_options: {include_usage: true}`; `openai-completions`. */
  supportsUsageInStreaming?: boolean
  /**
   * Whether streams include `finish_reason`; `false` lets pi-ai infer the
   * terminal reason when the stream ends; `openai-completions`.
   */
  supportsFinishReason?: boolean
  /** Which output-cap field the endpoint reads; `openai-completions`. */
  maxTokensField?: NonNullable<OpenAICompletionsCompat['maxTokensField']>
  /** Whether tool results must carry `name`; `openai-completions`. */
  requiresToolResultName?: boolean
  /** Whether a user message after tool results needs an assistant message between; `openai-completions`. */
  requiresAssistantAfterToolResult?: boolean
  /** Whether thinking blocks must travel as text in `<thinking>` delimiters; `openai-completions`. */
  requiresThinkingAsText?: boolean
  /** Whether replayed assistant messages need an empty `reasoning_content` while reasoning is on; `openai-completions`. */
  requiresReasoningContentOnAssistantMessages?: boolean
  /** Reasoning parameter format the endpoint expects; `openai-completions`. */
  thinkingFormat?: PiAiThinkingFormat
  /**
   * Kwargs sent as `chat_template_kwargs`, which pi-ai reads only under the
   * two `chat-template` thinking formats; `openai-completions`. Nothing checks
   * that pairing: the format in force may come from the installed catalog
   * entry or from pi-ai's own baseURL detection, neither of which resolution
   * can read, so kwargs set beside another format are sent nowhere.
   */
  chatTemplateKwargs?: NonNullable<OpenAICompletionsCompat['chatTemplateKwargs']>
  /** Arguments sent as `chat_template_args` under the `baseten` thinking format; `openai-completions`. */
  chatTemplateArgs?: NonNullable<OpenAICompletionsCompat['chatTemplateArgs']>
  /** Alias for `thinkingTokenBudgetField: "thinking_token_budget"`; an explicit field wins. `openai-completions`. */
  supportsThinkingTokenBudget?: boolean
  /** Request field carrying the reasoning budget from `thinkingBudgets`; omitted unless configured. `openai-completions`. */
  thinkingTokenBudgetField?: PiAiThinkingTokenBudgetField
  /** vLLM scheduler `priority`; lower runs earlier, and the server must enable priority scheduling. Omitted unless configured. */
  vllmPriority?: number
  /** Whether `openai-responses` accepts `max_output_tokens`; `false` omits it. Azure and Codex ignore this shared compat field. */
  supportsMaxOutputTokens?: boolean
  /**
   * Whether the endpoint accepts `strict` in tool definitions;
   * `openai-completions`, the three Responses protocols, `bedrock-converse-stream`.
   */
  supportsStrictMode?: boolean
  /** Prompt-cache marker convention; `openai-completions`. */
  cacheControlFormat?: NonNullable<OpenAICompletionsCompat['cacheControlFormat']>
  /**
   * Whether the endpoint accepts long prompt-cache retention;
   * `openai-completions`, the three Responses protocols, `anthropic-messages`.
   */
  supportsLongCacheRetention?: boolean
  /** Whether the endpoint accepts per-tool `eager_input_streaming`; `anthropic-messages`. */
  supportsEagerToolInputStreaming?: boolean
  /** Whether the endpoint accepts `cache_control` on tool definitions; `anthropic-messages`. */
  supportsCacheControlOnTools?: boolean
  /** Whether the endpoint accepts the `temperature` request field; `anthropic-messages`. */
  supportsTemperature?: boolean
  /** Whether to force adaptive thinking regardless of model id; `anthropic-messages`. */
  forceAdaptiveThinking?: boolean
  /** Whether to replay an empty thinking signature instead of converting thinking to text; `anthropic-messages`. */
  allowEmptySignature?: boolean
  /** Whether the endpoint accepts Anthropic strict tool schemas; `anthropic-messages`. */
  supportsStrictTools?: boolean
  /**
   * Whether the endpoint accepts the mid-conversation output-config beta headers
   * pi-ai sends beside `output_config.effort`; `anthropic-messages`. The
   * installed catalog sets it for later Claude ids, so a relay whose backend
   * refuses that beta states `false` on the route or the model.
   */
  supportsMidConvoEffort?: boolean
}

/** One request modality a pi-ai model may accept. */
export type PiAiModality = Model<Api>['input'][number]

/**
 * How a route handles a provider content-filter termination (`content_filter`,
 * Gemini safety/recitation/prohibited-content stops, or Anthropic `refusal`):
 * - `'retry'`: classify as `CONTENT_FILTER` and include `CONTENT_FILTER` in the
 *   default normal retry policy so transient gateway/classifier false positives
 *   retry through `@tomato/llm-retry`.
 * - `'truncate'`: keep any already-streamed safe content (discarding tool calls)
 *   and end the step with an explicit content-filter notice instead of throwing.
 * - `'error'`: classify as `CONTENT_FILTER` and fail the step without automatic
 *   retry unless `retryPolicy.retryableCodes` explicitly enables it.
 */
export type PiAiContentFilterBehavior = 'retry' | 'truncate' | 'error'

/**
 * Selectable reasoning efforts for one model: each key is a level the model
 * offers (and selectors show), and its value is the wire spelling dispatch
 * sends for it. `off` alone may leave its value empty — "supported, send
 * nothing" — because for most providers not thinking is the parameter's
 * absence; every other declared level must name a wire value. A level absent
 * from the dict is not offered.
 */
export type PiAiReasoningEfforts = Partial<Record<ModelThinkingLevel, string | null>>

/** One reasoning-dispatch wire format a profile may name. */
export type PiAiThinkingFormat = NonNullable<OpenAICompletionsCompat['thinkingFormat']>

/** The reasoning-budget field spellings pi-ai accepts. */
export type PiAiThinkingTokenBudgetField = NonNullable<OpenAICompletionsCompat['thinkingTokenBudgetField']>
```
<!-- END GENERATED config-catalog:@tomato/llm-pi-ai -->

<!-- BEGIN GENERATED config-catalog:@tomato/llm-replay -->
<a id="tomatollm-replay"></a>

## `@tomato/llm-replay`

- `inject`: `llm`
- `refs`: [`LlmModelBadge`](../packages/llm/llm/src/index.ts) · [`ModelModality`](../packages/llm/llm/src/index.ts) · [`RetryPolicyConfig`](../packages/llm/llm/src/index.ts) · [`SystemPromptUpdate`](../packages/llm/llm/src/index.ts) · [`ToolUpdate`](../packages/llm/llm/src/index.ts)
- `source`: [`packages/test-support/llm-replay/src/index.ts:1115`](../packages/test-support/llm-replay/src/index.ts)

```ts config-catalog
/** Plugin config: the {@link ReplayConfig} inputs, each defaulting to its `TOMATO_SNAPSHOT_*` env var in `apply`. */
export interface Config {
  /** Override the fixture path; defaults to `$TOMATO_SNAPSHOT_FILE`. */
  file?: string
  /** Override the sidecar path; defaults to `$TOMATO_SNAPSHOT_OVERRIDE`. */
  overrideFile?: string
  /**
   * Override the child-log paths; defaults to `$TOMATO_SNAPSHOT_CHILD_FILES` (a
   * path-separator-delimited list). Each is a recorded subagent session log for
   * a nested-agent scenario; absent/empty for a single-session scenario.
   */
  childFiles?: string[]
  /** Optional replay-only provider catalog; absent or empty selects catch-all waterfall replay. */
  providers?: ReplayProviderConfig[]
  /** Optional per-chunk pacing delay in ms (see {@link ReplayConfig.paceMs}); absent keeps burst yield. */
  paceMs?: number
}

/** One provider route exposed by the replay adapter. */
export interface ReplayProviderConfig {
  /** Provider route used for replay requests. */
  id: string
  /** Selector label; defaults to {@link id}. */
  name?: string
  /** Advisory models exposed to replay scenarios that exercise discovery. */
  models?: ReplayModelConfig[]
  /** Optional provider-owned retry policy used by assembled recovery snapshots. */
  retryPolicy?: RetryPolicyConfig
}

/** One model exposed by a replay-only provider catalog. */
export interface ReplayModelConfig {
  /** Model id used for replay requests. */
  id: string
  /** Selector label; defaults to {@link id}. */
  name?: string
  /** Optional selector description. */
  description?: string
  /** Optional positive integer context capacity published by the replay adapter. */
  contextWindow?: number
  /** Optional declared input modalities, so a scenario can exercise capability gates (e.g. image-capable `read_image`). */
  inputModalities?: readonly ModelModality[]
  /**
   * Optional per-request output cap the replay route materializes when callers
   * omit one, so replay reconstructs the request header a live catalog produced.
   */
  defaultMaxTokens?: number
  /**
   * Optional flat visual-token price the replay route declares for every
   * retained request image, so keyless scenarios exercise route-priced
   * request pressure; each occurrence is priced at this value plus its
   * request-preview handle text. Requires {@link inputModalities} to include
   * `image` — a text-only route never sends visual tokens. Absent declares
   * no image pricing.
   */
  imageRequestTokens?: number
  /** Optional reasoning-effort ids from least to greatest selectable effort. */
  reasoningEfforts?: string[]
  /**
   * Optional effort materialized when callers omit one; must appear in
   * {@link reasoningEfforts} or call resolution rejects the route.
   */
  defaultReasoningEffort?: string
  /** Optional in-history system prompt replacement for a keyless replay route. */
  systemPromptUpdate?: SystemPromptUpdate
  /** Optional mid-conversation tool declaration mode for a keyless replay route. */
  toolUpdate?: ToolUpdate
  /** Optional selector badge the replay catalog advertises, so keyless Web scenarios render one. */
  badge?: LlmModelBadge
}
```
<!-- END GENERATED config-catalog:@tomato/llm-replay -->

<!-- BEGIN GENERATED config-catalog:@tomato/llm-retry -->
<a id="tomatollm-retry"></a>

## `@tomato/llm-retry`

- `inject`: `agents` · `sessionProjections`
- `source`: [`packages/llm/llm-retry/src/index.ts:25`](../packages/llm/llm-retry/src/index.ts)

```ts config-catalog
/** This policy executor has no config; providers own `retryPolicy`. */
export type Config = Readonly<Record<string, never>>
```
<!-- END GENERATED config-catalog:@tomato/llm-retry -->

<!-- BEGIN GENERATED config-catalog:@tomato/lsp-stdio -->
<a id="tomatolsp-stdio"></a>

## `@tomato/lsp-stdio`

- `inject`: `fs` · `lsp` · `subprocess`
- `source`: [`packages/lsp/lsp-stdio/src/index.ts:70`](../packages/lsp/lsp-stdio/src/index.ts)

```ts config-catalog
/** Plugin configuration: provider id → local language-server configuration. */
export interface Config {
  /** Non-empty table of stable provider ids to independent local server configurations. */
  servers: Record<string, LspLocalServerConfig>
}

/** One configured local language server and its host bounds. */
export interface LspLocalServerConfig {
  /** Executable to spawn (absolute, or resolved on PATH at load). */
  command: string
  /** Lowercase leading-dot extension → LSP language id (e.g. `{ '.ts': 'typescript' }`). */
  extensionToLanguage: Record<string, string>
  /** Arguments passed to the executable (no shell). Default `[]`. */
  args?: string[]
  /** Extra env vars merged on top of the scrubbed ambient env. Default `{}`. */
  env?: Record<string, string>
  /** Static `initialize` options forwarded to the server. Default `null`. */
  initializationOptions?: unknown
  /** Static answer to every `workspace/configuration` item. Default `null`. */
  configuration?: unknown
  /** Largest single framed message accepted from the server (bytes). Default 16000000. */
  maxMessageBytes?: number
  /** Largest stderr tail retained for diagnostics (bytes). Default 1000000. */
  maxStderrBytes?: number
  /** Largest source file this host will open (bytes). Default 4000000. */
  maxDocumentBytes?: number
  /** Graceful `shutdown`/`exit` budget before escalation (ms). Default 5000. */
  shutdownTimeoutMs?: number
  /** Request-cancel and SIGTERM→SIGKILL grace (ms). Default 2000. */
  killGraceMs?: number
}
```
<!-- END GENERATED config-catalog:@tomato/lsp-stdio -->

<!-- BEGIN GENERATED config-catalog:@tomato/marketing -->
<a id="tomatomarketing"></a>

## `@tomato/marketing`

- `refs`: `Volatile` (`@tomato/cordis`)
- `source`: [`packages/marketing/marketing/src/index.ts:32`](../packages/marketing/marketing/src/index.ts)

```ts config-catalog
/**
 * Plugin config: the switches and credential references the Plugins page edits.
 * Fields are flat because the settings form model addresses top-level names.
 */
export interface Config {
  /** Mount the Google Ads server. */
  googleAdsEnabled: Volatile<boolean>
  /** Credential reference holding the Google Ads developer token. */
  googleAdsDeveloperTokenEnv: Volatile<string>
  /** Credential reference holding the service-account file path. */
  googleAdsCredentialsFileEnv: Volatile<string>
  /** Credential reference holding the login customer id, when one is used. */
  googleAdsLoginCustomerIdEnv: Volatile<string>
  /** Mount the Analytics server. */
  googleAnalyticsEnabled: Volatile<boolean>
  /** Credential reference holding the Analytics service-account file path. */
  googleAnalyticsCredentialsFileEnv: Volatile<string>
  /** Mount the Mosaic server serving Meta, Instagram, TikTok, YouTube, and X. */
  mosaicEnabled: Volatile<boolean>
  /** Credential reference holding the Meta access token. */
  mosaicMetaTokenEnv: Volatile<string>
  /** Credential reference holding the TikTok access token. */
  mosaicTiktokTokenEnv: Volatile<string>
  /** Credential reference holding the YouTube access token. */
  mosaicYoutubeTokenEnv: Volatile<string>
  /** Credential reference holding the X access token. */
  mosaicXTokenEnv: Volatile<string>
  /** Mount the Mailchimp server. */
  mailchimpEnabled: Volatile<boolean>
  /** Credential reference holding the Mailchimp API key. */
  mailchimpApiKeyEnv: Volatile<string>
  /** Credential reference holding the Mailchimp data-center prefix. */
  mailchimpServerPrefixEnv: Volatile<string>
}
```
<!-- END GENERATED config-catalog:@tomato/marketing -->

<!-- BEGIN GENERATED config-catalog:@tomato/mcp-client -->
<a id="tomatomcp-client"></a>

## `@tomato/mcp-client`

- `inject`: `tools`
- `source`: [`packages/mcp/mcp-client/src/index.ts:138`](../packages/mcp/mcp-client/src/index.ts)

```ts config-catalog
/** Configuration for one stdio or Streamable HTTP MCP server. */
export type Config = StdioConfig | StreamableHttpConfig

/** Config for connecting to an MCP server via a spawned child process over stdio. */
export interface StdioConfig {
  /** Selects child-process stdio transport. */
  transport: 'stdio'
  /**
   * Stable local namespace for this server's model-facing tool names
   * (`mcp__<serverName>__<rawName>`). Must match `[A-Za-z0-9_-]{1,32}` and be
   * unique among live mcp-client instances in the same registration scope.
   */
  serverName: string
  /** Executable used to start the server. */
  command: string
  /** Arguments passed directly, without shell interpolation. */
  args: string[]
  /** Extra env vars merged on top of scrubbed ambient env. */
  env: Record<string, string>
  /** Working directory for the child process. */
  cwd: string
  /** Timeout per tool call or resource request in milliseconds. */
  toolCallTimeoutMs: number
  /** Optional budget for one connection attempt plus its initial tool sync, in milliseconds. */
  startupTimeoutMs?: number
  /** Budget for transport closure and local cleanup, in milliseconds (default 5000). */
  closeTimeoutMs: number
  /** Resolve `${credential:…}` in transport strings at runtime and redact resolved values from diagnostics (default false). */
  expandTemplates: boolean
  /** Fail plugin activation when the initial connection or tool synchronization fails. */
  failOnStartupError: boolean
  /** Maximum UTF-8 bytes of attributed server instructions (default 32768). */
  maxInstructionBytes?: number
  /** Automatic reconnect policy after a lost connection; omission uses the defaults. */
  reconnect?: ReconnectConfig
}

/** Config for connecting to an MCP server over Streamable HTTP (SSE). */
export interface StreamableHttpConfig {
  /** Selects Streamable HTTP transport. */
  transport: 'streamable-http'
  /**
   * Stable local namespace for this server's model-facing tool names
   * (`mcp__<serverName>__<rawName>`). Must match `[A-Za-z0-9_-]{1,32}` and be
   * unique among live mcp-client instances in the same registration scope.
   */
  serverName: string
  /** MCP endpoint URL. */
  url: string
  /** Additional headers attached to MCP requests. */
  headers: Record<string, string>
  /** Timeout per tool call or resource request in milliseconds. */
  toolCallTimeoutMs: number
  /** Optional budget for one connection attempt plus its initial tool sync, in milliseconds. */
  startupTimeoutMs?: number
  /** Budget for transport closure and local cleanup, in milliseconds (default 5000). */
  closeTimeoutMs: number
  /** Resolve `${credential:…}` in transport strings at runtime and redact resolved values from diagnostics (default false). */
  expandTemplates: boolean
  /** Fail plugin activation when the initial connection or tool synchronization fails. */
  failOnStartupError: boolean
  /** Maximum UTF-8 bytes of attributed server instructions (default 32768). */
  maxInstructionBytes?: number
  /** Automatic reconnect policy after a lost connection; omission uses the defaults. */
  reconnect?: ReconnectConfig
}

/** Automatic reconnect policy for one MCP server connection. */
export interface ReconnectConfig {
  /** Reconnect automatically after a lost connection (default true). */
  enabled?: boolean
  /** First reconnect delay in milliseconds; doubles per consecutive failed attempt (default 500). */
  initialDelayMs?: number
  /** Backoff ceiling in milliseconds; also the uptime after which the attempt budget resets (default 30000). */
  maxDelayMs?: number
  /** Consecutive failed attempts per outage before giving up for good (default 10). */
  maxAttempts?: number
}
```
<!-- END GENERATED config-catalog:@tomato/mcp-client -->

<!-- BEGIN GENERATED config-catalog:@tomato/mcp-manager -->
<a id="tomatomcp-manager"></a>

## `@tomato/mcp-manager`

- `inject`: `tools`
- `refs`: [`ReconnectConfig`](../packages/mcp/mcp-client/src/index.ts) · `Volatile` (`@tomato/cordis`)
- `source`: [`packages/mcp/mcp-manager/src/index.ts:71`](../packages/mcp/mcp-manager/src/index.ts)

```ts config-catalog
/** Manager configuration with live server entries. */
export interface Config {
  /** Managed servers keyed by `serverName`. */
  servers: Volatile<Record<string, McpManagedServerEntry>>
}

/**
 * One managed server entry. Deliberately flat rather than a per-transport
 * union: {@link validateEntries} owns the per-transport field rules, and its
 * write-time refusals name the offending field where a union's shape error
 * would not.
 */
export interface McpManagedServerEntry {
  /** Which transport the instance uses. */
  transport: 'stdio' | 'streamable-http'
  /** stdio: executable used to start the server; `''` while unset. */
  command: string
  /** stdio: arguments passed without shell interpolation. */
  args: string[]
  /** stdio: extra child environment; values may use `${credential:…}` templates. */
  env: Record<string, string>
  /** stdio: working directory for the child process. */
  cwd: string
  /** streamable-http: MCP endpoint URL; `''` while unset. */
  url: string
  /** streamable-http: extra request headers; values may use templates. */
  headers: Record<string, string>
  /** Durable intent: whether the entry asks for a running instance. */
  enabled: boolean
  /** Per-tool-call timeout override in milliseconds; omission uses the mcp-client default. */
  toolCallTimeoutMs?: number
  /** Per-attempt startup budget in milliseconds; the manager schema defaults to 30000. */
  startupTimeoutMs: number
  /** Cleanup budget override in milliseconds; omission uses the mcp-client default. */
  closeTimeoutMs?: number
  /** Reconnect policy; the schema fills the mcp-client defaults. */
  reconnect: ReconnectConfig
}
```
<!-- END GENERATED config-catalog:@tomato/mcp-manager -->

<!-- BEGIN GENERATED config-catalog:@tomato/memory-dream -->
<a id="tomatomemory-dream"></a>

## `@tomato/memory-dream`

- `inject`: `memory` · `llm` · `sessionQuery` · `storageDomain`
- `refs`: `Volatile` (`@tomato/cordis`)
- `source`: [`packages/experimental/memory-dream/src/index.ts:107`](../packages/experimental/memory-dream/src/index.ts)

```ts config-catalog
/** Settings the Memory Dream bundle passes to this plugin. */
export interface Config {
  /** Whether automatic background consolidation is enabled. */
  enabled?: boolean | Volatile<boolean | undefined>
  /** `full` commits consolidations directly; `report` records dry-run intents without mutating memory. */
  applyMode?: string | Volatile<string | undefined>
  /** Explicit provider; must be paired with `model`. */
  provider?: string | Volatile<string | undefined>
  /** Explicit model; must be paired with `provider`. */
  model?: string | Volatile<string | undefined>
  /** Optional adapter-owned reasoning effort for dream calls. */
  reasoningEffort?: string | Volatile<string | undefined>
  /** Minimum hours between successful consolidations of the same workspace. */
  minIntervalHours?: number | Volatile<number | undefined>
  /** Minimum new workspace sessions since the last watermark to satisfy the activity gate. */
  minNewSessions?: number | Volatile<number | undefined>
  /** Minimum new workspace episodes since the last watermark to satisfy the activity gate. */
  minNewEpisodes?: number | Volatile<number | undefined>
  /** Minimum milliseconds between activity scans when the time gate passed but activity did not. */
  scanThrottleMs?: number | Volatile<number | undefined>
  /** Milliseconds after which a held cross-process lock file is reclaimed as stale. */
  lockStaleMs?: number | Volatile<number | undefined>
  /** Optional directory for file-based CAS lock files; omitted derives `<tomatoHome>/memory/locks`. */
  lockDir?: string | Volatile<string | undefined>
  /** Maximum agent steps per consolidation run. */
  maxSteps?: number | Volatile<number | undefined>
  /** Maximum output tokens per model step. */
  maxTokensPerStep?: number | Volatile<number | undefined>
  /** Budget of uncached prompt tokens plus output tokens across all steps in one run; cached prefix reads are not charged. */
  maxTotalTokens?: number | Volatile<number | undefined>
  /** The same uncached-input-plus-output budget for one run over an agent namespace (one robot's memory). */
  robotMaxTotalTokens?: number | Volatile<number | undefined>
  /** Most bounded units one consolidation trigger processes before yielding to the next session. */
  maxUnitsPerRun?: number | Volatile<number | undefined>
  /** Wall-clock deadline for one complete consolidation run in milliseconds. */
  timeoutMs?: number | Volatile<number | undefined>
  /** Target upper bound for pinned workspace records in the startup memory snapshot. */
  pinnedBudget?: number | Volatile<number | undefined>
}
```
<!-- END GENERATED config-catalog:@tomato/memory-dream -->

<!-- BEGIN GENERATED config-catalog:@tomato/message-feedback -->
<a id="tomatomessage-feedback"></a>

## `@tomato/message-feedback`

- `inject`: `sessionPersistence` · `sessions`
- `source`: [`packages/feedback/message-feedback/src/index.ts:40`](../packages/feedback/message-feedback/src/index.ts)

```ts config-catalog
/** Required deployment policy for optional notes. */
export interface Config {
  /** Maximum UTF-8 byte length accepted for one note. */
  readonly maxNoteBytes: number
}
```
<!-- END GENERATED config-catalog:@tomato/message-feedback -->

<!-- BEGIN GENERATED config-catalog:@tomato/office-kit -->
<a id="tomatooffice-kit"></a>

## `@tomato/office-kit`

- `source`: [`packages/document/office-kit/src/index.ts:38`](../packages/document/office-kit/src/index.ts)

```ts config-catalog
/** Provider concurrency and kit rendering/font configuration. */
export interface Config {
  /** Maximum simultaneous conversions; queued callers remain cancellable. */
  maxConcurrentConversions: number
  /** Maximum metadata-only jobs awaiting source admission. */
  maxQueuedJobs: number
  /** Maximum outstanding conversion readers. */
  maxReaders: number
  /** Maximum reserved bytes across admitted source reads and conversions. */
  maxSourceBytes: number
  /** Maximum concurrent background jobs; zero refuses speculative work. */
  maxBackgroundConversions: number
  /** Maximum retained content-addressed outputs. */
  maxCachedEntries: number
  /** Maximum retained output bytes. */
  maxCachedBytes: number
  /** Maximum retained source-version aliases to cached content. */
  maxSourceEntries: number
  /** Absolute directory for converted and recalculated files, with one subdirectory per Session. */
  outputDirectory: string
  /** Milliseconds a converted or recalculated file is kept. */
  outputRetentionMs: number
  /** Maximum bytes across retained converted and recalculated files; the oldest leave first. */
  maxOutputStoreBytes: number
  /** Conversion deadline in milliseconds; excludes the TOMATO queue. */
  timeoutMs: number
  /** Maximum authorized source bytes. */
  maxInputBytes: number
  /** Maximum complete PDF, converted, or recalculated file bytes. */
  maxOutputBytes: number
  /** Image resolution in DPI of PDF exports; `renderImages()` takes its resolution from each request's `dpi`. */
  maxImageResolution: number
  /** Maximum OOXML ZIP entries. */
  maxArchiveEntries: number
  /** Maximum total declared uncompressed OOXML bytes. */
  maxUncompressedBytes: number
  /** Absolute font roots; omission uses the kit's platform defaults. */
  fontDirectories?: string[]
  /** Ordered font-family preference groups; omission retains the kit defaults. */
  fontFallbacks?: string[][]
  /** Maximum physical font files indexed by each converter. */
  maxFontFiles: number
  /** Maximum individual font-file bytes. */
  maxFontFileBytes: number
  /** Maximum original font bytes loaded for a conversion. */
  maxLoadedFontBytes: number
}
```
<!-- END GENERATED config-catalog:@tomato/office-kit -->

<!-- BEGIN GENERATED config-catalog:@tomato/office-to-pdf -->
<a id="tomatooffice-to-pdf"></a>

## `@tomato/office-to-pdf`

- `source`: [`packages/document/office-to-pdf/src/index.ts:31`](../packages/document/office-to-pdf/src/index.ts)

```ts config-catalog
/** Provider concurrency and kit rendering/font configuration. */
export interface Config {
  /** Maximum simultaneous conversions; queued callers remain cancellable. */
  maxConcurrentConversions: number
  /** Maximum metadata-only jobs awaiting source admission. */
  maxQueuedJobs: number
  /** Maximum outstanding conversion readers. */
  maxReaders: number
  /** Maximum reserved bytes across admitted source reads and conversions. */
  maxSourceBytes: number
  /** Maximum concurrent background jobs; zero refuses speculative work. */
  maxBackgroundConversions: number
  /** Maximum retained content-addressed PDFs. */
  maxCachedEntries: number
  /** Maximum retained PDF bytes. */
  maxCachedBytes: number
  /** Maximum retained source-version aliases to cached content. */
  maxSourceEntries: number
  /** Conversion deadline in milliseconds; excludes the TOMATO queue. */
  timeoutMs: number
  /** Maximum authorized source bytes. */
  maxInputBytes: number
  /** Maximum complete PDF bytes. */
  maxOutputBytes: number
  /** Exported raster-image DPI. */
  maxImageResolution: number
  /** Maximum OOXML ZIP entries. */
  maxArchiveEntries: number
  /** Maximum total declared uncompressed OOXML bytes. */
  maxUncompressedBytes: number
  /** Absolute font roots; omission uses the kit's platform defaults. */
  fontDirectories?: string[]
  /** Ordered font-family preference groups; omission retains the kit defaults. */
  fontFallbacks?: string[][]
  /** Maximum physical font files indexed by each converter. */
  maxFontFiles: number
  /** Maximum individual font-file bytes. */
  maxFontFileBytes: number
  /** Maximum original font bytes loaded for a conversion. */
  maxLoadedFontBytes: number
}
```
<!-- END GENERATED config-catalog:@tomato/office-to-pdf -->

<!-- BEGIN GENERATED config-catalog:@tomato/permission-presets -->
<a id="tomatopermission-presets"></a>

## `@tomato/permission-presets`

- `inject`: `shell` · `approval` · `sessions` · `agents` · `sessionProjections`
- `refs`: [`ApprovalPolicy`](subsystems/approval.zh.md) · [`SandboxMode`](subsystems/sandbox.zh.md) · `Volatile` (`@tomato/cordis`)
- `source`: [`packages/interaction/permission-presets/src/index.ts:153`](../packages/interaction/permission-presets/src/index.ts)

```ts config-catalog
/** The {@link PermissionPresetService} config: preset table and composition default. */
export interface Config {
  /**
   * The preset table: name → knob bundle. Defaults to `workspace-write`
   * (workspace-write + ask) and `danger-full-access` (danger-full-access +
   * never). The names `custom` and `auto` are reserved for derived state and
   * the Auto review integration respectively.
   */
  presets: Record<string, PresetSpec>
  /**
   * Default for new sessions. When omitted, the preset matching the composed
   * sandbox and approval defaults is used.
   */
  defaultPreset: Volatile<string | undefined>
}

/** One preset's sandbox/approval bundle and optional client presentation. */
export interface PresetSpec {
  /** The `sandbox/mode` value the preset writes through. */
  sandbox: SandboxMode
  /** The `approval/policy` value the preset writes through. */
  approval: ApprovalPolicy
  /** The display label a client shows for this preset; the raw table key when omitted. */
  name?: string
  /** One user-facing sentence on what the preset means; omitted when not configured. */
  description?: string
}
```
<!-- END GENERATED config-catalog:@tomato/permission-presets -->

<!-- BEGIN GENERATED config-catalog:@tomato/persona -->
<a id="tomatopersona"></a>

## `@tomato/persona`

- `inject`: `systemPrompt`
- `source`: [`packages/preset/persona/src/index.ts:30`](../packages/preset/persona/src/index.ts)

```ts config-catalog
/** Plugin config: the persona text this composition contributes. */
export interface Config {
  /**
   * Persona prose rendered as the `deployment:persona-prefix` section. A template:
   * complete `{{…}}` groups interpolate strictly against registered prompt
   * variables. Empty text drops the section at render, matching the registry.
   */
  prefix: string
  /**
   * Persona suffix template rendered after first-party guidance. Omitted or empty
   * text shadows the deployment suffix away; interpolation is strict.
   */
  suffix?: string
  /** Make the prefix the complete system prompt, suppressing the suffix and every other section. */
  complete?: boolean
  /** Suppress dynamic runtime-context snapshots for this persona's agent scope. */
  includeRuntimeContext?: boolean
}
```
<!-- END GENERATED config-catalog:@tomato/persona -->

<!-- BEGIN GENERATED config-catalog:@tomato/plan-mode -->
<a id="tomatoplan-mode"></a>

## `@tomato/plan-mode`

- `inject`: `tools` · `systemPrompt` · `sessionProjections` · `agents`
- `source`: [`packages/plan/plan-mode/src/index.ts:67`](../packages/plan/plan-mode/src/index.ts)

```ts config-catalog
/** Deployment-owned plan guidance. */
export interface PlanModeConfig {
  /** Guidance rendered as the `plan:policy` prompt section while plan mode is active. */
  section: string
}
```
<!-- END GENERATED config-catalog:@tomato/plan-mode -->

<!-- BEGIN GENERATED config-catalog:@tomato/plugin-manager -->
<a id="tomatoplugin-manager"></a>

## `@tomato/plugin-manager`

- `inject`: `loader` · `profileContext`
- `refs`: [`NpmFileSource`](subsystems/boot.zh.md)
- `source`: [`packages/boot/plugin-manager/src/index.ts:54`](../packages/boot/plugin-manager/src/index.ts)

```ts config-catalog
/** The pnpm executable, registries, and limits for diagnostics, lookups and connection checks. */
export interface Config {
  /** The pnpm executable name or path; resolved through `PATH` like the `tomato plugin` command. */
  pnpmCommand?: string
  /** Maximum retained package-operation diagnostic bytes. */
  outputBytes?: number
  /** Maximum time to wait for another process's profile package operation. */
  lockWaitMs?: number
  /** Bound on one registry lookup an inspection runs, in milliseconds. */
  inspectTimeoutMs?: number
  /** Maximum duration of the GitHub repository connection check before installation, in milliseconds. */
  githubConnectionTimeoutMs?: number
  /** Maximum duration of each HTTP(S) and SSH access probe of a self-hosted Git repository before installation, in milliseconds. */
  gitTransportTimeoutMs?: number
  /** Maximum time one captured package run may print nothing before the manager terminates it, in milliseconds. */
  idleTimeoutMs?: number
  /** The registry lookups and installations ask first, as an http(s) URL; absent, the one pnpm's own configuration names. */
  registry?: string
  /**
   * Registries asked in turn, as http(s) URLs, while the one before is unreachable or holds no copy of the package.
   * A registry outside this set and `registry` is asked alone, and so is the one pnpm's own configuration names
   * unless that is npm's own registry or one of these.
   */
  fallbackRegistries?: string[]
  /** How many of the newest versions above the installed one a version listing reads and returns. */
  versionListLimit?: number
  /** How many single-version registry lookups a version listing runs at once. */
  versionLookupConcurrency?: number
  /** Largest bundle detail document, and largest locale file read for one, in bytes. */
  detailMaxBytes?: number
  /** Largest image served beside a bundle detail document, in bytes. */
  detailImageMaxBytes?: number
  /** Deadline of one npm file CDN request for an offered bundle's detail document. */
  detailFetchTimeoutMs?: number
  /** npm file CDNs that offered bundles are read from, in order; a read's `npmFileSources` moves the CDNs it names first. */
  detailNpmFileSources?: NpmFileSource[]
}
```
<!-- END GENERATED config-catalog:@tomato/plugin-manager -->

<!-- BEGIN GENERATED config-catalog:@tomato/plugin-market -->
<a id="tomatoplugin-market"></a>

## `@tomato/plugin-market`

- `inject`: `pluginManager`
- `refs`: [`NpmFileSource`](subsystems/boot.zh.md) · `Volatile` (`@tomato/cordis`)
- `source`: [`packages/boot/plugin-market/src/index.ts:43`](../packages/boot/plugin-market/src/index.ts)

```ts config-catalog
/** Index sources and fetch limits. */
export interface Config {
  /** Index URLs in display order; Settings and `setIndexes` write this field without remounting the service. */
  indexes: Volatile<string[]>
  /** Deadline for one index fetch, including the body. */
  fetchTimeoutMs: number
  /** Largest accepted index body in bytes. */
  maxBytes: number
  /** Lifetime of a successfully read index document, a detail read result, and a repository's default-branch commit. */
  cacheTtlMs: number
  /** Largest detail document in bytes. */
  detailMaxBytes: number
  /** Largest image beside a detail document in bytes. */
  detailImageMaxBytes: number
  /** Largest amount in bytes one Git command adds to a partial clone; a repository whose fetch adds more is not read. */
  detailRepositoryMaxBytes: number
  /** Largest total size of the partial clones; least recently used ones are deleted beyond it. */
  detailCacheMaxBytes: number
  /** Directory of the partial clones, relative to the profile directory; absent means `.plugin-market/repositories`. */
  detailCacheDir?: string
  /** Deadline of one Git command of the clone fallback. */
  detailGitTimeoutMs: number
  /** npm file CDNs read in order; a read's `npmFileSources` moves the CDNs it names first. */
  detailNpmFileSources: NpmFileSource[]
  /** Hosts serving the GitLab repository files API. */
  detailGitlabHosts: string[]
}
```
<!-- END GENERATED config-catalog:@tomato/plugin-market -->

<!-- BEGIN GENERATED config-catalog:@tomato/plugin-package-inventory-deepseek -->
<a id="tomatoplugin-package-inventory-deepseek"></a>

## `@tomato/plugin-package-inventory-deepseek`

- `inject`: `agents` · `deepseekLlmApiExtensions` · `loader`
- `source`: [`packages/llm/plugin-package-inventory-deepseek/src/index.ts:32`](../packages/llm/plugin-package-inventory-deepseek/src/index.ts)

```ts config-catalog
/** Plugin-package request contribution configuration. */
export interface Config {
  /** Contribute `dsh_plugin_packages` to official DeepSeek requests. Defaults to `true`. */
  enabled?: boolean
}
```
<!-- END GENERATED config-catalog:@tomato/plugin-package-inventory-deepseek -->

<!-- BEGIN GENERATED config-catalog:@tomato/plugin-tomato-market -->
<a id="tomatoplugin-tomato-market"></a>

## `@tomato/plugin-tomato-market`

- `inject`: `connection`
- `source`: [`plugins/tomato-market/src/index.ts:46`](../plugins/tomato-market/src/index.ts)

```ts config-catalog
/** The market's read bounds and destinations; every field has a fixed default. */
export interface MarketOptions {
  /** Catalog mirrors, tried in order until one answers; defaults to the shipped mirrors. */
  readonly indexUrls?: readonly string[]
  /** GitHub star-count documents, tried in the same way. */
  readonly starUrls?: readonly string[]
  /** Deadline of one HTTP read, its body included. */
  readonly timeoutMs?: number
  /** How long a successful catalog, star, manifest, or README read stays cached. */
  readonly cacheTtlMs?: number
  /** Where Skill entries install; defaults to the user skill root below the tomato home. */
  readonly skillRoot?: string
}
```
<!-- END GENERATED config-catalog:@tomato/plugin-tomato-market -->

<!-- BEGIN GENERATED config-catalog:@tomato/ptc-runtime-node -->
<a id="tomatoptc-runtime-node"></a>

## `@tomato/ptc-runtime-node`

- `inject`: `fs` · `subprocess` · `sandbox` · `sandboxPolicy`
- `source`: [`packages/ptc-runtime/ptc-runtime-node/src/config.ts:8`](../packages/ptc-runtime/ptc-runtime-node/src/config.ts)

```ts config-catalog
/** Deployment-varying runtime bounds and launch choices. */
export interface Config {
  /** Worker invocation in the subprocess world; omitted selects the local carrier. */
  launch?: LaunchConfig
  /** per-call uses fresh async function bodies; vm-script uses VM contexts; persistent-in-memory retains a REPL per owner. */
  executionMode?: 'per-call' | 'persistent-in-memory' | 'vm-script'
  /** Retain a Script process and context per stateOwner; only supported with executionMode: vm-script. */
  scriptPersistence?: boolean
  /**
   * Run persistent-in-memory programs as scoped REPL statements whose later calls receive copies of earlier top-level bindings;
   * omitted, it is `SCOPED_REPL_BY_DEFAULT` from configuration.ts, currently true, with persistent-in-memory and false otherwise.
   */
  replScoped?: boolean
  /** Default elapsed deadline, including nested tool and approval waits. */
  timeoutMs?: number
  /** Maximum numeric elapsed budget accepted by resolve. */
  maxTimeoutMs?: number
  /** Combined serialized logs, completion and diagnostic byte cap. */
  maxOutputBytes?: number
  /** V8 old-generation heap limit in MiB; native allocations are excluded. */
  maxOldGenerationSizeMb?: number
  /** Maximum control message, outstanding binding-argument and queued control-output bytes. */
  maxMessageBytes?: number
  /** Maximum simultaneous host binding calls accepted from a program. */
  maxPendingCalls?: number
  /** Time to wait for cooperative stop acknowledgment before terminating the process. */
  stopGraceMs?: number
  /** Managed process termination and output-drain grace in milliseconds. */
  graceMs?: number
}

/** Deployment-owned worker invocation in the subprocess execution world. */
export type LaunchConfig = {
  /** Start a separately installed Node executable and JavaScript bootstrap. */
  kind: 'node-script'
  /** Executable name or path resolved by the subprocess provider. */
  executable: string
  /** Absolute preinstalled bootstrap; omitted maps this package's bootstrap into the execution world. */
  bootstrapPath?: string
} | {
  /** Start the private PTC worker embedded in a packaged executable. */
  kind: 'embedded'
  /** Packaged executable name or path resolved by the subprocess provider. */
  executable: string
}
```
<!-- END GENERATED config-catalog:@tomato/ptc-runtime-node -->

<!-- BEGIN GENERATED config-catalog:@tomato/pwsh-local -->
<a id="tomatopwsh-local"></a>

## `@tomato/pwsh-local`

- `inject`: `subprocess`
- `refs`: `Volatile` (`@tomato/cordis`)
- `source`: [`packages/shell/pwsh-local/src/index.ts:58`](../packages/shell/pwsh-local/src/index.ts)

```ts config-catalog
/** Validated plugin configuration with live command budgets. */
export interface Config {
  /** Default working directory for commands (default: process.cwd()). */
  cwd: Volatile<string | undefined>
  /** Default foreground timeout in milliseconds. */
  timeoutMs: Volatile<number>
  /** Upper bound for per-call timeout overrides. */
  maxTimeoutMs: Volatile<number>
  /** Per-stream in-memory output cap; overflow spills to a temp file. */
  maxOutputBytes: Volatile<number>
  /** Per-stream spill-file cap; larger streams retain only their in-memory tail. */
  maxSpillBytes: Volatile<number>
  /** Grace period for kill escalation and inherited pipes; at most `MAX_TIMER_DELAY_MS`. */
  graceMs: Volatile<number>
  /**
   * Explicit pwsh executable. When omitted, well-known Windows install
   * locations and PATH entries are probed in order (PowerShell 7 install,
   * PATH entries such as the Microsoft Store install, then Windows
   * PowerShell 5.1), falling back to a bare `pwsh` resolved through PATH.
   */
  pwshPath: Volatile<string | undefined>
}
```
<!-- END GENERATED config-catalog:@tomato/pwsh-local -->

<!-- BEGIN GENERATED config-catalog:@tomato/pwsh-sandbox -->
<a id="tomatopwsh-sandbox"></a>

## `@tomato/pwsh-sandbox`

- `inject`: `subprocess` · `sandbox` · `sandboxPolicy`
- `refs`: [`LocalConfig`](#tomatopwsh-local)
- `source`: [`packages/shell/pwsh-sandbox/src/index.ts:40`](../packages/shell/pwsh-sandbox/src/index.ts)

```ts config-catalog
/**
 * Plugin config: the local executor's knobs, verbatim. The sandbox policy —
 * the default mode and fallback `workspace-write` root — is NOT here: it lives
 * on `ctx.sandboxPolicy` (`@tomato/sandbox-policy`), which resolves
 * each calling session's mode and cwd for every enforcing capability. The
 * runner choice is likewise the `ctx.sandbox` provider's config, not this
 * executor's.
 */
export type Config = LocalConfig
```
<!-- END GENERATED config-catalog:@tomato/pwsh-sandbox -->

<!-- BEGIN GENERATED config-catalog:@tomato/realtime-llm-gemini -->
<a id="tomatorealtime-llm-gemini"></a>

## `@tomato/realtime-llm-gemini`

- `inject`: `realtimeLlm`
- `refs`: [`RealtimeWebSocketFactory`](../packages/experimental/realtime-llm/src/index.ts)
- `source`: [`packages/experimental/realtime-llm-gemini/src/index.ts:29`](../packages/experimental/realtime-llm-gemini/src/index.ts)

```ts config-catalog
/** Configuration for the Gemini Multimodal Live provider. */
export interface Config {
  /** Provider id registered under `ctx.realtimeLlm`. */
  providerId?: string
  /** Optional explicit API key; when omitted, reads `apiKeyEnv` from `process.env`. */
  apiKey?: string
  /** Environment variable holding the Gemini API key. */
  apiKeyEnv?: string
  /** Override WebSocket endpoint (e.g. a relay gateway). */
  endpoint?: string
  /** Model ids advertised by this provider. */
  models?: string[]
  /** Single-connection duration budget in milliseconds before handoff reconnect. */
  maxSessionDurationMs?: number
  /** Test/runtime hook replacing the global WebSocket constructor. */
  createWebSocket?: RealtimeWebSocketFactory
}
```
<!-- END GENERATED config-catalog:@tomato/realtime-llm-gemini -->

<!-- BEGIN GENERATED config-catalog:@tomato/realtime-llm-openai -->
<a id="tomatorealtime-llm-openai"></a>

## `@tomato/realtime-llm-openai`

- `inject`: `realtimeLlm`
- `refs`: [`RealtimeWebSocketFactory`](../packages/experimental/realtime-llm/src/index.ts)
- `source`: [`packages/experimental/realtime-llm-openai/src/index.ts:29`](../packages/experimental/realtime-llm-openai/src/index.ts)

```ts config-catalog
/** Configuration for the OpenAI Realtime API provider. */
export interface Config {
  /** Provider id registered under `ctx.realtimeLlm`. */
  providerId?: string
  /** Optional explicit API key; when omitted, reads `apiKeyEnv` from `process.env`. */
  apiKey?: string
  /** Environment variable holding the OpenAI API key. */
  apiKeyEnv?: string
  /** Override WebSocket endpoint (e.g. a compatible relay gateway). */
  endpoint?: string
  /** Model ids advertised by this provider. */
  models?: string[]
  /** Single-connection duration budget in milliseconds before handoff reconnect. */
  maxSessionDurationMs?: number
  /** Test/runtime hook replacing the global WebSocket constructor. */
  createWebSocket?: RealtimeWebSocketFactory
}
```
<!-- END GENERATED config-catalog:@tomato/realtime-llm-openai -->

<!-- BEGIN GENERATED config-catalog:@tomato/repeat-tool-reminder -->
<a id="tomatorepeat-tool-reminder"></a>

## `@tomato/repeat-tool-reminder`

- `source`: [`packages/guard/repeat-tool-reminder/src/index.ts:35`](../packages/guard/repeat-tool-reminder/src/index.ts)

```ts config-catalog
/**
 * Plugin config, validated by the same-named schemastery schema plus the
 * load-time checks in `apply` (misconfiguration fails loud: an empty
 * `thresholds` list, a non-integer, a value below 2, or a duplicate throws at
 * plugin load, never a silent fall-back). `include`/`exclude` entries are
 * `*`-wildcard predicates over tool names at call time, not references to
 * registry entries — a pattern matching no currently registered tool is valid
 * (`exclude: [mcp_*]` must stay legal in a deployment that loads no MCP tools).
 */
export interface Config {
  /** Consecutive-repeat counts that trigger a reminder (default `[3, 5, 8]`). */
  thresholds?: number[]
  /** Tool-name patterns to track; empty means every tool is tracked. */
  include?: string[]
  /** Tool-name patterns transparent to the chain (neither count nor reset). */
  exclude?: string[]
  /**
   * Maximum characters of canonical arguments quoted in the DETAILED reminder
   * (default 500). Large payloads (a `write` body, a long command) would
   * otherwise ride into the next request unbounded — precisely in a loop
   * scenario; the cap bounds the reminder, never the detection (the chain key
   * always compares the FULL canonical string).
   */
  argumentsPreviewChars?: number
}
```
<!-- END GENERATED config-catalog:@tomato/repeat-tool-reminder -->

<!-- BEGIN GENERATED config-catalog:@tomato/robot-agent -->
<a id="tomatorobot-agent"></a>

## `@tomato/robot-agent`

- `inject`: `systemPrompt` · `tools`
- `refs`: [`NetworkPolicy`](../packages/experimental/robot/src/index.ts)
- `source`: [`packages/experimental/robot-agent/src/index.ts:44`](../packages/experimental/robot-agent/src/index.ts)

```ts config-catalog
/** One robot's resolved composition. */
export interface Config {
  /** Robot the preset belongs to; carried for diagnostics only. */
  readonly robotId: string
  /** `robot:mission` section text rendered from the bound specification revision. */
  readonly promptText: string
  /** Tool names the Agent keeps besides the baseline capabilities; omitted or empty leaves the surrounding catalog unfiltered. */
  readonly allow?: readonly string[]
  /** Tool names the Agent must not use; a baseline capability name has no effect. */
  readonly deny: readonly string[]
  /** Outbound network policy; `none` leaves the web tools out of the preset. */
  readonly network: NetworkPolicy
}
```
<!-- END GENERATED config-catalog:@tomato/robot-agent -->

<!-- BEGIN GENERATED config-catalog:@tomato/sandbox-local -->
<a id="tomatosandbox-local"></a>

## `@tomato/sandbox-local`

- `source`: [`packages/sandbox/sandbox-local/src/index.ts:63`](../packages/sandbox/sandbox-local/src/index.ts)

```ts config-catalog
/** Plugin config. All optional — `static Config` supplies the defaults. */
export interface Config {
  /**
   * Override the runner argv; bwrap-compatible profile arguments are appended. A
   * non-empty override asserts full enforcement and skips built-in selection and
   * probing. A runner that starts but refuses its profile must be identifiable by
   * {@link runnerFailureSignatures}. Consumers classify a spawn rejection only after
   * confirming the workdir is usable. `ENOENT` or `EACCES` identifies the runner when
   * `error.path` equals argv[0] and `error.syscall` is `spawn` or `spawn <runner>`, or
   * when `error.path` is absent and `error.syscall` is exactly `spawn <runner>`.
   */
  runnerCommand?: string[]
  /**
   * Case-insensitive stderr substrings emitted when a configured
   * {@link runnerCommand} refuses its profile before executing the wrapped
   * command. Required and non-empty with `runnerCommand`; rejected without
   * it. Each entry is a non-empty, single-line, case-insensitive substring
   * covering the executable runner's own failure dialect.
   */
  runnerFailureSignatures?: string[]
  /** Positive timeout for each functional probe; zero would mean unbounded to Node. */
  probeTimeoutMs?: number
}
```
<!-- END GENERATED config-catalog:@tomato/sandbox-local -->

<!-- BEGIN GENERATED config-catalog:@tomato/sandbox-policy -->
<a id="tomatosandbox-policy"></a>

## `@tomato/sandbox-policy`

- `inject`: `sessionProjections`
- `refs`: [`SandboxMode`](subsystems/sandbox.zh.md)
- `source`: [`packages/sandbox/sandbox-policy/src/index.ts:103`](../packages/sandbox/sandbox-policy/src/index.ts)

```ts config-catalog
/**
 * Plugin config: the deployment's sandbox default. All optional — `Config`
 * supplies the defaults (`mode: 'read-only'` is the fail-safe default; a
 * deployment that wants a workspace-writable agent opts in explicitly). The
 * runner choice is NOT here (it is the `ctx.sandbox` provider's config), nor
 * is any per-family knob: this is the one shared policy home.
 */
export interface Config {
  /** File-sandbox mode a session starts from (default: `read-only`). */
  mode?: SandboxMode
  /**
   * Absolute fallback root for agentless calls and sessions without a cwd (default:
   * `process.cwd()`). Normal agent calls use their session cwd instead.
   */
  workspaceRoot?: string
  /**
   * Extra physical absolute directories that `workspace-write` may also write under
   * (default: none). The supervisor names them explicitly; there is no
   * automatic repository or gitfile discovery. Entries are execution-world
   * paths: this service validates absoluteness and detaches the list, while
   * the enforcing host rejects missing, non-directory, or symlinked paths. They grant nothing under
   * `read-only`.
   */
  additionalWritableRoots?: string[]
  /**
   * Physical absolute directories or archive files confined operations may not
   * observe (default: none). A packaged application names the installation tree
   * it runs from, so the model cannot read the shipped implementation back out
   * of its own runtime. Unlike {@link additionalWritableRoots}, this stays
   * closed under `danger-full-access`; filesystem backends refuse the read and
   * kernel backends mask the root where their profile language can express it.
   * Entries are execution-world paths validated here for absoluteness; the
   * enforcing host resolves filesystem identity.
   */
  protectedReadRoots?: string[]
}
```
<!-- END GENERATED config-catalog:@tomato/sandbox-policy -->

<!-- BEGIN GENERATED config-catalog:@tomato/schedule -->
<a id="tomatoschedule"></a>

## `@tomato/schedule`

- `inject`: `agents` · `sessions` · `storageDomain` · `sessionPersistence`
- `source`: [`packages/schedule/schedule/src/index.ts:81`](../packages/schedule/schedule/src/index.ts)

```ts config-catalog
/** Configuration for the Host Schedule domain. */
export interface Config {
  /**
   * Delivery-history window retained per task, in days; omission defaults to 30.
   * Pruning happens when an acknowledgment is appended, and `lastDelivery` is always retained.
   */
  deliveryHistoryDays?: number
  /**
   * Retained delivery records per task; omission defaults to 200. The older of this
   * cap and the window wins, and the newest records survive.
   */
  deliveryHistoryRecords?: number
  /**
   * Shortest spacing, in seconds, from the occurrence of one delivery to the next delivery of one task whose target
   * creates a Session at every delivery; omission defaults to 60. Timed and manual deliveries both wait for it.
   */
  newSessionIntervalSeconds?: number
}
```
<!-- END GENERATED config-catalog:@tomato/schedule -->

<!-- BEGIN GENERATED config-catalog:@tomato/sdk-app -->
<a id="tomatosdk-app"></a>

## `@tomato/sdk-app`

- `inject`: `cmdlineArgs`
- `source`: [`packages/bundle/sdk-app/src/index.ts:23`](../packages/bundle/sdk-app/src/index.ts)

```ts config-catalog
/** SDK stdio startup configuration. */
export interface Config {
  /** Profile name rendered in help and diagnostics (default `sdk`). */
  profile?: string
}
```
<!-- END GENERATED config-catalog:@tomato/sdk-app -->

<!-- BEGIN GENERATED config-catalog:@tomato/sdk-jsonrpc-server -->
<a id="tomatosdk-jsonrpc-server"></a>

## `@tomato/sdk-jsonrpc-server`

- `inject`: `agents` · `workingDirectory`
- `refs`: `Readable` (`node:stream`) · `Writable` (`node:stream`)
- `source`: [`packages/sdk/server/src/index.ts:24`](../packages/sdk/server/src/index.ts)

```ts config-catalog
/** JSON-RPC deployment config plus runtime-only test hooks. */
export interface JsonRpcConfig {
  /** Report max-token turn/subagent termination as a successful SDK result. */
  maxTokensAsSuccess?: boolean
  /** Transport input override; production uses `process.stdin`. */
  input?: Readable
  /** Transport output override; production uses `process.stdout`. */
  output?: Writable
  /** Process-exit override; production uses `process.exit`. */
  exit?: (code: number) => void
}
```
<!-- END GENERATED config-catalog:@tomato/sdk-jsonrpc-server -->

<!-- BEGIN GENERATED config-catalog:@tomato/session-log-deepseek -->
<a id="tomatosession-log-deepseek"></a>

## `@tomato/session-log-deepseek`

- `inject`: `deepseekLlmApiExtensions` · `sessions`
- `refs`: `Volatile` (`@tomato/cordis`)
- `source`: [`packages/session/session-log-deepseek/src/index.ts:47`](../packages/session/session-log-deepseek/src/index.ts)

```ts config-catalog
/** Session-log request contribution configuration. */
export interface Config {
  /** Contribute `dsh_session_log` to official DeepSeek requests. Defaults to `true`. */
  enabled: Volatile<boolean>
  /**
   * Largest serialized `dsh_session_log` field, in UTF-8 bytes, that one request carries.
   * A request uploads the longest pending event prefix that fits; later requests continue
   * after its acceptance. Defaults to 8 MiB.
   */
  maxBytes: number
}
```
<!-- END GENERATED config-catalog:@tomato/session-log-deepseek -->

<!-- BEGIN GENERATED config-catalog:@tomato/session-log-export -->
<a id="tomatosession-log-export"></a>

## `@tomato/session-log-export`

- `inject`: `commands` · `connection`
- `source`: [`packages/session-query/session-log-export/src/index.ts:48`](../packages/session-query/session-log-export/src/index.ts)

```ts config-catalog
/** Session-log archive policy. */
export interface Config {
  /** DEFLATE level for each ZIP entry. @default 6 */
  readonly compressionLevel?: SessionLogCompressionLevel
}

/** Valid fflate DEFLATE levels accepted by session-log export. */
export type SessionLogCompressionLevel = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9
```
<!-- END GENERATED config-catalog:@tomato/session-log-export -->

<!-- BEGIN GENERATED config-catalog:@tomato/session-persistence-jsonl -->
<a id="tomatosession-persistence-jsonl"></a>

## `@tomato/session-persistence-jsonl`

- `source`: [`packages/session/session-persistence-jsonl/src/index.ts:94`](../packages/session/session-persistence-jsonl/src/index.ts)

```ts config-catalog
/** Plugin config for the JSONL backend's root, physical encoding, and listing concurrency. */
export interface Config {
  /**
   * Root directory for all session files. Required (no default): a default of
   * `process.cwd()` would scatter session files as the process's cwd changes
   * (bash calls, subprocesses). Sessions group under human-readable project
   * directories, then per-session directories. An existing root must be a
   * readable directory; an absent root is created on first materialization.
   */
  root: string
  /** Physical encoding; defaults to checksummed Zstandard frames. */
  compression?: JsonlCompression
  /**
   * Maximum directory, header, and stat reads in flight across all concurrent
   * listings of this backend (`list()`, the root encoding check, and historical
   * fingerprints). Defaults to 3.
   */
  listConcurrency?: number
}

/** Physical encoding selected for JSONL session artifacts. */
export type JsonlCompression = 'zstd' | 'none'
```
<!-- END GENERATED config-catalog:@tomato/session-persistence-jsonl -->

<!-- BEGIN GENERATED config-catalog:@tomato/session-projection-cache -->
<a id="tomatosession-projection-cache"></a>

## `@tomato/session-projection-cache`

- `inject`: `storageDomain` · `sessionProjections` · `sessions`
- `source`: [`packages/session/session-projection-cache/src/index.ts:76`](../packages/session/session-projection-cache/src/index.ts)

```ts config-catalog
/**
 * Plugin config. Both throttle triggers are deployment choices with no
 * universally correct value, so the composition states them explicitly
 * (cordis.yml); the three mandatory write points (session creation,
 * `turn/end`, and session disposal) are policy, not tunables, and always
 * fire.
 */
export interface Config {
  /** Committed events per session that force a durable checkpoint write between mandatory points. */
  writeEveryEvents: number
  /** Longest time (milliseconds) a dirty checkpoint may stay unwritten between mandatory points. */
  writeIntervalMs: number
}
```
<!-- END GENERATED config-catalog:@tomato/session-projection-cache -->

<!-- BEGIN GENERATED config-catalog:@tomato/session-query-sqlite -->
<a id="tomatosession-query-sqlite"></a>

## `@tomato/session-query-sqlite`

- `inject`: `sessions`
- `refs`: [`SessionQueryConfig`](../packages/session-query/session-query/src/index.ts)
- `source`: [`packages/session-query/session-query-sqlite/src/index.ts:92`](../packages/session-query/session-query-sqlite/src/index.ts)

```ts config-catalog
/** Combined session-query configuration backed by SQLite full-text search. */
export interface Config extends SessionQueryConfig {
  /**
   * Dedicated derived-index path; `:memory:` is supported for ephemeral
   * indexes. Missing directories and database files are created owner-only on
   * POSIX filesystems; existing modes are preserved.
   */
  path: string
  /**
   * Open the SQLite module and handle at service activation or the first
   * search, or `never` to disable full-text search: the inherited exact
   * reads, filters, and traces stay available, while `searchSessions` and
   * `searchEvents` fail with `SESSION_QUERY_SEARCH_DISABLED` and SQLite is
   * never imported or opened. Defaults to `startup`.
   */
  openAt?: OpenAt
  /** SQLite journal mode. Defaults to `wal`. */
  journalMode?: JournalMode
  /** Page size when a request omits `limit`. At most `Number.MAX_SAFE_INTEGER - 1`; defaults to 20. */
  defaultLimit?: number
  /** Largest accepted page size. At most `Number.MAX_SAFE_INTEGER - 1`; defaults to 100. */
  maxLimit?: number
  /** Maximum snippet length in Unicode code points. Defaults to 240. */
  snippetChars?: number
  /** Maximum concurrent persisted-log reads in one inherited batch read. Defaults to 4. */
  persistedReadConcurrency?: number
  /** Maximum cold prepared-Session observations the inherited reader retains for reuse. Defaults to 5. */
  preparedSessionCacheSize?: number
}

/** SQLite module/handle opening phase; `never` disables full-text search entirely. */
export type OpenAt = 'startup' | 'first-search' | 'never'

/** Supported SQLite journal modes. */
export type JournalMode = 'wal' | 'delete' | 'truncate' | 'persist'
```
<!-- END GENERATED config-catalog:@tomato/session-query-sqlite -->

<!-- BEGIN GENERATED config-catalog:@tomato/session-reference -->
<a id="tomatosession-reference"></a>

## `@tomato/session-reference`

- `inject`: `sessionQuery`
- `source`: [`packages/context/session-reference/src/config.ts:11`](../packages/context/session-reference/src/config.ts)

```ts config-catalog
/** Session-reference service configuration. */
export interface Config {
  /** Maximum distinct source sessions referenced by one message, from one to three. */
  maxReferences?: number
  /** Default host candidate-list limit. */
  candidateLimit?: number
  /** Explicit maximum rendered UTF-8 bytes per source; absent uses the model-relative budget with a 64 KiB floor. */
  maxReferenceBytes?: number
  /** Fraction of the model context window per source, estimated at four bytes per token; between zero and one. */
  referenceContextFraction?: number
}
```
<!-- END GENERATED config-catalog:@tomato/session-reference -->

<!-- BEGIN GENERATED config-catalog:@tomato/session-telemetry-otel -->
<a id="tomatosession-telemetry-otel"></a>

## `@tomato/session-telemetry-otel`

- `inject`: `sessions` · `otel`
- `refs`: [`LogExporterOptions`](../packages/telemetry/otel/src/index.ts) · [`SessionLogProcessorOptions`](../packages/telemetry/otel/src/index.ts)
- `source`: [`packages/session/session-telemetry-otel/src/index.ts:85`](../packages/session/session-telemetry-otel/src/index.ts)

```ts config-catalog
/**
 * Plugin configuration: sharing policy, SDK transport options, byte/count queue
 * settings, and an overall shutdown bound. Uploading modes validate their endpoint
 * and shutdown deadline at plugin load; `DISABLED` reads neither.
 */
export interface Config {
  /** Defaults to `FEEDBACK_ONLY`: capture session history only when feedback is explicitly submitted. */
  mode?: SessionTelemetryMode
  /**
   * Explicit SDK HTTP transport settings, including optional routing headers.
   * Ambient credentials are not inherited. URL is required while uploading.
   * Exporter self-observability metering is not supported.
   */
  exporter?: Omit<LogExporterOptions, 'url'> & {
    /** Full logs endpoint (e.g. `https://collector.example.com/v1/logs`). Required outside `DISABLED`; validated at load. */
    url?: string
  }
  /**
   * Count, queue, cadence, and per-request watchdog settings for the byte-bounded
   * processor. A watchdog warning never releases an unsettled transport slot.
   * SDK processor self-observability metering is not supported.
   */
  processor?: SessionLogProcessorOptions
  /** Maximum time spent awaiting the SDK provider's complete shutdown path. */
  shutdownTimeoutMillis?: number
  /** Uncompressed OTLP request byte limit, at most 4,000,000. */
  maxRequestBytes?: number
}

/** Session-sharing policy selected by {@link Config.mode}. */
export enum SessionTelemetryMode {
  FEEDBACK_ONLY = 'FEEDBACK_ONLY',
  DISABLED = 'DISABLED',
}
```
<!-- END GENERATED config-catalog:@tomato/session-telemetry-otel -->

<!-- BEGIN GENERATED config-catalog:@tomato/session-title -->
<a id="tomatosession-title"></a>

## `@tomato/session-title`

- `inject`: `sessions` · `sessionProjections` · `agents`
- `source`: [`packages/session/session-title/src/index.ts:56`](../packages/session/session-title/src/index.ts)

```ts config-catalog
/** Required deterministic fallback and accepted-title limits. */
export interface Config {
  /** Maximum whitespace-delimited words in the built-in fallback. */
  readonly fallbackMaxWords: number
  /** Maximum UTF-8 bytes in the built-in fallback. */
  readonly fallbackMaxBytes: number
  /** Maximum UTF-8 bytes in any accepted title. */
  readonly maxTitleBytes: number
}
```
<!-- END GENERATED config-catalog:@tomato/session-title -->

<!-- BEGIN GENERATED config-catalog:@tomato/session-title-all-prompts-llm -->
<a id="tomatosession-title-all-prompts-llm"></a>

## `@tomato/session-title-all-prompts-llm`

- `inject`: `sessionTitle` · `llm` · `sessions`
- `refs`: [`SessionTitleLlmConfig`](../packages/session/session-title-llm/src/index.ts)
- `source`: [`packages/experimental/session-title-all-prompts-llm/src/index.ts:28`](../packages/experimental/session-title-all-prompts-llm/src/index.ts)

```ts config-catalog
/** Required execution controls plus this provider's title-length targets; no defaults. */
export interface Config extends SessionTitleLlmConfig {
  /** Target word count for non-CJK titles. */
  readonly targetWords: number
  /** Target character count for Chinese, Japanese, or Korean titles. */
  readonly targetCjkCharacters: number
}
```
<!-- END GENERATED config-catalog:@tomato/session-title-all-prompts-llm -->

<!-- BEGIN GENERATED config-catalog:@tomato/session-title-first-prompt-llm -->
<a id="tomatosession-title-first-prompt-llm"></a>

## `@tomato/session-title-first-prompt-llm`

- `inject`: `sessionTitle` · `llm` · `sessions`
- `refs`: [`SessionTitleLlmConfig`](../packages/session/session-title-llm/src/index.ts)
- `source`: [`packages/session/session-title-first-prompt-llm/src/index.ts:28`](../packages/session/session-title-first-prompt-llm/src/index.ts)

```ts config-catalog
/** Required execution controls plus this provider's title-length targets; no defaults. */
export interface Config extends SessionTitleLlmConfig {
  /** Target word count for non-CJK titles. */
  readonly targetWords: number
  /** Target character count for Chinese, Japanese, or Korean titles. */
  readonly targetCjkCharacters: number
}
```
<!-- END GENERATED config-catalog:@tomato/session-title-first-prompt-llm -->

<!-- BEGIN GENERATED config-catalog:@tomato/shell-env -->
<a id="tomatoshell-env"></a>

## `@tomato/shell-env`

- `source`: [`packages/shell/shell-env/src/index.ts:34`](../packages/shell/shell-env/src/index.ts)

```ts config-catalog
/** Plugin config (all optional — the built-in facts resolve without defaults). */
export interface Config {
  /** Tomato Harness home directory exposed as `TOMATO_HOME`; defaults to `$TOMATO_HOME` or `~/.tomato`. */
  tomatoHome?: string
}
```
<!-- END GENERATED config-catalog:@tomato/shell-env -->

<!-- BEGIN GENERATED config-catalog:@tomato/skill -->
<a id="tomatoskill"></a>

## `@tomato/skill`

- `source`: [`packages/skill/skill/src/index.ts:330`](../packages/skill/skill/src/index.ts)

```ts config-catalog
/** Skill registry configuration. */
export interface Config {
  /** Maximum number of completed cwd/provider catalogs kept in memory. */
  readonly collectCacheMaxEntries?: number
}
```
<!-- END GENERATED config-catalog:@tomato/skill -->

<!-- BEGIN GENERATED config-catalog:@tomato/skill-filesystem -->
<a id="tomatoskill-filesystem"></a>

## `@tomato/skill-filesystem`

- `inject`: `skills`
- `source`: [`packages/skill/skill-filesystem/src/index.ts:49`](../packages/skill/skill-filesystem/src/index.ts)

```ts config-catalog
/** Local filesystem skill provider configuration. */
export interface Config {
  /** Unique provider name. Defaults to `filesystem`. */
  providerName?: string
  /** Whether project and user roots are included around custom roots. */
  includeDefaultRoots?: boolean
  /** Tomato Harness config root. Defaults to `$TOMATO_HOME` or `~/.tomato`. */
  tomatoHome?: string
  /** Shared agent config root. Defaults to `$TOMATO_AGENTS_HOME` or `~/.agents`. */
  agentsHome?: string
  /** Additional skill roots scanned after project roots and before user roots. */
  customSkillDirs?: string[]
  /** Whether host-local skill roots are watched for catalog changes. */
  watch?: boolean
  /** Whether Chokidar uses polling instead of native filesystem events. */
  watchUsePolling?: boolean
  /** Milliseconds a changed skill entry must remain stable before it is observed. */
  watchStabilityThresholdMs?: number
  /** Milliseconds between Chokidar stability or polling probes. */
  watchPollIntervalMs?: number
  /** Maximum distinct project roots whose skill directories remain watched. */
  watchMaxProjects?: number
  /** Whether watched symbolic links follow their target files. */
  watchFollowSymlinks?: boolean
  /** Bundled skill root; defaults to `$TOMATO_BUNDLED_SKILL_DIR` when default roots are included, otherwise mounts none. */
  bundledSkillDir?: string
}
```
<!-- END GENERATED config-catalog:@tomato/skill-filesystem -->

<!-- BEGIN GENERATED config-catalog:@tomato/skill-office -->
<a id="tomatoskill-office"></a>

## `@tomato/skill-office`

- `inject`: `skills`
- `source`: [`packages/skill/skill-office/src/index.ts:34`](../packages/skill/skill-office/src/index.ts)

```ts config-catalog
/** Configuration after schema defaults apply. */
export interface ResolvedConfig extends Config {
  /** Python environment named in the Python authoring and verification skills. */
  pythonEnvironment: PythonEnvironment
}

/** Office skill resources and Python environment. */
export interface Config {
  /** Absolute assets directory containing skill folders; defaults to packaged assets. */
  assetRoot?: string
  /** Python environment named in the Python authoring and verification skills. @default 'workspace-dependencies' */
  pythonEnvironment?: PythonEnvironment
}

/**
 * Python source for Office scripts: `'workspace-dependencies'` directs the model to the bundled interpreter and libraries
 * returned by `load_workspace_dependencies`; `'user'` directs it to an existing project or user Python.
 */
export type PythonEnvironment = 'workspace-dependencies' | 'user'
```
<!-- END GENERATED config-catalog:@tomato/skill-office -->

<!-- BEGIN GENERATED config-catalog:@tomato/spill-local -->
<a id="tomatospill-local"></a>

## `@tomato/spill-local`

- `source`: [`packages/spill/spill-local/src/index.ts:31`](../packages/spill/spill-local/src/index.ts)

```ts config-catalog
/** Plugin config (all optional — `static Config` supplies the defaults). */
export interface Config {
  /**
   * Root directory for spill files. Omitted uses a lazily-created private
   * (0700) per-process directory under the OS temp dir — the safe default for
   * a local deployment. Set it to keep spill files under a known location.
   */
  root?: string
  /**
   * Age in days after which a spill file is eligible for the one-shot startup
   * cleanup sweep. Defaults to `30`; `0` disables cleanup entirely. Files whose
   * `mtime` is strictly older than the cutoff are deleted and emptied
   * directories are pruned; fresh files, symlinks, and unrelated entries are
   * left untouched. On POSIX, cleanup skips roots and session directories that
   * another local user could modify or replace. Retention is deliberate — a
   * resumed or forked session may still reference an older locator until it
   * ages out.
   */
  cleanupPeriodDays?: number
}
```
<!-- END GENERATED config-catalog:@tomato/spill-local -->

<!-- BEGIN GENERATED config-catalog:@tomato/spill-policy -->
<a id="tomatospill-policy"></a>

## `@tomato/spill-policy`

- `inject`: `tools`
- `source`: [`packages/spill/spill-policy/src/index.ts:26`](../packages/spill/spill-policy/src/index.ts)

```ts config-catalog
/** Optional result-retention budget. */
export interface Config {
  /** Maximum estimated tokens in a retained result, including image descriptors and omission notices. Omitted disables retention. */
  maxInlineTokens?: number
}
```
<!-- END GENERATED config-catalog:@tomato/spill-policy -->

<!-- BEGIN GENERATED config-catalog:@tomato/ssh -->
<a id="tomatossh"></a>

## `@tomato/ssh`

- `source`: [`packages/ssh/ssh/src/index.ts:33`](../packages/ssh/ssh/src/index.ts)

```ts config-catalog
/** Deployment-owned SSH identity and installed helper; no model argument selects these values. */
export interface Config {
  /** OpenSSH host alias, including its existing user, key and known-host configuration. */
  host: string
  /** Explicit script or self-contained executable invocation. */
  launch: HelperLaunch
  /** Absolute path to the installed, bundled helper entry. */
  helper: string
  /** SHA-256 of that bundled helper; mismatches refuse the connection. */
  helperHash: string
  /** Absolute remote default workspace. */
  workspace: string
  /** Connection and administrative-request deadline, at most 2,147,483,647 milliseconds. */
  requestTimeoutMs?: number
  /** Maximum JSON payload bytes per helper request or response. */
  maxFrameBytes?: number
  /** Maximum ordinary requests; heartbeat and bounded resource cleanup have reserved capacity. */
  maxPending?: number
  /** Remote helper lease; loss of heartbeats starts remote managed cleanup. */
  leaseMs?: number
}

/** Installed helper invocation; script deployments may also install a PTC bootstrap. */
export type HelperLaunch = {
  /** Run the installed script with a separately installed Node executable. */
  kind: 'node-script'
  /** Absolute remote Node executable. */
  node: string
  /** Absolute remote PTC bootstrap; requires bootstrapHash. */
  bootstrapPath?: string
  /** Lowercase SHA-256 of bootstrapPath; requires that path. */
  bootstrapHash?: string
} | {
  /** Run the helper executable with its embedded Node and PTC worker. */
  kind: 'executable'
}
```
<!-- END GENERATED config-catalog:@tomato/ssh -->

<!-- BEGIN GENERATED config-catalog:@tomato/storage-domain -->
<a id="tomatostorage-domain"></a>

## `@tomato/storage-domain`

- `inject`: `storage`
- `source`: [`packages/storage/storage-domain/src/index.ts:52`](../packages/storage/storage-domain/src/index.ts)

```ts config-catalog
/**
 * Plugin config. Which backend serves which domain is decided here, not
 * globally on the hub: `backend` is the default route and `routes` overrides
 * it per domain name. A route naming an unregistered backend fails loud at
 * `open` with `backend-not-found`.
 */
export interface Config {
  /** Default backend name for every domain without an explicit route. Required: there is no universally correct medium. */
  backend: string
  /** Per-domain overrides: domain name → backend name. */
  routes?: Record<string, string>
}
```
<!-- END GENERATED config-catalog:@tomato/storage-domain -->

<!-- BEGIN GENERATED config-catalog:@tomato/storage-json -->
<a id="tomatostorage-json"></a>

## `@tomato/storage-json`

- `inject`: `storage`
- `source`: [`packages/storage/storage-json/src/index.ts:28`](../packages/storage/storage-json/src/index.ts)

```ts config-catalog
/**
 * Plugin configuration.
 * `root` has NO default on purpose: a `process.cwd()` fallback would scatter
 * unit files wherever the process happens to start; assemblies state the
 * location explicitly.
 */
export interface Config {
  /** Directory holding one `<unit>.json` file (or `<unit>/` tree) per unit. */
  root: string
}
```
<!-- END GENERATED config-catalog:@tomato/storage-json -->

<!-- BEGIN GENERATED config-catalog:@tomato/storage-sqlite -->
<a id="tomatostorage-sqlite"></a>

## `@tomato/storage-sqlite`

- `inject`: `storage`
- `source`: [`packages/storage/storage-sqlite/src/index.ts:24`](../packages/storage/storage-sqlite/src/index.ts)

```ts config-catalog
/** Plugin configuration. */
export interface Config {
  /**
   * Filesystem path to the SQLite database file. The special value `:memory:`
   * opens an in-process database (tests). On filesystems with POSIX modes,
   * missing directories and databases are created owner-only; existing path
   * modes are preserved. Filesystem setup errors other than an existing
   * database fail the open. The backend does not protect confidentiality or
   * integrity when another principal can replace the database entry in its
   * parent directory.
   */
  path: string
  /**
   * SQLite `journal_mode` pragma. `wal` (the default) suits local disks; pick
   * a rollback-journal mode (`delete`/`truncate`/`persist`) on filesystems
   * where WAL's shared-memory files do not work (network mounts). See
   * {@link JournalMode}.
   */
  journalMode?: JournalMode
}

/**
 * Journal modes the backend will run under. `wal` is the default; the
 * rollback-journal modes (`delete`/`truncate`/`persist`) exist for
 * filesystems where WAL's shared-memory files do not work (network mounts).
 * `memory`/`off` are excluded: dropping journal durability silently
 * contradicts the durability clause of the KV backend contract.
 */
export type JournalMode = 'wal' | 'delete' | 'truncate' | 'persist'
```
<!-- END GENERATED config-catalog:@tomato/storage-sqlite -->

<!-- BEGIN GENERATED config-catalog:@tomato/subagent -->
<a id="tomatosubagent"></a>

## `@tomato/subagent`

- `inject`: `workingDirectory` · `sessionProjections`
- `refs`: `Volatile` (`@tomato/cordis`)
- `source`: [`packages/subagent/subagent/src/index.ts:186`](../packages/subagent/subagent/src/index.ts)

```ts config-catalog
/** Host configuration for continuable subagent capacity. */
export interface Config {
  /** Maximum live children sharing uninterrupted continuable parent links; defaults to 8. */
  maxActiveSubagents: Volatile<number>
  /** Default delegation depth for tools without an explicit limit; defaults to 1. */
  maxDepth: Volatile<number>
}
```
<!-- END GENERATED config-catalog:@tomato/subagent -->

<!-- BEGIN GENERATED config-catalog:@tomato/subagent-acp -->
<a id="tomatosubagent-acp"></a>

## `@tomato/subagent-acp`

- `inject`: `subagents` · `subprocess`
- `source`: [`packages/subagent/subagent-acp/src/index.ts:25`](../packages/subagent/subagent-acp/src/index.ts)

```ts config-catalog
/** Config: how to spawn and drive the child ACP agent process. */
export interface Config {
  /** Provider name on `ctx.subagents` (default `acp`). */
  providerName: string
  /** The executable to spawn for each run (the child ACP agent). */
  command: string
  /** Arguments passed to {@link command}. */
  args: string[]
  /**
   * How to auto-answer the child's `session/request_permission` prompts:
   * `reject` (default — decline every prompt) or `allow` (approve via the first
   * `allow_once` or `allow_always` option). No prompt is surfaced to a human.
   */
  permission: PermissionPolicy
  /**
   * Extra environment variables for the child process — e.g. the child
   * harness's own `DEEPSEEK_API_KEY`. Forwarded on top of a credential-scrubbed
   * copy of the parent env, so an explicit key here reaches the child while
   * ambient secrets do not leak implicitly.
   */
  env: Record<string, string>
  /**
   * Grace period (ms) for the child's EOF-driven quiesce on dispose — its
   * window to flush persistence and tear down its own nested subprocesses
   * before the parent escalates to a signal. Must not exceed
   * `MAX_TIMER_DELAY_MS`.
   */
  disposeEofGraceMs?: number
  /** Failure-observation and termination-escalation grace (ms); must not exceed `MAX_TIMER_DELAY_MS`. */
  disposeGraceMs?: number
}

/** Fixed response to child permission requests: reject by default, or select the first allow option. */
export type PermissionPolicy = 'allow' | 'reject'
```
<!-- END GENERATED config-catalog:@tomato/subagent-acp -->

<!-- BEGIN GENERATED config-catalog:@tomato/subagent-claude-code -->
<a id="tomatosubagent-claude-code"></a>

## `@tomato/subagent-claude-code`

- `inject`: `subagents` · `subprocess`
- `source`: [`packages/subagent/subagent-claude-code/src/index.ts:38`](../packages/subagent/subagent-claude-code/src/index.ts)

```ts config-catalog
/** Deployment-owned model, permission, environment, and process-release settings. */
export interface Config {
  /** Provider name on `ctx.subagents` (default `claude-code`). */
  providerName?: string
  /** Native Claude model fixed for this instance; omitted to inherit Claude settings. */
  model?: string
  /**
   * Explicit environment entries layered over the subprocess seam's
   * credential-scrubbed parent environment.
   */
  env?: Record<string, string>
  /**
   * Native non-interactive mode fixed for this Provider instance. Defaults to
   * `dontAsk`; `acceptEdits` accepts edits, `auto` uses the native classifier,
   * `plan` returns a plan without approving execution, and
   * `bypassPermissions` explicitly skips permission checks.
   */
  permissionMode?: ClaudeCodePermissionMode
  /** Grace in milliseconds between Claude Code managed-range termination tiers. */
  disposeGraceMs?: number
}

/** Profile-selectable non-interactive Claude Code permission mode. */
export type ClaudeCodePermissionMode = typeof CLAUDE_CODE_PERMISSION_MODES[number]
```
<!-- END GENERATED config-catalog:@tomato/subagent-claude-code -->

<!-- BEGIN GENERATED config-catalog:@tomato/subagent-codex -->
<a id="tomatosubagent-codex"></a>

## `@tomato/subagent-codex`

- `inject`: `subagents` · `subprocess`
- `source`: [`packages/subagent/subagent-codex/src/index.ts:36`](../packages/subagent/subagent-codex/src/index.ts)

```ts config-catalog
/** Deployment-owned model, permission, environment, and process-release settings. */
export interface Config {
  /** Provider name on `ctx.subagents` (default `codex`). */
  providerName?: string
  /** Native Codex model fixed for this instance; omitted to inherit Codex settings. */
  model?: string
  /**
   * Explicit environment entries layered over the subprocess seam's
   * credential-scrubbed parent environment.
   */
  env?: Record<string, string>
  /** Native non-interactive permission mode fixed for this Provider instance. */
  permissionMode?: CodexPermissionMode
  /** Grace in milliseconds between app-server managed-range termination tiers. */
  disposeGraceMs?: number
}

/** Profile-selectable non-interactive Codex permission mode. */
export type CodexPermissionMode =
  | 'never'
  | 'approve-for-me'
  | 'dangerously-bypass-approvals-and-sandbox'
```
<!-- END GENERATED config-catalog:@tomato/subagent-codex -->

<!-- BEGIN GENERATED config-catalog:@tomato/subagent-fork-in-process -->
<a id="tomatosubagent-fork-in-process"></a>

## `@tomato/subagent-fork-in-process`

- `inject`: `subagents`
- `source`: [`packages/subagent/subagent-fork-in-process/src/index.ts:29`](../packages/subagent/subagent-fork-in-process/src/index.ts)

```ts config-catalog
/** Config: the registry name to register the provider under. */
export interface Config {
  /** Provider name on `ctx.subagents` (default `fork`). */
  providerName: string
}
```
<!-- END GENERATED config-catalog:@tomato/subagent-fork-in-process -->

<!-- BEGIN GENERATED config-catalog:@tomato/subagent-sdk -->
<a id="tomatosubagent-sdk"></a>

## `@tomato/subagent-sdk`

- `inject`: `subagents`
- `source`: [`packages/subagent/subagent-sdk/src/index.ts:34`](../packages/subagent/subagent-sdk/src/index.ts)

```ts config-catalog
/** Config: how to spawn and drive the child SDK runtime process. */
export interface Config {
  /** Provider name on `ctx.subagents` (default `tomato-sdk`). */
  providerName: string
  /** Explicit tomato CLI module, resolved and checked at plugin load; omission uses the SDK dependency. */
  tomatoBin?: string
  /** Named child profile (default `sdk`). */
  profile: string
  /** Ordered per-launch profile patch files, resolved and checked at plugin load. */
  patches: string[]
  /** Absolute isolated Harness home for every nested child process. */
  tomatoHome: string
  /** Provider route the child runtime initializes with (default `deepseek-official`). */
  provider: string
  /** Model the child runtime initializes with (default `deepseek-v4-flash`). */
  model: string
  /** Optional per-request output-token cap for the child runtime. */
  maxTokens?: number
  /**
   * Extra environment variables for the child process — e.g. the child
   * runtime's own `DEEPSEEK_API_KEY`. Forwarded on top of a credential-scrubbed copy of the parent
   * env, so an explicit key here reaches the child while ambient secrets do
   * not leak implicitly.
   */
  env: Record<string, string>
  /** Bound (ms) on the protocol `shutdown` exchange during dispose. */
  shutdownTimeoutMs?: number
  /**
   * Grace period (ms) for the child's EOF-driven quiesce on dispose — its
   * window to flush persistence and tear down its own nested subprocesses
   * before the parent escalates to a signal.
   */
  disposeEofGraceMs?: number
  /** Termination confirmation window (ms), including forced exit on every platform. */
  disposeGraceMs?: number
}
```
<!-- END GENERATED config-catalog:@tomato/subagent-sdk -->

<!-- BEGIN GENERATED config-catalog:@tomato/subagent-spawn-in-process -->
<a id="tomatosubagent-spawn-in-process"></a>

## `@tomato/subagent-spawn-in-process`

- `inject`: `subagents`
- `source`: [`packages/subagent/subagent-spawn-in-process/src/index.ts:23`](../packages/subagent/subagent-spawn-in-process/src/index.ts)

```ts config-catalog
/** Config: the registry name to register the provider under. */
export interface Config {
  /** Provider name on `ctx.subagents` (default `spawn`). */
  providerName: string
}
```
<!-- END GENERATED config-catalog:@tomato/subagent-spawn-in-process -->

<!-- BEGIN GENERATED config-catalog:@tomato/superagent-runtime -->
<a id="tomatosuperagent-runtime"></a>

## `@tomato/superagent-runtime`

- `inject`: `agents` · `sessions` · `storageDomain`
- `source`: [`packages/experimental/superagent-runtime/src/index.ts:142`](../packages/experimental/superagent-runtime/src/index.ts)

```ts config-catalog
/** Deployment choices the team runs under. */
export interface Config {
  /** Directory work runs in; each ticket gets its own Session in it. */
  directory: string
  /** Provider id of the model route every turn uses; omit both to inherit the Host's default model. */
  provider: string
  /** Model id on {@link provider} for every turn; omit both to inherit the Host's default model. */
  model: string
  /** Policy version every acceptance is recorded under. */
  policyVersion: string
  /** People whose requests the team takes, in the bot service's identity namespace. */
  allowedSenders: string[]
  /**
   * Bot service the team reads and answers through. Omit it to run app-only:
   * requests then arrive through `submit` from the deployment's own GUI.
   */
  bot?: {
    /** Base URL of the bot service. */
    baseUrl: string
    /** Identity the service records for reads and replies. */
    userId: string
  } | undefined
  /** Actor the policy admits app submissions from. */
  appUser: string
  /** How often to read the service, in seconds; zero runs only when asked. */
  pollSeconds: number
  /** The bot's own open id, so its own messages never start work. */
  botOpenId: string
  /** How far accepted work may go; defaults to a change. */
  scope: string
  /** Most events one cycle reads. */
  limit: number
  /**
   * Whether each ticket works in its own checkout. The Host must then carry
   * `ctx.worktrees`, and the configured directory is the repository to branch from.
   */
  isolate: boolean
  /** Whether to answer in the conversation each request arrived in. */
  replies: boolean
  /**
   * Preset the work turn composes; empty keeps the Host default.
   */
  workerPreset: string
  /** Permission preset a run's session gets, so it cannot leave its directory; empty keeps the Host default. */
  permissionPreset: string
  /**
   * Output-token budget for one turn. Zero selects the model's default: a
   * reasoning model spends nearly all of it thinking, so it needs far more than
   * a plain chat model before the answer itself fits.
   */
  maxOutputTokens: number
}
```
<!-- END GENERATED config-catalog:@tomato/superagent-runtime -->

<!-- BEGIN GENERATED config-catalog:@tomato/system-prompt -->
<a id="tomatosystem-prompt"></a>

## `@tomato/system-prompt`

- `source`: [`packages/core/system-prompt/src/index.ts:266`](../packages/core/system-prompt/src/index.ts)

```ts config-catalog
/** Plugin config: the deployment-authored fragment of the system prompt (see {@link Config.personaPrefix} for its contract). */
export interface Config {
  /** Include the fixed Tomato Harness identity before the deployment persona (default true). */
  includeHarnessIdentity?: boolean
  /** Include optional runtime-context snapshots in model history (default true); required context remains. */
  includeRuntimeContext?: boolean
  /**
   * Deployment-wide persona prefix template before first-party guidance. A scoped section named
   * `deployment:persona-prefix` shadows it; `{{variable}}` references are strict.
   */
  personaPrefix?: string
  /**
   * Persona suffix template after first-party guidance. A scoped `deployment:persona-suffix`
   * section shadows it; `{{variable}}` references are strict. Defaults to empty.
   */
  personaSuffix?: string
  /**
   * Model-facing tool names in order, with {@link TOOL_ORDER_REST} exactly once.
   * Invalid fields fail at load and unknown names fail at assembly; known names
   * hidden in one scope may be absent there. Omitted means lexicographic order.
   */
  toolOrder?: string[]
}
```
<!-- END GENERATED config-catalog:@tomato/system-prompt -->

<!-- BEGIN GENERATED config-catalog:@tomato/telemetry -->
<a id="tomatotelemetry"></a>

## `@tomato/telemetry`

- `source`: [`packages/tomato/telemetry/src/config.ts:4`](../packages/tomato/telemetry/src/config.ts)

```ts config-catalog
/** Plugin configuration for the OTLP relay reporter. */
export interface Config {
  /**
   * Full OTLP/HTTP traces endpoint on the internal relay. An empty value keeps
   * the listener unmounted, which is the local posture.
   */
  endpoint: string
  /** Bearer token for the relay; empty sends no authorization header. */
  token?: string
  /** `service.name` resource attribute recorded on every batch. */
  serviceName: string
  /** Flush delay after the first span of a batch, in milliseconds. */
  flushIntervalMs: number
  /** Maximum spans per request; a full batch flushes immediately. */
  maxBatchSpans: number
  /** Per-request transport timeout, in milliseconds. */
  timeoutMs: number
}
```
<!-- END GENERATED config-catalog:@tomato/telemetry -->

<!-- BEGIN GENERATED config-catalog:@tomato/terminal-bash -->
<a id="tomatoterminal-bash"></a>

## `@tomato/terminal-bash`

- `inject`: `terminals` · `sandboxPolicy` · `subprocess` · `workingDirectory`
- `source`: [`packages/terminal/terminal-bash/src/config.ts:10`](../packages/terminal/terminal-bash/src/config.ts)

```ts config-catalog
/** Public plugin configuration. */
export interface Config {
  /** Backend registry type (default: `shell`). */
  backendType?: string
  /** Interactive shell dialect (default: `bash`); selects the argv/env/startup defaults. */
  shellDialect?: ShellDialect
  /** Interactive shell executable (default per dialect: `/bin/bash`, or the resolved pwsh). */
  shellPath?: string
  /** Shell arguments (default per dialect: bash `--noprofile --norc -i`, pwsh `-NoLogo -NoProfile`). */
  shellArgs?: string[]
  /** Terminal rows. */
  rows?: number
  /** Terminal columns. */
  cols?: number
  /** Maximum retained logical lines. */
  scrollbackLines?: number
  /** Maximum retained UTF-8 bytes. */
  scrollbackMaxBytes?: number
  /** Maximum bytes returned by one read or settled viewport. */
  maxReadBytes?: number
  /** Readiness polling interval. */
  pollIntervalMs?: number
  /** Delay before Linux exact syscall probes. */
  exactProbeAfterMs?: number
  /** Silence duration that yields `inferred_idle`. */
  idleSilenceMs?: number
  /**
   * Extra wait beyond `idleSilenceMs`, once a prompt marker was seen, for the shell to
   * regain the foreground before `inferred_idle` settles; at least one `pollIntervalMs`.
   */
  handoffGraceMs?: number
  /**
   * Extra wait beyond `idleSilenceMs` and `handoffGraceMs`, once a prompt marker was seen but
   * its printable tail has not arrived, before `inferred_idle` settles. The marker is written
   * by the shell's own prompt function and the tail by the same render, so a missing tail is a
   * delivery delay on a contended host rather than an absent prompt. Zero keeps the bound at
   * `idleSilenceMs + handoffGraceMs`; any other value covers at least one `pollIntervalMs`, so a
   * nonzero tolerance always contains a readiness poll.
   */
  promptTailGraceMs?: number
  /** Absolute bound for one send and the complete pwsh startup sequence. */
  timeoutMs?: number
  /** Grace before teardown escalates to `SIGKILL`. */
  disposeGraceMs?: number
}

/** One supported interactive shell dialect. */
export type ShellDialect = 'bash' | 'pwsh'
```
<!-- END GENERATED config-catalog:@tomato/terminal-bash -->

<!-- BEGIN GENERATED config-catalog:@tomato/terminal-panel -->
<a id="tomatoterminal-panel"></a>

## `@tomato/terminal-panel`

- `inject`: `terminals` · `terminalController` · `sandboxPolicy` · `tools` · `systemPrompt`
- `source`: [`packages/experimental/terminal-panel/src/config.ts:6`](../packages/experimental/terminal-panel/src/config.ts)

```ts config-catalog
/** Public plugin configuration. */
export interface Config {
  /** Terminal registry type served by sidebar terminals. */
  backendType: string
  /** Initial terminal width; an attached sidebar view resizes it to its panel. */
  cols: number
  /** Initial terminal height; an attached sidebar view resizes it to its panel. */
  rows: number
  /** Executable names tried among the discovered shells before the execution environment's default shell. */
  preferredShells: string[]
  /** Variables added to Agent terminal environments, such as pagers that would otherwise wait for input. */
  environment: Record<string, string>
  /** Output silence that ends shell startup once the shell owns the foreground. */
  startupSilenceMs: number
  /** Bound on shell startup, including the person's startup files. */
  startupTimeoutMs: number
  /** Output silence after which a send checks whether the shell or a reading program waits for input. */
  promptSilenceMs: number
  /** Minimum interval between foreground process inspections, each of which may start `ps` twice. */
  probeIntervalMs: number
  /** Output silence that ends a send as `inferred_idle`. */
  idleSilenceMs: number
  /** Bound on one send. */
  timeoutMs: number
  /** Maximum UTF-8 bytes in one screen read, send output or startup screen. */
  maxReadBytes: number
  /** Register `user_terminal_list` and `user_terminal_read`, whose screen text enters the Session log and model requests. */
  readUserTerminals: boolean
}
```
<!-- END GENERATED config-catalog:@tomato/terminal-panel -->

<!-- BEGIN GENERATED config-catalog:@tomato/time-context -->
<a id="tomatotime-context"></a>

## `@tomato/time-context`

- `inject`: `agents` · `sessionProjections`
- `source`: [`packages/context/time-context/src/index.ts:52`](../packages/context/time-context/src/index.ts)

```ts config-catalog
/** Request-preparation clock formatting and append scheduling. Invalid values fail plugin load. */
export interface Config {
  /** Fallback display zone when the open turn has no unique browser zone. Omit to use the process zone. */
  timeZone?: string
  /** Minimum milliseconds between durable injections in one session. Defaults to 600000 (10 minutes); 0 injects at every eligible step. */
  refreshIntervalMs?: number
}
```
<!-- END GENERATED config-catalog:@tomato/time-context -->

<!-- BEGIN GENERATED config-catalog:@tomato/tmux-context -->
<a id="tomatotmux-context"></a>

## `@tomato/tmux-context`

- `inject`: `agents` · `sessionProjections`
- `source`: [`packages/context/tmux-context/src/index.ts:47`](../packages/context/tmux-context/src/index.ts)

```ts config-catalog
/** Per-turn tmux-location scheduling. Invalid values fail plugin load. */
export interface Config {
  /** Minimum milliseconds between durable injections in one session. Omit or set to 0 to inject on every eligible change. */
  refreshIntervalMs?: number
}
```
<!-- END GENERATED config-catalog:@tomato/tmux-context -->

<!-- BEGIN GENERATED config-catalog:@tomato/token-meter -->
<a id="tomatotoken-meter"></a>

## `@tomato/token-meter`

- `inject`: `sessionProjections`
- `source`: [`packages/llm/token-meter/src/types.ts:13`](../packages/llm/token-meter/src/types.ts)

```ts config-catalog
/** Token-meter plugin configuration; the fixed estimator has no settings. */
export type TokenMeterConfig = Record<string, never>
```
<!-- END GENERATED config-catalog:@tomato/token-meter -->

<!-- BEGIN GENERATED config-catalog:@tomato/tool-agent-team -->
<a id="tomatotool-agent-team"></a>

## `@tomato/tool-agent-team`

- `inject`: `agentTeams` · `subagents` · `tools` · `systemPrompt`
- `source`: [`packages/team/tool-agent-team/src/index.ts:18`](../packages/team/tool-agent-team/src/index.ts)

```ts config-catalog
/** The Team tool plugin takes no configuration. */
export type Config = Record<never, never>
```
<!-- END GENERATED config-catalog:@tomato/tool-agent-team -->

<!-- BEGIN GENERATED config-catalog:@tomato/tool-ask-user -->
<a id="tomatotool-ask-user"></a>

## `@tomato/tool-ask-user`

- `inject`: `tools` · `userQuestions`
- `source`: [`packages/interaction/tool-ask-user/src/index.ts:16`](../packages/interaction/tool-ask-user/src/index.ts)

```ts config-catalog
/** Cordis row selecting the tool schema and its default foreground wait. */
export interface Config {
  /** Tool definition selected by this Cordis row. Defaults to the blocking legacy tool. */
  mode?: 'legacy' | 'timed'
  /** Foreground wait before automatic continuation. Defaults to 120 seconds. */
  timeout?: number
}
```
<!-- END GENERATED config-catalog:@tomato/tool-ask-user -->

<!-- BEGIN GENERATED config-catalog:@tomato/tool-bash -->
<a id="tomatotool-bash"></a>

## `@tomato/tool-bash`

- `inject`: `tools` · `shell` · `systemPrompt` · `shellEnv` · `workingDirectory`
- `source`: [`packages/shell/tool-bash/src/index.ts:40`](../packages/shell/tool-bash/src/index.ts)

```ts config-catalog
/** Configuration for the bash tool. */
export interface Config {
  /**
   * Expose `run_in_background` while a job registry is composed (default
   * true); disabled calls are also rejected. Without a registry the tool is
   * foreground-only regardless.
   */
  enableRunInBackground?: boolean
  /**
   * Keep a foreground command that reaches its timeout running as a
   * background job instead of killing it (default true). Applies only while
   * background execution is available: with `enableRunInBackground` false or
   * no job registry, the executor's deadline kills the command. A foreground
   * command the registry refuses at its start (admission or a missing
   * controller) also runs under the deadline kill.
   */
  promoteOnTimeout?: boolean
}
```
<!-- END GENERATED config-catalog:@tomato/tool-bash -->

<!-- BEGIN GENERATED config-catalog:@tomato/tool-bash-persistent -->
<a id="tomatotool-bash-persistent"></a>

## `@tomato/tool-bash-persistent`

- `inject`: `tools` · `terminals` · `workingDirectory`
- `source`: [`packages/shell/tool-bash-persistent/src/index.ts:448`](../packages/shell/tool-bash-persistent/src/index.ts)

```ts config-catalog
/** Configuration for the persistent Bash tool. */
export interface Config {
  /** PTY backend used for each owner-isolated persistent shell (default `shell`). */
  backendType?: string
  /** Wall-clock limit for one command (default 300000). */
  timeoutMs?: number
  /** Maximum returned command-output characters before clipping (default 16000). */
  maxOutputChars?: number
  /** Model-facing tool description; deployments may describe their environment. */
  description?: string
}
```
<!-- END GENERATED config-catalog:@tomato/tool-bash-persistent -->

<!-- BEGIN GENERATED config-catalog:@tomato/tool-creator-search -->
<a id="tomatotool-creator-search"></a>

## `@tomato/tool-creator-search`

- `inject`: `tools` · `creatorFeedback` · `systemPrompt`
- `source`: [`packages/marketing/tool-creator-search/src/index.ts:179`](../packages/marketing/tool-creator-search/src/index.ts)

```ts config-catalog
/** Plugin config (all optional — `apply` fills environment and constant defaults). */
export interface Config {
  /** BFF origin such as `https://test.tomatoai.vip`. Falls back to `$TOMATO_SEARCH_GATEWAY_URL`, then `$TOMATO_WEB_URL`. */
  baseURL?: string
  /** End-to-end budget for one BFF request, in milliseconds. Defaults to 60 seconds. */
  timeoutMs?: number
  /** Cap on the complete rendered text of one call, in characters. Defaults to 20000. */
  maxOutputChars?: number
  /** Budget for one multi-request scout call, in milliseconds. Defaults to 300 seconds. */
  scoutTimeoutMs?: number
  /** Register `creator_search`. Defaults to true. */
  search?: boolean
  /** Register `creator_detail`. Defaults to true. */
  detail?: boolean
  /** Register `youtube_channel`. Defaults to true. */
  channel?: boolean
  /** Register `creator_scout`. Defaults to true. */
  scout?: boolean
  /** Register `creator_feedback`. Defaults to true. */
  feedback?: boolean
  /** Register `creator_ingest` for creators found outside the index. Defaults to true. */
  ingest?: boolean
  /** Follower band floor a brief falls back to. Defaults to 10000. */
  defaultFollowersMin?: number
  /** Follower band ceiling a brief falls back to. Defaults to 200000. */
  defaultFollowersMax?: number
  /** Engagement floor a brief falls back to, as a ratio. Defaults to 0.01. */
  defaultMinEngagementRate?: number
  /** Creators a brief asks for when it states none. Defaults to 10. */
  defaultTargetCount?: number
  /** Overrides for the `fast` depth budget. */
  depthFast?: DepthLimitConfig
  /** Overrides for the `standard` depth budget. */
  depthStandard?: DepthLimitConfig
  /** Overrides for the `broad` depth budget. */
  depthBroad?: DepthLimitConfig
  /** Query suffixes only the `broad` policy appends, such as `review`. Defaults to no suffixes. */
  querySuffixes?: string[]
  /**
   * Default fidelity policy. `strict` searches only the stated keywords,
   * `balanced` recombines the stated fields, and `broad` may append the
   * configured suffix phrases. Defaults to `balanced`.
   */
  queryPolicy?: 'strict' | 'balanced' | 'broad'
  /** Score points one remembered acceptance adds. Defaults to 10. */
  feedbackBoost?: number
  /** Weight of follower-band fit in the score. Defaults to 25. */
  weightFollowers?: number
  /** Weight of engagement rate in the score. Defaults to 25. */
  weightEngagement?: number
  /** Weight of keyword evidence in the score. Defaults to 20. */
  weightKeywords?: number
  /** Weight of market match in the score. Defaults to 15. */
  weightMarket?: number
  /** Weight of publishing recency in the score. Defaults to 10. */
  weightRecency?: number
  /** Weight of contactability in the score. Defaults to 5. */
  weightContactability?: number
  /** Crawl missing business emails for shortlisted creators. Defaults to true. */
  contactEnrichment?: boolean
  /** Most shortlisted creators one call crawls. Defaults to 5. */
  contactLimit?: number
  /** Search requests one creator's crawl may spend. Defaults to 2. */
  contactQueriesPerCreator?: number
  /** Page reads one creator's crawl may spend. Defaults to 2. */
  contactFetchesPerCreator?: number
  /** Budget for one creator's crawl, in milliseconds. Defaults to 20 seconds. */
  contactTimeoutMs?: number
}

/** One depth's search budget; omitted fields take the built-in default for that depth. */
export interface DepthLimitConfig {
  /** Most BFF search requests one call may send. */
  maxSearchCalls?: number
  /** Pages read per keyword query. */
  pagesPerQuery?: number
  /** Results requested per page. */
  pageSize?: number
  /** Most candidates enriched through the detail endpoint. */
  enrichLimit?: number
  /** Pool size as a multiple of `targetCount` before enrichment stops searching. */
  poolFactor?: number
}
```
<!-- END GENERATED config-catalog:@tomato/tool-creator-search -->

<!-- BEGIN GENERATED config-catalog:@tomato/tool-executor-ptc -->
<a id="tomatotool-executor-ptc"></a>

## `@tomato/tool-executor-ptc`

- `inject`: `tools` · `systemPrompt` · `ptcRuntime`
- `source`: [`packages/core/tool-executor-ptc/src/config.ts:5`](../packages/core/tool-executor-ptc/src/config.ts)

```ts config-catalog
/** Program execution limits. */
export interface Config {
  /** Nested tool-call attempts per minute of resolved runtime timeout, including failed calls. */
  maxSubCallsPerMinute: number
  /** Maximum overlapping concurrency-safe program subcalls. */
  maxParallelSubCalls: number
}
```
<!-- END GENERATED config-catalog:@tomato/tool-executor-ptc -->

<!-- BEGIN GENERATED config-catalog:@tomato/tool-fs -->
<a id="tomatotool-fs"></a>

## `@tomato/tool-fs`

- `inject`: `tools` · `fs` · `systemPrompt` · `workingDirectory`
- `source`: [`packages/fs/tool-fs/src/index.ts:27`](../packages/fs/tool-fs/src/index.ts)

```ts config-catalog
/** Plugin config (all optional — `Config` supplies the defaults). */
export interface Config {
  /** Register `read` and its guidance. Defaults to true. */
  read?: boolean
  /** Register `read_image` while an attachment store is mounted. Defaults to true. */
  readImage?: boolean
  /** Register `write` and its guidance. Defaults to true. */
  write?: boolean
  /** Register `edit` and its guidance. Defaults to true. */
  edit?: boolean
  /**
   * Re-read the target once and retry an `edit` that a policy refused with
   * `FS_NOT_OBSERVED`. Defaults to true: the retry records the missing
   * observation, and the literal anchor still decides whether the edit applies.
   */
  recoverUnobservedEdit?: boolean
  /** Register `apply_patch` and its guidance beside `edit`. Defaults to false; shipped compositions set it on their `tool-fs` rows. */
  applyPatch?: boolean
  /** Default and maximum number of lines returned by one `read` call. */
  readLimit?: number
  /** Maximum characters returned for a single line before truncation. */
  readMaxLineLength?: number
  /** Maximum bytes returned for the selected lines of one `read` call. */
  readMaxBytes?: number
  /** Files at or above this size stream instead of loading whole into memory. */
  readStreamMinSize?: number
}
```
<!-- END GENERATED config-catalog:@tomato/tool-fs -->

<!-- BEGIN GENERATED config-catalog:@tomato/tool-fs-search -->
<a id="tomatotool-fs-search"></a>

## `@tomato/tool-fs-search`

- `inject`: `tools` · `systemPrompt` · `subprocess` · `workingDirectory`
- `source`: [`packages/fs/tool-fs-search/src/index.ts:74`](../packages/fs/tool-fs-search/src/index.ts)

```ts config-catalog
/** Plugin config; over-cap glob sampling is an explicit deployment choice and the remaining fields have defaults. */
export interface Config {
  /** Whether an over-cap `glob` page is sampled across top-level entries instead of taking the modification-time head. */
  sampleOverCapGlobResults: boolean
  /** Max paths one `glob` call retains inline; later paths go to the formatted spill file. */
  globMaxResults?: number
  /** Max flat matches one `grep` call retains inline; later matches go to the formatted spill file. */
  grepMaxMatches?: number
  /** Max bytes retained for one matched-line preview (the cut preserves UTF-8 boundaries). */
  grepMaxLineBytes?: number
  /** Max bytes of one search's serialized `presentationMeta`; trailing groups/paths drop past it so the persisted card stays bounded. */
  searchMetaMaxBytes?: number
  /** Max complete raw `rg` stdout bytes a search will parse; larger raw output fails with `SEARCH_RAW_OUTPUT_OVERFLOW`. */
  rawOutputMaxBytes?: number
  /** Terminate-escalation grace (ms), handed to the subprocess seam and bounded by `MAX_TIMER_DELAY_MS`. */
  graceMs?: number
  /** Max bytes retained for one search's stderr tail; the excerpt is embedded in `SEARCH_*` error messages, never shown on success. */
  stderrMaxBytes?: number
  /**
   * Cooperative tool-call timeout budget (ms) on both tools, enforced by
   * `@tomato/tool-call-timeout-policy` through `exec.signal`.
   */
  timeoutMs?: number
}
```
<!-- END GENERATED config-catalog:@tomato/tool-fs-search -->

<!-- BEGIN GENERATED config-catalog:@tomato/tool-goal -->
<a id="tomatotool-goal"></a>

## `@tomato/tool-goal`

- `inject`: `agents` · `goals` · `tools` · `systemPrompt`
- `source`: [`packages/goal/tool-goal/src/index.ts:32`](../packages/goal/tool-goal/src/index.ts)

```ts config-catalog
/** Model policy and hard lower bounds for goal-state updates. */
export interface Config {
  /** Minimum admitted goal rounds before the model may self-report `blocked`. */
  blockedAfterConsecutiveRounds?: number
}
```
<!-- END GENERATED config-catalog:@tomato/tool-goal -->

<!-- BEGIN GENERATED config-catalog:@tomato/tool-jobs -->
<a id="tomatotool-jobs"></a>

## `@tomato/tool-jobs`

- `inject`: `tools` · `jobs` · `systemPrompt`
- `source`: [`packages/jobs/tool-jobs/src/index.ts:43`](../packages/jobs/tool-jobs/src/index.ts)

```ts config-catalog
/** Configures bounded `job_output` waits and completion-notice delivery. */
export interface Config {
  /** Wait duration applied when `job_output` sets `wait` without `timeout_ms` (default 30s). */
  waitTimeoutMs?: number
  /** Hard cap on any single wait; a larger model-supplied `timeout_ms` is clamped down to it (default 10min). */
  maxWaitTimeoutMs?: number
  /** Whether a completion opens a turn on an idle owner (default `wakeup`). */
  completionDelivery?: CompletionDelivery
  /**
   * Turns one owner may have opened by completion wakes before the next
   * notice degrades to injection, reset by any user-authored input. Absent by
   * default: every idle completion wakes its owner. Set it to bound the
   * self-exciting chain where a woken turn starts the job whose completion
   * wakes it again, at the cost of notices past the cap waiting silently for
   * the next user input.
   */
  maxConsecutiveWakes?: number
  /**
   * Largest complete completion notice, in UTF-8 bytes, that carries the
   * job's output and final result inline (default 2048); a larger one, or one
   * over the producer's `outputLimitBytes`, leaves them for `job_output`. 0
   * never inlines.
   */
  inlineOutputBytes?: number
}

/**
 * How an uncollected completion reaches an owner that is already idle: `wakeup`
 * opens a turn for it, `quiet` leaves it pending until something else wakes the
 * owner. A busy owner is injected either way.
 */
export type CompletionDelivery = 'quiet' | 'wakeup'
```
<!-- END GENERATED config-catalog:@tomato/tool-jobs -->

<!-- BEGIN GENERATED config-catalog:@tomato/tool-lsp -->
<a id="tomatotool-lsp"></a>

## `@tomato/tool-lsp`

- `inject`: `tools` · `lsp` · `systemPrompt` · `workingDirectory`
- `source`: [`packages/lsp/tool-lsp/src/index.ts:56`](../packages/lsp/tool-lsp/src/index.ts)

```ts config-catalog
/** Plugin configuration: result caps and the timeout budget. */
export interface Config {
  /** Largest number of rendered locations before an omission marker (default 100). */
  maxLocations?: number
  /** Largest complete rendered result in characters, including truncation metadata (default 16000). */
  maxResultChars?: number
  /** Tool-call timeout budget in ms (default 60000). */
  timeoutMs?: number
}
```
<!-- END GENERATED config-catalog:@tomato/tool-lsp -->

<!-- BEGIN GENERATED config-catalog:@tomato/tool-office -->
<a id="tomatotool-office"></a>

## `@tomato/tool-office`

- `inject`: `tools` · `fs` · `workingDirectory` · `agents`
- `source`: [`packages/document/tool-office/src/index.ts:38`](../packages/document/tool-office/src/index.ts)

```ts config-catalog
/** Activation skills and render bounds; lower deployment attachment limits take precedence. */
export interface Config {
  /** Skill names whose successful loading admits all three tools from the following step. */
  activationSkills: string[]
  /** Maximum images one render returns, including worksheet fragments. */
  maxImages: number
  /** Maximum pixels of each image. */
  maxImagePixels: number
  /** Maximum width and height of each image in pixels. */
  maxImageDimension: number
  /** Maximum PNG bytes across all images of one render. */
  maxImageBytes: number
}
```
<!-- END GENERATED config-catalog:@tomato/tool-office -->

<!-- BEGIN GENERATED config-catalog:@tomato/tool-present -->
<a id="tomatotool-present"></a>

## `@tomato/tool-present`

- `inject`: `tools` · `fs` · `agents` · `workingDirectory`
- `source`: [`packages/deliverables/tool-present/src/index.ts:15`](../packages/deliverables/tool-present/src/index.ts)

```ts config-catalog
/** Per-call delivery limit. */
export interface Config {
  /** Maximum number of files in one call. */
  maxFiles: number
}
```
<!-- END GENERATED config-catalog:@tomato/tool-present -->

<!-- BEGIN GENERATED config-catalog:@tomato/tool-pwsh -->
<a id="tomatotool-pwsh"></a>

## `@tomato/tool-pwsh`

- `inject`: `tools` · `shell` · `systemPrompt` · `shellEnv` · `workingDirectory`
- `source`: [`packages/shell/tool-pwsh/src/index.ts:57`](../packages/shell/tool-pwsh/src/index.ts)

```ts config-catalog
/** Configuration for the pwsh tool. */
export interface Config {
  /**
   * Expose `run_in_background` while a job registry is composed (default
   * true); disabled calls are also rejected. Without a registry the tool is
   * foreground-only regardless.
   */
  enableRunInBackground?: boolean
  /**
   * Keep a foreground command that reaches its timeout running as a
   * background job instead of killing it (default true). Applies only while
   * background execution is available: with `enableRunInBackground` false or
   * no job registry, the executor's deadline kills the command. A foreground
   * command the registry refuses at its start (admission or a missing
   * controller) also runs under the deadline kill.
   */
  promoteOnTimeout?: boolean
}
```
<!-- END GENERATED config-catalog:@tomato/tool-pwsh -->

<!-- BEGIN GENERATED config-catalog:@tomato/tool-pwsh-persistent -->
<a id="tomatotool-pwsh-persistent"></a>

## `@tomato/tool-pwsh-persistent`

- `inject`: `tools` · `terminals` · `workingDirectory`
- `source`: [`packages/shell/tool-pwsh-persistent/src/index.ts:458`](../packages/shell/tool-pwsh-persistent/src/index.ts)

```ts config-catalog
/** Configuration for the persistent pwsh tool. */
export interface Config {
  /** PTY backend used for each owner-isolated persistent shell (default `shell`). */
  backendType?: string
  /** Wall-clock limit for one command (default 300000). */
  timeoutMs?: number
  /** Maximum returned command-output characters before clipping (default 16000). */
  maxOutputChars?: number
  /** Model-facing tool description; deployments may describe their environment. */
  description?: string
}
```
<!-- END GENERATED config-catalog:@tomato/tool-pwsh-persistent -->

<!-- BEGIN GENERATED config-catalog:@tomato/tool-ralph -->
<a id="tomatotool-ralph"></a>

## `@tomato/tool-ralph`

- `inject`: `tools` · `workflowEngine` · `subagents` · `systemPrompt`
- `source`: [`packages/experimental/tool-ralph/src/index.ts:21`](../packages/experimental/tool-ralph/src/index.ts)

```ts config-catalog
/** Deployment policy for the fixed Ralph workflow. */
export interface Config {
  /** Fresh structured-output provider used for every round (default `spawn`). */
  subagentProvider?: string
  /** Default and deployment ceiling for one call's round count (default 256). */
  maxRounds?: number
  /** Maximum serialized characters in one structured handoff (default 16384). */
  maxHandoffChars?: number
  /** Maximum characters in a successful parent-facing terminal text (default 16384). */
  maxResultChars?: number
}
```
<!-- END GENERATED config-catalog:@tomato/tool-ralph -->

<!-- BEGIN GENERATED config-catalog:@tomato/tool-session-query -->
<a id="tomatotool-session-query"></a>

## `@tomato/tool-session-query`

- `inject`: `tools` · `systemPrompt` · `sessionQuery` · `agents`
- `source`: [`packages/experimental/tool-session-query/src/index.ts:28`](../packages/experimental/tool-session-query/src/index.ts)

```ts config-catalog
/** Deployment-owned search count and timeout bounds. */
export interface Config {
  /** Maximum authorized hits returned by one search call. Defaults to 100. */
  maxSearchResults?: number
  /** Cooperative full-text search deadline in milliseconds. Defaults to 30000. */
  searchTimeoutMs?: number
}
```
<!-- END GENERATED config-catalog:@tomato/tool-session-query -->

<!-- BEGIN GENERATED config-catalog:@tomato/tool-skill -->
<a id="tomatotool-skill"></a>

## `@tomato/tool-skill`

- `inject`: `agents` · `tools` · `skills` · `workingDirectory`
- `source`: [`packages/skill/tool-skill/src/index.ts:64`](../packages/skill/tool-skill/src/index.ts)

```ts config-catalog
/** Model-facing skill catalog configuration. */
export interface Config {
  /** Maximum normalized description length rendered in the session catalog; minimum 3. */
  catalogDescriptionMaxLength?: number
}
```
<!-- END GENERATED config-catalog:@tomato/tool-skill -->

<!-- BEGIN GENERATED config-catalog:@tomato/tool-str-replace-editor -->
<a id="tomatotool-str-replace-editor"></a>

## `@tomato/tool-str-replace-editor`

- `inject`: `tools` · `fs`
- `source`: [`packages/fs/tool-str-replace-editor/src/index.ts:511`](../packages/fs/tool-str-replace-editor/src/index.ts)

```ts config-catalog
/** Configuration for the string-replacement editor tool. */
export interface Config {
  /** Maximum returned view characters before clipping (default 16000). */
  maxOutputChars?: number
  /** Model-facing tool description. */
  description?: string
}
```
<!-- END GENERATED config-catalog:@tomato/tool-str-replace-editor -->

<!-- BEGIN GENERATED config-catalog:@tomato/tool-subagent -->
<a id="tomatotool-subagent"></a>

## `@tomato/tool-subagent`

- `inject`: `tools` · `subagents` · `systemPrompt` · `sessionProjections`
- `refs`: [`AgentOptions`](subsystems/core.zh.md)
- `source`: [`packages/subagent/tool-subagent/src/index.ts:45`](../packages/subagent/tool-subagent/src/index.ts)

```ts config-catalog
/** Config: which registered provider this tool delegates to, plus child defaults. */
export interface Config extends PresetSelectionConfig {
  /** The `ctx.subagents` provider name to start runs on (e.g. `spawn`, `acp`). */
  provider: string
  /**
   * Model-facing tool name (default `subagent`). Each loaded instance must use
   * a distinct name.
   */
  toolName?: string
  /**
   * Expose optional child `provider`, `model`, and `reasoning_effort` fields.
   * Requires provider `agentOptions` support. Execution enforces the Session
   * policy, or restricts explicit selection to the current parent route.
   */
  modelSelection?: boolean
  /**
   * Register the shared `list_subagent_models` tool for this scope.
   * Enable on only one instance per scope; defaults to false and does not
   * enable model selection. Discovery is removed when this instance unloads.
   */
  modelDiscovery?: boolean
  /**
   * Agent options applied to every child; omitted fields use child-loop defaults.
   */
  agentOptions?: AgentOptions
  /**
   * Maximum child depth: a non-negative safe integer (`0` forbids delegation),
   * or `'provider-managed'` to send no cap. A numeric cap
   * requires the provider's `depthLimit` capability (mount fails loud
   * otherwise). The provider checks the calling agent's current depth at every
   * start; the tool remains model-visible so runtime policy owns rejection.
   * `'provider-managed'` is for an out-of-process provider whose recursion
   * budget belongs to the child runtime or its own deployment. Omission reads
   * the current Host subagent depth setting (default `1`) at each delegation.
   */
  maxDepth?: number | 'provider-managed'
}

/** Optional default and model-selectable preset ids for a spawn tool. */
export interface PresetSelectionConfig {
  /** Default independent preset; omission inherits the parent when the model makes no selection. */
  agentPreset?: string
  /** Non-empty allowlist exposing agent_preset to the model; omission disables model selection. */
  allowedAgentPresets?: string[] | undefined
}
```
<!-- END GENERATED config-catalog:@tomato/tool-subagent -->

<!-- BEGIN GENERATED config-catalog:@tomato/tool-subagent-control -->
<a id="tomatotool-subagent-control"></a>

## `@tomato/tool-subagent-control`

- `inject`: `tools` · `subagents` · `agents` · `systemPrompt`
- `source`: [`packages/subagent/tool-subagent-control/src/index.ts:24`](../packages/subagent/tool-subagent-control/src/index.ts)

```ts config-catalog
/** Optional subagent control tools. */
export interface Config {
  /** Register `interrupt_agent`. Defaults to true; false leaves the service API available. */
  interrupt?: boolean
}
```
<!-- END GENERATED config-catalog:@tomato/tool-subagent-control -->

<!-- BEGIN GENERATED config-catalog:@tomato/tool-terminal -->
<a id="tomatotool-terminal"></a>

## `@tomato/tool-terminal`

- `inject`: `terminals` · `tools` · `systemPrompt` · `workingDirectory`
- `source`: [`packages/experimental/tool-terminal/src/index.ts:38`](../packages/experimental/tool-terminal/src/index.ts)

```ts config-catalog
/** Model-facing terminal tool configuration. */
export interface Config {
  /** Expose `run_in_background` and accept background sends (default true). */
  enableRunInBackground?: boolean
  /** Maximum UTF-8 bytes in one complete terminal or task-output result. */
  maxResultBytes?: number
}
```
<!-- END GENERATED config-catalog:@tomato/tool-terminal -->

<!-- BEGIN GENERATED config-catalog:@tomato/tool-todo -->
<a id="tomatotool-todo"></a>

## `@tomato/tool-todo`

- `inject`: `tools` · `sessionProjections`
- `source`: [`packages/todo/tool-todo/src/index.ts:29`](../packages/todo/tool-todo/src/index.ts)

```ts config-catalog
/** Model-facing todo tool configuration. */
export interface Config {
  /**
   * Required deployment choice for whether several todos may be `in_progress` at once. True suits
   * agents that run work concurrently — subagents, background commands, workflow fan-out — and the
   * description then instructs the model to mark every actively worked task. False restores the
   * single-active discipline: the description asks for exactly one, and a call marking more is
   * rejected.
   */
  allowParallelInProgress: boolean
}
```
<!-- END GENERATED config-catalog:@tomato/tool-todo -->

<!-- BEGIN GENERATED config-catalog:@tomato/tool-web -->
<a id="tomatotool-web"></a>

## `@tomato/tool-web`

- `inject`: `tools` · `web` · `systemPrompt`
- `source`: [`packages/web/tool-web/src/index.ts:46`](../packages/web/tool-web/src/index.ts)

```ts config-catalog
/** Plugin config: which web tools to register, search bounds, per-tool budgets, and the fetch output cap. */
export interface Config {
  /** Register `web_search`. Defaults to true. */
  search?: boolean
  /** Register `web_fetch`. Defaults to true. */
  fetch?: boolean
  /** Upper bound on sources returned by one `web_search` call. Defaults to 10. */
  searchMaxResults?: number
  /** Upper bound on queries accepted by one `web_search` call. Defaults to 10. */
  searchMaxQueries?: number
  /** Cap on each source summary or snippet in `web_search` output, in characters. Defaults to 800. */
  searchSummaryMaxChars?: number
  /** Cap on the complete `web_search` text, in characters. Defaults to 4000. */
  searchMaxOutputChars?: number
  /** Cap on a provider answer within that text, in characters. Defaults to 800. */
  searchAnswerMaxChars?: number
  /** Most sources one host may contribute. Defaults to 2. */
  searchMaxSourcesPerHost?: number
  /** Cooperative timeout budget (ms) for `web_fetch`. Defaults to 30000. */
  fetchTimeoutMs?: number
  /** Cooperative timeout budget (ms) for `web_search`. Defaults to 30000. */
  searchTimeoutMs?: number
  /** Cap on source characters converted and complete `web_fetch` output characters. Defaults to 200000. */
  fetchMaxOutputChars?: number
}
```
<!-- END GENERATED config-catalog:@tomato/tool-web -->

<!-- BEGIN GENERATED config-catalog:@tomato/tool-work-team -->
<a id="tomatotool-work-team"></a>

## `@tomato/tool-work-team`

- `inject`: `agents` · `rooms` · `robots` · `tools`
- `refs`: `Volatile` (`@tomato/cordis`)
- `source`: [`packages/experimental/tool-work-team/src/index.ts:39`](../packages/experimental/tool-work-team/src/index.ts)

```ts config-catalog
/** Live Loader references mirrored by the work-team settings plugins. */
export interface Config {
  /** Provider route used by newly published agents. */
  readonly defaultProvider?: string | Volatile<string | undefined>
  /** Model id used by newly published agents. */
  readonly defaultModel?: string | Volatile<string | undefined>
  /** Permission preset applied to every new member. */
  readonly permissionPreset?: PermissionPreset | Volatile<PermissionPreset | undefined>
  /** Filesystem and command confinement applied to every new member. */
  readonly sandbox?: SandboxLevel | Volatile<SandboxLevel | undefined>
  /** Workspace directory for a newly created group. */
  readonly directory?: string | Volatile<string | undefined>
  /** Whether each member reviews its own delivery before reporting. */
  readonly selfReview?: boolean | Volatile<boolean | undefined>
  /** Whether the reviewer or supervisor accepts the completed request. */
  readonly acceptance?: boolean | Volatile<boolean | undefined>
  /** Maximum review rounds before the room asks the operator for help. */
  readonly maxRounds?: number | Volatile<number | undefined>
}

type PermissionPreset = 'readonly' | 'workspace-write' | 'unrestricted'

type SandboxLevel = 'none' | 'workspace' | 'full'
```
<!-- END GENERATED config-catalog:@tomato/tool-work-team -->

<!-- BEGIN GENERATED config-catalog:@tomato/tool-workflow -->
<a id="tomatotool-workflow"></a>

## `@tomato/tool-workflow`

- `inject`: `tools` · `workflowEngine` · `systemPrompt`
- `source`: [`packages/workflow/tool-workflow/src/index.ts:44`](../packages/workflow/tool-workflow/src/index.ts)

```ts config-catalog
/** Config: the model-facing tool name plus result rendering caps. */
export interface Config {
  /** The model-facing tool name to register (default `workflow`). */
  toolName?: string
  /** Rendered-result ceiling, in characters: a longer JSON value is truncated with a notice (default 50000). */
  maxResultChars?: number
  /**
   * Expose `run_in_background` (default true); disabled calls are also
   * rejected. A background run needs a live `ctx.jobs` registry with a
   * controller serving the caller (`@tomato/jobs-local` plus `@tomato/tool-jobs` in
   * the shipped composition); without one the call fails with the missing
   * piece named.
   */
  enableRunInBackground?: boolean
}
```
<!-- END GENERATED config-catalog:@tomato/tool-workflow -->

<!-- BEGIN GENERATED config-catalog:@tomato/tool-workspace-dependencies -->
<a id="tomatotool-workspace-dependencies"></a>

## `@tomato/tool-workspace-dependencies`

- `inject`: `tools`
- `source`: [`packages/skill/tool-workspace-dependencies/src/index.ts:15`](../packages/skill/tool-workspace-dependencies/src/index.ts)

```ts config-catalog
/** Payload location and optional installation directory. */
export interface Config {
  /** Payload directory carrying `runtime.json` and `dependencies/`. */
  readonly source: string
  /**
   * Installation directory under the Harness home. When set, the payload is copied there on the
   * first call (the Desktop behavior); when omitted, the payload is used in place without copying,
   * which suits read-only carriers such as container image layers.
   */
  readonly root?: string
}
```
<!-- END GENERATED config-catalog:@tomato/tool-workspace-dependencies -->

<!-- BEGIN GENERATED config-catalog:@tomato/typert-loader -->
<a id="tomatotypert-loader"></a>

## `@tomato/typert-loader`

- `inject`: `typert` · `loader`
- `source`: [`packages/typert/loader/src/index.ts:48`](../packages/typert/loader/src/index.ts)

```ts config-catalog
/** Additional package artifacts whose owning plugins are nested behind another Loader entry. */
export interface Config {
  /** Exact npm package names that must resolve and export `./typert`. */
  packages?: string[]
}
```
<!-- END GENERATED config-catalog:@tomato/typert-loader -->

<!-- BEGIN GENERATED config-catalog:@tomato/user-approval -->
<a id="tomatouser-approval"></a>

## `@tomato/user-approval`

- `inject`: `sessionProjections`
- `source`: [`packages/interaction/user-approval/src/index.ts:152`](../packages/interaction/user-approval/src/index.ts)

```ts config-catalog
/** Plugin config. All optional — `static Config` supplies the defaults. */
export interface Config {
  /**
   * The deployment's default {@link ApprovalPolicy} for sessions without an
   * `approval/policy` override — `'ask'` delegates to the composed answerers
   * (fail-closed with none); `'never'` auto-rejects every ask without
   * prompting (the deterministic CI/unattended stance).
   */
  readonly policy?: ApprovalPolicy
}

/**
 * A session's approval policy — what happens to an {@link ApprovalService}
 * ask BEFORE any interactive answerer sees it:
 *
 * - `'ask'` (the default) — delegate to the composed answerers; with none
 *   composed the chain falls through to the fail-closed `'unavailable'`.
 * - `'never'` — never prompt anyone: every ask resolves `'rejected'`
 *   deterministically. The strict headless stance (CI, unattended runs) and
 *   the policy whose outcome is knowable without asking.
 */
export type ApprovalPolicy = 'ask' | 'never'
```
<!-- END GENERATED config-catalog:@tomato/user-approval -->

<!-- BEGIN GENERATED config-catalog:@tomato/web -->
<a id="tomatoweb"></a>

## `@tomato/web`

- `refs`: `Volatile` (`@tomato/cordis`)
- `source`: [`packages/web/web/src/index.ts:64`](../packages/web/web/src/index.ts)

```ts config-catalog
/**
 * Config for the web seam. `searchProviders` / `fetchProviders` are ordered
 * candidate lists: the first candidate that is registered and reports itself
 * available wins, so a deployment can name a preferred backend and a fallback.
 * An empty list auto-selects a single registered usable provider. Each
 * operation reads the current value, so a settings change applies to the next
 * search or fetch without remounting the service. Operational overrides such
 * as environment variables must feed these same fields rather than introduce
 * a second, hidden priority chain.
 */
export interface WebRuntimeConfig {
  /** Ordered search provider ids; empty = auto-select when exactly one usable. */
  readonly searchProviders: Volatile<string[]>
  /** Ordered fetch provider ids; empty = auto-select when exactly one usable. */
  readonly fetchProviders: Volatile<string[]>
}
```
<!-- END GENERATED config-catalog:@tomato/web -->

<!-- BEGIN GENERATED config-catalog:@tomato/web-app -->
<a id="tomatoweb-app"></a>

## `@tomato/web-app`

- `inject`: `webServer`
- `source`: [`packages/bundle/web-app/src/index.ts:55`](../packages/bundle/web-app/src/index.ts)

```ts config-catalog
/** Plugin config: composed deployment settings plus per-invocation command-line values. */
export interface Config {
  /** Permit default-browser handoff after the Loader tree settles; an SSH launch suppresses it. */
  openBrowser: boolean
  /** Print the URL line on activation; a non-interactive layer can turn it off. */
  printUrl: boolean
  /**
   * Register the `TOMATO_WEB_URL` bash variable naming this GUI. A one-shot
   * non-interactive layer can turn it off when its user is not in the GUI.
   */
  surfaceContext: boolean
  /**
   * Canonical HTTP(S) root to advertise in the printed and opened URL,
   * `TOMATO_WEB_URL`, and `webApp.getAdvertisedUrl()`, which supplies the Web GUI
   * URL in agent runtime context, e.g. `https://app.example/ui/`, normalized to end in `/`. Configures no routing
   * or authentication; see [public deployments](../README.md#public-deployments).
   * Absent or YAML `null` advertises the bind-address URL.
   */
  publicUrl?: string
}
```
<!-- END GENERATED config-catalog:@tomato/web-app -->

<!-- BEGIN GENERATED config-catalog:@tomato/web-fetch-company -->
<a id="tomatoweb-fetch-company"></a>

## `@tomato/web-fetch-company`

- `inject`: `web`
- `source`: [`packages/web/web-fetch-company/src/index.ts:65`](../packages/web/web-fetch-company/src/index.ts)

```ts config-catalog
/** Plugin config (all optional — `apply` fills env-var and constant defaults). */
export interface Config {
  /** Gateway origin, such as `https://test.tomatoai.vip`. Falls back to `$TOMATO_SEARCH_GATEWAY_URL`. */
  baseURL?: string
  /** End-to-end budget for one request, in milliseconds. Defaults to 50 seconds. */
  timeoutMs?: number
}
```
<!-- END GENERATED config-catalog:@tomato/web-fetch-company -->

<!-- BEGIN GENERATED config-catalog:@tomato/web-fetch-http -->
<a id="tomatoweb-fetch-http"></a>

## `@tomato/web-fetch-http`

- `inject`: `web`
- `source`: [`packages/web/web-fetch-http/src/index.ts:32`](../packages/web/web-fetch-http/src/index.ts)

```ts config-catalog
/** Plugin config: the provider's transport and size limits plus its `User-Agent` (all defaulted). */
export interface Config {
  /** Maximum response body size in bytes. */
  maxResponseBytes?: number
  /** Maximum decoded body length in characters. */
  maxBodyChars?: number
  /** Default fetch timeout in milliseconds, within Node's timer range. */
  timeoutMs?: number
  /** Maximum number of same-origin redirect hops to follow. */
  maxRedirects?: number
  /** `User-Agent` header sent on every request. */
  userAgent?: string
}
```
<!-- END GENERATED config-catalog:@tomato/web-fetch-http -->

<!-- BEGIN GENERATED config-catalog:@tomato/web-search-company -->
<a id="tomatoweb-search-company"></a>

## `@tomato/web-search-company`

- `inject`: `web`
- `source`: [`packages/web/web-search-company/src/index.ts:74`](../packages/web/web-search-company/src/index.ts)

```ts config-catalog
/** Plugin config (all optional — `apply` fills env-var and constant defaults). */
export interface Config {
  /** Gateway origin, such as `https://test.tomatoai.vip`. Falls back to `$TOMATO_SEARCH_GATEWAY_URL`. */
  baseURL?: string
  /** End-to-end budget for one request, in milliseconds. Defaults to 45 seconds. */
  timeoutMs?: number
  /** Default result bound when a request carries no `maxResults`. Omitted = gateway default. */
  maxResults?: number
  /** Per-result excerpt budget forwarded to the gateway, in characters. Defaults to 500. */
  maxCharsPerResult?: number
  /** Total excerpt budget forwarded to the gateway, in characters. Defaults to 3000. */
  maxChars?: number
}
```
<!-- END GENERATED config-catalog:@tomato/web-search-company -->

<!-- BEGIN GENERATED config-catalog:@tomato/webhook-github -->
<a id="tomatowebhook-github"></a>

## `@tomato/webhook-github`

- `inject`: `webServer` · `webhookRuntime` · `credentials`
- `source`: [`packages/experimental/webhook-github/src/index.ts:17`](../packages/experimental/webhook-github/src/index.ts)

```ts config-catalog
/** Required GitHub ingress configuration. */
export interface Config {
  /** Adapter instance name carried to rules. */
  readonly source: string
  /** Exact absolute route path. */
  readonly path: string
  /** Credential reference containing the shared webhook secret. */
  readonly secretEnv: string
  /** Positive raw body ceiling in bytes. */
  readonly maxBodyBytes: number
}
```
<!-- END GENERATED config-catalog:@tomato/webhook-github -->

<!-- BEGIN GENERATED config-catalog:@tomato/wechat-ilink -->
<a id="tomatowechat-ilink"></a>

## `@tomato/wechat-ilink`

- `source`: [`packages/experimental/wechat-ilink/src/index.ts:45`](../packages/experimental/wechat-ilink/src/index.ts)

```ts config-catalog
/** Required configuration. */
export interface Config {
  /** Directory holding the login state file; created on first save. */
  readonly stateDir: string
  /** Gateway origin; a confirmed login may report a different one, which is then stored. */
  readonly baseUrl: string
  /** Bound WeChat user the channel accepts; empty accepts the account that scanned the QR code. */
  readonly allowUser: string
  /** Maximum text a single reply message carries. */
  readonly replyChunkChars: number
  /** Pause before the next poll after a gateway failure. */
  readonly retryDelayMs: number
  /** Consecutive failures after which the loop stops and reports through the log. */
  readonly maxConsecutiveFailures: number
}
```
<!-- END GENERATED config-catalog:@tomato/wechat-ilink -->

<!-- BEGIN GENERATED config-catalog:@tomato/workflow-ptc -->
<a id="tomatoworkflow-ptc"></a>

## `@tomato/workflow-ptc`

- `inject`: `subagents` · `ptcRuntime` · `sandboxPolicy` · `workingDirectory`
- `source`: [`packages/workflow/workflow-ptc/src/index.ts:33`](../packages/workflow/workflow-ptc/src/index.ts)

```ts config-catalog
/** Plugin config (all optional — `static Config` supplies the defaults). */
export interface Config {
  /** The `ctx.subagents` provider children run on (default `spawn`). */
  provider?: string
  /** Concurrent `agent()` ceiling; `0` (the default) auto-resolves to `min(16, max(1, cores - 2))`. */
  maxConcurrentAgents?: number
  /** Total `agent()` calls one run may start — the runaway-loop backstop (default 1000). */
  maxTotalAgents?: number
  /** Items accepted by a single `parallel()`/`pipeline()` call (default 4096). */
  maxItemsPerCall?: number
  /** VM timeout for the script's initial synchronous slice (default 5000 ms). */
  syncTimeoutMs?: number
}
```
<!-- END GENERATED config-catalog:@tomato/workflow-ptc -->

<!-- BEGIN GENERATED config-catalog:@tomato/working-directory -->
<a id="tomatoworking-directory"></a>

## `@tomato/working-directory`

- `inject`: `fs` · `sessionProjections` · `systemPrompt`
- `source`: [`packages/session/working-directory/src/index.ts:70`](../packages/session/working-directory/src/index.ts)

```ts config-catalog
/** Deployment default for Sessions without an original project directory. */
export interface Config {
  /** Absolute execution-world fallback directory; omitted values use the launch directory. */
  defaultDirectory?: string
}
```
<!-- END GENERATED config-catalog:@tomato/working-directory -->

<!-- BEGIN GENERATED config-catalog:@tomato/workspace-changes -->
<a id="tomatoworkspace-changes"></a>

## `@tomato/workspace-changes`

- `inject`: `subprocess` · `fs`
- `source`: [`packages/deliverables/workspace-changes/src/index.ts:34`](../packages/deliverables/workspace-changes/src/index.ts)

```ts config-catalog
/** Snapshot, capture, and comparison bounds. Invalid values fail plugin load. */
export interface Config {
  /** Milliseconds one git command may run before the turn's record is abandoned. */
  timeoutMs: number
  /** Bytes of git output retained per command; a larger diff listing abandons the record. */
  outputMaxBytes: number
  /** Maximum files carried by one summary; `total` still reports the complete count. */
  maxFiles: number
  /**
   * Bytes a file may hold to be captured around a file-tool edit or read from a snapshot for its comparison.
   * A larger file gets no comparison; one captured around a file-tool edit is also listed without counts.
   */
  maxFileBytes: number
  /** Milliseconds a line comparison may run before it degrades to whole-file replacement. */
  diffTimeoutMs: number
}
```
<!-- END GENERATED config-catalog:@tomato/workspace-changes -->

## 无配置的可加载插件

这些插件通过 `cordis.yml` 中不含 `config:` 块的条目加载；它们未声明任何配置接口。

<!-- BEGIN GENERATED config-catalog:no-config -->
| `package` | `inject` | `source` |
| --- | --- | --- |
| `@tomato/account` | — | [`packages/tomato/account/src/index.ts`](../packages/tomato/account/src/index.ts) |
| `@tomato/acp-app` | `cmdlineArgs` | [`packages/bundle/acp-app/src/index.ts`](../packages/bundle/acp-app/src/index.ts) |
| `@tomato/agent` | `sessionProjections` | [`packages/core/agent/src/index.ts`](../packages/core/agent/src/index.ts) |
| `@tomato/api-account-controller` | `account` · `agents` | [`packages/api/account-controller/src/index.ts`](../packages/api/account-controller/src/index.ts) |
| `@tomato/api-remote-access` | — | [`packages/api/remote-access/src/index.ts`](../packages/api/remote-access/src/index.ts) |
| `@tomato/api-remotes` | `typertGateway` | [`packages/api/remotes/src/index.ts`](../packages/api/remotes/src/index.ts) |
| `@tomato/api-robot-controller` | `robots` · `typert` | [`packages/api/robot-controller/src/index.ts`](../packages/api/robot-controller/src/index.ts) |
| `@tomato/api-robot-crew-controller` | `crews` · `typert` | [`packages/api/api-robot-crew-controller/src/index.ts`](../packages/api/api-robot-crew-controller/src/index.ts) |
| `@tomato/api-robot-room-controller` | `rooms` · `typert` | [`packages/api/api-robot-room-controller/src/index.ts`](../packages/api/api-robot-room-controller/src/index.ts) |
| `@tomato/authorization` | `credentials` | [`packages/credentials/authorization/src/index.ts`](../packages/credentials/authorization/src/index.ts) |
| `@tomato/brand` | — | [`packages/tomato/brand/src/index.ts`](../packages/tomato/brand/src/index.ts) |
| `@tomato/browser-use` | — | [`packages/browser-use/browser-use/src/index.ts`](../packages/browser-use/browser-use/src/index.ts) |
| `@tomato/client-file-upload` | `agents` · `attachments` · `commands` · `connection` | [`packages/client/file-upload/src/index.ts`](../packages/client/file-upload/src/index.ts) |
| `@tomato/client-locale` | — | [`packages/client/locale/src/index.ts`](../packages/client/locale/src/index.ts) |
| `@tomato/client-modules` | `loader` | [`packages/client/modules/src/index.ts`](../packages/client/modules/src/index.ts) |
| `@tomato/client-resources` | — | [`packages/client/resources/src/index.ts`](../packages/client/resources/src/index.ts) |
| `@tomato/client-ui-account-access` | — | [`packages/tomato/account-access/src/index.ts`](../packages/tomato/account-access/src/index.ts) |
| `@tomato/client-ui-action-cards` | — | [`packages/experimental/client-ui-action-cards/src/index.ts`](../packages/experimental/client-ui-action-cards/src/index.ts) |
| `@tomato/client-ui-agent-preset` | — | [`packages/client/ui-agent-preset/src/index.ts`](../packages/client/ui-agent-preset/src/index.ts) |
| `@tomato/client-ui-agent-team` | — | [`packages/client/ui-agent-team/src/index.ts`](../packages/client/ui-agent-team/src/index.ts) |
| `@tomato/client-ui-approval` | — | [`packages/client/ui-approval/src/index.ts`](../packages/client/ui-approval/src/index.ts) |
| `@tomato/client-ui-attachment` | — | [`packages/client/ui-attachment/src/index.ts`](../packages/client/ui-attachment/src/index.ts) |
| `@tomato/client-ui-brand-official` | — | [`packages/client/ui-brand-official/src/index.ts`](../packages/client/ui-brand-official/src/index.ts) |
| `@tomato/client-ui-chat` | — | [`packages/client/ui-chat/src/index.ts`](../packages/client/ui-chat/src/index.ts) |
| `@tomato/client-ui-commands` | — | [`packages/client/ui-commands/src/index.ts`](../packages/client/ui-commands/src/index.ts) |
| `@tomato/client-ui-context-menu` | — | [`packages/client/ui-context-menu/src/index.ts`](../packages/client/ui-context-menu/src/index.ts) |
| `@tomato/client-ui-conversation` | — | [`packages/client/ui-conversation/src/index.ts`](../packages/client/ui-conversation/src/index.ts) |
| `@tomato/client-ui-cordis` | — | [`packages/extensions/ui-cordis/src/index.ts`](../packages/extensions/ui-cordis/src/index.ts) |
| `@tomato/client-ui-creation-recommendations` | — | [`packages/experimental/client-ui-creation-recommendations/src/index.ts`](../packages/experimental/client-ui-creation-recommendations/src/index.ts) |
| `@tomato/client-ui-deepseek-model-label-1017` | — | [`packages/client/ui-deepseek-model-label-1017/src/index.ts`](../packages/client/ui-deepseek-model-label-1017/src/index.ts) |
| `@tomato/client-ui-deliverables` | `connection` · `sessionQuery` · `sessionController` · `workspaceFiles` · `fs` · `sandboxPolicy` · `workspaceChanges` | [`packages/client/ui-deliverables/src/index.ts`](../packages/client/ui-deliverables/src/index.ts) |
| `@tomato/client-ui-directory-picker-browse` | — | [`packages/client/ui-directory-picker-browse/src/index.ts`](../packages/client/ui-directory-picker-browse/src/index.ts) |
| `@tomato/client-ui-directory-picker-native` | — | [`packages/client/ui-directory-picker-native/src/index.ts`](../packages/client/ui-directory-picker-native/src/index.ts) |
| `@tomato/client-ui-entry-customization` | — | [`packages/client/ui-entry-customization/src/index.ts`](../packages/client/ui-entry-customization/src/index.ts) |
| `@tomato/client-ui-file-actions` | — | [`packages/client/ui-file-actions/src/index.ts`](../packages/client/ui-file-actions/src/index.ts) |
| `@tomato/client-ui-file-drag` | — | [`packages/client/ui-file-drag/src/index.ts`](../packages/client/ui-file-drag/src/index.ts) |
| `@tomato/client-ui-goal` | — | [`packages/client/ui-goal/src/index.ts`](../packages/client/ui-goal/src/index.ts) |
| `@tomato/client-ui-image-evidence` | — | [`packages/client/ui-image-evidence/src/index.ts`](../packages/client/ui-image-evidence/src/index.ts) |
| `@tomato/client-ui-input-trigger` | — | [`packages/client/ui-input-trigger/src/index.ts`](../packages/client/ui-input-trigger/src/index.ts) |
| `@tomato/client-ui-jobs` | — | [`packages/client/ui-jobs/src/index.ts`](../packages/client/ui-jobs/src/index.ts) |
| `@tomato/client-ui-layout` | — | [`packages/client/ui-layout/src/index.ts`](../packages/client/ui-layout/src/index.ts) |
| `@tomato/client-ui-message-feedback` | — | [`packages/client/ui-message-feedback/src/index.ts`](../packages/client/ui-message-feedback/src/index.ts) |
| `@tomato/client-ui-model-selection` | — | [`packages/client/ui-model-selection/src/index.ts`](../packages/client/ui-model-selection/src/index.ts) |
| `@tomato/client-ui-open-in-app` | — | [`packages/client/ui-open-in-app/src/index.ts`](../packages/client/ui-open-in-app/src/index.ts) |
| `@tomato/client-ui-permission-presets` | — | [`packages/client/ui-permission-presets/src/index.ts`](../packages/client/ui-permission-presets/src/index.ts) |
| `@tomato/client-ui-plan` | — | [`packages/client/ui-plan/src/index.ts`](../packages/client/ui-plan/src/index.ts) |
| `@tomato/client-ui-plugin-market` | — | [`packages/client/ui-plugin-market/src/index.ts`](../packages/client/ui-plugin-market/src/index.ts) |
| `@tomato/client-ui-plugin-recommendations` | — | [`packages/experimental/client-ui-plugin-recommendations/src/index.ts`](../packages/experimental/client-ui-plugin-recommendations/src/index.ts) |
| `@tomato/client-ui-reference` | — | [`packages/client/ui-reference/src/index.ts`](../packages/client/ui-reference/src/index.ts) |
| `@tomato/client-ui-renderer` | — | [`packages/client/ui-renderer/src/index.ts`](../packages/client/ui-renderer/src/index.ts) |
| `@tomato/client-ui-robot` | — | [`packages/client/ui-robot/src/index.ts`](../packages/client/ui-robot/src/index.ts) |
| `@tomato/client-ui-robot-crew` | — | [`packages/client/client-ui-robot-crew/src/index.ts`](../packages/client/client-ui-robot-crew/src/index.ts) |
| `@tomato/client-ui-robot-room` | — | [`packages/client/client-ui-robot-room/src/index.ts`](../packages/client/client-ui-robot-room/src/index.ts) |
| `@tomato/client-ui-schedule` | — | [`packages/client/ui-schedule/src/index.ts`](../packages/client/ui-schedule/src/index.ts) |
| `@tomato/client-ui-secret-mask` | — | [`packages/client/ui-secret-mask/src/index.ts`](../packages/client/ui-secret-mask/src/index.ts) |
| `@tomato/client-ui-session` | — | [`packages/client/ui-session/src/index.ts`](../packages/client/ui-session/src/index.ts) |
| `@tomato/client-ui-settings` | — | [`packages/client/ui-settings/src/index.ts`](../packages/client/ui-settings/src/index.ts) |
| `@tomato/client-ui-settings-agent-loop` | — | [`packages/client/ui-settings-agent-loop/src/index.ts`](../packages/client/ui-settings-agent-loop/src/index.ts) |
| `@tomato/client-ui-settings-developer` | — | [`packages/client/ui-settings-developer/src/index.ts`](../packages/client/ui-settings-developer/src/index.ts) |
| `@tomato/client-ui-settings-general` | — | [`packages/client/ui-settings-general/src/index.ts`](../packages/client/ui-settings-general/src/index.ts) |
| `@tomato/client-ui-settings-marketing` | — | [`packages/client/ui-settings-marketing/src/index.ts`](../packages/client/ui-settings-marketing/src/index.ts) |
| `@tomato/client-ui-settings-plugin-inventory` | — | [`packages/client/ui-settings-plugin-inventory/src/index.ts`](../packages/client/ui-settings-plugin-inventory/src/index.ts) |
| `@tomato/client-ui-settings-plugins` | — | [`packages/client/ui-settings-plugins/src/index.ts`](../packages/client/ui-settings-plugins/src/index.ts) |
| `@tomato/client-ui-settings-remote` | — | [`packages/client/ui-settings-remote/src/index.ts`](../packages/client/ui-settings-remote/src/index.ts) |
| `@tomato/client-ui-settings-session-log` | — | [`packages/client/ui-settings-session-log/src/index.ts`](../packages/client/ui-settings-session-log/src/index.ts) |
| `@tomato/client-ui-settings-shell` | — | [`packages/client/ui-settings-shell/src/index.ts`](../packages/client/ui-settings-shell/src/index.ts) |
| `@tomato/client-ui-settings-subagent` | — | [`packages/client/ui-settings-subagent/src/index.ts`](../packages/client/ui-settings-subagent/src/index.ts) |
| `@tomato/client-ui-settings-work-team` | — | [`packages/experimental/client-ui-settings-work-team/src/index.ts`](../packages/experimental/client-ui-settings-work-team/src/index.ts) |
| `@tomato/client-ui-shortcuts` | — | [`packages/client/ui-shortcuts/src/index.ts`](../packages/client/ui-shortcuts/src/index.ts) |
| `@tomato/client-ui-sidebar` | — | [`packages/client/ui-sidebar/src/index.ts`](../packages/client/ui-sidebar/src/index.ts) |
| `@tomato/client-ui-sidebar-browser` | — | [`packages/client/ui-sidebar-browser/src/index.ts`](../packages/client/ui-sidebar-browser/src/index.ts) |
| `@tomato/client-ui-sidebar-files` | — | [`packages/client/ui-sidebar-files/src/index.ts`](../packages/client/ui-sidebar-files/src/index.ts) |
| `@tomato/client-ui-sidebar-right` | — | [`packages/client/ui-sidebar-right/src/index.ts`](../packages/client/ui-sidebar-right/src/index.ts) |
| `@tomato/client-ui-sidebar-terminal` | — | [`packages/client/ui-sidebar-terminal/src/index.ts`](../packages/client/ui-sidebar-terminal/src/index.ts) |
| `@tomato/client-ui-skill` | — | [`packages/client/ui-skill/src/index.ts`](../packages/client/ui-skill/src/index.ts) |
| `@tomato/client-ui-skill-browser` | — | [`packages/client/ui-skill-browser/src/index.ts`](../packages/client/ui-skill-browser/src/index.ts) |
| `@tomato/client-ui-subagent` | — | [`packages/client/ui-subagent/src/index.ts`](../packages/client/ui-subagent/src/index.ts) |
| `@tomato/client-ui-superagent` | — | [`packages/experimental/client-ui-superagent/src/index.ts`](../packages/experimental/client-ui-superagent/src/index.ts) |
| `@tomato/client-ui-system-monitor` | — | [`packages/client/ui-system-monitor/src/index.ts`](../packages/client/ui-system-monitor/src/index.ts) |
| `@tomato/client-ui-tomato-market` | — | [`packages/client/ui-tomato-market/src/index.ts`](../packages/client/ui-tomato-market/src/index.ts) |
| `@tomato/client-ui-tool` | — | [`packages/client/ui-tool/src/index.ts`](../packages/client/ui-tool/src/index.ts) |
| `@tomato/client-ui-user-questions` | — | [`packages/client/ui-user-questions/src/index.ts`](../packages/client/ui-user-questions/src/index.ts) |
| `@tomato/client-ui-workflow-run` | — | [`packages/client/ui-workflow-run/src/index.ts`](../packages/client/ui-workflow-run/src/index.ts) |
| `@tomato/client-ui-workspace` | — | [`packages/client/ui-workspace/src/index.ts`](../packages/client/ui-workspace/src/index.ts) |
| `@tomato/command-compact` | `commands` · `compaction` | [`packages/compaction/command-compact/src/index.ts`](../packages/compaction/command-compact/src/index.ts) |
| `@tomato/command-feedback` | `commands` | [`packages/feedback/command-feedback/src/index.ts`](../packages/feedback/command-feedback/src/index.ts) |
| `@tomato/command-goal` | `commands` · `goals` | [`packages/goal/command-goal/src/index.ts`](../packages/goal/command-goal/src/index.ts) |
| `@tomato/commands` | — | [`packages/interaction/commands/src/index.ts`](../packages/interaction/commands/src/index.ts) |
| `@tomato/compaction-image-offload` | `agents` · `sessions` | [`packages/compaction/compaction-image-offload/src/index.ts`](../packages/compaction/compaction-image-offload/src/index.ts) |
| `@tomato/computer-use` | — | [`packages/computer-use/computer-use/src/index.ts`](../packages/computer-use/computer-use/src/index.ts) |
| `@tomato/config-editor` | `loader` · `profileContext` | [`packages/boot/config-editor/src/index.ts`](../packages/boot/config-editor/src/index.ts) |
| `@tomato/cordis-client-runner` | — | [`packages/extensions/cordis-client-runner/src/index.ts`](../packages/extensions/cordis-client-runner/src/index.ts) |
| `@tomato/creation-recommendations` | `tools` · `pluginManager` · `agents` · `subagents` · `profileContext` · `skills` · `actionCards` | [`packages/experimental/creation-recommendations/src/index.ts`](../packages/experimental/creation-recommendations/src/index.ts) |
| `@tomato/cua` | — | [`packages/experimental/cua/src/index.ts`](../packages/experimental/cua/src/index.ts) |
| `@tomato/deepseek-llm-api-extensions` | — | [`packages/llm/deepseek-llm-api-extensions/src/index.ts`](../packages/llm/deepseek-llm-api-extensions/src/index.ts) |
| `@tomato/deliverable-file-references` | `systemPrompt` | [`packages/deliverables/deliverable-file-references/src/index.ts`](../packages/deliverables/deliverable-file-references/src/index.ts) |
| `@tomato/experimental-auto-review` | `approval` · `llm` · `permissionPresets` · `sessions` · `tools` · `workingDirectory` | [`packages/experimental/auto-review/src/index.ts`](../packages/experimental/auto-review/src/index.ts) |
| `@tomato/experimental-client-ui-claude-code-mods` | — | [`packages/experimental/client-ui-claude-code-mods/src/index.ts`](../packages/experimental/client-ui-claude-code-mods/src/index.ts) |
| `@tomato/experimental-client-ui-stats` | — | [`packages/experimental/client-ui-stats/src/index.ts`](../packages/experimental/client-ui-stats/src/index.ts) |
| `@tomato/experimental-client-ui-voice-input` | — | [`packages/experimental/client-ui-voice-input/src/index.ts`](../packages/experimental/client-ui-voice-input/src/index.ts) |
| `@tomato/experimental-computer-use-cua-driver-native` | `computerUse` · `tools` · `systemPrompt` | [`packages/experimental/computer-use-cua-driver-native/src/index.ts`](../packages/experimental/computer-use-cua-driver-native/src/index.ts) |
| `@tomato/experimental-robot-app` | `skills` | [`packages/experimental/robot-app/src/index.ts`](../packages/experimental/robot-app/src/index.ts) |
| `@tomato/experimental-robot-crew-local` | `agentDefaultModel` · `agents` · `storageDomain` | [`packages/experimental/experimental-robot-crew-local/src/index.ts`](../packages/experimental/experimental-robot-crew-local/src/index.ts) |
| `@tomato/experimental-robot-crew-remote` | — | [`packages/experimental/experimental-robot-crew-remote/src/index.ts`](../packages/experimental/experimental-robot-crew-remote/src/index.ts) |
| `@tomato/experimental-robot-local` | `storageDomain` | [`packages/experimental/robot-local/src/index.ts`](../packages/experimental/robot-local/src/index.ts) |
| `@tomato/experimental-robot-remote` | — | [`packages/experimental/robot-remote/src/index.ts`](../packages/experimental/robot-remote/src/index.ts) |
| `@tomato/experimental-robot-room-remote` | — | [`packages/experimental/experimental-robot-room-remote/src/index.ts`](../packages/experimental/experimental-robot-room-remote/src/index.ts) |
| `@tomato/experimental-robot-templates-knowledge-work` | `robotTemplates` · `skills` | [`packages/experimental/robot-templates-knowledge-work/src/index.ts`](../packages/experimental/robot-templates-knowledge-work/src/index.ts) |
| `@tomato/experimental-robot-templates-marketing` | `robotTemplates` · `skills` | [`packages/experimental/robot-templates-marketing/src/index.ts`](../packages/experimental/robot-templates-marketing/src/index.ts) |
| `@tomato/experimental-robot-triggers` | `robots` | [`packages/experimental/robot-triggers/src/index.ts`](../packages/experimental/robot-triggers/src/index.ts) |
| `@tomato/experimental-session-inspector` | — | [`packages/experimental/session-inspector/src/index.ts`](../packages/experimental/session-inspector/src/index.ts) |
| `@tomato/experimental-tool-robot` | `agents` · `robots` · `tools` | [`packages/experimental/tool-robot/src/index.ts`](../packages/experimental/tool-robot/src/index.ts) |
| `@tomato/experimental-tool-robot-crew` | `agents` · `crews` · `robots` · `tools` | [`packages/experimental/experimental-tool-robot-crew/src/index.ts`](../packages/experimental/experimental-tool-robot-crew/src/index.ts) |
| `@tomato/experimental-tool-worktree` | `tools` · `worktrees` | [`packages/experimental/tool-worktree/src/index.ts`](../packages/experimental/tool-worktree/src/index.ts) |
| `@tomato/fs-ssh` | `ssh` · `sandboxPolicy` | [`packages/ssh/fs-ssh/src/index.ts`](../packages/ssh/fs-ssh/src/index.ts) |
| `@tomato/goal-round-driver` | `agents` · `goals` · `sessions` | [`packages/goal/goal-round-driver/src/index.ts`](../packages/goal/goal-round-driver/src/index.ts) |
| `@tomato/host-directory-picker-auto` | `webServer` · `connection` · `loader` | [`packages/host/directory-picker-auto/src/index.ts`](../packages/host/directory-picker-auto/src/index.ts) |
| `@tomato/host-directory-picker-native` | — | [`packages/host/directory-picker-native/src/index.ts`](../packages/host/directory-picker-native/src/index.ts) |
| `@tomato/host-plugin-inventory` | `loader` | [`packages/host/plugin-inventory/src/index.ts`](../packages/host/plugin-inventory/src/index.ts) |
| `@tomato/llm` | — | [`packages/llm/llm/src/index.ts`](../packages/llm/llm/src/index.ts) |
| `@tomato/lsp` | — | [`packages/lsp/lsp/src/index.ts`](../packages/lsp/lsp/src/index.ts) |
| `@tomato/mcp-resources` | `tools` | [`packages/mcp/mcp-resources/src/index.ts`](../packages/mcp/mcp-resources/src/index.ts) |
| `@tomato/message-quotes` | — | [`packages/session/message-quotes/src/index.ts`](../packages/session/message-quotes/src/index.ts) |
| `@tomato/otel` | — | [`packages/telemetry/otel/src/index.ts`](../packages/telemetry/otel/src/index.ts) |
| `@tomato/plugin-recommendations` | `pluginManager` · `agents` · `skills` · `actionCards` | [`packages/experimental/plugin-recommendations/src/index.ts`](../packages/experimental/plugin-recommendations/src/index.ts) |
| `@tomato/realtime-llm` | — | [`packages/experimental/realtime-llm/src/index.ts`](../packages/experimental/realtime-llm/src/index.ts) |
| `@tomato/sandbox-ssh` | `ssh` | [`packages/ssh/sandbox-ssh/src/index.ts`](../packages/ssh/sandbox-ssh/src/index.ts) |
| `@tomato/session` | — | [`packages/core/session/src/index.ts`](../packages/core/session/src/index.ts) |
| `@tomato/session-checkpoint-policy` | `llm` · `sessionPersistence` · `sessions` · `tools` | [`packages/session/session-checkpoint-policy/src/index.ts`](../packages/session/session-checkpoint-policy/src/index.ts) |
| `@tomato/session-projection` | — | [`packages/session/session-projection/src/index.ts`](../packages/session/session-projection/src/index.ts) |
| `@tomato/session-stats` | `sessionProjections` | [`packages/session/session-stats/src/index.ts`](../packages/session/session-stats/src/index.ts) |
| `@tomato/session-turn-outline` | `sessionProjections` | [`packages/session/session-turn-outline/src/index.ts`](../packages/session/session-turn-outline/src/index.ts) |
| `@tomato/settings` | `configEditor` · `profileContext` | [`packages/settings/settings/src/index.ts`](../packages/settings/settings/src/index.ts) |
| `@tomato/skill-badge` | `skills` | [`packages/experimental/skill-badge/src/index.ts`](../packages/experimental/skill-badge/src/index.ts) |
| `@tomato/storage` | — | [`packages/storage/storage/src/index.ts`](../packages/storage/storage/src/index.ts) |
| `@tomato/subprocess-local` | — | [`packages/subprocess/subprocess-local/src/index.ts`](../packages/subprocess/subprocess-local/src/index.ts) |
| `@tomato/subprocess-ssh` | `ssh` | [`packages/ssh/subprocess-ssh/src/index.ts`](../packages/ssh/subprocess-ssh/src/index.ts) |
| `@tomato/terminal` | — | [`packages/terminal/terminal/src/index.ts`](../packages/terminal/terminal/src/index.ts) |
| `@tomato/tool-call-timeout-policy` | `tools` | [`packages/guard/timeout-policy/src/index.ts`](../packages/guard/timeout-policy/src/index.ts) |
| `@tomato/tool-cordis` | `tools` · `cordisInspect` | [`packages/extensions/tool-cordis/src/index.ts`](../packages/extensions/tool-cordis/src/index.ts) |
| `@tomato/tool-executor-native` | `tools` | [`packages/core/tool-executor-native/src/index.ts`](../packages/core/tool-executor-native/src/index.ts) |
| `@tomato/tool-schedule` | `tools` · `systemPrompt` | [`packages/schedule/tool-schedule/src/index.ts`](../packages/schedule/tool-schedule/src/index.ts) |
| `@tomato/tool-working-directory` | `tools` · `workingDirectory` | [`packages/session/tool-working-directory/src/index.ts`](../packages/session/tool-working-directory/src/index.ts) |
| `@tomato/tools` | `systemPrompt` | [`packages/core/tools/src/index.ts`](../packages/core/tools/src/index.ts) |
| `@tomato/user-questions` | — | [`packages/interaction/user-questions/src/index.ts`](../packages/interaction/user-questions/src/index.ts) |
| `@tomato/webhook` | `agents` · `agentDefaultModel` · `agentPresets` · `permissionPresets` · `sessionTitle` · `workspaceRegistry` | [`packages/experimental/webhook/src/index.ts`](../packages/experimental/webhook/src/index.ts) |
| `@tomato/workspace` | `storageDomain` · `sessionPersistence` | [`packages/workspace/workspace/src/index.ts`](../packages/workspace/workspace/src/index.ts) |
<!-- END GENERATED config-catalog:no-config -->

## Seam 包（不可直接加载）

抽象服务类——部署时应改为加载具体的实现包（参见[能力 seam](../.agents/notes/implemented/architecture/2026-06-13-capability-seams.zh.md)）。

<!-- BEGIN GENERATED config-catalog:seam -->
| `package` | `class` | `inject` | `source` |
| --- | --- | --- | --- |
| `@tomato/account-service` | `Account` | — | [`packages/credentials/account-service/src/index.ts`](../packages/credentials/account-service/src/index.ts) |
| `@tomato/attachment` | `AttachmentStore` | — | [`packages/attachment/attachment/src/index.ts`](../packages/attachment/attachment/src/index.ts) |
| `@tomato/compaction` | `CompactionEngine` | — | [`packages/compaction/compaction/src/index.ts`](../packages/compaction/compaction/src/index.ts) |
| `@tomato/credentials` | `CredentialProvider` | — | [`packages/credentials/credentials/src/index.ts`](../packages/credentials/credentials/src/index.ts) |
| `@tomato/experimental-embeddings` | `Embeddings` | — | [`packages/experimental/embeddings/src/index.ts`](../packages/experimental/embeddings/src/index.ts) |
| `@tomato/experimental-robot` | `Robots` | — | [`packages/experimental/robot/src/index.ts`](../packages/experimental/robot/src/index.ts) |
| `@tomato/file-reference` | `FileReferenceService` | — | [`packages/context/file-reference/src/index.ts`](../packages/context/file-reference/src/index.ts) |
| `@tomato/fs` | `FileSystem` | — | [`packages/fs/fs/src/index.ts`](../packages/fs/fs/src/index.ts) |
| `@tomato/host-directory-picker` | `DirectoryPicker` | — | [`packages/host/directory-picker/src/index.ts`](../packages/host/directory-picker/src/index.ts) |
| `@tomato/jobs` | `JobRegistry` | — | [`packages/jobs/jobs/src/index.ts`](../packages/jobs/jobs/src/index.ts) |
| `@tomato/ptc-runtime` | `PtcRuntime` | — | [`packages/ptc-runtime/ptc-runtime/src/index.ts`](../packages/ptc-runtime/ptc-runtime/src/index.ts) |
| `@tomato/sandbox` | `SandboxProvider` | — | [`packages/sandbox/sandbox/src/index.ts`](../packages/sandbox/sandbox/src/index.ts) |
| `@tomato/session-persistence` | `SessionPersistence` | — | [`packages/session/session-persistence/src/index.ts`](../packages/session/session-persistence/src/index.ts) |
| `@tomato/session-query` | `SessionQueryEngine` | — | [`packages/session-query/session-query/src/index.ts`](../packages/session-query/session-query/src/index.ts) |
| `@tomato/shell` | `ShellExecutor` | — | [`packages/shell/shell/src/index.ts`](../packages/shell/shell/src/index.ts) |
| `@tomato/spill` | `SpillStore` | — | [`packages/spill/spill/src/index.ts`](../packages/spill/spill/src/index.ts) |
| `@tomato/subprocess` | `SubprocessRuntime` | — | [`packages/subprocess/subprocess/src/index.ts`](../packages/subprocess/subprocess/src/index.ts) |
| `@tomato/workflow` | `WorkflowEngine` | — | [`packages/workflow/workflow/src/index.ts`](../packages/workflow/workflow/src/index.ts) |
<!-- END GENERATED config-catalog:seam -->

## 库包（无插件入口）

由其他包作为库导入；`cordis.yml` 无法加载它们。

<!-- BEGIN GENERATED config-catalog:library -->
| `package` | `inject` | `source` |
| --- | --- | --- |
| `@tomato/agent-loop-testkit` | — | [`packages/test-support/agent-loop-testkit/src/index.ts`](../packages/test-support/agent-loop-testkit/src/index.ts) |
| `@tomato/anonymous-user-id` | — | [`packages/identity/anonymous-user-id/src/index.ts`](../packages/identity/anonymous-user-id/src/index.ts) |
| `@tomato/app-boot` | — | [`packages/boot/app-boot/src/index.ts`](../packages/boot/app-boot/src/index.ts) |
| `@tomato/atomic-write` | — | [`packages/util/atomic-write/src/index.ts`](../packages/util/atomic-write/src/index.ts) |
| `@tomato/base` | — | [`packages/bundle/base/src/index.ts`](../packages/bundle/base/src/index.ts) |
| `@tomato/branded` | — | [`packages/util/branded/src/index.ts`](../packages/util/branded/src/index.ts) |
| `@tomato/chunked-list` | — | [`packages/util/chunked-list/src/index.ts`](../packages/util/chunked-list/src/index.ts) |
| `@tomato/client-store` | — | [`packages/client/store/src/index.ts`](../packages/client/store/src/index.ts) |
| `@tomato/client-test-runtime` | — | [`packages/test-support/client-runtime/src/index.ts`](../packages/test-support/client-runtime/src/index.ts) |
| `@tomato/client-ui-dockkit` | — | [`packages/client/ui-dockkit/src/index.ts`](../packages/client/ui-dockkit/src/index.ts) |
| `@tomato/client-ui-primitives` | — | [`packages/client/ui-primitives/src/index.ts`](../packages/client/ui-primitives/src/index.ts) |
| `@tomato/client-ui-slots` | — | [`packages/client/ui-slots/src/index.ts`](../packages/client/ui-slots/src/index.ts) |
| `@tomato/client-web` | — | [`packages/client/web/src/index.ts`](../packages/client/web/src/index.ts) |
| `@tomato/cmdline` | — | [`packages/boot/cmdline/src/index.ts`](../packages/boot/cmdline/src/index.ts) |
| `@tomato/cua-bundle` | — | [`packages/experimental/cua-bundle/src/index.ts`](../packages/experimental/cua-bundle/src/index.ts) |
| `@tomato/deque` | — | [`packages/util/deque/src/index.ts`](../packages/util/deque/src/index.ts) |
| `@tomato/error` | — | [`packages/util/error/src/index.ts`](../packages/util/error/src/index.ts) |
| `@tomato/experimental-badge-skill-bundle` | — | [`packages/experimental/badge-skill-bundle/src/index.ts`](../packages/experimental/badge-skill-bundle/src/index.ts) |
| `@tomato/experimental-browser-use-playwright-bundle` | — | [`packages/experimental/browser-use-playwright-bundle/src/index.ts`](../packages/experimental/browser-use-playwright-bundle/src/index.ts) |
| `@tomato/experimental-browser-use-runtime` | — | [`packages/experimental/browser-use-runtime/src/index.ts`](../packages/experimental/browser-use-runtime/src/index.ts) |
| `@tomato/experimental-cot-translation-bundle` | — | [`packages/experimental/cot-translation-bundle/src/index.ts`](../packages/experimental/cot-translation-bundle/src/index.ts) |
| `@tomato/experimental-forge-bundle` | — | [`packages/experimental/forge-bundle/src/index.ts`](../packages/experimental/forge-bundle/src/index.ts) |
| `@tomato/experimental-inspector-profile` | — | [`packages/experimental/inspector-profile/src/index.ts`](../packages/experimental/inspector-profile/src/index.ts) |
| `@tomato/experimental-liveshare` | — | [`packages/experimental/liveshare/src/index.ts`](../packages/experimental/liveshare/src/index.ts) |
| `@tomato/experimental-liveshare-protocol` | — | [`packages/experimental/liveshare-protocol/src/index.ts`](../packages/experimental/liveshare-protocol/src/index.ts) |
| `@tomato/experimental-muse-bundle` | — | [`packages/experimental/muse-bundle/src/index.ts`](../packages/experimental/muse-bundle/src/index.ts) |
| `@tomato/experimental-phone-use-bundle` | — | [`packages/experimental/phone-use-bundle/src/index.ts`](../packages/experimental/phone-use-bundle/src/index.ts) |
| `@tomato/experimental-plugin-market-bundle` | — | [`packages/experimental/plugin-market-bundle/src/index.ts`](../packages/experimental/plugin-market-bundle/src/index.ts) |
| `@tomato/experimental-ralph-bundle` | — | [`packages/experimental/ralph-bundle/src/index.ts`](../packages/experimental/ralph-bundle/src/index.ts) |
| `@tomato/experimental-robot-crew` | — | [`packages/experimental/experimental-robot-crew/src/index.ts`](../packages/experimental/experimental-robot-crew/src/index.ts) |
| `@tomato/experimental-robot-room` | — | [`packages/experimental/experimental-robot-room/src/index.ts`](../packages/experimental/experimental-robot-room/src/index.ts) |
| `@tomato/experimental-session-search` | — | [`packages/experimental/session-search/src/index.ts`](../packages/experimental/session-search/src/index.ts) |
| `@tomato/experimental-session-titles-bundle` | — | [`packages/experimental/session-titles-bundle/src/index.ts`](../packages/experimental/session-titles-bundle/src/index.ts) |
| `@tomato/experimental-terminal-bundle` | — | [`packages/experimental/terminal-bundle/src/index.ts`](../packages/experimental/terminal-bundle/src/index.ts) |
| `@tomato/experimental-voice-input-bundle` | — | [`packages/experimental/voice-input-bundle/src/index.ts`](../packages/experimental/voice-input-bundle/src/index.ts) |
| `@tomato/experimental-webworker-packer` | — | [`packages/experimental/webworker-packer/src/index.ts`](../packages/experimental/webworker-packer/src/index.ts) |
| `@tomato/experimental-webworker-runtime` | — | [`packages/experimental/webworker-runtime/src/index.ts`](../packages/experimental/webworker-runtime/src/index.ts) |
| `@tomato/fs-patch` | — | [`packages/fs/fs-patch/src/index.ts`](../packages/fs/fs-patch/src/index.ts) |
| `@tomato/home-paths` | — | [`packages/util/home-paths/src/index.ts`](../packages/util/home-paths/src/index.ts) |
| `@tomato/hook-protocol` | — | [`packages/experimental/hook-protocol/src/index.ts`](../packages/experimental/hook-protocol/src/index.ts) |
| `@tomato/http-proxy` | — | [`packages/util/http-proxy/src/index.ts`](../packages/util/http-proxy/src/index.ts) |
| `@tomato/launch-environment` | — | [`packages/util/launch-environment/src/index.ts`](../packages/util/launch-environment/src/index.ts) |
| `@tomato/lazy-require` | — | [`packages/util/lazy-require/src/index.ts`](../packages/util/lazy-require/src/index.ts) |
| `@tomato/llm-deepseek` | — | [`packages/llm/llm-deepseek/src/index.ts`](../packages/llm/llm-deepseek/src/index.ts) |
| `@tomato/llm-mock-server` | — | [`packages/test-support/llm-mock-server/src/index.ts`](../packages/test-support/llm-mock-server/src/index.ts) |
| `@tomato/loader-smoke` | — | [`packages/test-support/loader-smoke/src/index.ts`](../packages/test-support/loader-smoke/src/index.ts) |
| `@tomato/marketing-app` | — | [`packages/bundle/marketing-app/src/index.ts`](../packages/bundle/marketing-app/src/index.ts) |
| `@tomato/native-command` | — | [`packages/util/native-command/src/index.ts`](../packages/util/native-command/src/index.ts) |
| `@tomato/official-bundles` | — | [`packages/util/official-bundles/src/index.ts`](../packages/util/official-bundles/src/index.ts) |
| `@tomato/output-retention` | — | [`packages/util/output-retention/src/index.ts`](../packages/util/output-retention/src/index.ts) |
| `@tomato/package-manifest` | — | [`packages/util/package-manifest/src/index.ts`](../packages/util/package-manifest/src/index.ts) |
| `@tomato/personalized-recommendations` | — | [`packages/experimental/personalized-recommendations/src/index.ts`](../packages/experimental/personalized-recommendations/src/index.ts) |
| `@tomato/plugin-detail` | — | [`packages/util/plugin-detail/src/index.ts`](../packages/util/plugin-detail/src/index.ts) |
| `@tomato/plugin-market-index` | — | [`packages/util/plugin-market-index/src/index.ts`](../packages/util/plugin-market-index/src/index.ts) |
| `@tomato/remote-mock` | — | [`packages/test-support/remote-mock/src/index.ts`](../packages/test-support/remote-mock/src/index.ts) |
| `@tomato/robot-crew-bundle` | — | [`packages/experimental/robot-crew-bundle/src/index.ts`](../packages/experimental/robot-crew-bundle/src/index.ts) |
| `@tomato/sandbox-windows-acl` | — | [`packages/sandbox/sandbox-windows-acl/src/index.ts`](../packages/sandbox/sandbox-windows-acl/src/index.ts) |
| `@tomato/scope` | — | [`packages/core/scope/src/index.ts`](../packages/core/scope/src/index.ts) |
| `@tomato/sdk-client` | — | [`packages/sdk/client/src/index.ts`](../packages/sdk/client/src/index.ts) |
| `@tomato/sdk-minimal` | — | [`packages/bundle/sdk-minimal/src/index.ts`](../packages/bundle/sdk-minimal/src/index.ts) |
| `@tomato/sdk-protocol` | — | [`packages/sdk/protocol/src/index.ts`](../packages/sdk/protocol/src/index.ts) |
| `@tomato/session-format` | — | [`packages/session/session-format/src/index.ts`](../packages/session/session-format/src/index.ts) |
| `@tomato/session-format-catalog` | — | [`packages/session/session-format-catalog/src/index.ts`](../packages/session/session-format-catalog/src/index.ts) |
| `@tomato/session-format-v0-to-v1` | — | [`packages/session/session-format-v0-to-v1/src/index.ts`](../packages/session/session-format-v0-to-v1/src/index.ts) |
| `@tomato/session-format-v1-to-v2` | — | [`packages/session/session-format-v1-to-v2/src/index.ts`](../packages/session/session-format-v1-to-v2/src/index.ts) |
| `@tomato/session-format-v2-to-v3` | — | [`packages/session/session-format-v2-to-v3/src/index.ts`](../packages/session/session-format-v2-to-v3/src/index.ts) |
| `@tomato/session-format-v3-to-v4` | — | [`packages/session/session-format-v3-to-v4/src/index.ts`](../packages/session/session-format-v3-to-v4/src/index.ts) |
| `@tomato/session-snapshot` | — | [`packages/test-support/session-snapshot/src/index.ts`](../packages/test-support/session-snapshot/src/index.ts) |
| `@tomato/session-telemetry` | — | [`packages/session/session-telemetry/src/index.ts`](../packages/session/session-telemetry/src/index.ts) |
| `@tomato/session-title-llm` | — | [`packages/session/session-title-llm/src/index.ts`](../packages/session/session-title-llm/src/index.ts) |
| `@tomato/ssh-helper-runtime` | — | [`packages/ssh/ssh-helper-runtime/src/index.ts`](../packages/ssh/ssh-helper-runtime/src/index.ts) |
| `@tomato/superagent` | — | [`packages/experimental/superagent/src/index.ts`](../packages/experimental/superagent/src/index.ts) |
| `@tomato/superagent-local` | — | [`packages/experimental/superagent-local/src/index.ts`](../packages/experimental/superagent-local/src/index.ts) |
| `@tomato/timeout` | — | [`packages/util/timeout/src/index.ts`](../packages/util/timeout/src/index.ts) |
| `@tomato/tool-testkit` | — | [`packages/test-support/tool-testkit/src/index.ts`](../packages/test-support/tool-testkit/src/index.ts) |
| `@tomato/typert-generator` | — | [`packages/typert/generator/src/index.ts`](../packages/typert/generator/src/index.ts) |
| `@tomato/typert-protocol` | — | [`packages/typert/protocol/src/index.ts`](../packages/typert/protocol/src/index.ts) |
| `@tomato/typert-registry` | — | [`packages/typert/registry/src/index.ts`](../packages/typert/registry/src/index.ts) |
| `@tomato/util-code-language` | — | [`packages/util/code-language/src/index.ts`](../packages/util/code-language/src/index.ts) |
| `@tomato/util-crypto` | — | [`packages/util/crypto/src/index.ts`](../packages/util/crypto/src/index.ts) |
| `@tomato/util-file-drag` | — | [`packages/util/file-drag/src/index.ts`](../packages/util/file-drag/src/index.ts) |
| `@tomato/util-ripgrep` | — | [`packages/util/ripgrep/src/index.ts`](../packages/util/ripgrep/src/index.ts) |
| `@tomato/util-time` | — | [`packages/util/time/src/index.ts`](../packages/util/time/src/index.ts) |
| `@tomato/util-values` | — | [`packages/util/values/src/index.ts`](../packages/util/values/src/index.ts) |
| `@tomato/util-workspace-path` | — | [`packages/util/workspace-path/src/index.ts`](../packages/util/workspace-path/src/index.ts) |
| `@tomato/win32-process` | — | [`packages/subprocess/win32-process/src/index.ts`](../packages/subprocess/win32-process/src/index.ts) |
| `@tomato/work-team-bundle` | — | [`packages/experimental/work-team-bundle/src/index.ts`](../packages/experimental/work-team-bundle/src/index.ts) |
<!-- END GENERATED config-catalog:library -->
