import { describe, expect, it, vi } from 'vitest'
import { type Deps, type RpcResult, handle } from './handler'
import { type CodeProvider, type RealProviderFactory, SendFailure } from './logic'

const POS = 'https://pos.test'
const QR = 'https://qr.example.test'
const URL_ = 'https://fn.example.test/functions/v1/member-auth'
const UUID = '0b8f6c1e-3a4d-4c5b-9e7f-1a2b3c4d5e6f'

type Call = { fn: string; args: Record<string, unknown> }

function makeDeps(opts: {
  env?: Record<string, string>
  answers?: Record<string, RpcResult | ((args: Record<string, unknown>) => RpcResult)>
  sendCode?: CodeProvider['sendCode']
} = {}) {
  const calls: Call[] = []
  const env: Record<string, string> = {
    MEMBER_AUTH_ORIGINS: QR, MEMBER_AUTH_POS_ORIGINS: `${POS}, http://localhost:5174`,
    SMS_PROVIDER: 'fake', ...opts.env,
  }
  const sendCode = opts.sendCode ?? (async () => {})
  const real: Record<string, RealProviderFactory> = { fake: () => ({ kind: 'real', name: 'fake', sendCode }) }
  const deps: Deps = {
    env: (n) => env[n],
    rpc: async (fn, args) => {
      calls.push({ fn, args })
      const a = opts.answers?.[fn]
      if (typeof a === 'function') return a(args)
      return a ?? { data: { status: 'ok', phone: '+60123456789' }, error: null }
    },
    log: { info: () => {}, error: () => {} },
    realProviders: real,
    makeCode: () => '482913',
    makeToken: () => 'T'.repeat(43),
  }
  return { deps, calls }
}

function post(origin: string, body: unknown, headers: Record<string, string> = {}) {
  return new Request(URL_, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })
}
const SEND = { action: 'redeem_send', redemption: UUID }

