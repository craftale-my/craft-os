// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import type { AcDraft } from './types'

const api = vi.hoisted(() => ({ fetchDraft: vi.fn(), fetchMaster: vi.fn(), fetchParty: vi.fn(), saveDraft: vi.fn(), submitDraft: vi.fn() }))
vi.mock('./accountsApi', () => api)
vi.mock('../../shared/lib/supabase', () => ({ supabase: {} }))
vi.mock('../auth/AuthContext', () => ({ useAuth: () => ({ staff: { id: 'me' } }) }))
vi.mock('../../shared/lib/permissions', () => ({ useCan: () => ({ can: () => false }) }))
vi.mock('../../shared/lib/procurement', () => ({ businessDateMYT: () => '2026-12-10' }))

import PartyFormPage from './PartyForm'

const show = (side: 'customer' | 'supplier', path: string) => render(
  <MemoryRouter initialEntries={[path]}>
    <Routes>
      <Route path={`/accounts/${side}s/new`} element={<PartyFormPage side={side} />} />
      <Route path={`/accounts/${side}s/drafts/:id`} element={<PartyFormPage side={side} />} />
      <Route path={`/accounts/${side}s`} element={<p>{`${side} list`}</p>} />
    </Routes>
  </MemoryRouter>,
)
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
const value = (label: string) => (screen.getByLabelText(label) as HTMLInputElement).value
const draft = (over: Partial<AcDraft>) => ({
  id: 'd1', status: 'draft', created_by: 'me', doc_type: 'customer', fail_kind: null, autocount_doc_no: null, reject_reason: null, last_error: null, payload: {}, ...over,
}) as AcDraft

beforeEach(() => {
  api.fetchMaster.mockResolvedValue([{ kind: 'credit_term', code: 'C.O.D.', name: '', is_active: true, source: 'manual' }, { kind: 'credit_term', code: '30 DAYS', name: '', is_active: true, source: 'manual' }])
  api.saveDraft.mockResolvedValue(undefined)
  api.submitDraft.mockResolvedValue(undefined)
})
afterEach(() => { cleanup(); vi.clearAllMocks() })

describe('PartyFormPage', () => {
  it('shows the code upper-cased as it is typed and saves the contract payload', async () => {
    show('customer', '/accounts/customers/new')
    await screen.findByLabelText('Code')
    type('Code', '300-ab')
    expect(value('Code')).toBe('300-AB')
    type('Name', 'Ab Sdn Bhd')
    type('Phone', '03-123')
    type('Credit term', '30 DAYS')
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }))
    await waitFor(() => expect(api.saveDraft).toHaveBeenCalled())
    const arg = api.saveDraft.mock.calls[0][0]
    expect(arg).toMatchObject({ docType: 'customer', docDate: '2026-12-10', partyCode: '300-AB', total: 0, description: 'Ab Sdn Bhd' })
    expect(arg.payload).toEqual({
      mode: 'create',
      record: {
        accNo: '300-AB', companyName: 'Ab Sdn Bhd', registerNo: '', address: '', postCode: '', phone1: '03-123', emailAddress: '', attention: '',
        creditTerm: '30 DAYS', currencyCode: 'MYR', isActive: true,
      },
    })
    expect(api.submitDraft).not.toHaveBeenCalled()
    await screen.findByText('customer list')
  })

  it('submits for approval after saving', async () => {
    show('supplier', '/accounts/suppliers/new')
    await screen.findByLabelText('Code')
    type('Code', '400-z'); type('Name', 'Zed'); type('Credit term', 'C.O.D.')
    fireEvent.click(screen.getByRole('button', { name: 'Submit for approval' }))
    await waitFor(() => expect(api.submitDraft).toHaveBeenCalled())
    expect(api.saveDraft.mock.calls[0][0].docType).toBe('supplier')
    await screen.findByText('supplier list')
  })

  it('lists the server\'s refusals and saves nothing on submit', async () => {
    show('customer', '/accounts/customers/new')
    await screen.findByLabelText('Code')
    fireEvent.click(screen.getByRole('button', { name: 'Submit for approval' }))
    expect((await screen.findAllByRole('listitem')).map(li => li.textContent)).toEqual([
      'The record has no code', 'The record has no name', 'The record has no credit term',
    ])
    expect(api.saveDraft).not.toHaveBeenCalled()
  })

  it('changes an existing record: loads it live and locks the code', async () => {
    api.fetchParty.mockResolvedValue({ accNo: '300-T001', companyName: 'Customer One', address: 'Lot 1', creditTerm: '30 DAYS', isActive: true, currencyCode: 'MYR' })
    show('customer', '/accounts/customers/new?code=300-T001')
    await screen.findByDisplayValue('Customer One')
    expect(api.fetchParty).toHaveBeenCalledWith('customer', '300-T001')
    expect((screen.getByLabelText('Code') as HTMLInputElement).disabled).toBe(true)
    expect(value('Address')).toBe('Lot 1')
    fireEvent.click(screen.getByLabelText('Active'))
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }))
    await waitFor(() => expect(api.saveDraft).toHaveBeenCalled())
    const { payload } = api.saveDraft.mock.calls[0][0]
    expect(payload.mode).toBe('edit')
    expect(payload.record).toMatchObject({ accNo: '300-T001', isActive: false, address: 'Lot 1' })
  })

  it('refuses to start a change when the live record cannot be loaded', async () => {
    api.fetchParty.mockRejectedValue(new Error('AutoCount has no such customer'))
    show('customer', '/accounts/customers/new?code=NOPE')
    await screen.findByText('AutoCount has no such customer')
    expect(screen.queryByRole('button', { name: 'Save draft' })).toBeNull()
  })

  it('reopens a saved draft, with its rejection shown', async () => {
    api.fetchDraft.mockResolvedValue(draft({
      status: 'rejected', reject_reason: 'Wrong term',
      payload: { mode: 'create', record: { accNo: '300-AB', companyName: 'Ab', creditTerm: '30 DAYS', currencyCode: 'MYR', isActive: true } },
    }))
    show('customer', '/accounts/customers/drafts/d1')
    await screen.findByDisplayValue('Ab')
    expect(screen.getByText('Wrong term')).toBeTruthy()
    expect((screen.getByLabelText('Code') as HTMLInputElement).disabled).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }))
    await waitFor(() => expect(api.saveDraft).toHaveBeenCalled())
    expect(api.saveDraft.mock.calls[0][0].id).toBe('d1')
  })

  it('shows someone else\'s draft read-only', async () => {
    api.fetchDraft.mockResolvedValue(draft({
      created_by: 'other', status: 'submitted',
      payload: { mode: 'edit', record: { accNo: '300-AB', companyName: 'Ab', creditTerm: '30 DAYS', currencyCode: 'MYR', isActive: true } },
    }))
    show('customer', '/accounts/customers/drafts/d1')
    await screen.findByDisplayValue('Ab')
    expect((screen.getByLabelText('Name') as HTMLInputElement).disabled).toBe(true)
    expect(screen.queryByRole('button', { name: 'Save draft' })).toBeNull()
  })

  it('does not open a draft of the other type', async () => {
    api.fetchDraft.mockResolvedValue(draft({ doc_type: 'supplier' }))
    show('customer', '/accounts/customers/drafts/d1')
    await screen.findByText('This draft does not exist.')
  })
})
