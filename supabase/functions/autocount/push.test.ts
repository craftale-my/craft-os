import { describe, expect, it, vi } from 'vitest'
import type { AcReply } from './client.ts'
import {
  pushOne, pushQueue, pushSettlement, MAX_LOOKUP_PAGES, PUSH_GAP_MS, type DraftRow, type PushPorts, type SettlePorts,
} from './push.ts'

const REF = 'CO-0123456789abcdef0123'
const draft = (over: Partial<DraftRow> = {}): DraftRow => ({
  id: 'd1', push_ref: REF, doc_type: 'journal', needs_lookup: false, created_at: '2026-12-09T03:00:00.000Z', push_attempts: 1,
  payload: {
    master: { docDate: '2026-12-09', currencyCode: 'MYR', currencyRate: 1, journalType: 'GENERAL' },
    details: [{ accNo: '904-0000', dr: 50 }, { accNo: '410-0000', cr: 50 }],
  },
  ...over,
})

const created: AcReply = { kind: 'ok', status: 201, body: null, location: 'https://x/1/journalentry?docNo=JV-000140' }
const page = (rows: unknown[], totalCount: number = rows.length): AcReply => ({ kind: 'ok', status: 200, body: { data: rows, totalCount }, location: null })
const REVIEW_ERROR = 'AutoCount accepted this document but its number could not be read. Find it in AutoCount and enter its number.'
const filler = (n: number) => Array.from({ length: n }, (_, i) => ({ master: { docNo: `JV-${i}`, docNo2: '' } }))

