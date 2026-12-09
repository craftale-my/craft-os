// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import type { AcDraft } from './types'

const api = vi.hoisted(() => ({
  fetchDrafts: vi.fn(),
  fetchStaffNames: vi.fn(),
  approveDraft: vi.fn(),
  rejectDraft: vi.fn(),
  retryDraft: vi.fn(),
  resolveDraft: vi.fn(),
  callAutocount: vi.fn(),
}))
vi.mock('./accountsApi', () => api)
// DraftSummary shows a draft's files; this test is not about them and must not need a Supabase client.
vi.mock('./attachmentsApi', () => ({ fetchAttachments: async () => [], attachmentUrl: async () => '' }))
vi.mock('../auth/AuthContext', () => ({ useAuth: () => ({ staff: { id: 'owner' } }) }))

import ApprovalsPage from './Approvals'

const draft = (over: Partial<AcDraft>): AcDraft => ({
  id: 'd1', push_ref: 'CO-1', doc_type: 'journal', status: 'submitted', doc_date: '2026-12-09', party_code: null,
  total: 100, description: 'December accrual', created_by: 'acct', created_at: '', updated_at: '', submitted_at: '',
  approved_by: null, approved_at: null, reject_reason: null, fail_kind: null, autocount_doc_no: null, last_error: null, parent_id: null, voided_at: null,
  payload: { master: {}, details: [{ accNo: '904-0000', description: 'Salaries', dr: 100, cr: 0 }, { accNo: '410-0000', description: 'Accruals', dr: 0, cr: 100 }] },
  ...over,
})

beforeEach(() => {
  api.fetchStaffNames.mockResolvedValue({ acct: 'Aina', owner: 'Eric' })
  api.approveDraft.mockResolvedValue(undefined)
  api.rejectDraft.mockResolvedValue(undefined)
  api.retryDraft.mockResolvedValue(undefined)
  api.resolveDraft.mockResolvedValue(undefined)
  api.callAutocount.mockResolvedValue({ ok: true, data: { outcome: 'posted' } })
})
afterEach(() => { cleanup(); vi.clearAllMocks() })

const show = () => render(<MemoryRouter><ApprovalsPage /></MemoryRouter>)

