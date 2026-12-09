// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

const api = vi.hoisted(() => ({ fetchStatement: vi.fn(), fetchParty: vi.fn(), fetchCompanyProfile: vi.fn() }))
vi.mock('./accountsApi', () => api)
vi.mock('../../shared/lib/supabase', () => ({ supabase: {} }))

import PrintStatementPage from './PrintStatement'

const show = (path: string) => render(
  <MemoryRouter initialEntries={[path]}>
    <Routes><Route path="/accounts/print/statement/:side/:code" element={<PrintStatementPage />} /></Routes>
  </MemoryRouter>,
)
const ANSWER = {
  party: { code: '300-T001', name: 'Customer One' }, from: '2026-11-01', to: '2026-12-10', opening: 50, closing: 120.5, truncated: false,
  rows: [{ date: '2026-11-03', docNo: 'I-000001', docType: 'invoice', description: 'Coffee', debit: 100, credit: 0, balance: 150 }],
}

beforeEach(() => {
  api.fetchStatement.mockResolvedValue(ANSWER)
  api.fetchParty.mockResolvedValue({ record: { address: 'Lot 1\nJalan A', postCode: '50000' }, tax: null })
  api.fetchCompanyProfile.mockResolvedValue({ companyName: 'Craftale Sdn Bhd', registerNo: '123-X' })
})
afterEach(() => { cleanup(); vi.clearAllMocks() })

describe('PrintStatementPage', () => {
  it('prints the company, the party and its address, the period, the rows and the balance due', async () => {
    show('/accounts/print/statement/customer/300-T001?from=2026-11-01&to=2026-12-10')
    await screen.findByText('STATEMENT OF ACCOUNT')
    expect(api.fetchStatement).toHaveBeenCalledWith('customer', '300-T001', '2026-11-01', '2026-12-10')
    expect(screen.getByText('Craftale Sdn Bhd')).toBeTruthy()
    expect(screen.getByText('Customer One')).toBeTruthy()
    expect(screen.getByText('Jalan A')).toBeTruthy()
    expect(screen.getByText('01/11/2026 to 10/12/2026')).toBeTruthy()
    expect(screen.getByText('Balance brought forward')).toBeTruthy()
    expect(screen.getByText('I-000001')).toBeTruthy()
    expect(screen.getByText('Balance due')).toBeTruthy()
    expect(screen.getByText('RM 120.50')).toBeTruthy()
  })

  it('still prints when the company profile and the party record cannot be read', async () => {
    api.fetchCompanyProfile.mockRejectedValue(new Error('no'))
    api.fetchParty.mockRejectedValue(new Error('no'))
    show('/accounts/print/statement/supplier/400-T001?from=2026-11-01&to=2026-12-10')
    await screen.findByText('STATEMENT OF ACCOUNT')
    expect(screen.getByText('Balance we owe')).toBeTruthy()
  })

  it('says in credit or paid in advance for a negative balance, with the amount unsigned', async () => {
    api.fetchStatement.mockResolvedValue({ ...ANSWER, closing: -20 })
    show('/accounts/print/statement/customer/300-T001?from=2026-11-01&to=2026-12-10')
    await screen.findByText('STATEMENT OF ACCOUNT')
    expect(screen.getByText('In credit')).toBeTruthy()
    expect(screen.getByText('RM 20.00')).toBeTruthy()
    expect(screen.queryByText('Balance due')).toBeNull()
    cleanup()
    show('/accounts/print/statement/supplier/400-T001?from=2026-11-01&to=2026-12-10')
    await screen.findByText('STATEMENT OF ACCOUNT')
    expect(screen.getByText('Paid in advance')).toBeTruthy()
  })

  it('prints only the notice when the period has too many documents', async () => {
    api.fetchStatement.mockResolvedValue({ ...ANSWER, truncated: true })
    show('/accounts/print/statement/customer/300-T001?from=2026-11-01&to=2026-12-10')
    expect(await screen.findByText('This period has more documents than can be read at once; choose a shorter period.')).toBeTruthy()
    expect(screen.queryByText('Balance brought forward')).toBeNull()
    expect(screen.queryByText('Balance due')).toBeNull()
  })

  it('refuses a bad side or a bad period without asking AutoCount', async () => {
    show('/accounts/print/statement/other/X?from=2026-11-01&to=2026-12-10')
    expect(await screen.findByText('This type of statement cannot be printed.')).toBeTruthy()
    cleanup()
    show('/accounts/print/statement/customer/X?from=2026-12-11&to=2026-12-10')
    expect(await screen.findByText('The start date is after the end date')).toBeTruthy()
    expect(api.fetchStatement).not.toHaveBeenCalled()
  })

  it('shows the function\'s refusal', async () => {
    api.fetchStatement.mockRejectedValue(new Error('AutoCount has no such customer'))
    show('/accounts/print/statement/customer/X?from=2026-11-01&to=2026-12-10')
    expect(await screen.findByText('AutoCount has no such customer')).toBeTruthy()
  })
})
