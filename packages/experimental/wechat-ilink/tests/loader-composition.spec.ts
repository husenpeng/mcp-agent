import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context } from '@tomato/cordis'
import Include from '@tomato/cordis-plugin-include'
import Loader, { type ModuleLoaderV2 } from '@tomato/cordis-plugin-loader'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as WechatIlink from '../src/index.ts'

let root: string | undefined
let context: Context | undefined

afterEach(async () => {
  await context?.fiber.dispose()
  context = undefined
  vi.unstubAllGlobals()
  if (root !== undefined) await rm(root, { recursive: true, force: true })
  root = undefined
})

describe('real Loader composition', () => {
  it('binds, polls, and answers one message with the turn text', { timeout: 60_000 }, async () => {
    root = await mkdtemp(join(tmpdir(), 'tomato-wechat-ilink-'))
    const configPath = join(root, 'cordis.yml')
    await writeFile(configPath, [
      '- name: fixture-services',
      "- name: '@tomato/wechat-ilink'",
      '  config:',
      `    stateDir: ${JSON.stringify(join(root, 'state'))}`,
      '    baseUrl: https://gateway.test',
      '    retryDelayMs: 100',
      '',
    ].join('\n'))

    // The gateway answers one QR login, one message batch, one reply, and then holds the loop open.
    const answers: (() => Response)[] = [
      () => Response.json({ qrcode: 'qr-1', qrcode_img_content: 'https://lite.test/qr' }),
      () => Response.json({ status: 'confirmed', bot_token: 'tok', ilink_bot_id: 'bot@im.bot', ilink_user_id: 'user@im.wechat' }),
      () => Response.json({
        msgs: [{
          message_id: 1,
          from_user_id: 'user@im.wechat',
          context_token: 'ctx',
          message_type: 1,
          item_list: [{ type: 1, text_item: { text: 'hello' } }],
        }],
        get_updates_buf: 'c1',
      }),
      () => Response.json({ ret: 0 }),
    ]
    const requests: string[] = []
    const sent = Promise.withResolvers<string>()
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init)
      requests.push(request.url)
      const answer = answers.shift()
      if (answer === undefined) {
        return await new Promise<Response>((_resolve, reject) => {
          request.signal.addEventListener('abort', () => { reject(new DOMException('aborted', 'AbortError')) })
        })
      }
      if (request.url.endsWith('/ilink/bot/sendmessage')) sent.resolve(await request.text())
      return answer()
    })

    const services = {
      name: 'fixture-services',
      inject: [] as const,
      apply(ctx: Context) {
        // One turn that ends with one assistant text, appended when the message is submitted.
        const events: { type: string; data: unknown }[] = []
        ctx.provide('agents', {
          create: async () => {
            const session = {
              id: 'wx-fixture',
              get seq() { return events.length },
              eventAt: (offset: number) => {
                const event = events[offset]
                return event === undefined ? undefined : { seq: offset, ...event }
              },
            }
            const agent = {
              session,
              followup: () => {
                events.push({ type: 'turn/start', data: {} })
                events.push({ type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'from the agent' }] } } })
                events.push({ type: 'turn/end', data: { reason: { kind: 'completed' } } })
              },
              whenIdle: async () => {},
            }
            return { agent, dispose: async () => {} }
          },
        } as never)
        ctx.provide('agentDefaultModel', { currentSelection: () => ({ provider: 'fixture', model: 'fixture' }) } as never)
        ctx.provide('systemPrompt', { section: () => {} } as never)
      },
    }

    context = new Context()
    context.baseUrl = pathToFileURL(root).href + '/'
    await context.plugin(Loader)
    context.loader.builtins.include = Include
    const modules = new Map<string, unknown>([
      ['fixture-services', services],
      ['@tomato/wechat-ilink', WechatIlink],
    ])
    const internal: ModuleLoaderV2 = {
      version: 'v2',
      loadCache: new Map(),
      async import(specifier: string) {
        if (!modules.has(specifier)) throw new Error(`unexpected Loader import: ${specifier}`)
        return modules.get(specifier)
      },
      register(): never { throw new Error('unexpected module hook registration') },
      getOrCreateModuleJob(): never { throw new Error('unexpected module job creation') },
      resolveSync(): never { throw new Error('unexpected synchronous module resolution') },
      load(): never { throw new Error('unexpected module load') },
    }
    context.loader.internal = internal
    await context.loader.create({
      name: 'cordis:include',
      config: { path: pathToFileURL(configPath).href },
    })
    await context.loader.await()
    expect([...context.loader.entries()].filter(entry => entry.fiber === undefined && !entry.disabled)).toEqual([])

    interface SentBody {
      msg: { to_user_id: string; context_token: string; item_list: { text_item: { text: string } }[] }
    }
    const body = JSON.parse(await sent.promise) as SentBody
    expect(body.msg.to_user_id).toBe('user@im.wechat')
    expect(body.msg.context_token).toBe('ctx')
    expect(body.msg.item_list[0]?.text_item.text).toBe('from the agent')
    expect(requests).toContain('https://gateway.test/ilink/bot/getupdates')
  })
})
