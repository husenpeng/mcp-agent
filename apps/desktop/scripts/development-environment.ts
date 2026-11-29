/** Environment projection for the unpackaged Desktop launcher. */

/**
 * Packaging and release settings that must not reach the development shell.
 * A sourced packaging preset can supply login origins, but its app identity,
 * update policy, and signing inputs belong to packaged builds.
 */
const RELEASE_SETTING = new RegExp('^(?:TOMATO_DESKTOP_(?:APP_ID|AUTO_UPDATE_ENV|AUTH_SERVICE_URL|'
  + 'TOMATO_WEB_URL|MANDATORY_UPDATE_.*|WINDOWS_.*|MACOS_.*|UNSIGNED|UPDATE_CHANNEL)|APPLE_.*|'
  + '(?:WIN_)?CSC_.*|DOWNLOAD_(?:TEST|PROD)_.*)$', 'iu')

/**
 * Remove packaged-build settings from the launcher environment.
 * @param environment - Environment inherited by the development launcher.
 * @returns The environment without packaging and release inputs.
 */
export function withoutReleaseSettings(environment: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(environment).filter(([name]) => !RELEASE_SETTING.test(name)))
}

/**
 * Setting that makes Electron run as Node.js and reject its own command-line options; it never reaches the development shell.
 */
const NODE_MODE_SETTING = /^ELECTRON_RUN_AS_NODE$/iu

/** Marks a shell that a Harness session manages; the session exports it for its own tools. */
const HARNESS_SESSION_MARKER = /^TOMATO_SESSION_ID$/iu

/**
 * Session variables a Harness-managed shell exports for its own tools. They describe that session, not the
 * development shell: `TOMATO_HOME` alone would point the development shell at the real Harness home.
 */
const HARNESS_SESSION_SETTING = /^TOMATO_(?:HOME|INSTALL_DIR|NODE_EXECUTABLE|PROFILE|PROFILE_DIR|SESSION_ID|SHELL|WEB_URL)$/iu

/** A launcher environment with the launching shell's own variables removed. */
export interface LauncherEnvironmentProjection {
  /** Environment the development shell receives. */
  readonly environment: NodeJS.ProcessEnv
  /** Names removed from the inherited environment, sorted; their values are never reported. */
  readonly dropped: readonly string[]
}

/**
 * Remove the launching shell's own variables from the launcher environment.
 *
 * `ELECTRON_RUN_AS_NODE` is always removed. The Harness session variables are removed only when the
 * environment carries `TOMATO_SESSION_ID`, which marks a Harness-managed shell, so a `TOMATO_HOME` exported
 * by an ordinary terminal stays. `NODE_OPTIONS` and every `TOMATO_DESKTOP_*` input stay. The inherited
 * environment object is left unchanged.
 * @param environment - Environment inherited by the development launcher.
 * @returns The projected environment and the names removed from it.
 */
export function withoutHarnessSession(environment: NodeJS.ProcessEnv): LauncherEnvironmentProjection {
  const harnessManaged = Object.keys(environment).some(name => HARNESS_SESSION_MARKER.test(name))
  const dropped: string[] = []
  const kept = Object.entries(environment).filter(([name]) => {
    if (NODE_MODE_SETTING.test(name) || (harnessManaged && HARNESS_SESSION_SETTING.test(name))) {
      dropped.push(name)
      return false
    }
    return true
  })
  return { environment: Object.fromEntries(kept), dropped: dropped.sort() }
}
