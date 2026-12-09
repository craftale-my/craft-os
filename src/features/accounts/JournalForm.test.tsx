// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import type { AcDraft } from './types'

const api = vi.hoisted(() => ({
  fetchDraft: vi.fn(),
  fetchMaster: vi.fn(),
  saveDraft: vi.fn(),
  submitDraft: vi.fn(),
}))
vi.mock('./accountsApi', () => api)
vi.mock('../auth/AuthContext', () => ({ useAuth: () => ({ staff: { id: 'me' } }) }))
vi.mock('../../shared/lib/permissions', () => ({ useCan: () => ({ can: () => false }) }))

import JournalFormPage from './JournalForm'

const show = (path: string) => render(
  <MemoryRouter initialEntries={[path]}>
    <Routes>
      <Route path="/accounts/journal/new" element={<JournalFormPage />} />
      <Route path="/accounts/journal/:id" element={<JournalFormPage />} />
      <Route path="/accounts/journal" element={<p>journal list</p>} />
    </Routes>
  </MemoryRouter>,
)

const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })

beforeEach(() => {
  api.fetchMaster.mockImplementation(async (kind: string) =>
    kind === 'journal_type' ? [{ kind, code: 'GENERAL', name: 'General', is_active: true, source: 'manual' }]
      : kind === 'account' ? [
          { kind, code: '904-0000', name: 'SALARIES', is_active: true, source: 'autocount' },
          { kind, code: '410-0000', name: 'ACCRUALS', is_active: true, source: 'autocount' },
        ]
      : [])
  api.saveDraft.mockResolvedValue(undefined)
  api.submitDraft.mockResolvedValue(undefined)
})
afterEach(() => { cleanup(); vi.clearAllMocks() })

const fill = async () => {
  await screen.findByRole('option', { name: 'GENERAL — General' })
  type('Journal type', 'GENERAL')
  type('Description', 'December accrual')
  type('Line 1 account', '904-0000')
  type('Line 1 debit', '100')
  type('Line 2 account', '410-0000')
}

describe('JournalFormPage', () => {
  it('shows what is wrong and saves nothing when the entry does not balance', async () => {
    show('/accounts/journal/new')
    await fill()
    type('Line 2 credit', '90')
    fireEvent.click(screen.getByRole('button', { name: 'Submit for approval' }))
    expect(await screen.findByText('Debits and credits differ by 10.00')).toBeTruthy()
    expect(api.saveDraft).not.toHaveBeenCalled()
  })

  it('saves and submits a balanced entry, then returns to the list', async () => {
    show('/accounts/journal/new')
    await fill()
    type('Line 2 credit', '100')
    fireEvent.click(screen.getByRole('button', { name: 'Submit for approval' }))
    await waitFor(() => expect(api.submitDraft).toHaveBeenCalledTimes(1))
    const saved = api.saveDraft.mock.calls[0][0]
    expect(saved.docType).toBe('journal')
    expect(saved.total).toBe(100)
    expect(saved.description).toBe('December accrual')
    expect(saved.payload.details).toHaveLength(2)
    expect(api.submitDraft).toHaveBeenCalledWith(saved.id)
    expect(await screen.findByText('journal list')).toBeTruthy()
  })

  it('saves a draft without checking that it balances', async () => {
    show('/accounts/journal/new')
    await fill()
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }))
    await waitFor(() => expect(api.saveDraft).toHaveBeenCalledTimes(1))
    expect(api.submitDraft).not.toHaveBeenCalled()
  })

  it('shows a posted document read-only with its AutoCount number', async () => {
    const posted = {
      id: 'd1', status: 'posted', created_by: 'me', doc_type: 'journal', fail_kind: null, autocount_doc_no: 'JV-000140',
      reject_reason: null, last_error: null,
      payload: { master: { docDate: '2026-12-09', journalType: 'GENERAL', description: 'Done' }, details: [{ accNo: '904-0000', dr: 5 }, { accNo: '410-0000', cr: 5 }] },
    } as unknown as AcDraft
    api.fetchDraft.mockResolvedValue(posted)
    show('/accounts/journal/d1')
    expect(await screen.findByText('JV-000140')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Submit for approval' })).toBeNull()
    expect((screen.getByLabelText('Description') as HTMLInputElement).disabled).toBe(true)
  })

  it('shows why a document was rejected and lets its author edit it', async () => {
    api.fetchDraft.mockResolvedValue({
      id: 'd2', status: 'rejected', created_by: 'me', doc_type: 'journal', fail_kind: null, autocount_doc_no: null,
      reject_reason: 'Wrong account', last_error: null,
      payload: { master: { docDate: '2026-12-09', journalType: 'GENERAL', description: 'Fix me' }, details: [] },
    } as unknown as AcDraft)
    show('/accounts/journal/d2')
    expect(await screen.findByText('Wrong account')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Submit for approval' })).toBeTruthy()
  })
})
