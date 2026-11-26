import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createInstaller } from '../installer.mjs'
import { runTask } from '../engine.mjs'

const target = {
  id: 'qwen',
  name: 'Qwen Code',
  transport: 'cli',
  detect: { bin: 'qwen' },
  install: { command: 'npm install -g @qwen-code/qwen-code', verify: 'qwen --version' },
  permissions: [{ id: 'full-access' }],
}
const agent = {
  id: 'claude-code',
  name: 'Claude Code',
  transport: 'cli',
  detect: { bin: 'claude' },
  permissions: [{ id: 'full-access' }],
}
const guiWork = { id: 'doubao-work', name: '豆包工作台', transport: 'gui' }
const deferred = () => {
  let resolve
  const promise = new Promise(resolvePromise => { resolve = resolvePromise })
  return { promise, resolve }
}
async function waitFor(predicate) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (predicate()) return
    await new Promise(resolve => setImmediate(resolve))
  }
  assert.fail('condition was not reached')
}
function setup({ targetStates = ['absent', 'ready'], startAgentTask, includeAgent = true } = {}) {
  const updates = []
  let targetChecks = 0
  const coordinator = createInstaller({
    descriptors: includeAgent ? [target, agent, guiWork] : [target, guiWork],
    config: {},
    detectWork: async descriptor => descriptor.id === target.id
      ? { status: targetStates[Math.min(targetChecks++, targetStates.length - 1)], version: '1.0.0' }
      : { status: 'ready', version: '2.0.0' },
    startAgentTask,
    onChange: job => updates.push(job),
  })
  return { coordinator, updates }
}

test('installation runs a real agent task and succeeds only after target detection', async () => {
  const task = deferred()
  let activityCallback
  const { coordinator, updates } = setup({
    startAgentTask: async ({ installer, onActivity }) => {
      assert.equal(installer.id, agent.id)
      activityCallback = onActivity
      return { taskId: 42, done: task.promise }
    },
  })
  const initial = coordinator.start(target.id)
  assert.equal(initial.step, 0)
  await waitFor(() => updates.some(job => job.step === 1))
  assert.equal(updates.at(-1).taskId, 42)
  activityCallback('npm install -g @qwen-code/qwen-code')
  assert.equal(updates.at(-1).activity, 'npm install -g @qwen-code/qwen-code')
  task.resolve({ outcome: 'success' })
  await waitFor(() => updates.at(-1).status === 'done')
  assert.equal(updates.at(-1).step, 3)
  assert.equal(updates.at(-1).version, '1.0.0')
  assert.equal(updates.at(-1).appStatus, 'ready')
})

test('an installed target does not start another agent', async () => {
  let starts = 0
  const { coordinator } = setup({
    targetStates: ['ready'],
    startAgentTask: async () => { starts++; return { taskId: 1, done: Promise.resolve({ outcome: 'success' }) } },
  })
  coordinator.start(target.id)
  await waitFor(() => coordinator.list()[0].status === 'done')
  assert.equal(starts, 0)
})

test('concurrent requests share one running installation', async () => {
  const task = deferred()
  let starts = 0
  const { coordinator } = setup({
    startAgentTask: async () => { starts++; return { taskId: 7, done: task.promise } },
  })
  const first = coordinator.start(target.id)
  const second = coordinator.start(target.id)
  assert.equal(second.id, first.id)
  await waitFor(() => coordinator.list()[0].step === 1)
  assert.equal(starts, 1)
  task.resolve({ outcome: 'success' })
  await waitFor(() => coordinator.list()[0].status === 'done')
})

test('a missing installer reports a real error without starting a task', async () => {
  let starts = 0
  const { coordinator } = setup({ includeAgent: false, startAgentTask: async () => { starts++ } })
  coordinator.start(target.id)
  await waitFor(() => coordinator.list()[0].status === 'error')
  assert.equal(coordinator.list()[0].code, 'NO_INSTALLER')
  assert.equal(starts, 0)
})

