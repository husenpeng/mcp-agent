/**
 * Launch each CLI's official interactive login and monitor its real auth state.
 * @module tomato-work-bridge/auth
 */
import { spawn } from 'node:child_process'

/**
 * Build a shell-free command that opens the CLI in a visible terminal.
 * @param target CLI work descriptor
 * @param bin detected CLI executable path
 * @param platform Node platform identifier
 * @returns executable and argument list
 */
export function loginLaunchSpec(target, bin, platform = process.platform) {
  if (!bin) throw Object.assign(new Error('未找到 CLI，请先完成安装。'), { code: 'CLI_ABSENT', status: 409 })
  const args = target.login?.args || []
  if (platform === 'darwin') return { command: 'open', args: ['-a', 'Terminal', bin, '--args', ...args] }
  if (platform === 'linux') return { command: 'x-terminal-emulator', args: ['-e', bin, ...args] }
  if (platform === 'win32') return { command: 'cmd', args: ['/c', 'start', '', bin, ...args] }
  throw Object.assign(new Error('当前系统不支持打开登录终端，请使用下方手动命令。'), { code: 'TERMINAL_UNSUPPORTED', status: 409 })
}

/**
 * Open the official login command and wait for the terminal launcher to accept it.
 * @param target CLI work descriptor
 * @param bin detected CLI executable path
 * @returns completion after the launcher exits successfully
 */
export async function launchLoginTerminal(target, bin) {
  const spec = loginLaunchSpec(target, bin)
  await new Promise((resolve, reject) => {
    const child = spawn(spec.command, spec.args, { stdio: 'ignore' })
    child.once('error', reject)
    child.once('close', code => code === 0 ? resolve() : reject(new Error(`登录终端启动失败（exit ${code}）。`)))
  })
}

/**
 * Coordinate visible CLI login flows and independent authentication checks.
 * @param options coordinator dependencies
 * @param options.descriptors available work descriptors
 * @param options.config current work configuration by id
 * @param options.detectWork detects binary and current credentials
 * @param options.onChange publishes a serializable job snapshot
 * @param options.launch opens the official login terminal
 * @param options.pollMs authentication polling interval
 * @param options.timeoutMs maximum wait for the user to authorize
 * @returns login job coordinator
 */
export function createAuthManager({ descriptors, config, detectWork, onChange, launch = launchLoginTerminal, pollMs = 2500, timeoutMs = 600_000 }) {
  const jobs = new Map()
  const timers = new Map()
  let sequence = 0
  const snapshot = job => ({ ...job })
  const update = (job, patch) => {
    Object.assign(job, patch, { updatedAt: Date.now() })
    const value = snapshot(job)
    onChange(value)
    return value
  }
  const stop = id => {
    clearInterval(timers.get(id))
    timers.delete(id)
  }
  const finish = (job, patch) => {
    stop(job.work)
    return update(job, patch)
  }
  const check = async (job, target) => {
    if (job.status !== 'waiting' || job.checking) return
    job.checking = true
    try {
      const current = await detectWork(target, config[target.id])
      if (job.status !== 'waiting') return
      if (current.status === 'ready') finish(job, { status: 'done', version: current.version, error: null, code: null })
      else if (Date.now() - job.startedAt >= timeoutMs) finish(job, { status: 'error', error: '等待登录超时，请重新打开登录终端或改用 API Key。', code: 'AUTH_TIMEOUT' })
    } catch (error) {
      if (job.status === 'waiting') finish(job, { status: 'error', error: error.message, code: 'AUTH_CHECK_FAILED' })
    } finally {
      job.checking = false
    }
  }

  return {
    /**
     * Open the official login flow or return the current waiting job.
     * @param id target work id
     * @returns current login job snapshot
     */
    async start(id) {
      const target = descriptors.find(item => item.id === id)
      if (!target || target.transport !== 'cli' || !target.login) throw Object.assign(new Error('该 work 不支持账号连接。'), { code: 'INVALID_WORK', status: 400 })
      const existing = jobs.get(id)
      if (existing?.status === 'waiting') return snapshot(existing)
      const current = await detectWork(target, config[id])
      const concurrent = jobs.get(id)
      if (concurrent && concurrent !== existing) return snapshot(concurrent)
      const job = {
        id: `auth-${++sequence}`,
        work: id,
        status: current.status === 'ready' ? 'done' : 'waiting',
        version: current.version || null,
        error: null,
        code: null,
        checking: false,
        startedAt: Date.now(),
        updatedAt: Date.now(),
      }
      jobs.set(id, job)
      onChange(snapshot(job))
      if (job.status === 'done') return snapshot(job)
      try {
        await launch(target, current.path)
      } catch (error) {
        return finish(job, { status: 'error', error: error.message, code: error.code || 'TERMINAL_FAILED' })
      }
      const timer = setInterval(() => { void check(job, target) }, pollMs)
      timer.unref?.()
      timers.set(id, timer)
      void check(job, target)
      return snapshot(job)
    },

    /**
     * Stop waiting for authorization without closing the user's terminal.
     * @param id target work id
     * @returns cancelled job snapshot
     */
    cancel(id) {
      const job = jobs.get(id)
      if (!job || job.status !== 'waiting') throw Object.assign(new Error('当前没有等待中的登录任务。'), { code: 'NOT_WAITING', status: 404 })
      return finish(job, { status: 'cancelled', error: null, code: 'AUTH_CANCELLED' })
    },

    /** @returns all login job snapshots */
    list() { return [...jobs.values()].map(snapshot) },

    /** Stop all polling when the Host plugin unloads. */
    dispose() { for (const id of timers.keys()) stop(id) },
  }
}
