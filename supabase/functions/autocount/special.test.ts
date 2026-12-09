import { describe, expect, it, vi } from 'vitest'
import type { AcReply } from './client.ts'
import { pushOne, type DraftRow, type PushPorts } from './push.ts'
import { pushParty, pushVoid } from './special.ts'

const ok = (body: unknown = null): AcReply => ({ kind: 'ok', status: 200, body, location: null })
const done204: AcReply = { kind: 'ok', status: 204, body: null, location: null }
const refusals: Array<[AcReply, string, Record<string, unknown>]> = [
  [{ kind: 'auth', message: '401 Unauthorized.' }, 'failed_auth', { error: '401 Unauthorized.' }],
  [{ kind: 'rate_limited', retryAt: '2026-12-12T03:01:00.000Z' }, 'rate_limited', { retryAt: '2026-12-12T03:01:00.000Z' }],
  [{ kind: 'unknown', message: 'HTTP 502' }, 'unknown', { error: 'HTTP 502' }],
]

function ports(over: Partial<PushPorts> = {}) {
  return {
    create: vi.fn(async (): Promise<AcReply> => ({ kind: 'ok', status: 201, body: null, location: null })),
    list: vi.fn(async (): Promise<AcReply> => ok({ data: [] })),
    finish: vi.fn(async () => {}),
    takenDocNos: vi.fn(async (): Promise<string[]> => []),
    sleep: vi.fn(async () => {}),
    get: vi.fn(async (): Promise<AcReply> => ok({ master: { docNo: 'I-000010', cancelled: false }, details: [] })),
    voidDoc: vi.fn(async (): Promise<AcReply> => done204),
    remove: vi.fn(async (): Promise<AcReply> => done204),
    put: vi.fn(async (): Promise<AcReply> => done204),
    saveParty: vi.fn(async () => {}),
    ...over,
  }
}

const voidDraft = (target: Record<string, unknown> = { docType: 'invoice', docNo: 'I-000010' }, over: Partial<DraftRow> = {}): DraftRow => ({
  id: 'v1', push_ref: 'CO-v', doc_type: 'void', needs_lookup: false, created_at: '2026-12-12T03:00:00.000Z', push_attempts: 1,
  payload: { target, voidReason: ' Entered twice ', docDate: '2026-12-12' },
  ...over,
})