test('agent failure exposes its diagnosis and permits retry', async () => {
  const { coordinator } = setup({
    startAgentTask: async ({ onError }) => {
      onError('npm EACCES')
      return { taskId: 9, done: Promise.resolve({ outcome: 'error', diagnosis: '类别=unknown' }) }
    },
  })
  coordinator.start(target.id)
  await waitFor(() => coordinator.list()[0].status === 'error')
  assert.equal(coordinator.list()[0].error, 'npm EACCES')
  const failedId = coordinator.list()[0].id
  const retry = coordinator.start(target.id)
  assert.equal(retry.status, 'running')
  assert.notEqual(retry.id, failedId)
})

test('agent success cannot fake installation when verification still finds no CLI', async () => {
  const { coordinator } = setup({
    targetStates: ['absent', 'absent'],
    startAgentTask: async () => ({ taskId: 10, done: Promise.resolve({ outcome: 'success' }) }),
  })
  coordinator.start(target.id)
  await waitFor(() => coordinator.list()[0].status === 'error')
  assert.equal(coordinator.list()[0].code, 'VERIFY_FAILED')
})

test('cancelling the agent task marks the installation as cancelled', async () => {
  const { coordinator } = setup({
    startAgentTask: async () => ({ taskId: 11, done: Promise.resolve({ outcome: 'aborted' }) }),
  })
  coordinator.start(target.id)
  await waitFor(() => coordinator.list()[0].status === 'error')
  assert.equal(coordinator.list()[0].code, 'INSTALL_CANCELLED')
})

test('non-CLI works cannot use the installation route', () => {
  const { coordinator } = setup({})
  assert.throws(() => coordinator.start('doubao-work'), error => error.code === 'INVALID_WORK' && error.status === 400)
})

test('installation agents receive required credentials without unrelated ambient secrets', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'workbridge-install-env-'))
  const bin = path.join(directory, 'workbridge-env-test')
  fs.writeFileSync(bin, `#!/usr/bin/env node
console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: JSON.stringify({ secret: process.env.WORKBRIDGE_TEST_SECRET || '', token: process.env.WORKBRIDGE_TEST_TOKEN || '', required: process.env.REQUIRED_API_KEY || '', hasEmptyKey: Object.hasOwn(process.env, 'EMPTY_API_KEY'), path: process.env.PATH || '' }) }))
`, { mode: 0o755 })
  const original = {
    PATH: process.env.PATH,
    WORKBRIDGE_TEST_SECRET: process.env.WORKBRIDGE_TEST_SECRET,
    WORKBRIDGE_TEST_TOKEN: process.env.WORKBRIDGE_TEST_TOKEN,
  }
  process.env.PATH = `${directory}${path.delimiter}${original.PATH || ''}`
  process.env.WORKBRIDGE_TEST_SECRET = 'must-not-leak'
  process.env.WORKBRIDGE_TEST_TOKEN = 'must-not-leak'
  try {
    const descriptor = {
      id: 'env-test',
      transport: 'cli',
      detect: { bin: 'workbridge-env-test' },
      permissions: [{ id: 'full-access', map: {} }],
      defaults: { model: 'test-model' },
      invoke: { args: [], env: { REQUIRED_API_KEY: '{apiKey}', EMPTY_API_KEY: '{baseUrl}' } },
      protocol: { events: { result: { match: { type: 'result', subtype: 'success', is_error: false }, text: 'result' } } },
    }
    const task = {
      id: 1,
      permission: 'full-access',
      model: 'test-model',
      prompt: 'install',
      fault: null,
      scrubEnv: true,
      route: { routeType: 'direct', attempts: [] },
      usage: {},
      events: [],
      settled: false,
    }
    const done = new Promise(resolve => {
      runTask(descriptor, task, { apiKey: 'required-value' }, {
        emit: () => {},
        settle: (current, outcome, extra = {}) => {
          current.settled = true
          current.outcome = outcome
          Object.assign(current, extra)
          resolve(current)
        },
        config: {},
        saveConfig: () => {},
      })
    })
    const settled = await done
    assert.equal(settled.outcome, 'success')
    const environment = JSON.parse(settled.resultText)
    assert.equal(environment.secret, '')
    assert.equal(environment.token, '')
    assert.equal(environment.required, 'required-value')
    assert.equal(environment.hasEmptyKey, false)
    assert.ok(environment.path.includes(directory))
  } finally {
    for (const [key, value] of Object.entries(original)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    fs.rmSync(directory, { recursive: true, force: true })
  }
})
