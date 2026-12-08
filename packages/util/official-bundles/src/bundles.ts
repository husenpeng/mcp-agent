/** The bundle package names the tomato installation selects, offers, installs on demand, or retires. */

/** Installation-owned defaults used when a shipped profile is first opened. */
export interface ProfileTemplate {
  /** Ordered bundle layer list. */
  bundles: readonly string[]
}

/** The shipped profile templates auto-initialized on first use, by name. */
export const PROFILE_TEMPLATES: Record<string, ProfileTemplate> = {
  acp: {
    bundles: ['@tomato/base', '@tomato/acp-app'],
  },
  web: {
    // The Web composition mounts the plugin markets itself; no bundle layer selects them.
    bundles: ['@tomato/base', '@tomato/web-app', '@tomato/experimental-browser-use-playwright-bundle'],
  },
  headless: {
    bundles: ['@tomato/base', '@tomato/headless'],
  },
  sdk: {
    bundles: ['@tomato/base', '@tomato/sdk-app'],
  },
  'sdk-minimal': {
    bundles: ['@tomato/sdk-minimal'],
  },
}

/**
 * Installation-owned bundle tuples that an earlier release wrote into a shipped profile; app-boot replaces an exact
 * match with the {@link PROFILE_TEMPLATES} entry of the same name and leaves every other list untouched.
 */
export const INSTALLATION_OWNED_PROFILE_TUPLES: Readonly<Record<string, readonly string[]>> = {
  headless: ['@tomato/base', '@tomato/web-app', '@tomato/headless'],
}

/** Bundles an earlier release shipped and the installation no longer carries; app-boot removes them from profiles. */
export const RETIRED_BUNDLES: ReadonlySet<string> = new Set([
  // The Web composition mounts Schedule itself
  // ([upgrade guide](../../../../docs/upgrade-guide/v0.2.0-rc.2/schedule-bundle-retired/guide.md)).
  '@tomato/experimental-schedule-bundle',
  // Replaced by the upstream agent-team capability; the fork profile that mounted
  // this bundle is migrated to the shipped compositions instead.
  '@tomato/experimental-agent-team-profile',
  // The Web composition mounts the plugin markets itself; the selectable bundle
  // layer, and its pre-0.2.2 name, only double-mounted the host half.
  '@tomato/plugin-tomato-market',
  'tomato-market',
  // Renamed from `@tomato/experimental-robot-crew-bundle`
  // ([upgrade guide](../../../../docs/upgrade-guide/v0.2.2-rc.6/robot-crew-bundle-rename/guide.md)).
  '@tomato/experimental-robot-crew-bundle',
])

/** The bundle list a `tomato plugin` init uses for a name with no shipped template. */
export const DEFAULT_PROFILE_BUNDLES: readonly string[] = ['@tomato/base']

/**
 * The bundles the tomato installation ships for a person to switch on: each a
 * runtime dependency of the installation that declares `tomato.bundle.patch`,
 * an `icon`, and `./locale/*.json` display metadata, offered switched off by the
 * plugin manager except persistent terminals, which have no page switch
 * ([rationale](../../../../.agents/notes/implemented/process/2026-09-15-shipped-optional-bundles.md),
 * [admission](../../../../.agents/notes/implemented/architecture/2026-09-21-experimental-capabilities-as-optional-bundles.md)).
 * A shipped template selects one only when {@link DEFAULT_ENABLED_OPTIONAL_BUNDLES} names it.
 */
export const OPTIONAL_BUNDLES: readonly string[] = [
  '@tomato/experimental-robot-app',
  '@tomato/personalized-recommendations',
  '@tomato/cua-bundle',
  '@tomato/experimental-session-search',
  '@tomato/experimental-muse-bundle',
  '@tomato/experimental-ralph-bundle',
  '@tomato/experimental-terminal-bundle',
  '@tomato/experimental-badge-skill-bundle',
  '@tomato/experimental-session-titles-bundle',
  '@tomato/experimental-forge-bundle',
  '@tomato/experimental-voice-input-bundle',
  '@tomato/experimental-cot-translation-bundle',
  '@tomato/experimental-auto-review',
  '@tomato/experimental-inspector-profile',
  '@tomato/experimental-plugin-market-bundle',
  '@tomato/experimental-tool-worktree',
  '@tomato/experimental-browser-use-playwright-bundle',
  '@tomato/robot-crew-bundle',
  '@tomato/e2e-eval-bundle',
  // Listed only once one of its rows runs: its client half surfaces a share action that a profile without the
  // bundle's own rows cannot use.
  '@tomato/experimental-liveshare',
]

/**
 * Shipped optional bundles a shipped template selects, so a new profile starts
 * with the capability on while the person can still switch it off; each must also
 * appear in {@link OPTIONAL_BUNDLES} and name a template layer. They are the only
 * experimental packages the default product may compose
 * ([rationale](../../../../.agents/notes/implemented/architecture/2026-11-03-default-playwright-bundle.md)).
 */
export const DEFAULT_ENABLED_OPTIONAL_BUNDLES: readonly string[] = [
  '@tomato/experimental-browser-use-playwright-bundle',
]

/** Public TOMATO release members available through the ordinary on-demand bundle installer. */
export const ON_DEMAND_BUNDLES: readonly string[] = [
  '@tomato/subagent-claude-code',
  '@tomato/subagent-codex',
]
