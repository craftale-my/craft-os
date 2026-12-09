import { describe, expect, it, vi } from 'vitest'
import { acRequest, field, isAllowed, type AcConfig } from './client.ts'

const cfg: AcConfig = { baseUrl: 'https://ac.test', accountBookId: '77', keyId: 'kid', apiKey: 'secret' }

const reply = (status: number, body: unknown = null, headers: Record<string, string> = {}) =>
  new Response(body === null ? null : JSON.stringify(body), { status, headers })

describe('isAllowed', () => {
  it('allows reads, listing searches and the create calls', () => {
    expect(isAllowed('GET', '/journalentry')).toBe(true)
    expect(isAllowed('GET', '/knockoffentry/outstandingtransactions')).toBe(true)
    expect(isAllowed('POST', '/journalentry/listing')).toBe(true)
    expect(isAllowed('POST', '/account/listing')).toBe(true)
    expect(isAllowed('POST', '/journalentry')).toBe(true)
    expect(isAllowed('POST', '/payment')).toBe(true)
  })

  it('refuses every call that changes or removes a posted document', () => {
    expect(isAllowed('PUT', '/journalentry')).toBe(false)
    expect(isAllowed('DELETE', '/journalentry')).toBe(false)
    expect(isAllowed('POST', '/journalentry/void')).toBe(false)
    expect(isAllowed('PUT', '/quotation/updatestatus')).toBe(false)
    expect(isAllowed('POST', '/debtor')).toBe(false)
    expect(isAllowed('POST', '/product')).toBe(false)
  })
})

describe('acRequest', () => {
  it('sends the two key headers and the account book in the path', async () => {
    const f = vi.fn(async () => reply(200, { companyName: 'X' }))
    const r = await acRequest(cfg, f, 'GET', '/companyprofile')
    expect(r).toEqual({ kind: 'ok', status: 200, body: { companyName: 'X' }, location: null })
    const [url, init] = f.mock.calls[0]
    expect(url).toBe('https://ac.test/77/companyprofile')
    expect((init.headers as Record<string, string>)['Key-ID']).toBe('kid')
    expect((init.headers as Record<string, string>)['API-Key']).toBe('secret')
  })

  it('adds query parameters and a JSON body', async () => {
    const f = vi.fn(async () => reply(200, { data: [], totalCount: 0 }))
    await acRequest(cfg, f, 'POST', '/account/listing', { query: { leafOnly: true, page: 2 }, body: {} })
    const [url, init] = f.mock.calls[0]
    expect(url).toBe('https://ac.test/77/account/listing?leafOnly=true&page=2')
    expect(init.body).toBe('{}')
    expect((init.headers as Record<string, string>)['Content-Type']).toBe('application/json')
  })

  it('returns the location header of a created document', async () => {
    const f = vi.fn(async () => reply(201, null, { location: 'https://ac.test/77/journalentry?docNo=JV-000140' }))
    expect(await acRequest(cfg, f, 'POST', '/journalentry', { body: { master: {} } }))
      .toEqual({ kind: 'ok', status: 201, body: null, location: 'https://ac.test/77/journalentry?docNo=JV-000140' })
  })

  it('classifies 400, 401, 403, 404, 429 and 500', async () => {
    const one = async (status: number, body: unknown = null, headers = {}) =>
      acRequest(cfg, async () => reply(status, body, headers), 'GET', '/journalentry', { query: { docNo: 'x' } })
    expect(await one(400, { statusCode: 400, message: 'Account 999 not found' })).toEqual({ kind: 'validation', message: 'Account 999 not found' })
    expect(await one(401, { statusCode: 401, message: '401 Unauthorized.' })).toEqual({ kind: 'auth', message: '401 Unauthorized.' })
    expect(await one(403)).toEqual({ kind: 'auth', message: 'HTTP 403' })
    expect(await one(404)).toEqual({ kind: 'not_found' })
    expect(await one(429, null, { 'x-rate-limit-reset': '2026-12-09T08:23:53Z' }))
      .toEqual({ kind: 'rate_limited', retryAt: '2026-12-09T08:23:53.000Z' })
    expect(await one(429, null, { 'x-rate-limit-reset': 'soon' })).toEqual({ kind: 'rate_limited', retryAt: null })
    expect(await one(429)).toEqual({ kind: 'rate_limited', retryAt: null })
    expect(await one(500, 'boom')).toEqual({ kind: 'unknown', message: 'HTTP 500' })
  })

  it('treats a failed body read as unknown, so a create is never reported as thrown', async () => {
    const broken = (status: number) => ({
      status, headers: new Headers(), text: async () => { throw new Error('aborted') },
    }) as unknown as Response
    expect(await acRequest(cfg, async () => broken(201), 'POST', '/journalentry', { body: {} }))
      .toEqual({ kind: 'unknown', message: 'aborted' })
    for (const status of [400, 401, 403]) {
      expect(await acRequest(cfg, async () => broken(status), 'POST', '/journalentry', { body: {} }))
        .toEqual({ kind: 'unknown', message: 'aborted' })
    }
  })

  it('only 2xx is ok: other unclassified statuses are unknown', async () => {
    expect(await acRequest(cfg, async () => reply(304), 'POST', '/journalentry', { body: {} }))
      .toEqual({ kind: 'unknown', message: 'HTTP 304' })
    expect(await acRequest(cfg, async () => reply(302, null, { location: 'https://ac.test/x' }), 'POST', '/journalentry', { body: {} }))
      .toEqual({ kind: 'unknown', message: 'HTTP 302' })
  })

  it('a 204 with an empty body is ok', async () => {
    expect(await acRequest(cfg, async () => reply(204), 'POST', '/journalentry', { body: {} }))
      .toEqual({ kind: 'ok', status: 204, body: null, location: null })
  })

  it('reports a network failure as unknown', async () => {
    const r = await acRequest(cfg, async () => { throw new Error('socket hang up') }, 'POST', '/journalentry', { body: {} })
    expect(r).toEqual({ kind: 'unknown', message: 'socket hang up' })
  })

  it('refuses a call that is not on the allow-list without making a request', async () => {
    const f = vi.fn()
    await expect(acRequest(cfg, f, 'POST', '/journalentry/void', { body: {} })).rejects.toThrow('not allowed')
    await expect(acRequest(cfg, f, 'PUT' as 'POST', '/journalentry', { body: {} })).rejects.toThrow('not allowed')
    expect(f).not.toHaveBeenCalled()
  })
})

describe('field', () => {
  it('reads a property whatever its letter case', () => {
    expect(field({ AccNo: '300-0001' }, 'accNo')).toBe('300-0001')
    expect(field({ accNo: '300-0002' }, 'accNo')).toBe('300-0002')
    expect(field({ other: 1 }, 'accNo')).toBeUndefined()
    expect(field(null, 'accNo')).toBeUndefined()
  })
})
