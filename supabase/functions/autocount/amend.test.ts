import { describe, expect, it, vi } from 'vitest'
import type { AcReply } from './client.ts'
import { fingerprint, withPushRef } from './documents.ts'
import { pushOne, type DraftRow, type PushPorts } from './push.ts'
import { pushAmend } from './special.ts'

const ok = (body: unknown = null): AcReply => ({ kind: 'ok', status: 200, body, location: null })
const done204: AcReply = { kind: 'ok', status: 204, body: null, location: null }
const refusals: Array<[AcReply, string, Record<string, unknown>]> = [
  [{ kind: 'auth', message: '401 Unauthorized.' }, 'failed_auth', { error: '401 Unauthorized.' }],
  [{ kind: 'rate_limited', retryAt: '2026-12-14T03:01:00.000Z' }, 'rate_limited', { retryAt: '2026-12-14T03:01:00.000Z' }],
  [{ kind: 'unknown', message: 'HTTP 502' }, 'unknown', { error: 'HTTP 502' }],
]

const record = (over: Record<string, unknown> = {}) => ({
  master: {
    docDate: '2026-12-09', debtorCode: '300-T001', debtorName: 'Test Customer', creditTerm: '30 Days', currencyRate: 1,
    description: 'Coffee beans', note: '', inclusiveTax: false, salesLocation: 'HQ', submitEInvoice: false, ...over,
  },
  details: [{ accNo: '500-0000', description: 'Beans 1kg', qty: 2, unitPrice: 45.5, taxCode: '', deptNo: '' }],
})
const live = (over: Record<string, unknown> = {}) => ({
  master: {
    docNo: 'I-000004', docDate: '2026-12-09T00:00:00', debtorCode: '300-T001', debtorName: 'Test Customer', creditTerm: '30 Days',
    description: 'Coffee beans', note: null, ref: 'CO-orig', salesLocation: 'HQ', inclusiveTax: false, cancelled: false, netTotal: 91, ...over,
  },
  details: [{ accNo: '500-0000', description: 'Beans 1kg', qty: 2, unitPrice: 45.5, taxCode: null, deptNo: null }],
})
const changed = record({ description: 'Coffee beans, roasted' })
const receiptRecord = {
  partyCode: '300-T001',
  master: { docDate: '2026-12-09', currencyCode: 'MYR', currencyRate: 1, journalType: 'BANK', dealWith: 'A', description: 'New' },
  details: [{ accNo: '300-T001', amount: 5 }], paymentDetails: [{ paymentMethod: 'CASH', paymentAmt: 5 }],
}

function ports(liveDoc: unknown = live(), over: Partial<PushPorts> = {}) {
  return {
    create: vi.fn(async (): Promise<AcReply> => done204),
    list: vi.fn(async (): Promise<AcReply> => ok({ data: [] })),
    finish: vi.fn(async () => {}),
    takenDocNos: vi.fn(async (): Promise<string[]> => []),
    sleep: vi.fn(async () => {}),
    get: vi.fn(async (): Promise<AcReply> => ok(liveDoc)),
    voidDoc: vi.fn(async (): Promise<AcReply> => done204),
    remove: vi.fn(async (): Promise<AcReply> => done204),
    put: vi.fn(async (): Promise<AcReply> => done204),
    saveParty: vi.fn(async () => {}),
    ...over,
  }
}

const draft = async (
  rec: unknown = changed, target: Record<string, unknown> = { docType: 'invoice', docNo: ' i-000004 ' }, over: Partial<DraftRow> = {},
  basisOf: unknown = live(),
): Promise<DraftRow> => ({
  id: 'a1', push_ref: 'CO-amend', doc_type: 'amend', needs_lookup: false, created_at: '2026-12-14T03:00:00.000Z', push_attempts: 3,
  payload: { target, basis: await fingerprint(((target.docType as string) ?? 'invoice') as 'invoice', basisOf), docDate: '2026-12-14', record: rec, before: record() },
  ...over,
})

