// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

const api = vi.hoisted(() => ({ fetchParty: vi.fn(), fetchOpenItems: vi.fn() }))
vi.mock('./accountsApi', () => api)
vi.mock('../../shared/lib/supabase', () => ({ supabase: {} }))
vi.mock('../../shared/lib/procurement', () => ({ businessDateMYT: () => '2026-12-10' }))

import PartyPage from './PartyPage'

const show = (side: 'customer' | 'supplier', path: string) => render(
  <MemoryRouter initialEntries={[path]}>
    <Routes><Route path={`/accounts/${side}s/:code`} element={<PartyPage side={side} />} /></Routes>
  </MemoryRouter>,
)
const RECORD = {
  accNo: '300-T001', companyName: 'Customer One', registerNo: '123-X', address: 'Lot 1', postCode: '50000', phone1: '03-1', emailAddress: 'a@b.my',
  attention: 'Ms Lim', currencyCode: 'MYR', creditTerm: '30 DAYS', isActive: true,
}
const item = (over: Record<string, unknown>) => ({ docNo: 'I-1', docType: 'IV', docDate: '2026-12-05', amount: 100, outstanding: 100, side: 'debit', ...over })

beforeEach(() => {
  api.fetchParty.mockResolvedValue({ record: RECORD, tax: null })
  api.fetchOpenItems.mockResolvedValue([
    item({ docNo: 'I-1', outstanding: 100 }),
    item({ docNo: 'I-2', docDate: '2026-10-01', outstanding: 50.5 }),
    item({ docNo: 'OR-1', docType: 'OR', side: 'credit', outstanding: 30 }),
  ])
})
afterEach(() => { cleanup(); vi.clearAllMocks() })

describe('PartyPage extras', () => {
  it('links to the statement and shows the TIN and registration number when the party has tax details', async () => {
    api.fetchParty.mockResolvedValue({ record: RECORD, tax: { tin: 'C2584563020', businessRegistrationNumber: '202001012345' } })
    show('customer', '/accounts/customers/300-T001')
    await screen.findByText('Customer One')
    expect(screen.getByRole('link', { name: 'Statement' }).getAttribute('href')).toBe('/accounts/customers/300-T001/statement')
    expect(screen.getByText('C2584563020')).toBeTruthy()
    expect(screen.getByText('202001012345')).toBeTruthy()
  })

  it('shows no TIN row without tax details, and links a supplier to its own statement', async () => {
    show('supplier', '/accounts/suppliers/400-T001')
    await screen.findByText('Customer One')
    expect(screen.queryByText('TIN')).toBeNull()
    expect(screen.getByRole('link', { name: 'Statement' }).getAttribute('href')).toBe('/accounts/suppliers/400-T001/statement')
  })
})

