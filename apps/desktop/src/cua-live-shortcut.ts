/** Desktop global shortcut and quick-toggle coordinator for CUA Live (macOS). */
import { globalShortcut } from 'electron'

/** Default macOS global shortcut to launch or stop CUA Live from any foreground application. */
export const DEFAULT_CUA_LIVE_ACCELERATOR = 'CommandOrControl+Shift+L'

/** Desktop global hotkey lifecycle owning registration and clean teardown on app quit. */
export interface DesktopCuaLiveShortcut {
  readonly accelerator: string
  readonly registered: boolean
  dispose(): void
}

/**
 * Register the global CUA Live toggle accelerator on macOS without failing Desktop boot if another app holds it.
 * @param onToggle - Handler invoked when the global shortcut fires.
 * @param accelerator - Electron accelerator string.
 * @returns Handle with registration status and cleanup disposer.
 */
export function registerCuaLiveShortcut(
  onToggle: () => void,
  accelerator = DEFAULT_CUA_LIVE_ACCELERATOR,
): DesktopCuaLiveShortcut {
  let registered = false
  try {
    registered = globalShortcut.register(accelerator, () => {
      try { onToggle() } catch { /* isolate shortcut callback errors */ }
    })
  } catch {
    registered = false
  }
  return {
    accelerator,
    registered,
    dispose() {
      if (!registered) return
      registered = false
      try { globalShortcut.unregister(accelerator) } catch { /* ignore teardown race */ }
    },
  }
}
