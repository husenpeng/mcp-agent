import { describe, expect, it } from 'vitest'
import { runLogin } from '../src/login.ts'
import type { IlinkClient, QrPollOutcome, QrcodeStart } from '../src/protocol.ts'

/** A client that answers logins from a script and counts calls. */
function scriptedClient(answers: readonly (QrcodeStart | QrPollOutcome | Error)[]): {
  client: IlinkClient
  polls: () => number
  starts: () => number
} {
  let starts = 0
  let polls = 0
  let index = 0
  const next = (): QrcodeStart | QrPollOutcome | Error => {
    const answer = answers[index] ?? new Error('unexpected call')
    if (!(answer instanceof Error)) index++
    return answer
  }
  const client: IlinkClient = {
    baseUrl: 'https://example.test',
    async startLogin() {
      starts++
      const answer = next()
      if (answer instanceof Error || 'confirmed' in answer || 'status' in answer) throw new Error('script mismatch')
      return answer
    },
    async pollLogin() {
      polls++
      const answer = next()
      if (answer instanceof Error) throw answer
      return answer as QrPollOutcome
    },
    async getUpdates() { throw new Error('not used') },
    async sendText() { throw new Error('not used') },
  }
  return { client, polls: () => polls, starts: () => starts }
}

const QR: QrcodeStart = { qrcode: 'qr', qrcodeUrl: 'https://lite.test/qr' }

describe('runLogin', () => {
  it('returns the credentials of a confirmed scan', async () => {
    const confirmation = { botToken: 'tok', botId: 'b', userId: 'u', baseUrl: 'https://example.test' }
    const { client } = scriptedClient([QR, { status: 'scaned' }, { status: 'confirmed', confirmed: confirmation }])
    const controller = new AbortController()
    const outcome = await runLogin({ client, signal: controller.signal })
    expect(outcome).toEqual({ kind: 'confirmed', confirmation })
  })

  it('reports progress for each status', async () => {
    const seen: string[] = []
    const { client } = scriptedClient([QR, { status: 'scaned' }, { status: 'confirmed', confirmed: {
      botToken: 'tok', botId: 'b', userId: 'u', baseUrl: 'https://example.test',
    } }])
    await runLogin({ client, signal: new AbortController().signal, onProgress: progress => seen.push(progress.status) })
    expect(seen).toEqual(['wait', 'scaned'])
  })

  it('refreshes an expired handle a bounded number of times', async () => {
    const { client, starts } = scriptedClient([QR, { status: 'expired' }, QR, { status: 'expired' }])
    const outcome = await runLogin({ client, signal: new AbortController().signal, maxRefreshes: 1 })
    expect(outcome).toEqual({ kind: 'expired' })
    expect(starts()).toBe(2)
  })

  it('stops between polls once its lifetime ends', async () => {
    const controller = new AbortController()
    const { client } = scriptedClient([QR, { status: 'wait' }])
    const outcome = await runLogin({
      client,
      signal: controller.signal,
      onProgress: () => { controller.abort() },
    })
    expect(outcome).toEqual({ kind: 'cancelled' })
  })

  it('reports a gateway failure instead of throwing', async () => {
    const { client } = scriptedClient([new Error('gateway down')])
    const outcome = await runLogin({ client, signal: new AbortController().signal })
    expect(outcome.kind).toBe('failed')
  })
})