describe('PartyPage (customer)', () => {
  it('shows the live record, the total owed net of credits, buckets and the unapplied credit', async () => {
    show('customer', '/accounts/customers/300-T001')
    await screen.findByText('Customer One')
    expect(api.fetchParty).toHaveBeenCalledWith('customer', '300-T001')
    expect(api.fetchOpenItems).toHaveBeenCalledWith('300-T001', '2026-12-10')
    expect(screen.getByText('Lot 1 50000')).toBeTruthy()
    expect(screen.getByText('30 DAYS')).toBeTruthy()
    expect(screen.getByTestId('owed').textContent).toContain('120.50')
    expect(screen.getByText('Unapplied credits')).toBeTruthy()
    expect(screen.getByText('OR-1')).toBeTruthy()
    expect(screen.getByTestId('bucket-61–90').textContent).toContain('50.50')
    expect(screen.getByTestId('bucket-0–30').textContent).toContain('100.00')
  })

  it('links the open documents to their view', async () => {
    show('customer', '/accounts/customers/300-T001')
    await screen.findByText('I-1')
    expect(screen.getByRole('link', { name: 'I-1' }).getAttribute('href')).toBe('/accounts/view/invoice/I-1')
    expect(screen.getByRole('link', { name: 'OR-1' }).getAttribute('href')).toBe('/accounts/view/receipt/OR-1')
  })

  it('offers edit and the new-document buttons for this customer', async () => {
    show('customer', '/accounts/customers/300-T001')
    await screen.findByText('Customer One')
    expect(screen.getByRole('link', { name: 'Edit' }).getAttribute('href')).toBe('/accounts/customers/new?code=300-T001')
    expect(screen.getByRole('link', { name: 'New invoice' }).getAttribute('href')).toBe('/accounts/invoices/new?party=300-T001')
    expect(screen.getByRole('link', { name: 'New receipt' }).getAttribute('href')).toBe('/accounts/receipts/new?party=300-T001')
  })

  it('keeps the record when the open documents cannot be loaded', async () => {
    api.fetchOpenItems.mockRejectedValue(new Error('AutoCount is busy'))
    show('customer', '/accounts/customers/300-T001')
    await screen.findByText('Customer One')
    await screen.findByText('AutoCount is busy')
  })

  it('says so when the customer is not in AutoCount', async () => {
    api.fetchParty.mockRejectedValue(new Error('AutoCount has no such customer'))
    show('customer', '/accounts/customers/NOPE')
    await screen.findByText('AutoCount has no such customer')
    expect(api.fetchOpenItems).not.toHaveBeenCalled()
  })

  it('shows an empty state for no open documents', async () => {
    api.fetchOpenItems.mockResolvedValue([])
    show('customer', '/accounts/customers/300-T001')
    await screen.findByText('Nothing is owed.')
  })
})

describe('PartyPage (supplier)', () => {
  it('owed is credit minus debit, with supplier buttons', async () => {
    api.fetchOpenItems.mockResolvedValue([
      item({ docNo: 'PI-1', docType: 'PI', side: 'credit', outstanding: 80 }),
      item({ docNo: 'PR-1', docType: 'PR', side: 'debit', outstanding: 10 }),
    ])
    show('supplier', '/accounts/suppliers/400-T001')
    await screen.findByText('PI-1')
    expect(screen.getByTestId('owed').textContent).toContain('70.00')
    expect(screen.getByRole('link', { name: 'PI-1' }).getAttribute('href')).toBe('/accounts/view/purchase_invoice/PI-1')
    expect(screen.getByRole('link', { name: 'New purchase invoice' }).getAttribute('href')).toBe('/accounts/bills/new?party=400-T001')
    expect(screen.getByRole('link', { name: 'New payment' }).getAttribute('href')).toBe('/accounts/payments/new?party=400-T001')
    expect(screen.getByRole('link', { name: 'Edit' }).getAttribute('href')).toBe('/accounts/suppliers/new?code=400-T001')
  })
})

describe('PartyPage negative balance', () => {
  it('flips the label and shows the absolute amount (customer)', async () => {
    api.fetchOpenItems.mockResolvedValue([item({ docNo: 'I-1', outstanding: 20 }), item({ docNo: 'OR-1', docType: 'OR', side: 'credit', outstanding: 50 })])
    show('customer', '/accounts/customers/300-T001')
    await screen.findByText('I-1')
    expect(screen.getByText('In credit')).toBeTruthy()
    expect(screen.queryByText('Owes us')).toBeNull()
    expect(screen.getByTestId('owed').textContent).toBe('RM 30.00')
  })
  it('flips the label (supplier)', async () => {
    api.fetchOpenItems.mockResolvedValue([item({ docNo: 'PI-1', docType: 'PI', side: 'credit', outstanding: 10 }), item({ docNo: 'PR-1', docType: 'PR', side: 'debit', outstanding: 40 })])
    show('supplier', '/accounts/suppliers/400-T001')
    await screen.findByText('PI-1')
    expect(screen.getByText('They owe us')).toBeTruthy()
    expect(screen.getByTestId('owed').textContent).toBe('RM 30.00')
  })
})
