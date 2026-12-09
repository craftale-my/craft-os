import { describe, expect, it, vi } from 'vitest'
import type { AcReply } from './client.ts'
import { pushOne, pushQueue, MAX_LOOKUP_PAGES, PUSH_GAP_MS, type DraftRow, type PushPorts } from './push.ts'

const REF = 'CO-0123456789abcdef0123'
const draft = (over: Partial<DraftRow> = {}): DraftRow => ({
  id: 'd1', push_ref: REF, doc_type: 'journal', needs_lookup: false, approved_at: '2026-12-09T03:00:00.000Z',
  payload: {
    master: { docDate: '2026-12-09', currencyCode: 'MYR', currencyRate: 1, journalType: 'GENERAL' },
    details: [{ accNo: '904-0000', dr: 50 }, { accNo: '410-0000', cr: 50 }],
  },
  ...over,
})

const created: AcReply = { kind: 'ok', status: 201, body: null, location: 'https://x/1/journalentry?docNo=JV-000140' }
const page = (rows: unknown[], totalCount: number = rows.length): AcReply => ({ kind: 'ok', status: 200, body: { data: rows, totalCount }, location: null })
const filler = (n: number) => Array.from({ length: n }, (_, i) => ({ master: { docNo: `JV-${i}`, docNo2: '' } }))

function ports(over: Partial<PushPorts> = {}) {
  return {
    create: vi.fn(async (): Promise<AcReply> => created),
    list: vi.fn(async (): Promise<AcReply> => page([])),
    finish: vi.fn(async () => {}),
    sleep: vi.fn(async () => {}),
    ...over,
  }
}

