// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

const api = vi.hoisted(() => ({ fetchMaster: vi.fn(), fetchDrafts: vi.fn() }))
vi.mock('./accountsApi', () => api)
vi.mock('../../shared/lib/supabase', () => ({ supabase: {} }))
vi.mock('../auth/AuthContext', () => ({ useAuth: () => ({ staff: { id: 'me' } }) }))

import { CustomerListPage, SupplierListPage } from './PartyList'

const show = (ui: React.ReactElement, path: string) => render(
  <MemoryRouter initialEntries={[path]}><Routes><Route path="*" element={ui} /></Routes></MemoryRouter>,
)
const row = (kind: string, code: string, name: string, is_active = true) => ({ kind, code, name, is_active, source: 'autocount' })

beforeEach(() => {
  api.fetchMaster.mockImplementation(async (kind: string) => kind === 'debtor'
    ? [row('debtor', '300-T001', 'Customer One'), row('debtor', '300-T002', 'Bee Cafe', false)]
    : [row('creditor', '400-T001', 'Supplier One')])
  api.fetchDrafts.mockResolvedValue([])
})
afterEach(() => { cleanup(); vi.clearAllMocks() })

describe('CustomerListPage', () => {
  it('lists every customer, active or not, with a link to its page and a New customer button', async () => {
    show(<CustomerListPage />, '/accounts/customers')
    await screen.findByText('Customer One')
    expect(api.fetchMaster).toHaveBeenCalledWith('debtor', false)
    expect(screen.getByRole('link', { name: '300-T001' }).getAttribute('href')).toBe('/accounts/customers/300-T001')
    expect(screen.getByText('Inactive')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'New customer' }).getAttribute('href')).toBe('/accounts/customers/new')
  })

  it('encodes a code that is not URL safe', async () => {
    api.fetchMaster.mockResolvedValue([row('debtor', 'A/B 1', 'Odd Code')])
    show(<CustomerListPage />, '/accounts/customers')
    await screen.findByText('Odd Code')
    expect(screen.getByRole('link', { name: 'A/B 1' }).getAttribute('href')).toBe('/accounts/customers/A%2FB%201')
  })

  it('searches by code or name, ignoring case', async () => {
    show(<CustomerListPage />, '/accounts/customers')
    await screen.findByText('Customer One')
    fireEvent.change(screen.getByLabelText('Search'), { target: { value: 'bee' } })
    expect(screen.queryByText('Customer One')).toBeNull()
    expect(screen.getByText('Bee Cafe')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Search'), { target: { value: '300-t001' } })
    expect(screen.getByText('Customer One')).toBeTruthy()
  })

  it('lists changes still waiting, each linking to its draft', async () => {
    api.fetchDrafts.mockResolvedValue([
      { id: 'd1', doc_type: 'customer', status: 'submitted', party_code: '300-T001', description: 'Customer One', payload: { mode: 'edit' } },
      { id: 'd2', doc_type: 'customer', status: 'posted', party_code: '300-T009', description: 'Done', payload: { mode: 'create' } },
      { id: 'd3', doc_type: 'customer', status: 'rejected', created_by: 'me', party_code: '300-T010', description: 'Nope', payload: { mode: 'create' } },
      { id: 'd4', doc_type: 'customer', status: 'rejected', created_by: 'other', party_code: '300-T011', description: 'Theirs', payload: { mode: 'create' } },
    ])
    show(<CustomerListPage />, '/accounts/customers')
    await screen.findByText('Waiting changes')
    expect(api.fetchDrafts).toHaveBeenCalledWith(expect.objectContaining({ docType: 'customer' }))
    const link = screen.getByRole('link', { name: '300-T001 · Customer One' })
    expect(link.getAttribute('href')).toBe('/accounts/customers/drafts/d1')
    expect(screen.queryByText('Done')).toBeNull()
    expect(screen.getByRole('link', { name: '300-T010 · Nope' })).toBeTruthy()
    expect(screen.getByText('Rejected')).toBeTruthy()
    expect(screen.queryByText('300-T011 · Theirs')).toBeNull()
  })

  it('shows a load failure', async () => {
    api.fetchMaster.mockRejectedValue(new Error('Loading debtor list failed: boom'))
    show(<CustomerListPage />, '/accounts/customers')
    await screen.findByText('Loading debtor list failed: boom')
  })
})

describe('SupplierListPage', () => {
  it('uses the creditor list and supplier words', async () => {
    show(<SupplierListPage />, '/accounts/suppliers')
    await screen.findByText('Supplier One')
    expect(api.fetchMaster).toHaveBeenCalledWith('creditor', false)
    expect(screen.getByRole('link', { name: 'New supplier' }).getAttribute('href')).toBe('/accounts/suppliers/new')
    expect(screen.getByRole('link', { name: '400-T001' }).getAttribute('href')).toBe('/accounts/suppliers/400-T001')
    await waitFor(() => expect(api.fetchDrafts).toHaveBeenCalledWith(expect.objectContaining({ docType: 'supplier' })))
  })
})
