import http from 'node:http'

const port = Number(process.env.PORT || 43203)
const fullText = '第一段，第二段'

function envelope(res, data) {
  res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify({ code: 0, message: 'ok', data }))
}

function event(res, name, data, id) {
  if (id) res.write(`id: ${id}\n`)
  res.write(`event: ${name}\n`)
  res.write(`data: ${JSON.stringify({ event: name, data })}\n\n`)
}

function stream(res) {
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache, no-transform',
    connection: 'keep-alive',
    'x-accel-buffering': 'no',
  })
  res.flushHeaders()
  event(res, 'connected', { serverTime: new Date().toISOString() })
  setTimeout(() => {
    event(res, 'assistant/delta', {
      type: 'assistant/delta', stepId: 'step-1', attempt: 1, text: '第一段',
    })
  }, 300)
  setTimeout(() => {
    event(res, 'assistant/delta', {
      type: 'assistant/delta', stepId: 'step-1', attempt: 1, text: '，第二段',
    })
  }, 2000)
  setTimeout(() => {
    event(res, 'assistant/message', {
      seq: 1,
      type: 'assistant/message',
      turnId: 'ui-turn',
      payload: {
        blocks: [
          { type: 'reasoning', text: '先理解问题，再组织清晰回答。' },
          { type: 'text', text: fullText },
        ],
      },
    }, '1')
    event(res, 'turn/end', {
      seq: 2, type: 'turn/end', turnId: 'ui-turn', payload: { status: 'completed' },
    }, '2')
    res.write('data: [DONE]\n\n')
    res.end()
  }, 2400)
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${port}`)
  console.log(req.method, url.pathname)
  if (req.method === 'GET' && url.pathname.endsWith('/turns/ui-turn/stream')) {
    stream(res)
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/agent-v2/sessions') {
    req.resume()
    req.on('end', () => envelope(res, { sessionId: 'ui-session', title: 'UI 流式会话' }))
    return
  }
  if (req.method === 'GET' && url.pathname === '/api/agent-v2/sessions') {
    envelope(res, {
      items: [{ sessionId: 'ui-session', title: 'UI 流式会话', turnCount: 0 }],
      total: 1,
    })
    return
  }
  if (req.method === 'GET' && url.pathname === '/api/agent-v2/sessions/ui-session/messages') {
    envelope(res, { items: [], hasMore: false })
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/agent-v2/sessions/ui-session/turns') {
    req.resume()
    req.on('end', () => envelope(res, {
      sessionId: 'ui-session', turnId: 'ui-turn', status: 'running',
    }))
    return
  }
  if (req.method === 'GET' && url.pathname === '/api/agent-v2/sessions/ui-session/turns/ui-turn') {
    envelope(res, { sessionId: 'ui-session', turnId: 'ui-turn', status: 'running' })
    return
  }
  if (req.method === 'GET' && url.pathname === '/api/agent-v2/models') {
    envelope(res, { items: [] })
    return
  }
  envelope(res, {})
})

server.listen(port, '127.0.0.1', () => {
  console.log(`agent_service fixture listening on http://127.0.0.1:${port}`)
})
