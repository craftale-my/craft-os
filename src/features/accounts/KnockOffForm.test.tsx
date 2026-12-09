// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import type { AcDraft } from './types'

const api = vi.hoisted(() => ({ fetchDraft: vi.fn(), fetchMaster: vi.fn(), fetchOpenItems: vi.fn(), saveDraft: vi.fn(), submitDraft: vi.fn() }))
vi.mock('./accountsApi', () => api)
vi.mock('../auth/AuthContext', () => ({ useAuth: () => ({ staff: { id: 'me' } }) }))

import KnockOffFormPage from './KnockOffForm'

const show = (path: string) => render(
  <MemoryRouter initialEntries={[path]}>
    <Routes>
      <Route path="/accounts/knockoffs/new" element={<KnockOffFormPage />} />
      <Route path="/accounts/knockoffs/:id" element={<KnockOffFormPage />} />
      <Route path="/accounts/knockoffs" element={<p>knock-off list</p>} />
    </Routes>
  </MemoryRouter>,
)
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })

beforeEach(() => {
  api.fetchMaster.mockImplementation(async (kind: string) =>
    kind === 'debtor' ? [{ kind, code: '300-T001', name: 'Customer One', is_active: true, source: 'autocount' }] : [])
  api.fetchOpenItems.mockResolvedValue([
    { docNo: 'I-000002', docType: 'IV', docDate: '2026-12-02', amount: 60, outstanding: 30, side: 'debit' },
    { docNo: 'OR-000002', docType: 'OR', docDate: '2026-12-04', amount: -30, outstanding: 30, side: 'credit' },
  ])
  api.saveDraft.mockResolvedValue(undefined)
  api.submitDraft.mockResolvedValue(undefined)
})
afterEach(() => { cleanup(); vi.clearAllMocks() })

describe('KnockOffFormPage', () => {
  it('loads the account\'s open documents and submits a balanced knock-off', async () => {
    show('/accounts/knockoffs/new')
    await screen.findByLabelText('Customer or supplier')
    type('Customer or supplier', '300-T001')
    type(((await screen.findByLabelText('Knock off I-000002')) as HTMLInputElement).getAttribute('aria-label')!, '30')
    type('Knock off OR-000002', '30')
    fireEvent.click(screen.getByRole('button', { name: 'Submit for approval' }))
    await waitFor(() => expect(api.submitDraft).toHaveBeenCalledTimes(1))
    const saved = api.saveDraft.mock.calls[0][0]
    expect(saved.docType).toBe('knock_off')
    expect(saved.partyCode).toBe('300-T001')
    expect(saved.payload.details.map((l: { docNo: string; knockOffAmount: number }) => [l.docNo, l.knockOffAmount])).toEqual([['I-000002', 30], ['OR-000002', -30]])
    expect(await screen.findByText('knock-off list')).toBeTruthy()
  })

  it('refuses sides that differ and saves nothing', async () => {
    show('/accounts/knockoffs/new')
    await screen.findByLabelText('Customer or supplier')
    type('Customer or supplier', '300-T001')
    await screen.findByLabelText('Knock off I-000002')
    type('Knock off I-000002', '30')
    type('Knock off OR-000002', '20')
    fireEvent.click(screen.getByRole('button', { name: 'Submit for approval' }))
    expect(await screen.findByText('Debits (30.00) and credits (20.00) differ')).toBeTruthy()
    expect(api.saveDraft).not.toHaveBeenCalled()
  })

  it('says so when nothing is open', async () => {
    api.fetchOpenItems.mockResolvedValue([])
    show('/accounts/knockoffs/new')
    await screen.findByLabelText('Customer or supplier')
    type('Customer or supplier', '300-T001')
    expect(await screen.findByText('Nothing is open on this account.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Submit for approval' })).toBeNull()
  })

  it('shows a knock-off the system created, read-only, with where it came from', async () => {
    api.fetchDraft.mockResolvedValue({
      id: 'k1', status: 'posted', created_by: 'someone', doc_type: 'knock_off', fail_kind: null, autocount_doc_no: 'KO-000005', reject_reason: null, last_error: null, parent_id: 'p1',
      payload: { master: { accNo: '300-T001', docDate: '2026-12-09' }, details: [{ docNo: 'I-000001', docType: 'IV', knockOffAmount: 100 }, { docNo: 'OR-000001', docType: 'OR', knockOffAmount: -100 }] },
    } as unknown as AcDraft)
    show('/accounts/knockoffs/k1')
    expect(await screen.findByText('KO-000005')).toBeTruthy()
    expect((screen.getByLabelText('Knock off I-000001') as HTMLInputElement).disabled).toBe(true)
    expect(api.fetchOpenItems).not.toHaveBeenCalled()
  })
})
