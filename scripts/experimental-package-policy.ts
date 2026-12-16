/** Experimental package identities, publication policy, and npm names. */

/**
 * Experimental packages whose npm names omit the experimental prefix, by directory. Every new experimental package
 * belongs here so that promotion keeps its name; isolation checks and plugin-record ownership recognize an unprefixed
 * experimental name only through this map.
 */
export const EXPERIMENTAL_PACKAGE_NAME_EXCEPTIONS: Readonly<Record<string, string>> = {
  'packages/experimental/cua': '@tomato/cua',
  'packages/experimental/cua-bundle': '@tomato/cua-bundle',
  'packages/experimental/cua-windows': '@tomato/cua-windows',
  'packages/experimental/evolve-detector': '@tomato/evolve-detector',
  'packages/experimental/evolve-curator': '@tomato/evolve-curator',
  'packages/experimental/client-ui-evolve-issues': '@tomato/client-ui-evolve-issues',
  'packages/experimental/tool-session-query': '@tomato/tool-session-query',
  'packages/experimental/session-title-all-prompts-llm': '@tomato/session-title-all-prompts-llm',
  'packages/experimental/tool-terminal': '@tomato/tool-terminal',
  'packages/experimental/terminal-panel': '@tomato/terminal-panel',
  'packages/experimental/tool-ralph': '@tomato/tool-ralph',
  'packages/experimental/skill-badge': '@tomato/skill-badge',
  'packages/experimental/hook-protocol': '@tomato/hook-protocol',
  'packages/experimental/hooks-claude-code': '@tomato/hooks-claude-code',
  'packages/experimental/hooks-codex': '@tomato/hooks-codex',
  'packages/experimental/webhook': '@tomato/webhook',
  'packages/experimental/webhook-github': '@tomato/webhook-github',
  'packages/experimental/wechat-ilink': '@tomato/wechat-ilink',
  'packages/experimental/action-cards': '@tomato/action-cards',
  'packages/experimental/client-ui-action-cards': '@tomato/client-ui-action-cards',
  'packages/experimental/creation-recommendations': '@tomato/creation-recommendations',
  'packages/experimental/client-ui-creation-recommendations': '@tomato/client-ui-creation-recommendations',
  'packages/experimental/plugin-recommendations': '@tomato/plugin-recommendations',
  'packages/experimental/client-ui-plugin-recommendations': '@tomato/client-ui-plugin-recommendations',
  'packages/experimental/client-ui-superagent': '@tomato/client-ui-superagent',
  'packages/experimental/personalized-recommendations': '@tomato/personalized-recommendations',
  'packages/experimental/superagent': '@tomato/superagent',
  'packages/experimental/superagent-local': '@tomato/superagent-local',
  'packages/experimental/superagent-runtime': '@tomato/superagent-runtime',
  'packages/experimental/memory-dream': '@tomato/memory-dream',
  'packages/experimental/robot-agent': '@tomato/robot-agent',
  'packages/experimental/robot-crew-bundle': '@tomato/robot-crew-bundle',
  'packages/experimental/tool-work-team': '@tomato/tool-work-team',
  'packages/experimental/client-ui-settings-work-team': '@tomato/client-ui-settings-work-team',
  'packages/experimental/work-team-bundle': '@tomato/work-team-bundle',
  'packages/experimental/realtime-llm': '@tomato/realtime-llm',
  'packages/experimental/realtime-llm-gemini': '@tomato/realtime-llm-gemini',
  'packages/experimental/realtime-llm-openai': '@tomato/realtime-llm-openai',
  'packages/experimental/cua-live': '@tomato/cua-live',
} satisfies Record<`packages/experimental/${string}`, `@tomato/${string}`>

/** Legacy npm namespace, allowed only in `LEGACY_PREFIXED_EXPERIMENTAL_PACKAGE_DIRECTORIES`. */
export const EXPERIMENTAL_PACKAGE_NAME_PREFIX = '@tomato/experimental-'

/**
 * Existing experimental packages that keep the legacy prefix until a rename.
 * Every entry predates the naming policy; a new package must not join it.
 */
