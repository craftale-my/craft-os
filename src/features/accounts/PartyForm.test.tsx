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
    api.fetchParty.mockResolvedValue({ record: { accNo: '300-T001', companyName: 'Customer One', address: 'Lot 1', creditTerm: '30 DAYS', isActive: true, currencyCode: 'MYR' }, tax: null })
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

  describe('tax details', () => {
    const live = { accNo: '300-T001', companyName: 'Customer One', address: 'Lot 1', creditTerm: '30 DAYS', isActive: true, currencyCode: 'MYR' }
    const liveTax = { name: 'Customer One Trading', tin: 'C123', address: 'Lot 1', postCode: '50000', city: 'KL', phone: '03-1', emailAddress: 'a@b.my', countryCode: 'MYS', ignored: 'x' }
    const open = () => fireEvent.click(screen.getByRole('button', { name: /Tax details \(for e-Invoice\)/ }))

    it('is collapsed and off on a new record, and sends no tax', async () => {
      show('customer', '/accounts/customers/new')
      await screen.findByLabelText('Code')
      expect(screen.queryByLabelText('TIN')).toBeNull()
      type('Code', 'ab'); type('Name', 'Ab'); type('Credit term', '30 DAYS')
      fireEvent.click(screen.getByRole('button', { name: 'Save draft' }))
      await waitFor(() => expect(api.saveDraft).toHaveBeenCalled())
      expect(api.saveDraft.mock.calls[0][0].payload).not.toHaveProperty('tax')
    })

    it('switches on with the party name and Malaysia, and refuses a submit without the required fields', async () => {
      show('supplier', '/accounts/suppliers/new')
      await screen.findByLabelText('Code')
      type('Code', 'ab'); type('Name', 'Ab Sdn Bhd'); type('Credit term', '30 DAYS')
      open()
      fireEvent.click(screen.getByLabelText('This supplier has tax details'))
      expect(value('Tax name')).toBe('Ab Sdn Bhd')
      expect(value('Country')).toBe('MYS')
      expect(value('State')).toBe('14')
      expect(screen.getAllByRole('option', { name: /^(0[1-9]|1[0-7]) / })).toHaveLength(17)
      fireEvent.click(screen.getByRole('button', { name: 'Submit for approval' }))
      expect(await screen.findByText('Tax details: the address is missing')).toBeTruthy()
      expect(screen.getByText('Tax details: the TIN is missing')).toBeTruthy()
      expect(api.saveDraft).not.toHaveBeenCalled()
      type('Tax address', 'Lot 9'); type('Post code', '50000'); type('City', 'KL'); type('Tax phone', '03-9'); type('Tax email', 'a@b.my'); type('TIN', 'C9')
      type('Identity type', 'BRN'); type('State', '10')
      fireEvent.click(screen.getByRole('button', { name: 'Save draft' }))
      await waitFor(() => expect(api.saveDraft).toHaveBeenCalled())
      const { payload } = api.saveDraft.mock.calls[0][0]
      expect(payload.tax).toMatchObject({ name: 'Ab Sdn Bhd', tin: 'C9', identityType: 'BRN', stateCode: '10', address: 'Lot 9', postCode: '50000', city: 'KL', countryCode: 'MYS', phone: '03-9', emailAddress: 'a@b.my' })
      expect(payload).not.toHaveProperty('taxOriginal')
    })

    it('loads the live tax details on a change and sends taxOriginal beside the edited tax', async () => {
      api.fetchParty.mockResolvedValue({ record: live, tax: liveTax })
      show('customer', '/accounts/customers/new?code=300-T001')
      await screen.findByDisplayValue('Customer One')
      expect(value('TIN')).toBe('C123')
      type('Tax phone', '03-9')
      fireEvent.click(screen.getByRole('button', { name: 'Save draft' }))
      await waitFor(() => expect(api.saveDraft).toHaveBeenCalled())
      const { payload } = api.saveDraft.mock.calls[0][0]
      expect(payload.tax.tin).toBe('C123')
      expect(payload.tax.phone).toBe('03-9')
      expect(payload.taxOriginal.tin).toBe('C123')
      expect(payload.taxOriginal).not.toHaveProperty('ignored')
    })

    it('keeps a loaded state that is not in the list selectable as itself', async () => {
      api.fetchParty.mockResolvedValue({ record: live, tax: { ...liveTax, stateCode: 'Selangor' } })
      show('customer', '/accounts/customers/new?code=300-T001')
      await screen.findByDisplayValue('Customer One')
      expect(value('State')).toBe('Selangor')
      expect(screen.getByRole('option', { name: 'Selangor' })).toBeTruthy()
    })

    it('shows existing tax details always, with no off switch and a read-only TIN', async () => {
      api.fetchParty.mockResolvedValue({ record: live, tax: liveTax })
      show('customer', '/accounts/customers/new?code=300-T001')
      await screen.findByDisplayValue('Customer One')
      expect(screen.queryByLabelText('This customer has tax details')).toBeNull()
      expect(screen.queryByRole('button', { name: /Tax details \(for e-Invoice\)/ })).toBeNull()
      expect((screen.getByLabelText('TIN') as HTMLInputElement).readOnly).toBe(true)
      expect((screen.getByLabelText('Tax phone') as HTMLInputElement).readOnly).toBe(false)
    })

    it('opens a saved change that carries taxOriginal without tax, with the tax details shown', async () => {
      api.fetchDraft.mockResolvedValue(draft({
        payload: { mode: 'edit', record: { accNo: '300-AB', companyName: 'Ab', creditTerm: '30 DAYS', currencyCode: 'MYR', isActive: true }, taxOriginal: liveTax },
      }))
      show('customer', '/accounts/customers/drafts/d1')
      await screen.findByDisplayValue('Ab')
      expect(value('TIN')).toBe('C123')
    })

    it('keeps what was typed when a new party\'s tax switch goes off and on again', async () => {
      show('supplier', '/accounts/suppliers/new')
      await screen.findByLabelText('Code')
      open()
      fireEvent.click(screen.getByLabelText('This supplier has tax details'))
      type('TIN', 'C777'); type('Tax address', 'Lot 3')
      fireEvent.click(screen.getByLabelText('This supplier has tax details'))
      expect(screen.queryByLabelText('TIN')).toBeNull()
      fireEvent.click(screen.getByLabelText('This supplier has tax details'))
      expect(value('TIN')).toBe('C777')
      expect(value('Tax address')).toBe('Lot 3')
    })

    it('reopens a saved draft with its tax details', async () => {
      api.fetchDraft.mockResolvedValue(draft({
        payload: { mode: 'create', record: { accNo: '300-AB', companyName: 'Ab', creditTerm: '30 DAYS', currencyCode: 'MYR', isActive: true }, tax: liveTax },
      }))
      show('customer', '/accounts/customers/drafts/d1')
      await screen.findByDisplayValue('Ab')
      expect(value('TIN')).toBe('C123')
    })
  })
})