describe('redeem_send', () => {
  it('sets the code, sends it, answers ok (no client IP header needed)', async () => {
    const sent: [string, string][] = []
    const { deps, calls } = makeDeps({ sendCode: async (to, code) => { sent.push([to, code]) } })
    const res = await handle(post(POS, SEND), deps)
    expect(res.status).toBe(200)
    expect(res.headers.get('access-control-allow-origin')).toBe(POS)
    expect(await res.json()).toEqual({ ok: true })
    expect(calls).toHaveLength(1)
    expect(calls[0]).toEqual({ fn: 'member_redeem_code_set', args: { p_redemption_id: UUID, p_code: '482913', p_keep_dev: false } })
    expect(sent).toEqual([['+60123456789', '482913']])
  })

  it('gone → reason gone, nothing sent', async () => {
    const send = vi.fn(async () => {})
    const { deps } = makeDeps({ sendCode: send, answers: { member_redeem_code_set: { data: { status: 'gone', phone: null }, error: null } } })
    expect(await (await handle(post(POS, SEND), deps)).json()).toEqual({ ok: false, reason: 'gone' })
    expect(send).not.toHaveBeenCalled()
  })

  it('cap → reason busy, nothing sent', async () => {
    const send = vi.fn(async () => {})
    const { deps } = makeDeps({ sendCode: send, answers: { member_redeem_code_set: { data: { status: 'cap', phone: '+60123456789' }, error: null } } })
    expect(await (await handle(post(POS, SEND), deps)).json()).toEqual({ ok: false, reason: 'busy' })
    expect(send).not.toHaveBeenCalled()
  })

  it('an rpc error → unavailable, nothing sent', async () => {
    const send = vi.fn(async () => {})
    const { deps } = makeDeps({ sendCode: send, answers: { member_redeem_code_set: { data: null, error: { message: 'boom' } } } })
    expect(await (await handle(post(POS, SEND), deps)).json()).toEqual({ ok: false, reason: 'unavailable' })
    expect(send).not.toHaveBeenCalled()
  })

  it('a send that fails with busy voids the code and answers busy', async () => {
    const { deps, calls } = makeDeps({ sendCode: async () => { throw new SendFailure('busy', 'whatsapp 429') } })
    expect(await (await handle(post(POS, SEND), deps)).json()).toEqual({ ok: false, reason: 'busy' })
    expect(calls.map((c) => c.fn)).toEqual(['member_redeem_code_set', 'member_redeem_code_void'])
    expect(calls[1].args).toEqual({ p_redemption_id: UUID })
  })

  it('any other send failure voids the code and answers unavailable', async () => {
    const { deps, calls } = makeDeps({ sendCode: async () => { throw new Error('down for 60123456789') } })
    expect(await (await handle(post(POS, SEND), deps)).json()).toEqual({ ok: false, reason: 'unavailable' })
    expect(calls.map((c) => c.fn)).toEqual(['member_redeem_code_set', 'member_redeem_code_void'])
  })

  it('no provider configured → unavailable, no rpc', async () => {
    const { deps, calls } = makeDeps({ env: { SMS_PROVIDER: '' } })
    expect(await (await handle(post(POS, SEND), deps)).json()).toEqual({ ok: false, reason: 'unavailable' })
    expect(calls).toHaveLength(0)
  })

  it('log mode keeps the dev code and sends nothing', async () => {
    const { deps, calls } = makeDeps({ env: { SMS_PROVIDER: 'log', MEMBER_AUTH_ALLOW_LOG: '1' } })
    expect(await (await handle(post(POS, SEND), deps)).json()).toEqual({ ok: true })
    expect(calls[0].args).toEqual({ p_redemption_id: UUID, p_code: '482913', p_keep_dev: true })
  })

  it('the logs never hold the code, the full number or a raw provider message', async () => {
    const lines: unknown[][] = []
    const RAW = 'Recipient +60123456789 rejected: template body 482913 invalid'
    const cases: Parameters<typeof makeDeps>[0][] = [
      {},                                                                          // sent
      { sendCode: async () => { throw new Error(RAW) } },                         // a provider's own words
      { sendCode: async () => { throw new SendFailure('busy', 'whatsapp 429') } },
      { answers: { member_redeem_code_set: { data: null, error: { message: 'boom' } } } },
      { env: { SMS_PROVIDER: 'log', MEMBER_AUTH_ALLOW_LOG: '1' } },
    ]
    for (const c of cases) {
      const { deps } = makeDeps(c)
      deps.log = { info: (...a: unknown[]) => { lines.push(a) }, error: (...a: unknown[]) => { lines.push(a) } }
      await handle(post(POS, SEND), deps)
    }
    expect(lines.length).toBeGreaterThan(0)                                       // the failures were logged
    const text = lines.map((l) => l.map((x) => (x instanceof Error ? x.message : String(x))).join(' ')).join('\n')
    expect(text).not.toContain('482913')
    expect(text).not.toContain('60123456789')
    expect(text).not.toContain('Recipient')
    expect(text).not.toContain('template body')
  })

  it('the QR origin may not call it → 403, no rpc', async () => {
    const { deps, calls } = makeDeps()
    const res = await handle(post(QR, SEND), deps)
    expect(res.status).toBe(403)
    expect(calls).toHaveLength(0)
  })

  it('a redemption that is not a uuid → 400, no rpc', async () => {
    const { deps, calls } = makeDeps()
    for (const redemption of ['nope', '', 5, null, UUID + 'x', UUID.toUpperCase().slice(0, 35)]) {
      expect((await handle(post(POS, { action: 'redeem_send', redemption }), deps)).status).toBe(400)
    }
    expect((await handle(post(POS, { action: 'redeem_send' }), deps)).status).toBe(400)
    expect(calls).toHaveLength(0)
  })
})

describe('origins per action', () => {
  it('the POS origin calling request or verify → 403, no rpc', async () => {
    const { deps, calls } = makeDeps()
    const hdr = { 'cf-connecting-ip': '203.0.113.7' }
    expect((await handle(post(POS, { action: 'request', phone: '0123456789', table: 'tabletok' }, hdr), deps)).status).toBe(403)
    expect((await handle(post(POS, { action: 'verify', phone: '0123456789', code: '123456' }, hdr), deps)).status).toBe(403)
    expect(calls).toHaveLength(0)
  })
  it('the QR origin still calls request as before', async () => {
    const { deps, calls } = makeDeps({ answers: { member_otp_request: { data: 'ok', error: null } } })
    const res = await handle(post(QR, { action: 'request', phone: '0123456789', table: 'tabletok' }, { 'cf-connecting-ip': '203.0.113.7' }), deps)
    expect(await res.json()).toEqual({ ok: true })
    expect(calls[0].fn).toBe('member_otp_request')
  })
  it('the POS origin passes the preflight; an unknown origin does not', async () => {
    const { deps } = makeDeps()
    const pre = await handle(new Request(URL_, { method: 'OPTIONS', headers: { origin: POS } }), deps)
    expect(pre.status).toBe(200)
    expect(pre.headers.get('access-control-allow-origin')).toBe(POS)
    expect((await handle(new Request(URL_, { method: 'OPTIONS', headers: { origin: 'https://evil.example' } }), deps)).status).toBe(403)
  })
  it('with no POS secret the POS origin is refused', async () => {
    const { deps } = makeDeps({ env: { MEMBER_AUTH_POS_ORIGINS: '' } })
    expect((await handle(post(POS, SEND), deps)).status).toBe(403)
  })
})