export const LEGACY_PREFIXED_EXPERIMENTAL_PACKAGE_DIRECTORIES: readonly string[] = [
  'packages/experimental/api-speech-to-text',
  'packages/experimental/auto-review',
  'packages/experimental/badge-skill-bundle',
  'packages/experimental/browser-use-chrome-devtools-mcp',
  'packages/experimental/browser-use-playwright-bundle',
  'packages/experimental/browser-use-playwright-mcp',
  'packages/experimental/browser-use-runtime',
  'packages/experimental/browser-use-stagehand-native',
  'packages/experimental/claude-code-mods',
  'packages/experimental/client-ui-claude-code-mods',
  'packages/experimental/client-ui-cot-translation',
  'packages/experimental/client-ui-forge',
  'packages/experimental/client-ui-stats',
  'packages/experimental/client-ui-voice-input',
  'packages/experimental/computer-use-cua-driver-mcp',
  'packages/experimental/computer-use-cua-driver-native',
  'packages/experimental/cot-translation-bundle',
  'packages/experimental/cua-macos',
  'packages/experimental/embeddings',
  'packages/experimental/embeddings-http',
  'packages/experimental/experimental-robot-crew',
  'packages/experimental/experimental-robot-crew-local',
  'packages/experimental/experimental-robot-crew-remote',
  'packages/experimental/experimental-robot-room',
  'packages/experimental/experimental-robot-room-local',
  'packages/experimental/experimental-robot-room-remote',
  'packages/experimental/experimental-tool-robot-crew',
  'packages/experimental/focus',
  'packages/experimental/forge',
  'packages/experimental/forge-bundle',
  'packages/experimental/forge-github',
  'packages/experimental/forge-session',
  'packages/experimental/inspector',
  'packages/experimental/inspector-profile',
  'packages/experimental/liveshare',
  'packages/experimental/liveshare-protocol',
  'packages/experimental/memory',
  'packages/experimental/muse-bundle',
  'packages/experimental/muse-insights',
  'packages/experimental/phone-use',
  'packages/experimental/phone-use-bundle',
  'packages/experimental/phone-use-macos',
  'packages/experimental/plugin-market-bundle',
  'packages/experimental/ptc-runtime-python',
  'packages/experimental/ralph-bundle',
  'packages/experimental/robot',
  'packages/experimental/robot-app',
  'packages/experimental/robot-local',
  'packages/experimental/robot-remote',
  'packages/experimental/robot-runtime',
  'packages/experimental/robot-templates-knowledge-work',
  'packages/experimental/robot-templates-marketing',
  'packages/experimental/robot-triggers',
  'packages/experimental/session-inspector',
  'packages/experimental/session-search',
  'packages/experimental/session-titles-bundle',
  'packages/experimental/speech-to-text',
  'packages/experimental/speech-to-text-sensevoice',
  'packages/experimental/subagent-oar',
  'packages/experimental/terminal-bundle',
  'packages/experimental/tool-memory',
  'packages/experimental/tool-robot',
  'packages/experimental/tool-subagent-oar',
  'packages/experimental/tool-worktree',
  'packages/experimental/translator',
  'packages/experimental/voice-input-bundle',
  'packages/experimental/webworker-packer',
  'packages/experimental/webworker-runtime',
  'packages/experimental/worktree',
]
const unprefixedNames = new Set(Object.values(EXPERIMENTAL_PACKAGE_NAME_EXCEPTIONS))

/**
 * Identify an experimental npm package independently of its installed directory.
 * @param name - complete npm package name, without a version or subpath.
 * @returns Whether the name uses the legacy prefix or appears in `EXPERIMENTAL_PACKAGE_NAME_EXCEPTIONS`.
 */
export function isExperimentalPackageName(name: string): boolean {
  return name.startsWith(EXPERIMENTAL_PACKAGE_NAME_PREFIX) || unprefixedNames.has(name)
}

/**
 * Find experimental identities in module ids, paths, subpaths, or npm alias specifications.
 * @param reference - package reference or bundler/runtime module identifier.
 * @returns Whether a delimited package name identifies an experimental capability.
 */
export function hasExperimentalPackageReference(reference: string): boolean {
  const normalized = reference.replaceAll('\\', '/')
  return [...normalized.matchAll(/(?:^|[/:\u0000])(@tomato\/[^/@?#:\s]+)(?=$|[/@?#:])/g)]
    .some(([, name]) => name !== undefined && isExperimentalPackageName(name))
}

/**
 * Derive the package-owned plugin record namespace without changing persisted names.
 * @param name - complete experimental npm package name.
 * @returns Capability suffix, or undefined for a non-experimental name.
 */
export function experimentalPackageRecordNamespace(name: string): string | undefined {
  if (!isExperimentalPackageName(name)) return undefined
  return name.slice(name.startsWith(EXPERIMENTAL_PACKAGE_NAME_PREFIX) ? EXPERIMENTAL_PACKAGE_NAME_PREFIX.length : '@tomato/'.length)
}

/** Experimental packages excluded from public releases and npm baselines. */
export const PRIVATE_EXPERIMENTAL_PACKAGE_DIRECTORIES: readonly string[] = []

/**
 * Whether an experimental package publishes under the default-public policy.
 * @param directory - repository-relative package directory.
 * @param privateDirectories - experimental directories excluded from publication.
 * @returns Whether the package publishes with the tomato family.
 */
export function isPublicExperimentalPackageDirectory(
  directory: string,
  privateDirectories: readonly string[] = PRIVATE_EXPERIMENTAL_PACKAGE_DIRECTORIES,
): boolean {
  return /^packages\/experimental\/[^/]+$/.test(directory)
    && !privateDirectories.includes(directory)
}