describe('pushOne', () => {
  it('creates the document with our reference and records its number', async () => {
    const p = ports()
    expect(await pushOne(p, draft())).toBe('posted')
    const [path, body] = p.create.mock.calls[0] as unknown as [string, { master: Record<string, unknown> }]
    expect(path).toBe('/journalentry')
    expect(body.master.docNo2).toBe(REF)
    expect(p.list).not.toHaveBeenCalled()
    expect(p.finish).toHaveBeenCalledWith('d1', 'posted', { docNo: 'JV-000140', location: 'https://x/1/journalentry?docNo=JV-000140' })
  })

  it('does not send a document that fails our own check', async () => {
    const p = ports()
    const bad = draft({ payload: { master: { docDate: '2026-12-09', currencyCode: 'MYR', journalType: 'GENERAL' }, details: [{ accNo: 'a', dr: 1 }, { accNo: 'b', cr: 2 }] } })
    expect(await pushOne(p, bad)).toBe('failed_validation')
    expect(p.create).not.toHaveBeenCalled()
    expect(p.finish).toHaveBeenCalledWith('d1', 'failed_validation', { error: 'Debits (1.00) and credits (2.00) differ' })
  })

  it('refuses a document type this build does not push yet', async () => {
    const p = ports()
    expect(await pushOne(p, draft({ doc_type: 'invoice' }))).toBe('failed_validation')
    expect(p.create).not.toHaveBeenCalled()
    expect(p.finish).toHaveBeenCalledWith('d1', 'failed_validation', { error: 'Invoices cannot be sent to AutoCount from Craft OS yet' })
  })

  it('maps AutoCount\'s refusals', async () => {
    const run = async (r: AcReply) => { const p = ports({ create: vi.fn(async () => r) }); return [await pushOne(p, draft()), p.finish.mock.calls[0]] }
    expect(await run({ kind: 'validation', message: 'Account 999 not found' }))
      .toEqual(['failed_validation', ['d1', 'failed_validation', { error: 'Account 999 not found' }]])
    expect(await run({ kind: 'auth', message: '401 Unauthorized.' }))
      .toEqual(['failed_auth', ['d1', 'failed_auth', { error: '401 Unauthorized.' }]])
    expect(await run({ kind: 'rate_limited', retryAt: '2026-12-09T03:01:00Z' }))
      .toEqual(['rate_limited', ['d1', 'rate_limited', { retryAt: '2026-12-09T03:01:00Z' }]])
    expect(await run({ kind: 'unknown', message: 'HTTP 502' }))
      .toEqual(['unknown', ['d1', 'unknown', { error: 'HTTP 502' }]])
    expect(await run({ kind: 'not_found' }))
      .toEqual(['failed_validation', ['d1', 'failed_validation', { error: 'AutoCount has no such endpoint' }]])
  })

  it('looks the document up first when the last answer was unknown, and does not send it again if it is there', async () => {
    const p = ports({ list: vi.fn(async () => page([{ master: { docNo: 'JV-000141', docNo2: REF } }])) })
    expect(await pushOne(p, draft({ needs_lookup: true }))).toBe('posted')
    expect(p.create).not.toHaveBeenCalled()
    const [path, body] = p.list.mock.calls[0] as unknown as [string, Record<string, unknown>]
    expect(path).toBe('/journalentry/listing')
    expect(body).toEqual({ page: 1, filter: { createdDate: { from: '2026-12-08T03:00:00.000Z' } } })
    expect(p.finish).toHaveBeenCalledWith('d1', 'posted', { docNo: 'JV-000141', location: null })
  })

  it('sends it when the lookup finds nothing', async () => {
    const p = ports()
    expect(await pushOne(p, draft({ needs_lookup: true }))).toBe('posted')
    expect(p.list).toHaveBeenCalledTimes(1)
    expect(p.create).toHaveBeenCalledTimes(1)
  })

  it('reads every page of the lookup before deciding the document is absent', async () => {
    const full = Array.from({ length: 100 }, (_, i) => ({ master: { docNo: `JV-${i}`, docNo2: '' } }))
    const list = vi.fn()
      .mockResolvedValueOnce(page(full, 101))
      .mockResolvedValueOnce(page([{ master: { docNo: 'JV-000200', docNo2: REF } }]))
    const p = ports({ list })
    expect(await pushOne(p, draft({ needs_lookup: true }))).toBe('posted')
    expect(list).toHaveBeenCalledTimes(2)
    expect(p.create).not.toHaveBeenCalled()
  })

  it('treats a listing reply with no data array as a failed lookup and sends nothing', async () => {
    for (const body of [null, 'oops', { totalCount: 0 }]) {
      const p = ports({ list: vi.fn(async (): Promise<AcReply> => ({ kind: 'ok', status: 200, body, location: null })) })
      expect(await pushOne(p, draft({ needs_lookup: true }))).toBe('unknown')
      expect(p.create).not.toHaveBeenCalled()
      expect(p.finish).toHaveBeenCalledWith('d1', 'unknown', { error: 'Could not check AutoCount for this document: unexpected listing reply' })
    }
  })

  it('does not take a short page for the last page', async () => {
    const list = vi.fn()
      .mockResolvedValueOnce(page(filler(40), 41))
      .mockResolvedValueOnce(page([{ master: { docNo: 'JV-000300', docNo2: REF } }], 41))
    const p = ports({ list })
    expect(await pushOne(p, draft({ needs_lookup: true }))).toBe('posted')
    expect(list).toHaveBeenCalledTimes(2)
    expect(p.create).not.toHaveBeenCalled()
  })

  it('is absent after one call when the rows read reach totalCount', async () => {
    const p = ports({ list: vi.fn(async () => page(filler(3), 3)) })
    expect(await pushOne(p, draft({ needs_lookup: true }))).toBe('posted')
    expect(p.list).toHaveBeenCalledTimes(1)
    expect(p.create).toHaveBeenCalledTimes(1)
  })

  it('gives up as unknown, sending nothing, when the page cap is reached', async () => {
    const p = ports({ list: vi.fn(async () => page(filler(100), 5000)) })
    expect(await pushOne(p, draft({ needs_lookup: true }))).toBe('unknown')
    expect(p.list).toHaveBeenCalledTimes(MAX_LOOKUP_PAGES)
    expect(p.create).not.toHaveBeenCalled()
  })

  it('stays unknown when AutoCount accepts the document, gives no number and the lookup finds nothing', async () => {
    const p = ports({ create: vi.fn(async (): Promise<AcReply> => ({ kind: 'ok', status: 201, body: null, location: null })) })
    expect(await pushOne(p, draft())).toBe('unknown')
    expect(p.finish).toHaveBeenCalledWith('d1', 'unknown', { error: 'AutoCount accepted the document but its number could not be read' })
  })

  it('stays unknown, and sends nothing, when the lookup itself fails', async () => {
    const p = ports({ list: vi.fn(async (): Promise<AcReply> => ({ kind: 'unknown', message: 'HTTP 503' })) })
    expect(await pushOne(p, draft({ needs_lookup: true }))).toBe('unknown')
    expect(p.create).not.toHaveBeenCalled()
    expect(p.finish).toHaveBeenCalledWith('d1', 'unknown', { error: 'Could not check AutoCount for this document: HTTP 503' })
  })

  it('looks the number up when AutoCount creates the document without telling us its number', async () => {
    const p = ports({
      create: vi.fn(async (): Promise<AcReply> => ({ kind: 'ok', status: 201, body: null, location: null })),
      list: vi.fn(async () => page([{ master: { docNo: 'JV-000142', docNo2: REF } }])),
    })
    expect(await pushOne(p, draft())).toBe('posted')
    expect(p.finish).toHaveBeenCalledWith('d1', 'posted', { docNo: 'JV-000142', location: null })
  })
})

describe('pushQueue', () => {
  it('pushes one at a time with a gap, until nothing is left', async () => {
    const p = ports()
    const rows = [draft({ id: 'a' }), draft({ id: 'b' })]
    const r = await pushQueue(p, async () => rows.shift() ?? null)
    expect(r.pushed).toBe(2)
    expect(r.outcomes.posted).toBe(2)
    expect(p.sleep).toHaveBeenCalledWith(PUSH_GAP_MS)
  })

  it('stops at the rate limit and at an API key problem', async () => {
    for (const reply of [{ kind: 'rate_limited', retryAt: null }, { kind: 'auth', message: '401' }] as AcReply[]) {
      const p = ports({ create: vi.fn(async () => reply) })
      const rows = [draft({ id: 'a' }), draft({ id: 'b' })]
      const r = await pushQueue(p, async () => rows.shift() ?? null)
      expect(r.pushed).toBe(1)
      expect(rows).toHaveLength(1)
    }
  })

  it('never pushes more than its limit in one run', async () => {
    const p = ports()
    const r = await pushQueue(p, async () => draft(), 3)
    expect(r.pushed).toBe(3)
  })
})
