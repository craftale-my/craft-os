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

  it('voids a receipt through /payment', async () => {
    const p = ports()
    await pushVoid(p, voidDraft({ docType: 'receipt', docNo: 'OR-1' }))
    expect(p.voidDoc).toHaveBeenCalledWith('/payment', 'OR-1', 'Entered twice')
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
    expect(await run({ kind: 'validation', message: 'Cannot void a document that has been knocked off' }))
      .toEqual(['failed_validation', { error: 'Cannot void a document that has been knocked off' }])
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

  it('takes a missing knock-off as deleted only when an earlier attempt may have deleted it', async () => {
    const gone = { get: vi.fn(async (): Promise<AcReply> => ({ kind: 'not_found' })) }
    const first = ports(gone)
    expect(await pushVoid(first, voidDraft({ docType: 'knock_off', docNo: 'KO-1' }))).toBe('failed_validation')
    expect(first.finish).toHaveBeenCalledWith('v1', 'failed_validation', { error: 'AutoCount has no knock-off KO-1' }, 1)
    const again = ports(gone)
    expect(await pushVoid(again, voidDraft({ docType: 'knock_off', docNo: 'KO-1' }, { needs_lookup: true }))).toBe('posted')
    expect(again.finish).toHaveBeenCalledWith('v1', 'posted', { docNo: 'KO-1', location: null }, 1)
    expect(again.remove).not.toHaveBeenCalled()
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
const partyDraft = (mode: 'create' | 'edit', type: 'customer' | 'supplier' = 'customer', over: Record<string, unknown> = {}): DraftRow => ({
  id: 'p1', push_ref: 'CO-p', doc_type: type, needs_lookup: false, created_at: '2026-12-12T03:00:00.000Z', push_attempts: 2,
  payload: { mode, record: rec(over) },
})
const sent = {
  accNo: '300-A001', companyName: 'Alpha Sdn Bhd', registerNo: null, address: '1 Jalan Satu', postCode: '50000', phone1: null,
  emailAddress: null, attention: null, currencyCode: 'MYR', creditTerm: '30 Days', isActive: true,
}
const absent = { get: vi.fn(async (): Promise<AcReply> => ({ kind: 'not_found' })) }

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

  it('takes one already there with the same name as created, sending nothing', async () => {
    const p = ports({ get: vi.fn(async () => ok({ accNo: '300-A001', companyName: ' alpha sdn BHD ' })) })
    expect(await pushParty(p, partyDraft('create'))).toBe('posted')
    expect(p.create).not.toHaveBeenCalled()
    expect(p.saveParty).toHaveBeenCalled()
  })

  it('refuses a code another name already uses', async () => {
    const p = ports({ get: vi.fn(async () => ok({ accNo: '300-A001', companyName: 'Other Co' })) })
    expect(await pushParty(p, partyDraft('create'))).toBe('failed_validation')
    expect(p.finish).toHaveBeenCalledWith('p1', 'failed_validation', { error: 'Code 300-A001 is already used by "Other Co" in AutoCount' }, 2)
    expect(p.create).not.toHaveBeenCalled()
    expect(p.saveParty).not.toHaveBeenCalled()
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
  const live = { accNo: '300-A001', companyName: 'Alpha', taxRegisterNo: 'T-1', areaCode: 'KL', registerNo: 'R-1', phone1: '03-1' }

  it('overlays the form\'s fields on the live record, keeping fields the form does not own', async () => {
    const p = ports({ get: vi.fn(async () => ok(live)) })
    expect(await pushParty(p, partyDraft('edit'))).toBe('posted')
    expect(p.put).toHaveBeenCalledWith('/debtor', { code: '300-A001' }, { ...sent, taxRegisterNo: 'T-1', areaCode: 'KL' })
    expect(p.create).not.toHaveBeenCalled()
    expect(p.finish).toHaveBeenCalledWith('p1', 'posted', { docNo: '300-A001', location: null }, 2)
    expect(p.saveParty).toHaveBeenCalledWith('debtor', '300-A001', 'Alpha Sdn Bhd', true, { ...sent, taxRegisterNo: 'T-1', areaCode: 'KL' })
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
      expect(await pushParty(p, partyDraft('edit'))).toBe(outcome)
      expect(p.finish).toHaveBeenCalledWith('p1', outcome, f, 2)
      expect(p.put).not.toHaveBeenCalled()
    }
    const run = async (r: AcReply) => {
      const p = ports({ get: vi.fn(async () => ok(live)), put: vi.fn(async () => r) })
      return [await pushParty(p, partyDraft('edit')), p.finish.mock.calls[0][2]]
    }
    expect(await run({ kind: 'validation', message: 'bad' })).toEqual(['failed_validation', { error: 'bad' }])
    for (const [r, outcome, f] of refusals) expect(await run(r)).toEqual([outcome, f])
    expect(await run({ kind: 'not_found' })).toEqual(['failed_validation', { error: 'AutoCount has no customer 300-A001' }])
  })

  it('keeps posted when saving the picker row fails', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const p = ports({ get: vi.fn(async () => ok(live)), saveParty: vi.fn(async () => { throw new Error('db down') }) })
    expect(await pushParty(p, partyDraft('edit'))).toBe('posted')
    expect(p.finish).toHaveBeenCalledWith('p1', 'posted', { docNo: '300-A001', location: null }, 2)
    expect(err).toHaveBeenCalledWith('autocount push: could not save debtor 300-A001 in Craft OS: db down')
    err.mockRestore()
  })

  it('refuses a bad record, reading nothing', async () => {
    const p = ports()
    expect(await pushParty(p, partyDraft('edit', 'customer', { accNo: '' }))).toBe('failed_validation')
    expect(p.finish).toHaveBeenCalledWith('p1', 'failed_validation', { error: 'The record has no code' }, 2)
    expect(p.get).not.toHaveBeenCalled()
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
