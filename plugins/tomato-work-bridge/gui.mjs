/**
 * Official desktop application handoff and user-owned login confirmation.
 * @module tomato-work-bridge/gui
 */
import { spawn } from 'node:child_process'

/**
 * Convert desktop detection into an explicit, non-executable account state.
 * @param appPath detected application bundle path
 * @param cfg persisted work configuration
 * @returns GUI roster status and explanatory note
 */
export function guiDetection(appPath, cfg) {
  if (!appPath) return { status: 'absent', note: null }
  if (cfg?.guiConfirmedAt) return { status: 'gui-confirmed', note: '用户确认已登录 · GUI 执行未接入' }
  return { status: 'gui-only', note: '已检测到应用 · 等待登录确认' }
}

/**
 * Build a shell-free launch request for the detected application bundle.
 * @param appPath detected application bundle path
 * @param platform Node platform identifier
 * @returns executable and argument list
 */
export function guiLaunchSpec(appPath, platform = process.platform) {
  if (!appPath) throw Object.assign(new Error('未检测到官方应用，请先安装并重新检测。'), { code: 'GUI_ABSENT', status: 409 })
  if (platform === 'darwin') return { command: 'open', args: [appPath] }
  throw Object.assign(new Error('当前系统不支持自动打开该应用，请手动打开后完成登录。'), { code: 'GUI_LAUNCH_UNSUPPORTED', status: 409 })
}

/**
 * Ask the operating system to open the detected application.
 * @param appPath detected application bundle path
 * @returns completion after the launcher exits successfully
 */
export async function launchGuiApplication(appPath) {
  const spec = guiLaunchSpec(appPath)
  await new Promise((resolve, reject) => {
    const child = spawn(spec.command, spec.args, { stdio: 'ignore' })
    child.once('error', reject)
    child.once('close', code => code === 0 ? resolve() : reject(new Error(`官方应用打开失败（exit ${code}）。`)))
  })
}

/**
 * Coordinate official application opening and explicit user confirmation.
 * @param options coordinator dependencies
 * @param options.descriptors available work descriptors
 * @param options.config current work configuration by id
 * @param options.detectWork detects the installed application
 * @param options.saveConfig persists confirmation changes
 * @param options.launch opens the detected application
 * @returns GUI handoff coordinator
 */
export function createGuiManager({ descriptors, config, detectWork, saveConfig, launch = launchGuiApplication }) {
  const target = id => {
    const descriptor = descriptors.find(item => item.id === id)
    if (!descriptor || descriptor.transport !== 'gui') throw Object.assign(new Error('该 work 不支持 GUI 接入。'), { code: 'INVALID_WORK', status: 400 })
    return descriptor
  }

  return {
    /**
     * Open the official application without changing account state.
     * @param id target work id
     * @returns launcher acknowledgement
     */
    async open(id) {
      const descriptor = target(id)
      const current = await detectWork(descriptor, config[id])
      if (!current.path) throw Object.assign(new Error('未检测到官方应用，请先安装并重新检测。'), { code: 'GUI_ABSENT', status: 409 })
      await launch(current.path)
      return { opened: true }
    },

    /**
     * Record or revoke the user's login handoff after an availability check.
     * @param id target work id
     * @param confirmed whether the user explicitly confirms login
     * @returns refreshed application state
     */
    async confirm(id, confirmed) {
      const descriptor = target(id)
      if (typeof confirmed !== 'boolean') throw Object.assign(new Error('缺少明确的登录确认状态。'), { code: 'INVALID_CONFIRMATION', status: 400 })
      const current = await detectWork(descriptor, config[id])
      if (confirmed && !current.path) throw Object.assign(new Error('未检测到官方应用，不能确认登录。'), { code: 'GUI_ABSENT', status: 409 })
      config[id].guiConfirmedAt = confirmed ? Date.now() : null
      saveConfig()
      return { app: await detectWork(descriptor, config[id]) }
    },
  }
}