describe('pushAmend', () => {
  it('reads the target and replaces it with the new record, keeping its number and our original reference', async () => {
    const p = ports()
    expect(await pushAmend(p, await draft())).toBe('posted')
    expect(p.get).toHaveBeenCalledWith('/invoice', { docNo: 'i-000004' })
    const body = withPushRef('invoice', changed, 'CO-orig') as { master: Record<string, unknown> }
    expect(p.put).toHaveBeenCalledWith('/invoice', { docNo: 'I-000004' }, { ...body, master: { ...body.master, docNo: 'I-000004' } })
    expect(p.finish).toHaveBeenCalledWith('a1', 'posted', { docNo: 'I-000004', location: null }, 3)
    expect(p.create).not.toHaveBeenCalled()
    expect(p.list).not.toHaveBeenCalled()
  })

  it('sends a journal and a receipt with docNo2 carried over', async () => {
    const jRecord = {
      master: { docDate: '2026-12-09', currencyCode: 'MYR', currencyRate: 1, journalType: 'GENERAL', description: 'New', note: '' },
      details: [{ accNo: '100-0000', dr: 5, cr: 0 }, { accNo: '200-0000', dr: 0, cr: 5 }],
    }
    const jLive = { master: { docNo: 'JV-1', docDate: '2026-12-09', journalType: 'GENERAL', description: 'Old', docNo2: 'CO-j' }, details: jRecord.details }
    const p = ports(jLive)
    expect(await pushAmend(p, await draft(jRecord, { docType: 'journal', docNo: 'JV-1' }, {}, jLive))).toBe('posted')
    expect(p.put.mock.calls[0][0]).toBe('/journalentry')
    expect((p.put.mock.calls[0][2] as { master: Record<string, unknown> }).master).toMatchObject({ docNo: 'JV-1', docNo2: 'CO-j', description: 'New' })

    const rRecord = receiptRecord
    const rLive = { master: { docType: 'OR', docNo: 'OR-1', docDate: '2026-12-09', dealWith: 'A', description: 'Old', docNo2: 'CO-r' }, details: rRecord.details, paymentDetails: rRecord.paymentDetails }
    const q = ports(rLive)
    expect(await pushAmend(q, await draft(rRecord, { docType: 'receipt', docNo: 'OR-1' }, {}, rLive))).toBe('posted')
    expect(q.put.mock.calls[0][0]).toBe('/payment')
    expect((q.put.mock.calls[0][2] as { master: Record<string, unknown> }).master).toMatchObject({ docType: 'OR', docNo: 'OR-1', docNo2: 'CO-r' })
  })

  it('takes a document that already holds the change as done, sending nothing (also how a resend learns it worked)', async () => {
    for (const needs_lookup of [false, true]) {
      const p = ports(live({ description: 'Coffee beans, roasted', netTotal: 91 }))
      expect(await pushAmend(p, await draft(changed, undefined, { needs_lookup }))).toBe('posted')
      expect(p.put).not.toHaveBeenCalled()
      expect(p.finish).toHaveBeenCalledWith('a1', 'posted', { docNo: 'I-000004', location: null }, 3)
    }
  })

  it('refuses when AutoCount changed the document after the change was entered; after an unknown answer a person checks', async () => {
    const moved = live({ note: 'edited in AutoCount' })
    const p = ports(moved)
    expect(await pushAmend(p, await draft())).toBe('failed_validation')
    expect(p.finish).toHaveBeenCalledWith('a1', 'failed_validation',
      { error: 'i-000004 changed in AutoCount after this was entered. Open it again and enter the change again.' }, 3)
    expect(p.put).not.toHaveBeenCalled()
    const q = ports(moved)
    expect(await pushAmend(q, await draft(undefined, undefined, { needs_lookup: true }))).toBe('needs_review')
    expect(q.finish).toHaveBeenCalledWith('a1', 'needs_review',
      { error: 'AutoCount holds neither what this change started from nor what it asked for. Check i-000004 in AutoCount.' }, 3)
    expect(q.put).not.toHaveBeenCalled()
  })

  it('sends again after an unknown answer when the document is still what the change started from', async () => {
    const p = ports()
    expect(await pushAmend(p, await draft(undefined, undefined, { needs_lookup: true }))).toBe('posted')
    expect(p.put).toHaveBeenCalledTimes(1)
  })

  it('refuses a document that was not entered in Craft OS, sending nothing', async () => {
    const msg = 'i-000004 was not entered in Craft OS. Change it in AutoCount.'
    for (const ref of ['', null, 'INV-77', 'co-orig']) {
      const p = ports(live({ ref }))
      expect(await pushAmend(p, await draft())).toBe('failed_validation')
      expect(p.finish).toHaveBeenCalledWith('a1', 'failed_validation', { error: msg }, 3)
      expect(p.put).not.toHaveBeenCalled()
    }
    const jRecord = {
      master: { docDate: '2026-12-09', currencyCode: 'MYR', currencyRate: 1, journalType: 'GENERAL', description: 'New', note: '' },
      details: [{ accNo: '100-0000', dr: 5, cr: 0 }, { accNo: '200-0000', dr: 0, cr: 5 }],
    }
    const jLive = { master: { docNo: 'JV-1', docDate: '2026-12-09', journalType: 'GENERAL', description: 'Old', docNo2: 'X-1' }, details: jRecord.details }
    const q = ports(jLive)
    expect(await pushAmend(q, await draft(jRecord, { docType: 'journal', docNo: 'JV-1' }, {}, jLive))).toBe('failed_validation')
    expect(q.finish).toHaveBeenCalledWith('a1', 'failed_validation', { error: 'JV-1 was not entered in Craft OS. Change it in AutoCount.' }, 3)
  })

  it('refuses a document with product or discount lines, sending nothing', async () => {
    const msg = 'i-000004 has product or discount lines, which cannot be changed here. Change it in AutoCount.'
    const line = { accNo: '500-0000', description: 'Beans 1kg', qty: 2, unitPrice: 45.5, taxCode: null, deptNo: null }
    for (const extra of [{ productCode: 'BEAN-1' }, { discount: '10%' }, { discount: 5 }]) {
      const doc = { ...live(), details: [line, { ...line, ...extra }] }
      const p = ports(doc)
      expect(await pushAmend(p, await draft(undefined, undefined, {}, doc))).toBe('failed_validation')
      expect(p.finish).toHaveBeenCalledWith('a1', 'failed_validation', { error: msg }, 3)
      expect(p.put).not.toHaveBeenCalled()
    }
    const blank = { ...live(), details: [{ ...line, productCode: ' ', discount: '' }, { ...line, productCode: null, discount: 0 }, { ...line, discount: '0' }] }
    const b = ports(blank)
    expect(await pushAmend(b, await draft(undefined, undefined, {}, blank))).toBe('posted') // blank product and zero discount are not refused
    expect(b.put).toHaveBeenCalledTimes(1)
  })

  it('refuses a void document, a missing one, and a receipt that is a payment voucher', async () => {
    const v = ports(live({ cancelled: true }))
    expect(await pushAmend(v, await draft())).toBe('failed_validation')
    expect(v.finish).toHaveBeenCalledWith('a1', 'failed_validation', { error: 'i-000004 is void and cannot be changed' }, 3)
    const m = ports(undefined, { get: vi.fn(async (): Promise<AcReply> => ({ kind: 'not_found' })) })
    expect(await pushAmend(m, await draft(record({ reason: 'Returned' }), { docType: 'credit_note', docNo: 'CN-9' }))).toBe('failed_validation')
    expect(m.finish).toHaveBeenCalledWith('a1', 'failed_validation', { error: 'AutoCount has no credit note CN-9' }, 3)
    const pv = ports({ master: { docType: 'PV', docNo: 'X-1' } })
    expect(await pushAmend(pv, await draft(receiptRecord, { docType: 'receipt', docNo: 'X-1' }))).toBe('failed_validation')
    expect(pv.finish).toHaveBeenCalledWith('a1', 'failed_validation', { error: 'X-1 is not a receipt' }, 3)
    for (const q of [v, m, pv]) expect(q.put).not.toHaveBeenCalled()
  })

  it('refuses a change that moves a document to another customer or supplier', async () => {
    const p = ports()
    expect(await pushAmend(p, await draft(record({ debtorCode: '300-T002' })))).toBe('failed_validation')
    expect(p.finish).toHaveBeenCalledWith('a1', 'failed_validation', { error: 'A change cannot move i-000004 to another customer' }, 3)
    expect(p.put).not.toHaveBeenCalled()
  })

  it('answers unknown to a reply that is not a document, sending nothing', async () => {
    const p = ports([live()])
    expect(await pushAmend(p, await draft())).toBe('unknown')
    expect(p.finish).toHaveBeenCalledWith('a1', 'unknown', { error: 'AutoCount sent an unexpected record' }, 3)
    expect(p.put).not.toHaveBeenCalled()
  })

  it('refuses a change its own checks refuse, reading nothing', async () => {
    const p = ports()
    expect(await pushAmend(p, await draft(record({ debtorName: '' })))).toBe('failed_validation')
    expect(p.finish).toHaveBeenCalledWith('a1', 'failed_validation', { error: 'The invoice has no customer name' }, 3)
    const q = ports()
    expect(await pushAmend(q, { ...(await draft()), payload: { target: { docType: 'knock_off', docNo: 'KO-1' }, basis: 'x', record: {} } })).toBe('failed_validation')
    expect(q.finish).toHaveBeenCalledWith('a1', 'failed_validation', { error: 'The change has no document' }, 3)
    expect(p.get).not.toHaveBeenCalled()
    expect(q.get).not.toHaveBeenCalled()
  })

  it('maps every reply to the read and to the update', async () => {
    for (const [r, outcome, f] of refusals) {
      const p = ports(undefined, { get: vi.fn(async () => r) })
      expect(await pushAmend(p, await draft())).toBe(outcome)
      expect(p.finish).toHaveBeenCalledWith('a1', outcome, f, 3)
      expect(p.put).not.toHaveBeenCalled()
    }
    const run = async (r: AcReply, needs_lookup = false) => {
      const p = ports(undefined, { put: vi.fn(async () => r) })
      return [await pushAmend(p, await draft(undefined, undefined, { needs_lookup })), p.finish.mock.calls[0][2]]
    }
    expect(await run({ kind: 'validation', message: 'Period is closed' })).toEqual(['failed_validation', { error: 'Period is closed' }])
    expect(await run({ kind: 'validation', message: 'Period is closed' }, true))
      .toEqual(['needs_review', { error: 'AutoCount refused the change on a second attempt: Period is closed' }])
    for (const [r, outcome, f] of refusals) expect(await run(r)).toEqual([outcome, f])
    expect(await run({ kind: 'not_found' })).toEqual(['failed_validation', { error: 'AutoCount has no invoice i-000004' }])
  })

  it('is what pushOne sends a change through, with no reference lookup and no knock-off', async () => {
    const p = ports()
    expect(await pushOne(p, await draft(undefined, undefined, { needs_lookup: true }))).toBe('posted')
    expect(p.list).not.toHaveBeenCalled()
    expect(p.create).not.toHaveBeenCalled()
    expect(p.put).toHaveBeenCalledTimes(1)
  })
})