describe('pushVoid', () => {
  it('reads the target, voids it with the reason and reports the target\'s number', async () => {
    const p = ports()
    expect(await pushVoid(p, voidDraft())).toBe('posted')
    expect(p.get).toHaveBeenCalledWith('/invoice', { docNo: 'I-000010' })
    expect(p.voidDoc).toHaveBeenCalledWith('/invoice', 'I-000010', 'Entered twice')
    expect(p.remove).not.toHaveBeenCalled()
    expect(p.finish).toHaveBeenCalledWith('v1', 'posted', { docNo: 'I-000010', location: null }, 1)
  })

  it('reports AutoCount\'s own number for the target, or the typed one when the read carries none', async () => {
    const p = ports({ get: vi.fn(async () => ok({ master: { docNo: 'I-000010', cancelled: false } })) })
    expect(await pushVoid(p, voidDraft({ docType: 'invoice', docNo: ' i-000010 ' }))).toBe('posted')
    expect(p.finish).toHaveBeenCalledWith('v1', 'posted', { docNo: 'I-000010', location: null }, 1)
    const q = ports({ get: vi.fn(async () => ok({ master: { cancelled: true } })) })
    expect(await pushVoid(q, voidDraft({ docType: 'invoice', docNo: 'i-000010' }))).toBe('posted')
    expect(q.finish).toHaveBeenCalledWith('v1', 'posted', { docNo: 'i-000010', location: null }, 1)
  })

  it('voids a receipt through /payment', async () => {
    const p = ports({ get: vi.fn(async () => ok({ master: { docNo: 'OR-1', docType: 'OR' } })) })
    expect(await pushVoid(p, voidDraft({ docType: 'receipt', docNo: 'OR-1' }))).toBe('posted')
    expect(p.voidDoc).toHaveBeenCalledWith('/payment', 'OR-1', 'Entered twice')
  })

  it('refuses to void a payment voucher as a receipt, or a receipt as a payment', async () => {
    const asPv = ports({ get: vi.fn(async () => ok({ master: { docNo: 'X-1', docType: 'PV' } })) })
    expect(await pushVoid(asPv, voidDraft({ docType: 'receipt', docNo: 'X-1' }))).toBe('failed_validation')
    expect(asPv.finish).toHaveBeenCalledWith('v1', 'failed_validation', { error: 'X-1 is not a receipt' }, 1)
    expect(asPv.voidDoc).not.toHaveBeenCalled()
    const asOr = ports({ get: vi.fn(async () => ok({ master: { docNo: 'X-1', docType: 'OR', cancelled: true } })) })
    expect(await pushVoid(asOr, voidDraft({ docType: 'payment', docNo: 'X-1' }))).toBe('failed_validation')
    expect(asOr.finish).toHaveBeenCalledWith('v1', 'failed_validation', { error: 'X-1 is not a payment' }, 1)
    const untyped = ports({ get: vi.fn(async () => ok({ master: { docNo: 'X-1' } })) })
    expect(await pushVoid(untyped, voidDraft({ docType: 'payment', docNo: 'X-1' }))).toBe('failed_validation')
  })

  it('does not send anything when the target is already void', async () => {
    const p = ports({ get: vi.fn(async () => ok({ master: { docNo: 'I-000010', cancelled: true } })) })
    expect(await pushVoid(p, voidDraft())).toBe('posted')
    expect(p.voidDoc).not.toHaveBeenCalled()
    expect(p.finish).toHaveBeenCalledWith('v1', 'posted', { docNo: 'I-000010', location: null }, 1)
  })

  it('fails when AutoCount has no such document', async () => {
    const p = ports({ get: vi.fn(async (): Promise<AcReply> => ({ kind: 'not_found' })) })
    expect(await pushVoid(p, voidDraft({ docType: 'credit_note', docNo: 'CN-9' }))).toBe('failed_validation')
    expect(p.finish).toHaveBeenCalledWith('v1', 'failed_validation', { error: 'AutoCount has no credit note CN-9' }, 1)
    expect(p.voidDoc).not.toHaveBeenCalled()
  })

  it('maps auth, rate limit and unknown on the first read, sending nothing', async () => {
    for (const [r, outcome, f] of refusals) {
      const p = ports({ get: vi.fn(async () => r) })
      expect(await pushVoid(p, voidDraft())).toBe(outcome)
      expect(p.finish).toHaveBeenCalledWith('v1', outcome, f, 1)
      expect(p.voidDoc).not.toHaveBeenCalled()
    }
  })

  it('maps every reply to the void', async () => {
    const run = async (r: AcReply) => { const p = ports({ voidDoc: vi.fn(async () => r) }); return [await pushVoid(p, voidDraft()), p.finish.mock.calls[0][2]] }
    expect(await run({ kind: 'validation', message: 'Document is locked' })).toEqual(['failed_validation', { error: 'Document is locked' }])
    const ko = await run({ kind: 'validation', message: `Can't remove account "300-T001" because it was knocked off in Knock Off Entry.` })
    expect(ko[0]).toBe('failed_validation')
    expect((ko[1] as { error: string }).error).toMatch(/^\S+ is knocked off against another document\. Delete its knock-off first, then void it\. \(AutoCount: Can't remove/)
    for (const [r, outcome, f] of refusals) expect(await run(r)).toEqual([outcome, f])
    expect(await run({ kind: 'not_found' })).toEqual(['failed_validation', { error: 'AutoCount has no invoice I-000010' }])
  })

  it('deletes a knock-off instead of voiding it', async () => {
    const p = ports({ get: vi.fn(async () => ok({ master: { docNo: 'KO-1' } })) })
    expect(await pushVoid(p, voidDraft({ docType: 'knock_off', docNo: 'KO-1' }))).toBe('posted')
    expect(p.get).toHaveBeenCalledWith('/knockoffentry', { docNo: 'KO-1' })
    expect(p.remove).toHaveBeenCalledWith('/knockoffentry', 'KO-1')
    expect(p.voidDoc).not.toHaveBeenCalled()
  })

  it('never takes a missing knock-off as deleted by itself: after an unknown answer a person decides', async () => {
    const gone = { get: vi.fn(async (): Promise<AcReply> => ({ kind: 'not_found' })) }
    const first = ports(gone)
    expect(await pushVoid(first, voidDraft({ docType: 'knock_off', docNo: 'KO-1' }))).toBe('failed_validation')
    expect(first.finish).toHaveBeenCalledWith('v1', 'failed_validation', { error: 'AutoCount has no knock-off KO-1' }, 1)
    const again = ports(gone)
    expect(await pushVoid(again, voidDraft({ docType: 'knock_off', docNo: 'KO-1' }, { needs_lookup: true }))).toBe('needs_review')
    expect(again.finish).toHaveBeenCalledWith('v1', 'needs_review',
      { error: 'AutoCount has no knock-off KO-1. If it was deleted, enter its number to mark this done.' }, 1)
    expect(again.remove).not.toHaveBeenCalled()
  })

  it('sends a refusal on a resend to a person, and keeps a first refusal a failure', async () => {
    const no: AcReply = { kind: 'validation', message: 'Document is in use' }
    const v = ports({ voidDoc: vi.fn(async () => no) })
    expect(await pushVoid(v, voidDraft(undefined, { needs_lookup: true }))).toBe('needs_review')
    expect(v.finish).toHaveBeenCalledWith('v1', 'needs_review', { error: 'AutoCount refused the void on a second attempt: Document is in use' }, 1)
    const k = ports({ get: vi.fn(async () => ok({ master: { docNo: 'KO-1' } })), remove: vi.fn(async () => no) })
    expect(await pushVoid(k, voidDraft({ docType: 'knock_off', docNo: 'KO-1' }, { needs_lookup: true }))).toBe('needs_review')
    expect(k.finish).toHaveBeenCalledWith('v1', 'needs_review', { error: 'AutoCount refused the void on a second attempt: Document is in use' }, 1)
    const first = ports({ voidDoc: vi.fn(async () => no) })
    expect(await pushVoid(first, voidDraft())).toBe('failed_validation')
    expect(first.finish).toHaveBeenCalledWith('v1', 'failed_validation', { error: 'Document is in use' }, 1)
  })

  it('maps every reply to a knock-off delete; a delete that finds nothing is done', async () => {
    const run = async (r: AcReply) => {
      const p = ports({ get: vi.fn(async () => ok({ master: { docNo: 'KO-1' } })), remove: vi.fn(async () => r) })
      return [await pushVoid(p, voidDraft({ docType: 'knock_off', docNo: 'KO-1' })), p.finish.mock.calls[0][2]]
    }
    expect(await run({ kind: 'validation', message: 'no' })).toEqual(['failed_validation', { error: 'no' }])
    for (const [r, outcome, f] of refusals) expect(await run(r)).toEqual([outcome, f])
    expect(await run({ kind: 'not_found' })).toEqual(['posted', { docNo: 'KO-1', location: null }])
  })

  it('refuses a void with no document or reason, reading nothing', async () => {
    const p = ports()
    expect(await pushVoid(p, voidDraft({ docType: 'customer', docNo: 'X' }))).toBe('failed_validation')
    expect(p.finish).toHaveBeenCalledWith('v1', 'failed_validation', { error: 'The void has no document' }, 1)
    expect(p.get).not.toHaveBeenCalled()
  })
})

const rec = (over: Record<string, unknown> = {}) => ({
  accNo: '300-a001', companyName: 'Alpha Sdn Bhd', registerNo: '', address: '1 Jalan Satu', postCode: '50000', phone1: '',
  emailAddress: '', attention: '', currencyCode: 'MYR', creditTerm: '30 Days', isActive: true, ...over,
})
const partyDraft = (
  mode: 'create' | 'edit', type: 'customer' | 'supplier' = 'customer', over: Record<string, unknown> = {},
  original: Record<string, unknown> = {}, draft: Partial<DraftRow> = {},
): DraftRow => ({
  id: 'p1', push_ref: 'CO-p', doc_type: type, needs_lookup: false, created_at: '2026-12-12T03:00:00.000Z', push_attempts: 2,
  payload: { mode, record: rec(over), ...(mode === 'edit' ? { original: rec(original) } : {}) },
  ...draft,
})
const sent = {
  accNo: '300-A001', companyName: 'Alpha Sdn Bhd', registerNo: null, address: '1 Jalan Satu', postCode: '50000', phone1: null,
  emailAddress: null, attention: null, currencyCode: 'MYR', creditTerm: '30 Days', isActive: true,
}
const absent = { get: vi.fn(async (): Promise<AcReply> => ({ kind: 'not_found' })) }
const odd: Array<[string, unknown]> = [
  ['no body', null], ['a list', [{ accNo: '300-A001' }]], ['a wrapper', { data: { accNo: '300-A001', companyName: 'Alpha Sdn Bhd' } }],
  ['another code', { accNo: '300-A002', companyName: 'Alpha Sdn Bhd' }],
]

describe('pushParty (create)', () => {
  it('creates a customer that AutoCount does not have, and saves it for pickers', async () => {
    const p = ports({ ...absent })
    expect(await pushParty(p, partyDraft('create'))).toBe('posted')
    expect(p.get).toHaveBeenCalledWith('/debtor', { code: '300-A001' })
    expect(p.create).toHaveBeenCalledWith('/debtor', sent)
    expect(p.finish).toHaveBeenCalledWith('p1', 'posted', { docNo: '300-A001', location: null }, 2)
    expect(p.saveParty).toHaveBeenCalledWith('debtor', '300-A001', 'Alpha Sdn Bhd', true, sent)
  })

  it('creates a supplier under /creditor', async () => {
    const p = ports({ get: vi.fn(async (): Promise<AcReply> => ({ kind: 'not_found' })) })
    expect(await pushParty(p, partyDraft('create', 'supplier', { accNo: '400-B001' }))).toBe('posted')
    expect(p.get).toHaveBeenCalledWith('/creditor', { code: '400-B001' })
    expect(p.create.mock.calls[0][0]).toBe('/creditor')
    expect(p.saveParty.mock.calls[0][0]).toBe('creditor')
  })

  it('takes one already there with the same name as created only after an unknown answer, sending nothing', async () => {
    const there = { get: vi.fn(async () => ok({ accNo: '300-a001 ', companyName: ' alpha sdn BHD ' })) }
    const p = ports(there)
    expect(await pushParty(p, partyDraft('create', 'customer', {}, {}, { needs_lookup: true }))).toBe('posted')
    expect(p.create).not.toHaveBeenCalled()
    expect(p.saveParty).toHaveBeenCalled()
    const q = ports(there)
    expect(await pushParty(q, partyDraft('create'))).toBe('failed_validation')
    expect(q.finish).toHaveBeenCalledWith('p1', 'failed_validation', { error: 'Code 300-A001 already exists in AutoCount' }, 2)
    expect(q.create).not.toHaveBeenCalled()
    expect(q.saveParty).not.toHaveBeenCalled()
  })

  it('refuses a code another name already uses', async () => {
    const p = ports({ get: vi.fn(async () => ok({ accNo: '300-A001', companyName: 'Other Co' })) })
    expect(await pushParty(p, partyDraft('create', 'customer', {}, {}, { needs_lookup: true }))).toBe('failed_validation')
    expect(p.finish).toHaveBeenCalledWith('p1', 'failed_validation', { error: 'Code 300-A001 is already used by "Other Co" in AutoCount' }, 2)
    expect(p.create).not.toHaveBeenCalled()
    expect(p.saveParty).not.toHaveBeenCalled()
  })

  it('answers unknown to a record that is not the one asked for, sending nothing', async () => {
    for (const [, body] of odd) {
      const p = ports({ get: vi.fn(async () => ok(body)) })
      expect(await pushParty(p, partyDraft('create', 'customer', {}, {}, { needs_lookup: true }))).toBe('unknown')
      expect(p.finish).toHaveBeenCalledWith('p1', 'unknown', { error: 'AutoCount sent an unexpected record' }, 2)
      expect(p.create).not.toHaveBeenCalled()
    }
  })

  it('refuses a new record in another currency', async () => {
    const p = ports({ ...absent })
    expect(await pushParty(p, partyDraft('create', 'customer', { currencyCode: 'USD' }))).toBe('failed_validation')
    expect(p.finish).toHaveBeenCalledWith('p1', 'failed_validation', { error: 'The record must be in MYR' }, 2)
  })

  it('maps every reply to the read and to the create', async () => {
    for (const [r, outcome, f] of refusals) {
      const p = ports({ get: vi.fn(async () => r) })
      expect(await pushParty(p, partyDraft('create'))).toBe(outcome)
      expect(p.finish).toHaveBeenCalledWith('p1', outcome, f, 2)
      expect(p.create).not.toHaveBeenCalled()
    }
    const run = async (r: AcReply) => {
      const p = ports({ get: vi.fn(async (): Promise<AcReply> => ({ kind: 'not_found' })), create: vi.fn(async () => r) })
      return [await pushParty(p, partyDraft('create')), p.finish.mock.calls[0][2], p.saveParty.mock.calls.length]
    }
    expect(await run({ kind: 'validation', message: 'Credit term not found' })).toEqual(['failed_validation', { error: 'Credit term not found' }, 0])
    for (const [r, outcome, f] of refusals) expect(await run(r)).toEqual([outcome, f, 0])
  })
})

describe('pushParty (edit)', () => {
  // As loaded into the form: rec() with the old name. The form changes the name only.
  const live = {
    accNo: '300-A001', companyName: 'Alpha', registerNo: null, address: '1 Jalan Satu', postCode: '50000', phone1: null,
    emailAddress: null, attention: null, currencyCode: 'MYR', creditTerm: '30 Days', isActive: true, taxRegisterNo: 'T-1', areaCode: 'KL',
  }
  const renamed = (over: Record<string, unknown> = {}, original: Record<string, unknown> = {}, draft: Partial<DraftRow> = {}) =>
    partyDraft('edit', 'customer', over, { companyName: 'Alpha', ...original }, draft)

  it('sends the live record with only the changed fields, keeping fields the form does not own', async () => {
    const p = ports({ get: vi.fn(async () => ok(live)) })
    expect(await pushParty(p, renamed())).toBe('posted')
    expect(p.put).toHaveBeenCalledWith('/debtor', { code: '300-A001' }, { ...live, companyName: 'Alpha Sdn Bhd' })
    expect(p.create).not.toHaveBeenCalled()
    expect(p.finish).toHaveBeenCalledWith('p1', 'posted', { docNo: '300-A001', location: null }, 2)
    expect(p.saveParty).toHaveBeenCalledWith('debtor', '300-A001', 'Alpha Sdn Bhd', true, { ...live, companyName: 'Alpha Sdn Bhd' })
  })

  it('keeps what AutoCount changed meanwhile in fields this change did not touch', async () => {
    const p = ports({ get: vi.fn(async () => ok({ ...live, phone1: '03-9999', creditTerm: '60 Days' })) })
    expect(await pushParty(p, renamed())).toBe('posted')
    expect(p.put.mock.calls[0][2]).toEqual({ ...live, phone1: '03-9999', creditTerm: '60 Days', companyName: 'Alpha Sdn Bhd' })
  })

  it('never sends the draft\'s currency', async () => {
    const p = ports({ get: vi.fn(async () => ok({ ...live, currencyCode: 'SGD' })) })
    expect(await pushParty(p, renamed({ currencyCode: 'USD' }, { currencyCode: 'USD' }))).toBe('posted')
    expect(p.put.mock.calls[0][2]).toMatchObject({ currencyCode: 'SGD', companyName: 'Alpha Sdn Bhd' })
  })

  it('compares trimmed text, blank as nothing, and booleans as they are', async () => {
    const p = ports({ get: vi.fn(async () => ok({ ...live, phone1: '  ', attention: '' })) })
    // record and original differ only in spaces and blanks: nothing changed, nothing sent.
    expect(await pushParty(p, partyDraft('edit', 'customer', { phone1: ' ' }, { phone1: null, attention: '  ', companyName: ' Alpha Sdn Bhd ' }))).toBe('posted')
    expect(p.put).not.toHaveBeenCalled()
    const q = ports({ get: vi.fn(async () => ok({ ...live, isActive: true })) })
    expect(await pushParty(q, renamed({ isActive: false }, { companyName: 'Alpha Sdn Bhd' }))).toBe('posted')
    expect(q.put.mock.calls[0][2]).toEqual({ ...live, isActive: false })
  })

  it('refuses a change to a field AutoCount changed after it was entered, sending nothing', async () => {
    const labels: Array<[string, unknown, unknown, string]> = [
      ['companyName', 'Alpha Bhd', 'Alpha Trading', 'name'], ['registerNo', 'R-2', 'R-3', 'registration number'],
      ['address', 'A2', 'A3', 'address'], ['postCode', '50001', '50002', 'postcode'], ['phone1', '03-2', '03-3', 'phone'],
      ['emailAddress', 'b@x.test', 'c@x.test', 'email'], ['attention', 'Mr B', 'Mr C', 'attention'],
      ['creditTerm', '60 Days', 'C.O.D.', 'credit term'], ['isActive', false, null, 'active flag'],
    ]
    for (const [k, mine, theirs, label] of labels) {
      const p = ports({ get: vi.fn(async () => ok({ ...live, companyName: 'Alpha Sdn Bhd', [k]: theirs })) })
      expect(await pushParty(p, partyDraft('edit', 'customer', { [k]: mine }))).toBe('failed_validation')
      expect(p.finish).toHaveBeenCalledWith('p1', 'failed_validation',
        { error: `AutoCount's ${label} changed after this was entered. Open the record again and enter the change again.` }, 2)
      expect(p.put).not.toHaveBeenCalled()
      expect(p.saveParty).not.toHaveBeenCalled()
    }
  })

  it('takes a change AutoCount already has as done, sending nothing', async () => {
    const p = ports({ get: vi.fn(async () => ok({ ...live, companyName: 'Alpha Sdn Bhd ' })) })
    expect(await pushParty(p, renamed())).toBe('posted')
    expect(p.put).not.toHaveBeenCalled()
    expect(p.finish).toHaveBeenCalledWith('p1', 'posted', { docNo: '300-A001', location: null }, 2)
    expect(p.saveParty).toHaveBeenCalledWith('debtor', '300-A001', 'Alpha Sdn Bhd ', true, { ...live, companyName: 'Alpha Sdn Bhd ' })
  })

  it('sends only what is still to do when part of the change is already there', async () => {
    const p = ports({ get: vi.fn(async () => ok({ ...live, companyName: 'Alpha Sdn Bhd' })) })
    expect(await pushParty(p, renamed({ postCode: '50100' }))).toBe('posted')
    expect(p.put.mock.calls[0][2]).toEqual({ ...live, companyName: 'Alpha Sdn Bhd', postCode: '50100' })
  })

  it('answers unknown to a record that is not the one asked for, sending nothing', async () => {
    for (const [, body] of odd) {
      const p = ports({ get: vi.fn(async () => ok(body)) })
      expect(await pushParty(p, renamed())).toBe('unknown')
      expect(p.finish).toHaveBeenCalledWith('p1', 'unknown', { error: 'AutoCount sent an unexpected record' }, 2)
      expect(p.put).not.toHaveBeenCalled()
    }
  })

  it('fails when AutoCount has no such customer or supplier', async () => {
    const p = ports({ get: vi.fn(async (): Promise<AcReply> => ({ kind: 'not_found' })) })
    expect(await pushParty(p, partyDraft('edit', 'supplier'))).toBe('failed_validation')
    expect(p.finish).toHaveBeenCalledWith('p1', 'failed_validation', { error: 'AutoCount has no supplier 300-A001' }, 2)
    expect(p.put).not.toHaveBeenCalled()
  })

  it('maps every reply to the read and to the update', async () => {
    for (const [r, outcome, f] of refusals) {
      const p = ports({ get: vi.fn(async () => r) })
      expect(await pushParty(p, renamed())).toBe(outcome)
      expect(p.finish).toHaveBeenCalledWith('p1', outcome, f, 2)
      expect(p.put).not.toHaveBeenCalled()
    }
    const run = async (r: AcReply) => {
      const p = ports({ get: vi.fn(async () => ok(live)), put: vi.fn(async () => r) })
      return [await pushParty(p, renamed()), p.finish.mock.calls[0][2]]
    }
    expect(await run({ kind: 'validation', message: 'bad' })).toEqual(['failed_validation', { error: 'bad' }])
    for (const [r, outcome, f] of refusals) expect(await run(r)).toEqual([outcome, f])
    expect(await run({ kind: 'not_found' })).toEqual(['failed_validation', { error: 'AutoCount has no customer 300-A001' }])
  })

  it('keeps posted when saving the picker row fails', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const p = ports({ get: vi.fn(async () => ok(live)), saveParty: vi.fn(async () => { throw new Error('db down') }) })
    expect(await pushParty(p, renamed())).toBe('posted')
    expect(p.finish).toHaveBeenCalledWith('p1', 'posted', { docNo: '300-A001', location: null }, 2)
    expect(err).toHaveBeenCalledWith('autocount push: could not save debtor 300-A001 in Craft OS: db down')
    err.mockRestore()
  })

  it('refuses a bad record or one with no original, reading nothing', async () => {
    const p = ports()
    expect(await pushParty(p, partyDraft('edit', 'customer', { accNo: '' }))).toBe('failed_validation')
    expect(p.finish).toHaveBeenCalledWith('p1', 'failed_validation', { error: 'The record has no code' }, 2)
    const q = ports()
    expect(await pushParty(q, { ...partyDraft('edit'), payload: { mode: 'edit', record: rec() } })).toBe('failed_validation')
    expect(q.finish).toHaveBeenCalledWith('p1', 'failed_validation', { error: 'The change does not say what it started from' }, 2)
    expect(p.get).not.toHaveBeenCalled()
    expect(q.get).not.toHaveBeenCalled()
  })
})

describe('pushOne routes the three special types', () => {
  it('never runs the reference lookup for them, even after an unknown answer', async () => {
    const p = ports()
    expect(await pushOne(p, voidDraft(undefined, { needs_lookup: true }))).toBe('posted')
    expect(p.list).not.toHaveBeenCalled()
    expect(p.voidDoc).toHaveBeenCalledTimes(1)
    const q = ports({ get: vi.fn(async () => ok({ accNo: '300-A001', companyName: 'Alpha Sdn Bhd' })) })
    expect(await pushOne(q, { ...partyDraft('create'), needs_lookup: true })).toBe('posted')
    expect(q.list).not.toHaveBeenCalled()
    expect(q.create).not.toHaveBeenCalled()
  })
})
