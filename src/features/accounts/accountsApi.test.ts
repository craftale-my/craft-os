import { afterEach, describe, expect, it, vi } from 'vitest'

const sb = vi.hoisted(() => ({ invoke: vi.fn(), chain: {} as Record<string, unknown>, result: { data: [] as unknown[], error: null as { message: string } | null } }))
vi.mock('../../shared/lib/supabase', () => {
  const chain: Record<string, unknown> = {}
  for (const m of ['select', 'eq', 'order']) chain[m] = vi.fn(() => chain)
  chain.limit = vi.fn(() => Promise.resolve(sb.result))
  sb.chain = chain
  return { supabase: { functions: { invoke: sb.invoke }, from: vi.fn(() => chain) } }
})

import { fetchAging, fetchCompanyProfile, fetchDashboard, fetchStatement, fetchDocument, fetchDraftByDocNo, fetchParty, setDocStatus } from './accountsApi'

afterEach(() => { vi.clearAllMocks(); sb.result = { data: [], error: null } })
const answer = (data: unknown) => sb.invoke.mockResolvedValue({ data, error: null })

describe('Plan 4 API calls', () => {
  it('fetches a document and what settled it, or null when AutoCount could not say', async () => {
    answer({ document: { master: { docNo: 'I-1' }, details: [] }, settledBy: [{ docNo: 'OR-1', date: '2026-12-01', amount: 10 }], basis: 'abc123' })
    expect(await fetchDocument('invoice', 'I-1')).toEqual({ document: { master: { docNo: 'I-1' }, details: [] }, settledBy: [{ docNo: 'OR-1', date: '2026-12-01', amount: 10 }], basis: 'abc123' })
    expect(sb.invoke).toHaveBeenCalledWith('autocount', { body: { action: 'get_document', docType: 'invoice', docNo: 'I-1' } })
    answer({ document: { master: {} }, settledBy: null })
    const r = await fetchDocument('invoice', 'I-1')
    expect(r.settledBy).toBeNull()
    expect(r.basis).toBe('')
  })

  it('throws the function\'s reason when it refuses', async () => {
    answer({ error: 'AutoCount has no invoice X' })
    await expect(fetchDocument('invoice', 'X')).rejects.toThrow('AutoCount has no invoice X')
  })

  it('wraps aging, party and company profile', async () => {
    answer({ rows: [{ partyCode: 'A' }], truncated: true })
    expect(await fetchAging('customer')).toEqual({ rows: [{ partyCode: 'A' }], truncated: true })
    expect(sb.invoke).toHaveBeenLastCalledWith('autocount', { body: { action: 'aging', side: 'customer' } })
    answer({ record: { accNo: '300-T001' } })
    expect(await fetchParty('supplier', '300-T001')).toEqual({ record: { accNo: '300-T001' }, tax: null })
    expect(sb.invoke).toHaveBeenLastCalledWith('autocount', { body: { action: 'get_party', side: 'supplier', code: '300-T001' } })
    answer({ record: { accNo: 'C' }, tax: { tin: 'C123' } })
    expect(await fetchParty('customer', 'C')).toEqual({ record: { accNo: 'C' }, tax: { tin: 'C123' } })
    answer({ profile: { companyName: 'Craftale' } })
    expect(await fetchCompanyProfile()).toEqual({ companyName: 'Craftale' })
    answer({})
    expect(await fetchCompanyProfile()).toEqual({})
  })

  it('sends a lost reason only with the lost status', async () => {
    answer({ ok: true })
    await setDocStatus('quotation', 'QT-1', 'lost', 'Too dear')
    expect(sb.invoke).toHaveBeenLastCalledWith('autocount', { body: { action: 'set_status', docType: 'quotation', docNo: 'QT-1', status: 'lost', lostReason: 'Too dear' } })
    await setDocStatus('quotation', 'QT-1', 'success', 'ignored')
    expect(sb.invoke).toHaveBeenLastCalledWith('autocount', { body: { action: 'set_status', docType: 'quotation', docNo: 'QT-1', status: 'success' } })
  })

  it('finds the posted draft behind a document number', async () => {
    sb.result = { data: [{ id: 'd1' }], error: null }
    expect(await fetchDraftByDocNo('invoice', 'I-1')).toEqual({ id: 'd1' })
    expect(sb.chain.eq).toHaveBeenCalledWith('autocount_doc_no', 'I-1')
    expect(sb.chain.eq).toHaveBeenCalledWith('status', 'posted')
    sb.result = { data: [], error: null }
    expect(await fetchDraftByDocNo('invoice', 'I-2')).toBeNull()
    sb.result = { data: [], error: { message: 'boom' } }
    await expect(fetchDraftByDocNo('invoice', 'I-2')).rejects.toThrow('Loading the document failed: boom')
  })

  it('asks for a statement and the dashboard', async () => {
    answer({ party: { code: 'C', name: 'N' }, rows: [] })
    expect(await fetchStatement('customer', 'C', '2026-11-01', '2026-12-10')).toEqual({ party: { code: 'C', name: 'N' }, rows: [] })
    expect(sb.invoke).toHaveBeenLastCalledWith('autocount', { body: { action: 'statement', side: 'customer', code: 'C', from: '2026-11-01', to: '2026-12-10' } })
    answer({ asOf: '2026-12-10' })
    expect(await fetchDashboard()).toEqual({ asOf: '2026-12-10' })
    expect(sb.invoke).toHaveBeenLastCalledWith('autocount', { body: { action: 'dashboard' } })
    answer({ error: 'Choose a period of one year or less' })
    await expect(fetchStatement('supplier', 'S', 'a', 'b')).rejects.toThrow('Choose a period')
  })
})