function ports(over: Partial<PushPorts> = {}) {
  return {
    create: vi.fn(async (): Promise<AcReply> => created),
    list: vi.fn(async (): Promise<AcReply> => page([])),
    finish: vi.fn(async () => {}),
    takenDocNos: vi.fn(async (): Promise<string[]> => []),
    sleep: vi.fn(async () => {}),
    get: vi.fn(async (): Promise<AcReply> => ({ kind: 'not_found' })),
    voidDoc: vi.fn(async (): Promise<AcReply> => ({ kind: 'unknown', message: 'not expected' })),
    remove: vi.fn(async (): Promise<AcReply> => ({ kind: 'unknown', message: 'not expected' })),
    put: vi.fn(async (): Promise<AcReply> => ({ kind: 'unknown', message: 'not expected' })),
    saveParty: vi.fn(async () => {}),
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
    expect(p.finish).toHaveBeenCalledWith('d1', 'posted', { docNo: 'JV-000140', location: 'https://x/1/journalentry?docNo=JV-000140' }, 1)
  })

  it('does not send a document that fails our own check', async () => {
    const p = ports()
    const bad = draft({ payload: { master: { docDate: '2026-12-09', currencyCode: 'MYR', currencyRate: 1, journalType: 'GENERAL' }, details: [{ accNo: 'a', dr: 1 }, { accNo: 'b', cr: 2 }] } })
    expect(await pushOne(p, bad)).toBe('failed_validation')
    expect(p.create).not.toHaveBeenCalled()
    expect(p.finish).toHaveBeenCalledWith('d1', 'failed_validation', { error: 'Debits (1.00) and credits (2.00) differ' }, 1)
  })

  it('sends an invoice to /invoice with our reference in master.ref', async () => {
    const p = ports()
    const payload = {
      master: { docDate: '2026-12-10', debtorCode: '300-T001', debtorName: 'Customer One', creditTerm: 'C.O.D.', salesLocation: 'HQ', currencyRate: 1, description: 'x', inclusiveTax: false, submitEInvoice: false },
      details: [{ accNo: '500-0000', description: 'Consulting', qty: 1, unitPrice: 40 }],
    }
    await pushOne(p, draft({ doc_type: 'invoice', payload }))
    const [path, body] = p.create.mock.calls[0] as unknown as [string, { master: Record<string, unknown> }]
    expect(path).toBe('/invoice')
    expect(body.master.ref).toBe(draft().push_ref)
    expect(body.master.docNo).toBeNull()
  })

  it('maps AutoCount\'s refusals', async () => {
    const run = async (r: AcReply) => { const p = ports({ create: vi.fn(async () => r) }); return [await pushOne(p, draft()), p.finish.mock.calls[0]] }
    expect(await run({ kind: 'validation', message: 'Account 999 not found' }))
      .toEqual(['failed_validation', ['d1', 'failed_validation', { error: 'Account 999 not found' }, 1]])
    expect(await run({ kind: 'auth', message: '401 Unauthorized.' }))
      .toEqual(['failed_auth', ['d1', 'failed_auth', { error: '401 Unauthorized.' }, 1]])
    expect(await run({ kind: 'rate_limited', retryAt: '2026-12-09T03:01:00Z' }))
      .toEqual(['rate_limited', ['d1', 'rate_limited', { retryAt: '2026-12-09T03:01:00Z' }, 1]])
    expect(await run({ kind: 'unknown', message: 'HTTP 502' }))
      .toEqual(['unknown', ['d1', 'unknown', { error: 'HTTP 502' }, 1]])
    expect(await run({ kind: 'not_found' }))
      .toEqual(['failed_validation', ['d1', 'failed_validation', { error: 'AutoCount has no such endpoint' }, 1]])
  })

  it('looks the document up first when the last answer was unknown, and does not send it again if it is there', async () => {
    const p = ports({ list: vi.fn(async () => page([{ master: { docNo: 'JV-000141', docNo2: REF } }])) })
    expect(await pushOne(p, draft({ needs_lookup: true }))).toBe('posted')
    expect(p.create).not.toHaveBeenCalled()
    const [path, body] = p.list.mock.calls[0] as unknown as [string, Record<string, unknown>]
    expect(path).toBe('/journalentry/listing')
    expect(body).toEqual({ page: 1, filter: { createdDate: { from: '2026-12-08T03:00:00.000Z' } } })
    expect(p.finish).toHaveBeenCalledWith('d1', 'posted', { docNo: 'JV-000141', location: null }, 1)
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
      expect(p.finish).toHaveBeenCalledWith('d1', 'unknown', { error: 'Could not check AutoCount for this document: unexpected listing reply' }, 1)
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

  it('asks a person when AutoCount accepts the document, gives no number and the lookup finds nothing', async () => {
    const noNumber = vi.fn(async (): Promise<AcReply> => ({ kind: 'ok', status: 201, body: null, location: null }))
    const lookups: Array<() => Promise<AcReply>> = [
      async () => page([]),
      async () => ({ kind: 'unknown', message: 'HTTP 503' }),
      async () => ({ kind: 'auth', message: '401' }),
      async () => ({ kind: 'rate_limited', retryAt: null }),
    ]
    for (const list of lookups) {
      const p = ports({ create: noNumber, list: vi.fn(list) })
      expect(await pushOne(p, draft())).toBe('needs_review')
      expect(p.finish).toHaveBeenCalledWith('d1', 'needs_review', { error: REVIEW_ERROR }, 1)
    }
  })

  it('reads the number from a relative Location', async () => {
    const p = ports({ create: vi.fn(async (): Promise<AcReply> => ({ kind: 'ok', status: 201, body: null, location: '/34225/journalentry?docNo=JV-1' })) })
    expect(await pushOne(p, draft())).toBe('posted')
    expect(p.list).not.toHaveBeenCalled()
    expect(p.finish).toHaveBeenCalledWith('d1', 'posted', { docNo: 'JV-1', location: '/34225/journalentry?docNo=JV-1' }, 1)
  })

  it('reads the number from the reply body when Location has none', async () => {
    const p = ports({ create: vi.fn(async (): Promise<AcReply> => ({ kind: 'ok', status: 200, body: { Master: { DocNo: 'JV-7' } }, location: null })) })
    expect(await pushOne(p, draft())).toBe('posted')
    expect(p.list).not.toHaveBeenCalled()
    expect(p.finish).toHaveBeenCalledWith('d1', 'posted', { docNo: 'JV-7', location: null }, 1)
  })

  it('looks a document up before its own checks, so one already in AutoCount is posted whatever they say now', async () => {
    const found = () => vi.fn(async () => page([{ master: { docNo: 'JV-000150', docNo2: REF } }]))
    const bad = draft({ needs_lookup: true, payload: { master: {}, details: [] } })
    const p = ports({ list: found() })
    expect(await pushOne(p, bad)).toBe('posted')
    expect(p.finish).toHaveBeenCalledWith('d1', 'posted', { docNo: 'JV-000150', location: null }, 1)
    const q = ports({ list: found() })
    expect(await pushOne(q, draft({ needs_lookup: true, doc_type: 'receipt' }))).toBe('posted')
    expect(q.create).not.toHaveBeenCalled()
  })

  it('refuses after the lookup when the document is absent and fails the checks', async () => {
    const p = ports()
    expect(await pushOne(p, draft({ needs_lookup: true, payload: { master: {}, details: [] } }))).toBe('failed_validation')
    expect(p.list).toHaveBeenCalledTimes(1)
    expect(p.create).not.toHaveBeenCalled()
  })

  it('searches from a day before the draft was created', async () => {
    const p = ports()
    await pushOne(p, draft({ needs_lookup: true, created_at: '2026-11-30T10:00:00.000Z' }))
    expect((p.list.mock.calls[0] as unknown as [string, { filter: unknown }])[1].filter).toEqual({ createdDate: { from: '2026-11-29T10:00:00.000Z' } })
  })

  it('maps an API key refusal or a rate limit during the lookup, and sends nothing', async () => {
    const a = ports({ list: vi.fn(async (): Promise<AcReply> => ({ kind: 'auth', message: '401 Unauthorized.' })) })
    expect(await pushOne(a, draft({ needs_lookup: true }))).toBe('failed_auth')
    expect(a.finish).toHaveBeenCalledWith('d1', 'failed_auth', { error: 'Could not check AutoCount for this document: 401 Unauthorized.' }, 1)
    expect(a.create).not.toHaveBeenCalled()
    const r = ports({ list: vi.fn(async (): Promise<AcReply> => ({ kind: 'rate_limited', retryAt: '2026-12-09T03:05:00.000Z' })) })
    expect(await pushOne(r, draft({ needs_lookup: true }))).toBe('rate_limited')
    expect(r.finish).toHaveBeenCalledWith('d1', 'rate_limited', { retryAt: '2026-12-09T03:05:00.000Z' }, 1)
    expect(r.create).not.toHaveBeenCalled()
  })

  it('passes the claim\'s attempt number to finish', async () => {
    const p = ports()
    await pushOne(p, draft({ push_attempts: 4 }))
    expect(p.finish.mock.calls[0][3]).toBe(4)
  })

  it('stays unknown, and sends nothing, when the lookup itself fails', async () => {
    const p = ports({ list: vi.fn(async (): Promise<AcReply> => ({ kind: 'unknown', message: 'HTTP 503' })) })
    expect(await pushOne(p, draft({ needs_lookup: true }))).toBe('unknown')
    expect(p.create).not.toHaveBeenCalled()
    expect(p.finish).toHaveBeenCalledWith('d1', 'unknown', { error: 'Could not check AutoCount for this document: HTTP 503' }, 1)
  })

  it('looks the number up when AutoCount creates the document without telling us its number', async () => {
    const p = ports({
      create: vi.fn(async (): Promise<AcReply> => ({ kind: 'ok', status: 201, body: null, location: null })),
      list: vi.fn(async () => page([{ master: { docNo: 'JV-000142', docNo2: REF } }])),
    })
    expect(await pushOne(p, draft())).toBe('posted')
    expect(p.finish).toHaveBeenCalledWith('d1', 'posted', { docNo: 'JV-000142', location: null }, 1)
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

// ── Plan 2: receipts, payments and knock-offs ────────────────────────────────
describe('pushOne (cash book and knock-off)', () => {
  const receiptDraft = (over: Partial<DraftRow> = {}) => draft({
    doc_type: 'receipt',
    payload: {
      master: { docDate: '2026-12-09', currencyCode: 'MYR', currencyRate: 1, journalType: 'BANK', dealWith: 'Customer One', description: 'Payment received' },
      details: [{ accNo: '300-T001', amount: 130 }],
      paymentDetails: [{ paymentMethod: 'BANK', paymentAmt: 130 }],
    },
    ...over,
  })
  const koPayload = { master: { accNo: '300-T001', docDate: '2026-12-09' }, details: [
    { docNo: 'I-000001', docType: 'IV', knockOffAmount: 130 }, { docNo: 'OR-000001', docType: 'OR', knockOffAmount: -130 },
  ] }
  const liveKo = (docNo: string) => ({ master: { accNo: '300-T001', docNo }, details: [
    { docNo: 'I-000001', sourceType: 'IV', knockOffAmount: 130 }, { docNo: 'OR-000001', sourceType: 'OR', knockOffAmount: -130 },
  ] })

  it('creates a receipt at /payment as an OR', async () => {
    const p = ports({ create: vi.fn(async (): Promise<AcReply> => ({ kind: 'ok', status: 201, body: null, location: 'https://x/1/payment?docNo=OR-000009' })) })
    expect(await pushOne(p, receiptDraft())).toBe('posted')
    const [path, body] = p.create.mock.calls[0] as unknown as [string, { master: Record<string, unknown> }]
    expect(path).toBe('/payment')
    expect(body.master.docType).toBe('OR')
    expect(body.master.docNo2).toBe(REF)
    expect(p.takenDocNos).not.toHaveBeenCalled()
  })

  it('looks a receipt up among ORs only', async () => {
    const p = ports({ list: vi.fn(async () => page([{ master: { docNo: 'OR-000009', docNo2: REF } }])) })
    expect(await pushOne(p, receiptDraft({ needs_lookup: true }))).toBe('posted')
    const [path, body] = p.list.mock.calls[0] as unknown as [string, Record<string, unknown>]
    expect(path).toBe('/payment/listing')
    expect(body.docType).toBe('OR')
    expect(p.create).not.toHaveBeenCalled()
  })

  it('creates a knock-off and reads its number from the reply', async () => {
    const p = ports({ create: vi.fn(async (): Promise<AcReply> => ({ kind: 'ok', status: 201, body: null, location: 'https://x/1/knockoffentry?docNo=KO-000003' })) })
    expect(await pushOne(p, draft({ doc_type: 'knock_off', payload: koPayload }))).toBe('posted')
    const [path, body] = p.create.mock.calls[0] as unknown as [string, Record<string, unknown>]
    expect(path).toBe('/knockoffentry')
    expect(body).toEqual({ master: { accNo: '300-T001', docDate: '2026-12-09', docNo: null }, details: koPayload.details })
  })

  it('finds an earlier knock-off by its account and lines, and does not send it again', async () => {
    const p = ports({ list: vi.fn(async () => page([liveKo('KO-000003')])) })
    expect(await pushOne(p, draft({ doc_type: 'knock_off', payload: koPayload, needs_lookup: true }))).toBe('posted')
    const [path, body] = p.list.mock.calls[0] as unknown as [string, { filter: Record<string, unknown> }]
    expect(path).toBe('/knockoffentry/listing')
    expect(body.filter.accNo).toEqual({ multiSelect: ['300-T001'] })
    expect(p.takenDocNos).toHaveBeenCalledWith('knock_off', 'd1', '300-T001')
    expect(p.create).not.toHaveBeenCalled()
    expect(p.finish).toHaveBeenCalledWith('d1', 'posted', { docNo: 'KO-000003', location: null }, 1)
  })

  it('does not take a knock-off that belongs to another draft: it sends its own', async () => {
    const p = ports({
      list: vi.fn(async () => page([liveKo('KO-000003')])),
      takenDocNos: vi.fn(async () => ['KO-000003']),
      create: vi.fn(async (): Promise<AcReply> => ({ kind: 'ok', status: 201, body: null, location: 'https://x/1/knockoffentry?docNo=KO-000004' })),
    })
    expect(await pushOne(p, draft({ doc_type: 'knock_off', payload: koPayload, needs_lookup: true }))).toBe('posted')
    expect(p.create).toHaveBeenCalledTimes(1)
    expect(p.finish).toHaveBeenCalledWith('d1', 'posted', { docNo: 'KO-000004', location: 'https://x/1/knockoffentry?docNo=KO-000004' }, 1)
  })

  it('asks a person, sending nothing, when a live knock-off has our documents but other amounts', async () => {
    const near = { master: { accNo: '300-T001', docNo: 'KO-000005' }, details: [
      { docNo: 'I-000001', sourceType: 'IV', knockOffAmount: 120 }, { docNo: 'OR-000001', sourceType: 'OR', knockOffAmount: -120 },
    ] }
    const p = ports({ list: vi.fn(async () => page([near])) })
    expect(await pushOne(p, draft({ doc_type: 'knock_off', payload: koPayload, needs_lookup: true }))).toBe('needs_review')
    expect(p.create).not.toHaveBeenCalled()
    const [, outcome, f] = p.finish.mock.calls[0] as unknown as [string, string, { error: string }]
    expect(outcome).toBe('needs_review')
    expect(f.error).toContain('KO-000005')
  })

  it('takes an exact knock-off on a later page over a near one on an earlier page', async () => {
    const near = { master: { accNo: '300-T001', docNo: 'KO-000005' }, details: [
      { docNo: 'I-000001', sourceType: 'IV', knockOffAmount: 120 }, { docNo: 'OR-000001', sourceType: 'OR', knockOffAmount: -120 },
    ] }
    const list = vi.fn()
      .mockResolvedValueOnce(page([near], 2))
      .mockResolvedValueOnce(page([liveKo('KO-000006')], 2))
    const p = ports({ list })
    expect(await pushOne(p, draft({ doc_type: 'knock_off', payload: koPayload, needs_lookup: true }))).toBe('posted')
    expect(p.finish).toHaveBeenCalledWith('d1', 'posted', { docNo: 'KO-000006', location: null }, 1)
  })

  it('refuses an unbalanced knock-off before sending', async () => {
    const p = ports()
    const bad = { ...koPayload, details: [koPayload.details[0], { docNo: 'OR-000001', docType: 'OR', knockOffAmount: -100 }] }
    expect(await pushOne(p, draft({ doc_type: 'knock_off', payload: bad }))).toBe('failed_validation')
    expect(p.create).not.toHaveBeenCalled()
  })
})

describe('pushSettlement', () => {
  const koDraft = draft({ id: 'k1', doc_type: 'knock_off', payload: { master: { accNo: '300-T001', docDate: '2026-12-09' }, details: [
    { docNo: 'I-000001', docType: 'IV', knockOffAmount: 130 }, { docNo: 'OR-000001', docType: 'OR', knockOffAmount: -130 },
  ] } })
  const settle = (over: Partial<SettlePorts> = {}) => ({
    children: vi.fn(async (): Promise<string[]> => ['k1']),
    claim: vi.fn(async (): Promise<DraftRow | null> => koDraft),
    log: vi.fn(),
    ...over,
  })

  it('sends the knock-off a posted receipt left behind and answers its outcome', async () => {
    const p = ports()
    const s = settle()
    expect(await pushSettlement(p, s, 'r1')).toBe('posted')
    expect(s.children).toHaveBeenCalledWith('r1')
    expect(s.claim).toHaveBeenCalledWith('k1')
    expect(p.sleep).toHaveBeenCalledWith(PUSH_GAP_MS)
    expect(s.log).not.toHaveBeenCalled()
  })

  it('answers null when there is nothing to settle', async () => {
    expect(await pushSettlement(ports(), settle({ children: vi.fn(async () => []) }), 'r1')).toBeNull()
  })

  it('answers unknown, and logs, when sending the knock-off throws', async () => {
    const boom = new Error('ac_finish: attempt 2 of document k1 is no longer the current one')
    for (const s of [
      settle({ children: vi.fn(async () => { throw boom }) }),
      settle({ claim: vi.fn(async () => { throw boom }) }),
    ]) {
      expect(await pushSettlement(ports(), s, 'r1')).toBe('unknown')
      expect(s.log).toHaveBeenCalledTimes(1)
      expect(String(vi.mocked(s.log).mock.calls[0][0])).toContain('no longer the current one')
    }
    const s = settle()
    expect(await pushSettlement(ports({ finish: vi.fn(async () => { throw { message: 'db down', details: 'x' } }) }), s, 'r1')).toBe('unknown')
    expect(String(vi.mocked(s.log).mock.calls[0][0])).toContain('db down')
  })
})
