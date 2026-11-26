/**
 * Coordinate real CLI installation through an installed Agent Work.
 * The host owns process execution; this module owns job state and verification.
 * @module tomato-work-bridge/installer
 */

/**
 * Create the installation job coordinator.
 * @param options coordinator dependencies
 * @param options.descriptors available work descriptors
 * @param options.config current work configuration by id
 * @param options.detectWork detects one work's local installation state
 * @param options.startAgentTask starts a full-access agent task and resolves when it settles
 * @param options.onChange publishes a serializable job snapshot
 * @returns installation coordinator
 */
export function createInstaller({ descriptors, config, detectWork, startAgentTask, onChange }) {
  const jobs = new Map()
  let sequence = 0
  const snapshot = job => ({ ...job })
  const update = (job, patch) => {
    Object.assign(job, patch, { updatedAt: Date.now() })
    const value = snapshot(job)
    onChange(value)
    return value
  }
  const failure = (message, code, status = 409) => Object.assign(new Error(message), { code, status })

  async function execute(job, target) {
    try {
      const current = await detectWork(target, config[target.id])
      if (current.status !== 'absent') {
        update(job, { status: 'done', step: 3, version: current.version, appStatus: current.status, error: null })
        return
      }

      let installer = null
      for (const candidate of descriptors) {
        if (candidate.id === target.id || candidate.transport !== 'cli') continue
        if (!candidate.permissions?.some(permission => permission.id === 'full-access')) continue
        const detected = await detectWork(candidate, config[candidate.id])
        if (detected.status === 'ready') { installer = candidate; break }
      }
      if (!installer) throw failure('没有可用于执行安装的 Agent Work，请先安装并登录 Claude Code 或 Codex。', 'NO_INSTALLER')

      update(job, { installerId: installer.id, installerName: installer.name })
      let agentError = null
      const { taskId, done } = await startAgentTask({
        target,
        installer,
        onActivity: activity => update(job, { activity }),
        onError: message => { agentError = message },
      })
      update(job, { status: 'running', step: 1, taskId })
      const task = await done
      if (task.outcome === 'aborted') throw failure('安装已取消。', 'INSTALL_CANCELLED')
      if (task.outcome !== 'success') throw failure(agentError || task.diagnosis || task.resultText || 'Agent Work 未能完成安装。', 'INSTALL_FAILED')

      update(job, { status: 'running', step: 2 })
      const verified = await detectWork(target, config[target.id])
      if (verified.status === 'absent') throw failure(`未检测到 ${target.detect.bin}，请查看安装日志或改用手动安装。`, 'VERIFY_FAILED')
      update(job, { status: 'done', step: 3, version: verified.version, appStatus: verified.status, error: null })
    } catch (error) {
      update(job, { status: 'error', error: error.message, code: error.code || 'INSTALL_FAILED' })
    }
  }

  return {
    /**
     * Start or return the current installation for a CLI work.
     * @param id target work id
     * @returns serializable job snapshot
     */
    start(id) {
      const target = descriptors.find(item => item.id === id)
      if (!target || target.transport !== 'cli' || !target.install) throw failure('该 work 不支持自动安装。', 'INVALID_WORK', 400)
      const existing = jobs.get(id)
      if (existing?.status === 'running') return snapshot(existing)
      const job = {
        id: `install-${++sequence}`,
        work: id,
        status: 'running',
        step: 0,
        taskId: null,
        installerId: null,
        installerName: null,
        version: null,
        appStatus: null,
        activity: null,
        error: null,
        code: null,
        startedAt: Date.now(),
        updatedAt: Date.now(),
      }
      jobs.set(id, job)
      onChange(snapshot(job))
      void execute(job, target)
      return snapshot(job)
    },

    /** @returns all current installation job snapshots */
    list() { return [...jobs.values()].map(snapshot) },
  }
}
