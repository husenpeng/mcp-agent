import test from 'node:test'
import assert from 'node:assert/strict'
import { createGuiManager, guiDetection, guiLaunchSpec } from '../gui.mjs'
import { runTask } from '../engine.mjs'

const target = { id: 'doubao-work', name: '豆包工作台', transport: 'gui' }
const cli = { id: 'codex', transport: 'cli' }

function setup(appPath = '/Applications/Doubao Work.app') {
  const config = { 'doubao-work': { guiConfirmedAt: null } }
  const launches = []
  let saves = 0
  const detectWork = async (descriptor, cfg) => ({ id: descriptor.id, path: appPath, ...guiDetection(appPath, cfg) })
  const manager = createGuiManager({
    descriptors: [target, cli],
    config,
    detectWork,
    saveConfig: () => { saves++ },
    launch: async value => { launches.push(value) },
  })
  return { manager, config, launches, saves: () => saves }
}

test('GUI detection distinguishes absent, available, and user-confirmed states', () => {
  assert.deepEqual(guiDetection(null, {}), { status: 'absent', note: null })
  assert.equal(guiDetection('/Applications/Doubao.app', {}).status, 'gui-only')
  assert.equal(guiDetection('/Applications/Doubao.app', { guiConfirmedAt: 123 }).status, 'gui-confirmed')
})

test('GUI launch uses the detected path without a shell', () => {
  assert.deepEqual(guiLaunchSpec('/Applications/Doubao Work.app', 'darwin'), { command: 'open', args: ['/Applications/Doubao Work.app'] })
  assert.throws(() => guiLaunchSpec('', 'darwin'), error => error.code === 'GUI_ABSENT')
  assert.throws(() => guiLaunchSpec('/Applications/Doubao.app', 'linux'), error => error.code === 'GUI_LAUNCH_UNSUPPORTED')
})

test('opening a GUI app does not claim login or persist account state', async () => {
  const { manager, config, launches, saves } = setup()
  assert.deepEqual(await manager.open('doubao-work'), { opened: true })
  assert.deepEqual(launches, ['/Applications/Doubao Work.app'])
  assert.equal(config['doubao-work'].guiConfirmedAt, null)
  assert.equal(saves(), 0)
})

test('opening rejects non-GUI works and absent applications', async () => {
  const { manager, launches } = setup()
  await assert.rejects(manager.open('codex'), error => error.code === 'INVALID_WORK')
  const absent = setup(null)
  await assert.rejects(absent.manager.open('doubao-work'), error => error.code === 'GUI_ABSENT')
  assert.deepEqual(launches, [])
  assert.deepEqual(absent.launches, [])
})

test('login confirmation requires an installed app and persists an explicit handoff', async () => {
  const { manager, config, saves } = setup()
  const result = await manager.confirm('doubao-work', true)
  assert.equal(result.app.status, 'gui-confirmed')
  assert.equal(typeof config['doubao-work'].guiConfirmedAt, 'number')
  assert.equal(saves(), 1)
})

test('invalid or unavailable confirmation cannot write account state', async () => {
  const { manager, config, saves } = setup()
  await assert.rejects(manager.confirm('doubao-work', undefined), error => error.code === 'INVALID_CONFIRMATION')
  const absent = setup(null)
  await assert.rejects(absent.manager.confirm('doubao-work', true), error => error.code === 'GUI_ABSENT')
  assert.equal(config['doubao-work'].guiConfirmedAt, null)
  assert.equal(absent.config['doubao-work'].guiConfirmedAt, null)
  assert.equal(saves(), 0)
  assert.equal(absent.saves(), 0)
})

test('revocation clears a stale confirmation even when the app was removed', async () => {
  const { manager, config, saves } = setup(null)
  config['doubao-work'].guiConfirmedAt = 123
  const result = await manager.confirm('doubao-work', false)
  assert.equal(result.app.status, 'absent')
  assert.equal(config['doubao-work'].guiConfirmedAt, null)
  assert.equal(saves(), 1)
})

const guiDescriptor = { id: 'doubao-work', name: '豆包工作台', transport: 'gui', detect: { bundle: 'com.work.pc.doubao' }, capabilities: {} }
const guiTask = () => ({ id: 1, prompt: 'hi', cwd: '/tmp', route: { routeType: 'direct', attempts: [] }, usage: {}, events: [], settled: false })
const guiSettle = (t, outcome, extra = {}) => { t.settled = true; t.outcome = outcome; Object.assign(t, extra) }

test('GUI transport delegates to the computer-use agent runner when provided', () => {
  const calls = []
  const task = guiTask()
  runTask(guiDescriptor, task, {}, {
    emit: () => {}, settle: guiSettle,
    runGuiAgent: (d, t) => { calls.push(d.id); guiSettle(t, 'success', { result: 'answer' }) },
  })
  assert.deepEqual(calls, ['doubao-work'])
  assert.equal(task.outcome, 'success')
  assert.equal(task.resultText ?? task.result, 'answer')
})

test('GUI transport reports unimplemented when no runner is available', () => {
  const task = guiTask()
  runTask(guiDescriptor, task, {}, { emit: () => {}, settle: guiSettle })
  assert.equal(task.outcome, 'error')
  assert.match(task.diagnosis, /CUA/)
})
