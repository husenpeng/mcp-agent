import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  buildHeaders,
  createIlinkClient,
  IlinkHttpError,
  IlinkResponseError,
  IlinkStatusError,
  messageText,
  projectUpdates,
  randomWechatUin,
  type ProjectedMessage,
} from '../src/protocol.ts'

afterEach(() => { vi.unstubAllGlobals() })

/** Serve one canned answer and record the requests it received. */
function serve(answers: readonly (Response | Error)[]): Request[] {
  const requests: Request[] = []
  let index = 0
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init)
    requests.push(request)
    const answer = answers[index]
    index++
    if (answer instanceof Error) throw answer
    if (answer === undefined) throw new Error('unexpected request')
    return answer
  })
  return requests
}

function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } })
}

describe('request framing', () => {
  it('encodes a fresh uint32 as base64 for every attempt', () => {
    const first = randomWechatUin()
    const second = randomWechatUin()
    expect(Buffer.from(first, 'base64').toString('utf8')).toMatch(/^\d+$/)
    expect(first).not.toBe(second)
  })

  it('adds bearer credentials only when a token is supplied', () => {
    const anonymous = buildHeaders('{}')
    expect(anonymous.Authorization).toBeUndefined()
    expect(anonymous.AuthorizationType).toBe('ilink_bot_token')
    const authenticated = buildHeaders('{"a":1}', 'token')
    expect(authenticated.Authorization).toBe('Bearer token')
    expect(authenticated['Content-Length']).toBe(String(Buffer.byteLength('{"a":1}', 'utf8')))
  })
})

describe('message projection', () => {
  it('reads text, voice transcripts, attachments, and the next cursor', () => {
    const batch = projectUpdates({
      msgs: [
        {
          message_id: 7,
          from_user_id: 'u@im.wechat',
          to_user_id: 'b@im.bot',
          create_time_ms: 1,
          context_token: 'ctx',
          message_type: 1,
          item_list: [
            { type: 1, text_item: { text: 'hello' } },
            { type: 3, voice_item: { text: 'spoken' } },
            { type: 4, file_item: { file_name: 'a.pdf', len: '12' } },
          ],
        },
        { client_id: 'c1', from_user_id: 'u@im.wechat', message_type: 2, item_list: [] },
      ],
      get_updates_buf: 'cursor-2',
    })
    const [first, second] = batch.messages
    expect(batch.cursor).toBe('cursor-2')
    expect(first?.fromUser).toBe(true)
    expect(first?.contextToken).toBe('ctx')
    expect(messageText(first as ProjectedMessage)).toBe('hello spoken')
    expect(first?.items[2]).toMatchObject({ kind: 'file', fileName: 'a.pdf', fileSize: '12' })
    expect(second?.fromUser).toBe(false)
  })

  it('keeps the cursor when the gateway reports an empty one', () => {
    expect(projectUpdates({ get_updates_buf: '' }).cursor).toBeUndefined()
    expect(projectUpdates({}).messages).toEqual([])
  })

  it('rejects messages without a sender', () => {
    expect(() => projectUpdates({ msgs: [{ message_id: 1 }] })).toThrow(IlinkResponseError)
  })
})

describe('client', () => {
  it('sends a FINISH bot message echoing the conversation token', async () => {
    const requests = serve([json({ ret: 0 })])
    const client = createIlinkClient({ baseUrl: 'https://example.test', token: 'secret' })
    await client.sendText('u@im.wechat', 'reply', 'ctx-1')
    const [request] = requests
    expect(request?.url).toBe('https://example.test/ilink/bot/sendmessage')
    expect(request?.headers.get('authorization')).toBe('Bearer secret')
    const body = JSON.parse(await request!.text()) as { msg: Record<string, unknown> }
    expect(body.msg).toMatchObject({
      to_user_id: 'u@im.wechat',
      message_type: 2,
      message_state: 2,
      context_token: 'ctx-1',
      item_list: [{ type: 1, text_item: { text: 'reply' } }],
    })
  })

  it('reports an expired bot session through the status error', async () => {
    serve([json({ ret: 0, errcode: -14, errmsg: 'expired' })])
    const client = createIlinkClient({ baseUrl: 'https://example.test', token: 'secret' })
    const failure = await client.getUpdates('').catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(IlinkStatusError)
    expect((failure as IlinkStatusError).sessionExpired).toBe(true)
  })

  it('treats a closed long-poll window as an empty batch with no cursor', async () => {
    const abort = new Error('aborted')
    abort.name = 'AbortError'
    serve([abort])
    const client = createIlinkClient({ baseUrl: 'https://example.test', token: 'secret' })
    await expect(client.getUpdates('cursor')).resolves.toEqual({ messages: [], cursor: undefined })
  })

  it('treats a closed QR poll window as waiting', async () => {
    const abort = new Error('aborted')
    abort.name = 'AbortError'
    serve([abort])
    const client = createIlinkClient({ baseUrl: 'https://example.test', token: '' })
    await expect(client.pollLogin('qr')).resolves.toEqual({ status: 'wait' })
  })

  it('returns confirmation credentials including the reported origin', async () => {
    serve([json({
      status: 'confirmed',
      bot_token: 'tok',
      ilink_bot_id: 'bot@im.bot',
      ilink_user_id: 'user@im.wechat',
      baseurl: 'https://other.test',
    })])
    const client = createIlinkClient({ baseUrl: 'https://example.test', token: '' })
    await expect(client.pollLogin('qr')).resolves.toEqual({
      status: 'confirmed',
      confirmed: { botToken: 'tok', botId: 'bot@im.bot', userId: 'user@im.wechat', baseUrl: 'https://other.test' },
    })
  })

  it('rejects an unusable login response', async () => {
    serve([json({ status: 'confirmed' })])
    const client = createIlinkClient({ baseUrl: 'https://example.test', token: '' })
    await expect(client.pollLogin('qr')).rejects.toBeInstanceOf(IlinkResponseError)
  })

  it('reports a non-2xx answer as an HTTP failure with bounded detail', async () => {
    serve([new Response('x'.repeat(400), { status: 502 })])
    const client = createIlinkClient({ baseUrl: 'https://example.test', token: 'token' })
    const failure = await client.sendText('u', 'text', 'ctx').catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(IlinkHttpError)
    expect((failure as IlinkHttpError).message.length).toBeLessThan(400)
  })

  it('parses the login handle from the QR endpoint', async () => {
    const requests = serve([json({ qrcode: 'qr-1', qrcode_img_content: 'https://lite.test/q' })])
    const client = createIlinkClient({ baseUrl: 'https://example.test/', token: '' })
    await expect(client.startLogin()).resolves.toEqual({ qrcode: 'qr-1', qrcodeUrl: 'https://lite.test/q' })
    expect(requests[0]?.url).toBe('https://example.test/ilink/bot/get_bot_qrcode?bot_type=3')
  })
})
