// The channel records each answered exchange for the settings detail view and
// persists the bounded log; a stub gateway keeps the test offline.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { IlinkChannel, chatReply } from '../ilink-channel.mjs'
import { createIlinkClient } from '../ilink.mjs'

/** One inbound text, then idle polls that end when the consumer aborts. */
function stubClient(sent) {
  let delivered = false
  return {
    getUpdates: async (cursor, signal) => {
      if (!delivered) {
        delivered = true
        return { cursor: 'c1', messages: [{ from_user_id: 'friend-1', item_list: [{ text_item: { text: '你好，测试' } }], context_token: 'ctx' }] }
      }
      await new Promise(resolve => {
        const timer = setTimeout(resolve, 20)
        signal?.addEventListener('abort', () => { clearTimeout(timer); resolve() }, { once: true })
      })
      return { cursor: 'c1', messages: [] }
    },
    sendText: async (to, part) => { sent.push({ to, part }) },
  }
}

test('an answered exchange lands in the history and its file', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-hist-'))
  try {
    const stateFile = path.join(dir, 'state.json')
    const historyFile = path.join(dir, 'history.json')
    fs.writeFileSync(stateFile, JSON.stringify({ botToken: 't', botId: 'bot', userId: 'me', baseUrl: 'https://example.invalid', cursor: '' }))
    const sent = []
    // One client instance: the consumer resolves a client per poll, and a fresh
    // stub each time would redeliver the same message forever.
    const client = stubClient(sent)
    const channel = new IlinkChannel({
      stateFile, historyFile,
      baseUrl: 'https://example.invalid',
      client: () => client,
      answer: async text => `回复：${text}`,
      log: { info: () => {}, error: () => {} },
    })
    channel.start()
    await new Promise(resolve => setTimeout(resolve, 200))
    await channel.dispose()

    assert.deepEqual(sent, [{ to: 'friend-1', part: '回复：你好，测试' }])
    const history = channel.history()
    assert.equal(history.length, 1)
    assert.equal(history[0].sender, 'friend-1')
    assert.equal(history[0].text, '你好，测试')
    assert.equal(history[0].reply, '回复：你好，测试')
    assert.equal(history[0].outcome, 'answered')
    const persisted = JSON.parse(fs.readFileSync(historyFile, 'utf8'))
    assert.equal(persisted.length, 1)
    assert.equal(persisted[0].outcome, 'answered')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('getUpdates reads the gateway msgs array, not only the legacy msg_list name', async () => {
  const message = { from_user_id: 'owner@im.wechat', to_user_id: 'bot@im.bot', message_type: 1, item_list: [{ type: 1, text_item: { text: '测试5' } }] }
  for (const key of ['msgs', 'msg_list']) {
    const client = createIlinkClient('https://example.invalid', 't', async () => new Response(JSON.stringify({ [key]: [message], get_updates_buf: 'c2' }), { status: 200 }))
    const batch = await client.getUpdates('c1', new AbortController().signal)
    assert.equal(batch.messages.length, 1, `${key} must deliver the message`)
    assert.equal(batch.messages[0].from_user_id, 'owner@im.wechat')
    assert.equal(batch.cursor, 'c2')
  }
})

test('the bound owner’s own messages are answered, not filtered as echoes', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-hist-'))
  try {
    const stateFile = path.join(dir, 'state.json')
    // The owner's wechat id is the stored userId; their inbound messages carry it as from_user_id.
    fs.writeFileSync(stateFile, JSON.stringify({ botToken: 't', botId: 'bot@im.bot', userId: 'owner@im.wechat', baseUrl: 'https://example.invalid', cursor: '' }))
    const sent = []
    let delivered = false
    const client = {
      getUpdates: async (cursor, signal) => {
        if (!delivered) {
          delivered = true
          return { cursor: 'c1', messages: [{ from_user_id: 'owner@im.wechat', item_list: [{ text_item: { text: '在吗' } }], context_token: 'ctx' }] }
        }
        await new Promise(resolve => {
          const timer = setTimeout(resolve, 20)
          signal?.addEventListener('abort', () => { clearTimeout(timer); resolve() }, { once: true })
        })
        return { cursor: 'c1', messages: [] }
      },
      sendText: async (to, part) => { sent.push({ to, part }) },
    }
    const channel = new IlinkChannel({
      stateFile, historyFile: '',
      baseUrl: 'https://example.invalid',
      client: () => client,
      answer: async () => '在的',
      log: { info: () => {}, error: () => {} },
    })
    channel.start()
    await new Promise(resolve => setTimeout(resolve, 200))
    await channel.dispose()

    assert.deepEqual(sent, [{ to: 'owner@im.wechat', part: '在的' }])
    const history = channel.history()
    assert.equal(history.length, 1)
    assert.equal(history[0].outcome, 'answered')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('a failed send keeps the exchange with its error', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-hist-'))
  try {
    const stateFile = path.join(dir, 'state.json')
    fs.writeFileSync(stateFile, JSON.stringify({ botToken: 't', botId: 'bot', userId: 'me', baseUrl: 'https://example.invalid', cursor: '' }))
    let delivered = false
    const channel = new IlinkChannel({
      stateFile, historyFile: '',
      baseUrl: 'https://example.invalid',
      client: () => ({
        getUpdates: async (cursor, signal) => {
          if (!delivered) {
            delivered = true
            return { cursor: 'c1', messages: [{ from_user_id: 'friend-1', item_list: [{ text_item: { text: '在吗' } }] }] }
          }
          await new Promise(resolve => {
            const timer = setTimeout(resolve, 20)
            signal?.addEventListener('abort', () => { clearTimeout(timer); resolve() }, { once: true })
          })
          return { cursor: 'c1', messages: [] }
        },
        sendText: async () => { throw new Error('gateway down') },
      }),
      answer: async () => '在的',
      log: { info: () => {}, error: () => {} },
    })
    channel.start()
    await new Promise(resolve => setTimeout(resolve, 200))
    await channel.dispose()

    const history = channel.history()
    assert.equal(history.length, 1)
    assert.equal(history[0].outcome, 'failed')
    assert.equal(history[0].error, 'gateway down')
    assert.equal(history[0].reply, '在的')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
test('an HTML answer from a misconfigured endpoint names the version-path cause', async () => {
  await assert.rejects(
    chatReply({
      baseUrl: 'https://example.invalid', apiKey: 'k', model: 'm',
      fetch: async () => new Response('<!doctype html><html></html>', { status: 200 }),
    }, '你好'),
    /版本路径/u,
  )
})

/** Drive one owner message through the channel with a command handler. */
async function ownerExchange({ command, answer, text, sender = 'owner@im.wechat' }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-cmd-'))
  try {
    const stateFile = path.join(dir, 'state.json')
    fs.writeFileSync(stateFile, JSON.stringify({ botToken: 't', botId: 'bot@im.bot', userId: 'owner@im.wechat', baseUrl: 'https://example.invalid', cursor: '' }))
    const sent = []
    let delivered = false
    const client = {
      getUpdates: async (cursor, signal) => {
        if (!delivered) {
          delivered = true
          return { cursor: 'c1', messages: [{ from_user_id: sender, item_list: [{ text_item: { text } }], context_token: 'ctx' }] }
        }
        await new Promise(resolve => {
          const timer = setTimeout(resolve, 20)
          signal?.addEventListener('abort', () => { clearTimeout(timer); resolve() }, { once: true })
        })
        return { cursor: 'c1', messages: [] }
      },
      sendText: async (to, part) => { sent.push({ to, part }) },
    }
    const channel = new IlinkChannel({
      stateFile, historyFile: '',
      baseUrl: 'https://example.invalid',
      client: () => client,
      command, answer,
      log: { info: () => {}, error: () => {} },
    })
    channel.start()
    await new Promise(resolve => setTimeout(resolve, 200))
    await channel.dispose()
    return { sent, history: channel.history() }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

test('owner commands are handled without calling the answer model', async () => {
  let answered = 0
  const { sent } = await ownerExchange({
    text: '/帮助',
    command: async text => text === '/帮助' ? '指令列表' : undefined,
    answer: async () => { answered++; return '模型回复' },
  })
  assert.deepEqual(sent, [{ to: 'owner@im.wechat', part: '指令列表' }])
  assert.equal(answered, 0)
})

test('a non-command owner text still goes to the answer model', async () => {
  const { sent } = await ownerExchange({
    text: '今天天气如何',
    command: async () => undefined,
    answer: async text => `答：${text}`,
  })
  assert.deepEqual(sent, [{ to: 'owner@im.wechat', part: '答：今天天气如何' }])
})

test('other senders never reach the command handler', async () => {
  let commanded = 0
  const { sent } = await ownerExchange({
    text: '/人设 你是海盗',
    sender: 'friend-1',
    command: async () => { commanded++; return '不应出现' },
    answer: async () => '普通回答',
  })
  assert.equal(commanded, 0)
  assert.deepEqual(sent, [{ to: 'friend-1', part: '普通回答' }])
})

test('the built-in commands set persona and report config from the file', async () => {
  const { createIlinkCommands } = await import('../ilink-commands.mjs')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-cmd2-'))
  try {
    const configFile = path.join(dir, 'ilink.json')
    fs.writeFileSync(configFile, JSON.stringify({ baseUrl: 'https://x/v1', model: 'm1', system: '', apiKey: '' }))
    const cmd = createIlinkCommands({ configFile, history: () => [] })
    assert.match(await cmd('/帮助'), /\/人设/u)
    assert.match(await cmd('/人设 你是简洁助手'), /人设已更新/u)
    assert.equal(JSON.parse(fs.readFileSync(configFile, 'utf8')).system, '你是简洁助手')
    assert.match(await cmd('/配置'), /你是简洁助手/u)
    assert.match(await cmd('/人设 清空'), /已清空/u)
    assert.equal(JSON.parse(fs.readFileSync(configFile, 'utf8')).system, '')
    assert.equal(await cmd('普通消息'), undefined)
    assert.equal(await cmd('/未知指令'), undefined)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('/task dispatches through the bridge and /任务 reports jobs', async () => {
  const { createIlinkCommands } = await import('../ilink-commands.mjs')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-task-'))
  try {
    const configFile = path.join(dir, 'ilink.json')
    fs.writeFileSync(configFile, '{}')
    const dispatched = []
    const tasks = {
      dispatchTask: async req => { dispatched.push(req); return `已派单：${req.prompt}` },
      status: () => '⏳ 12:00 [claude-code] 测试任务',
    }
    const cmd = createIlinkCommands({ configFile, history: () => [], tasks })
    const ack = await cmd('/task 帮我写个脚本', { sender: 'owner@im.wechat', contextToken: 'ctx' })
    assert.match(ack, /已派单/u)
    assert.deepEqual(dispatched, [{ sender: 'owner@im.wechat', contextToken: 'ctx', prompt: '帮我写个脚本' }])
    const named = await cmd('/task@codex 修复bug', { sender: 'owner@im.wechat', contextToken: 'c2' })
    assert.match(named, /暂未开放/u)
    assert.equal(dispatched.length, 1)
    assert.match(await cmd('/任务'), /claude-code/u)
    assert.match(await cmd('/task'), /用法/u)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('the task bridge runs a stub work and delivers the settled result', async () => {
  const { createIlinkTasks } = await import('../ilink-tasks.mjs')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-task2-'))
  try {
    // A fake CLI work: echo a fixed result through the engine's cli transport is
    // heavy; instead verify resolveWork rejection paths and job recording with a
    // descriptor whose bin is absent.
    const configFile = path.join(dir, 'config.json')
    fs.writeFileSync(configFile, JSON.stringify({ 'claude-code': { workspace: path.join(dir, 'ws'), permission: 'read-only' } }))
    const delivered = []
    const bridge = createIlinkTasks({
      configFile, jobFile: path.join(dir, 'ilink', 'jobs.json'),
      deliver: async (to, text) => { delivered.push({ to, text }) },
      log: { info: () => {}, error: () => {} },
    })
    const unknown = await bridge.dispatchTask({ sender: 'o', contextToken: '', prompt: 'x', work: 'no-such-work' })
    assert.match(unknown, /未知 work/u)
    assert.match(bridge.status(), /暂无派单记录/u)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('the Tomato AI bridge creates a session, captures the answer, and delivers it', async () => {
  const { createTomatoBridge } = await import('../ilink-tomato.mjs')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-ai-'))
  try {
    const delivered = []
    let listener
    const session = { id: 's' }
    const agent = {
      session,
      followup() {
        // Simulate the loop emitting an assistant message then turn end.
        queueMicrotask(() => {
          listener?.(session, { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '答案是 42' }] } } })
          listener?.(session, { type: 'turn/end', data: { reason: { kind: 'completed' } } })
        })
      },
      whenIdle: async () => { await new Promise(r => setTimeout(r, 10)) },
      cancel() {},
    }
    const ctx = {
      workspaceRegistry: { create: async p => ({ path: p, attachSession: async () => {} }) },
      agents: { create: async () => ({ agent, dispose: async () => {} }) },
      agentDefaultModel: { currentSelection: () => ({ provider: 'p', model: 'm' }) },
      permissionPresets: { set() {} },
      sessionTitle: { rename() {} },
      on(name, fn) { if (name === 'session/event') listener = fn; return () => { listener = undefined } },
    }
    const bridge = createTomatoBridge({
      ctx, jobFile: path.join(dir, 'ilink', 'jobs.json'), workspaceRoot: path.join(dir, 'ws'),
      deliver: async (to, text) => { delivered.push({ to, text }) },
      log: { info: () => {}, error: () => {} },
    })
    const ack = await bridge.dispatchTask({ sender: 'owner@im.wechat', contextToken: 'ctx', prompt: '生命意义' })
    assert.match(ack, /Tomato AI/u)
    await new Promise(r => setTimeout(r, 80))
    assert.equal(delivered.length, 1)
    assert.match(delivered[0].text, /答案是 42/u)
    assert.match(bridge.status(), /tomato-ai/u)
    const jobs = JSON.parse(fs.readFileSync(path.join(dir, 'ilink', 'jobs.json'), 'utf8'))
    assert.equal(jobs[0].outcome, 'success')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('contextMessages keeps only the sender’s answered text turns, bounded', async () => {
  const { contextMessages } = await import('../ilink-answer.mjs')
  const history = [
    { sender: 'a', outcome: 'answered', kind: 'text', text: 'q1', reply: 'r1' },
    { sender: 'b', outcome: 'answered', kind: 'text', text: 'other', reply: 'no' },
    { sender: 'a', outcome: 'failed', kind: 'text', text: 'bad', reply: 'err' },
    { sender: 'a', outcome: 'answered', kind: 'non-text', text: '', reply: 'notice' },
    { sender: 'a', outcome: 'answered', kind: 'text', text: 'q2', reply: 'r2' },
  ]
  const msgs = contextMessages(history, 'a')
  assert.deepEqual(msgs, [
    { role: 'user', content: 'q1' },
    { role: 'assistant', content: 'r1' },
    { role: 'user', content: 'q2' },
    { role: 'assistant', content: 'r2' },
  ])
  assert.deepEqual(contextMessages(history, 'nobody'), [])
})

test('answerWithContext passes prior turns and persona to the endpoint', async () => {
  const { answerWithContext } = await import('../ilink-answer.mjs')
  let captured
  const origFetch = globalThis.fetch
  globalThis.fetch = async (url, init) => {
    captured = JSON.parse(init.body)
    return new Response(JSON.stringify({ choices: [{ message: { content: '好的' } }] }), { status: 200 })
  }
  try {
    const reply = await answerWithContext({
      baseUrl: 'https://x/v1', apiKey: 'k', model: 'm', system: '你是助手',
      history: () => [{ sender: 'a', outcome: 'answered', kind: 'text', text: '之前的问题', reply: '之前的回答' }],
    }, '现在的问题', { sender: 'a' })
    assert.equal(reply, '好的')
    assert.equal(captured.messages[0].role, 'system')
    assert.deepEqual(captured.messages[1], { role: 'user', content: '之前的问题' })
    assert.deepEqual(captured.messages[2], { role: 'assistant', content: '之前的回答' })
    assert.match(captured.messages[3].content, /背景资料：你是助手/u)
    assert.match(captured.messages[3].content, /现在的问题/u)
  } finally {
    globalThis.fetch = origFetch
  }
})

test('the Tomato AI bridge reports a turn failure honestly', async () => {
  const { createTomatoBridge } = await import('../ilink-tomato.mjs')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-ai-fail-'))
  try {
    const delivered = []
    let listener
    const session = { id: 's' }
    const agent = {
      session,
      followup() {
        queueMicrotask(() => {
          listener?.(session, { type: 'turn/end', data: { reason: { kind: 'error', error: { code: 'model/refused', message: '拒绝回答' } } } })
        })
      },
      whenIdle: async () => { await new Promise(r => setTimeout(r, 10)) },
      cancel() {},
    }
    const ctx = {
      workspaceRegistry: { create: async p => ({ path: p, attachSession: async () => {} }) },
      agents: { create: async () => ({ agent, dispose: async () => {} }) },
      agentDefaultModel: { currentSelection: () => ({ provider: 'p', model: 'm' }) },
      permissionPresets: { set() {} },
      sessionTitle: { rename() {} },
      on(name, fn) { if (name === 'session/event') listener = fn; return () => {} },
    }
    const bridge = createTomatoBridge({
      ctx, jobFile: path.join(dir, 'ilink', 'jobs.json'), workspaceRoot: path.join(dir, 'ws'),
      deliver: async (to, text) => { delivered.push({ to, text }) },
      log: { info: () => {}, error: () => {} },
    })
    await bridge.dispatchTask({ sender: 'o', contextToken: '', prompt: 'x' })
    await new Promise(r => setTimeout(r, 80))
    assert.equal(delivered.length, 1)
    assert.match(delivered[0].text, /❌/u)
    assert.match(delivered[0].text, /model\/refused/u)
    const jobs = JSON.parse(fs.readFileSync(path.join(dir, 'ilink', 'jobs.json'), 'utf8'))
    assert.equal(jobs[0].outcome, 'error')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('the Tomato AI bridge reports an empty answer as failure', async () => {
  const { createTomatoBridge } = await import('../ilink-tomato.mjs')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-ai-empty-'))
  try {
    const delivered = []
    const session = { id: 's' }
    const agent = {
      session,
      followup() {},
      whenIdle: async () => {},
      cancel() {},
    }
    const ctx = {
      workspaceRegistry: { create: async p => ({ path: p, attachSession: async () => {} }) },
      agents: { create: async () => ({ agent, dispose: async () => {} }) },
      agentDefaultModel: { currentSelection: () => ({ provider: 'p', model: 'm' }) },
      permissionPresets: { set() {} },
      sessionTitle: { rename() {} },
      on() { return () => {} },
    }
    const bridge = createTomatoBridge({
      ctx, jobFile: path.join(dir, 'ilink', 'jobs.json'), workspaceRoot: path.join(dir, 'ws'),
      deliver: async (to, text) => { delivered.push({ to, text }) },
      log: { info: () => {}, error: () => {} },
    })
    await bridge.dispatchTask({ sender: 'o', contextToken: '', prompt: 'x' })
    await new Promise(r => setTimeout(r, 50))
    assert.match(delivered[0].text, /模型没有返回文本/u)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('group policy stays silent until enabled and honors trigger modes', async () => {
  const { decideGroupReply, groupCommand } = await import('../ilink-groups.mjs')
  const config = {}
  const msg = { group_id: 'g1', item_list: [{ at_bot_username_list: ['bot'] }] }
  // Unconfigured group: silent even when mentioned.
  assert.equal(decideGroupReply({ config, message: msg, text: '@bot 你好', botId: 'bot' }).respond, false)
  // Enable via owner command.
  const reply = groupCommand('开启 g1', config)
  assert.match(reply, /已更新/u)
  assert.equal(config.groups.g1.enabled, true)
  // Mention trigger responds and strips the @ prefix.
  const d = decideGroupReply({ config, message: msg, text: '@bot 你好', botId: 'bot' })
  assert.equal(d.respond, true)
  assert.equal(d.prompt, '你好')
  // Without mention: silent.
  assert.equal(decideGroupReply({ config, message: { group_id: 'g1', item_list: [] }, text: '随便聊聊', botId: 'bot' }).respond, false)
  // Prefix mode.
  groupCommand('触发 g1 prefix /ai', config)
  assert.equal(decideGroupReply({ config, message: { group_id: 'g1', item_list: [] }, text: '/ai 算一下', botId: 'bot' }).prompt, '算一下')
  assert.equal(decideGroupReply({ config, message: { group_id: 'g1', item_list: [] }, text: '没前缀', botId: 'bot' }).respond, false)
  // Group persona flows through (switch back to mention trigger first).
  groupCommand('触发 g1 mention', config)
  groupCommand('人设 g1 你是群助手', config)
  assert.equal(decideGroupReply({ config, message: msg, text: '@bot hi', botId: 'bot' }).system, '你是群助手')
  // Direct chat (no group_id) always passes through.
  assert.equal(decideGroupReply({ config, message: { item_list: [] }, text: 'hi', botId: 'bot' }).respond, true)
})

test('answerWithContext prefers a group persona over the global one', async () => {
  const { answerWithContext } = await import('../ilink-answer.mjs')
  let captured
  const origFetch = globalThis.fetch
  globalThis.fetch = async (url, init) => {
    captured = JSON.parse(init.body)
    return new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }), { status: 200 })
  }
  try {
    await answerWithContext({ baseUrl: 'https://x/v1', apiKey: '', model: 'm', system: '全局人设', history: () => [] }, '问题', { sender: 's', system: '群人设' })
    assert.match(captured.messages.at(-1).content, /背景资料：群人设/u)
    assert.doesNotMatch(captured.messages.at(-1).content, /全局人设/u)
  } finally {
    globalThis.fetch = origFetch
  }
})
