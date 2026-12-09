// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

const api = vi.hoisted(() => ({ fetchStatement: vi.fn() }))
vi.mock('./accountsApi', () => api)
vi.mock('../../shared/lib/supabase', () => ({ supabase: {} }))
vi.mock('../../shared/lib/procurement', () => ({ businessDateMYT: () => '2026-12-10' }))

import StatementPage from './StatementPage'

const show = (side: 'customer' | 'supplier', code = '300-T001') => render(
  <MemoryRouter initialEntries={[`/accounts/${side}s/${code}/statement`]}>
    <Routes><Route path={`/accounts/${side}s/:code/statement`} element={<StatementPage side={side} />} /></Routes>
  </MemoryRouter>,
)
const ANSWER = {
  party: { code: '300-T001', name: 'Customer One' }, from: '2026-11-01', to: '2026-12-10', opening: 50, closing: 120.5, truncated: false,
  rows: [
    { date: '2026-11-03', docNo: 'I-000001', docType: 'invoice', description: 'Coffee', debit: 100, credit: 0, balance: 150 },
    { date: '2026-11-20', docNo: 'OR-000001', docType: 'receipt', description: 'Paid', debit: 0, credit: 29.5, balance: 120.5 },
  ],
}

beforeEach(() => { api.fetchStatement.mockResolvedValue(ANSWER) })
afterEach(() => { cleanup(); vi.clearAllMocks() })

describe('StatementPage', () => {
  it('loads last month through today and shows brought forward, the rows and the balance', async () => {
    show('customer')
    await screen.findByText('Balance brought forward')
    expect(api.fetchStatement).toHaveBeenCalledWith('customer', '300-T001', '2026-11-01', '2026-12-10')
    expect((screen.getByLabelText('From') as HTMLInputElement).value).toBe('2026-11-01')
    expect((screen.getByLabelText('To') as HTMLInputElement).value).toBe('2026-12-10')
    expect(screen.getByTestId('opening').textContent).toBe('50.00')
    expect(screen.getByTestId('closing').textContent).toBe('120.50')
    expect(screen.getByTestId('closing').closest('tr')?.textContent).toContain('Balance')
    expect(screen.getByText('I-000001').closest('a')?.getAttribute('href')).toBe('/accounts/view/invoice/I-000001')
    expect(screen.getByText('OR-000001').closest('a')?.getAttribute('href')).toBe('/accounts/view/receipt/OR-000001')
    expect(screen.getByText('Receipt')).toBeTruthy()
    expect(screen.getByText('29.50')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Print' }).getAttribute('href')).toBe('/accounts/print/statement/customer/300-T001?from=2026-11-01&to=2026-12-10')
  })

  it('reloads only when Show is pressed', async () => {
    show('supplier', '400-T001')
    await screen.findByText('Balance brought forward')
    expect(api.fetchStatement).toHaveBeenCalledWith('supplier', '400-T001', '2026-11-01', '2026-12-10')
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-12-01' } })
    expect(api.fetchStatement).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: 'Show' }))
    await waitFor(() => expect(api.fetchStatement).toHaveBeenCalledWith('supplier', '400-T001', '2026-12-01', '2026-12-10'))
  })

  it('refuses a backwards or over-long period before asking', async () => {
    show('customer')
    await screen.findByText('Balance brought forward')
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-12-20' } })
    expect(screen.getByRole('alert').textContent).toBe('The start date is after the end date')
    expect((screen.getByRole('button', { name: 'Show' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2024-01-01' } })
    expect(screen.getByRole('alert').textContent).toBe('Choose a period of one year or less')
  })

  it('says when the period has more documents than can be read', async () => {
    api.fetchStatement.mockResolvedValue({ ...ANSWER, truncated: true })
    show('customer')
    expect(await screen.findByText('This period has more documents than can be read at once; choose a shorter period.')).toBeTruthy()
    expect(screen.queryByText('Balance brought forward')).toBeNull()
    expect(screen.queryByTestId('closing')).toBeNull()
    expect(screen.queryByRole('link', { name: 'Print' })).toBeNull()
  })

  it('reads a negative closing balance as credit, with the amount unsigned', async () => {
    api.fetchStatement.mockResolvedValue({ ...ANSWER, closing: -20 })
    show('customer')
    await screen.findByText('Balance brought forward')
    expect(screen.getByTestId('closing').textContent).toBe('20.00')
    expect(screen.getByTestId('closing').closest('tr')?.textContent).toContain('In credit')
    cleanup()
    show('supplier', '400-T001')
    await screen.findByText('Balance brought forward')
    expect(screen.getByTestId('closing').closest('tr')?.textContent).toContain('Paid in advance')
  })

  it('shows the function\'s refusal', async () => {
    api.fetchStatement.mockRejectedValue(new Error('AutoCount has no such customer'))
    show('customer')
    expect(await screen.findByText('AutoCount has no such customer')).toBeTruthy()
    expect(screen.queryByText('Balance brought forward')).toBeNull()
  })
})
