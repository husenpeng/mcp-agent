import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createAuthManager, loginLaunchSpec } from '../auth.mjs'
import { detectWork } from '../engine.mjs'

const target = {
  id: 'gemini-cli',
  name: 'Gemini CLI',
  transport: 'cli',
  detect: { bin: 'gemini' },
  login: { command: 'gemini', args: [], followUp: '/auth' },
}

async function waitFor(predicate) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (predicate()) return
    await new Promise(resolve => setTimeout(resolve, 5))
  }
  assert.fail('condition was not reached')
}

function setup(t, { states = ['not-logged-in'], launch = async () => {}, timeoutMs = 1000 } = {}) {
  const updates = []
  let checks = 0
  const manager = createAuthManager({
    descriptors: [target, { id: 'openai-relay', name: 'OpenAI API', transport: 'http', login: { field: 'apiKey' } }],
    config: {},
    detectWork: async () => ({ status: states[Math.min(checks++, states.length - 1)], path: '/opt/gemini', version: '1.0.0' }),
    launch,
    onChange: job => updates.push(job),
    pollMs: 5,
    timeoutMs,
  })
  t.after(() => manager.dispose())
  return { manager, updates }
}

test('macOS login opens the detected CLI in Terminal without a shell', () => {
  const spec = loginLaunchSpec({ ...target, login: { args: ['auth', 'login'] } }, '/Users/test/bin/claude', 'darwin')
  assert.deepEqual(spec, { command: 'open', args: ['-a', 'Terminal', '/Users/test/bin/claude', '--args', 'auth', 'login'] })
})

test('official login opens once, shares a waiting job, and completes on real detection', async t => {
  let launches = 0
  const { manager, updates } = setup(t, {
    states: ['not-logged-in', 'not-logged-in', 'ready'],
    launch: async (descriptor, bin) => { launches++; assert.equal(descriptor.id, target.id); assert.equal(bin, '/opt/gemini') },
  })
  const [first, duplicate] = await Promise.all([manager.start(target.id), manager.start(target.id)])
  assert.equal(first.status, 'waiting')
  assert.equal(duplicate.id, first.id)
  assert.equal(launches, 1)
  await waitFor(() => manager.list()[0].status === 'done')
  assert.equal(manager.list()[0].version, '1.0.0')
  assert.deepEqual(updates.map(job => job.status), ['waiting', 'done'])
})

test('an already connected CLI does not open another login terminal', async t => {
  let launches = 0
  const { manager } = setup(t, { states: ['ready'], launch: async () => { launches++ } })
  const job = await manager.start(target.id)
  assert.equal(job.status, 'done')
  assert.equal(launches, 0)
})

test('terminal launch errors surface and allow a fresh retry', async t => {
  let launches = 0
  const { manager } = setup(t, {
    states: ['not-logged-in', 'not-logged-in', 'ready'],
    launch: async () => { launches++; if (launches === 1) throw new Error('Terminal unavailable') },
  })
  const failed = await manager.start(target.id)
  assert.equal(failed.status, 'error')
  assert.equal(failed.error, 'Terminal unavailable')
  const retry = await manager.start(target.id)
  assert.equal(retry.status, 'waiting')
  await waitFor(() => manager.list()[0].status === 'done')
  assert.equal(launches, 2)
})

test('cancelling stops authentication polling without claiming success', async t => {
  const { manager } = setup(t)
  await manager.start(target.id)
  const cancelled = manager.cancel(target.id)
  assert.equal(cancelled.status, 'cancelled')
  assert.equal(cancelled.code, 'AUTH_CANCELLED')
  assert.throws(() => manager.cancel(target.id), error => error.code === 'NOT_WAITING' && error.status === 404)
})

test('waiting for authorization times out with an actionable error', async t => {
  const { manager } = setup(t, { timeoutMs: 5 })
  await manager.start(target.id)
  await waitFor(() => manager.list()[0].status === 'error')
  assert.equal(manager.list()[0].code, 'AUTH_TIMEOUT')
})

test('non-CLI works cannot open a login terminal', async t => {
  const { manager } = setup(t)
  await assert.rejects(manager.start('openai-relay'), error => error.code === 'INVALID_WORK' && error.status === 400)
})

test('HTTP bearer detection requires a real successful models response', async t => {
  let status = 401
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push({ url: String(url), options })
    return new Response('{}', { status })
  })
  const descriptor = { id: 'openai-relay', name: 'OpenAI API', transport: 'http', detect: { url: '{baseUrl}/models' }, auth: { type: 'bearer' }, capabilities: {} }
  assert.equal((await detectWork(descriptor, { baseUrl: 'https://api.example.com' })).status, 'not-logged-in')
  assert.equal(calls.length, 0, 'missing credentials must not trigger a network probe')
  assert.equal((await detectWork(descriptor, { baseUrl: 'https://api.example.com', apiKey: 'invalid' })).status, 'not-logged-in')
  status = 200
  assert.equal((await detectWork(descriptor, { baseUrl: 'https://api.example.com', apiKey: 'real-key' })).status, 'ready')
  assert.equal(calls.at(-1).url, 'https://api.example.com/v1/models')
  assert.equal(calls.at(-1).options.headers.authorization, 'Bearer real-key')
})

test('detection rereads API keys and OAuth credentials instead of only cached config', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'workbridge-auth-detect-'))
  try {
    const keyFile = path.join(directory, 'key.json')
    const oauthFile = path.join(directory, 'oauth.json')
    fs.writeFileSync(keyFile, JSON.stringify({ credential: 'test-key' }))
    fs.writeFileSync(oauthFile, JSON.stringify({ access_token: 'test-oauth' }))
    const base = { id: 'test-cli', transport: 'cli', detect: { bin: 'node', probe: ['--version'] }, capabilities: {} }
    const keyDescriptor = { ...base, auth: { type: 'env', envKey: 'TEST_API_KEY', discover: [{ file: keyFile, jsonPath: 'credential' }] } }
    const oauthDescriptor = { ...base, auth: { type: 'env', envKey: 'TEST_API_KEY', discover: [{ file: oauthFile, jsonPath: 'access_token', as: 'oauth' }] } }
    assert.equal((await detectWork(keyDescriptor, {})).status, 'ready')
    assert.equal((await detectWork(oauthDescriptor, {})).status, 'ready')
    assert.equal((await detectWork({ ...base, auth: { type: 'env', envKey: 'TEST_API_KEY' } }, {})).status, 'not-logged-in')
  } finally {
    fs.rmSync(directory, { recursive: true, force: true })
  }
})