describe('ApprovalsPage', () => {
  it('shows the lines and who entered the document', async () => {
    api.fetchDrafts.mockResolvedValue([draft({})])
    show()
    expect(await screen.findByText('December accrual')).toBeTruthy()
    expect(screen.getByText('Entered by Aina')).toBeTruthy()
    expect(screen.getByText('904-0000')).toBeTruthy()
  })

  it('shows an approver what a void will cancel and why, and lets a second person approve it', async () => {
    api.fetchDrafts.mockResolvedValue([draft({
      id: 'v1', doc_type: 'void', description: 'Void I-000001', total: 108,
      payload: { target: { docType: 'invoice', docNo: 'I-000001' }, voidReason: 'Wrong customer', docDate: '2026-12-10' },
    })])
    show()
    expect(await screen.findByText('Void I-000001', { selector: 'p.text-base' })).toBeTruthy()
    expect(screen.getByText('Void Invoice I-000001')).toBeTruthy()
    expect(screen.getByText('Reason: Wrong customer')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Approve' })).toBeTruthy()
  })

  it('lists documents that need checking with the ones that failed', async () => {
    api.fetchDrafts.mockResolvedValue([])
    show()
    await waitFor(() => expect(api.fetchDrafts).toHaveBeenCalledWith({ statuses: ['submitted', 'failed', 'unknown', 'needs_review'] }))
  })

  it('shows the journal type, the note, and each line\'s department and tax code', async () => {
    api.fetchDrafts.mockResolvedValue([draft({
      payload: {
        master: { journalType: 'GENERAL', note: 'Per December payroll' },
        details: [{ accNo: '904-0000', description: 'Salaries', dr: 100, cr: 0, deptNo: 'KEPONG', taxCode: 'SV-8' }, { accNo: '410-0000', cr: 100 }],
      },
    })])
    show()
    expect(await screen.findByText('Journal type GENERAL')).toBeTruthy()
    expect(screen.getByText('Per December payroll')).toBeTruthy()
    expect(screen.getByText('Dept KEPONG')).toBeTruthy()
    expect(screen.getByText('Tax SV-8')).toBeTruthy()
  })

  it('marks a document that needs checking as posted with the number found in AutoCount', async () => {
    api.fetchDrafts.mockResolvedValue([draft({ id: 'd5', status: 'needs_review', last_error: 'AutoCount accepted this document but its number could not be read.' })])
    show()
    expect(await screen.findByText('Needs checking')).toBeTruthy()
    const mark = screen.getByRole('button', { name: 'Mark as posted' }) as HTMLButtonElement
    expect(mark.disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('AutoCount document no.'), { target: { value: ' JV-000777 ' } })
    fireEvent.click(mark)
    await waitFor(() => expect(api.resolveDraft).toHaveBeenCalledWith('d5', 'mark_posted', 'JV-000777'))
    expect(api.callAutocount).not.toHaveBeenCalled()
  })

  it('sends a document that needs checking again when it is not in AutoCount', async () => {
    api.fetchDrafts.mockResolvedValue([draft({ id: 'd6', status: 'needs_review' })])
    show()
    fireEvent.click(await screen.findByRole('button', { name: 'Not in AutoCount, send again' }))
    await waitFor(() => expect(api.resolveDraft).toHaveBeenCalledWith('d6', 'send_again', null))
    await waitFor(() => expect(api.callAutocount).toHaveBeenCalledWith({ action: 'push', draftId: 'd6' }))
  })

  it('says it is being sent when the push call finds the document already claimed', async () => {
    api.fetchDrafts.mockResolvedValue([draft({})])
    api.callAutocount.mockResolvedValue({ ok: false, error: 'This document is not waiting to be sent' })
    show()
    fireEvent.click(await screen.findByRole('button', { name: 'Approve' }))
    expect(await screen.findByText('Approved. It is being sent.')).toBeTruthy()
  })

  it('gives a plain note for an outcome it does not know', async () => {
    api.fetchDrafts.mockResolvedValue([draft({})])
    api.callAutocount.mockResolvedValue({ ok: true, data: { outcome: 'something_new' } })
    show()
    fireEvent.click(await screen.findByRole('button', { name: 'Approve' }))
    expect(await screen.findByText('Approved, but AutoCount did not confirm it yet. Craft OS will check again.')).toBeTruthy()
  })

  it('approves, sends to AutoCount and reloads', async () => {
    api.fetchDrafts.mockResolvedValue([draft({})])
    show()
    fireEvent.click(await screen.findByRole('button', { name: 'Approve' }))
    await waitFor(() => expect(api.callAutocount).toHaveBeenCalledWith({ action: 'push', draftId: 'd1' }))
    expect(api.approveDraft).toHaveBeenCalledWith('d1')
    await waitFor(() => expect(api.fetchDrafts).toHaveBeenCalledTimes(2))
  })

  it('says so when the approved document did not reach AutoCount yet', async () => {
    api.fetchDrafts.mockResolvedValue([draft({})])
    api.callAutocount.mockResolvedValue({ ok: true, data: { outcome: 'unknown' } })
    show()
    fireEvent.click(await screen.findByRole('button', { name: 'Approve' }))
    expect(await screen.findByText(/Approved\. AutoCount has not confirmed it yet/)).toBeTruthy()
  })

  it('says the receipt is posted when AutoCount refused its knock-off, and where to look', async () => {
    api.fetchDrafts.mockResolvedValue([draft({ doc_type: 'receipt', payload: { master: { journalType: 'BANK' }, details: [] } })])
    api.callAutocount.mockResolvedValue({ ok: true, data: { outcome: 'posted', settlement: 'failed_validation' } })
    show()
    fireEvent.click(await screen.findByRole('button', { name: 'Approve' }))
    expect(await screen.findByText('The receipt is posted. AutoCount refused the knock-off against the invoices it settles. Look under Open Items.')).toBeTruthy()
  })

  it('says a payment\'s knock-off will be retried when AutoCount is busy', async () => {
    api.fetchDrafts.mockResolvedValue([draft({ doc_type: 'payment', payload: { master: { journalType: 'BANK' }, details: [] } })])
    api.callAutocount.mockResolvedValue({ ok: true, data: { outcome: 'posted', settlement: 'rate_limited' } })
    show()
    fireEvent.click(await screen.findByRole('button', { name: 'Approve' }))
    expect(await screen.findByText(/The payment is posted\. AutoCount is busy\. The knock-off against the bills it settles will be sent within 5 minutes/)).toBeTruthy()
  })

  it('offers no approval of a document you entered yourself', async () => {
    api.fetchDrafts.mockResolvedValue([draft({ created_by: 'owner' })])
    show()
    expect(await screen.findByText('You entered this, so someone else must approve it.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull()
  })

  it('needs a reason to reject', async () => {
    api.fetchDrafts.mockResolvedValue([draft({})])
    show()
    fireEvent.click(await screen.findByRole('button', { name: 'Reject' }))
    const box = screen.getByLabelText('Reason for rejecting')
    const confirm = screen.getByRole('button', { name: 'Confirm reject' }) as HTMLButtonElement
    expect(confirm.disabled).toBe(true)
    fireEvent.change(box, { target: { value: 'Wrong account' } })
    fireEvent.click(confirm)
    await waitFor(() => expect(api.rejectDraft).toHaveBeenCalledWith('d1', 'Wrong account'))
  })

  it('offers Retry for a push that failed on the API key, and shows what AutoCount said', async () => {
    api.fetchDrafts.mockResolvedValue([draft({ id: 'd9', status: 'failed', fail_kind: 'auth', last_error: '401 Unauthorized.' })])
    show()
    const card = (await screen.findByText('401 Unauthorized.')).closest('[data-draft]') as HTMLElement
    fireEvent.click(within(card).getByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(api.retryDraft).toHaveBeenCalledWith('d9'))
    await waitFor(() => expect(api.callAutocount).toHaveBeenCalledWith({ action: 'push', draftId: 'd9' }))
  })
})
