// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import type { AcDraft } from './types'

const api = vi.hoisted(() => ({ fetchDraft: vi.fn(), fetchDocument: vi.fn(), saveDraft: vi.fn(), submitDraft: vi.fn(), sendNow: vi.fn() }))
vi.mock('./accountsApi', () => api)
vi.mock('../../shared/lib/procurement', () => ({ businessDateMYT: () => '2026-12-10' }))
vi.mock('../auth/AuthContext', () => ({ useAuth: () => ({ staff: { id: 'me' } }) }))
vi.mock('../../shared/lib/permissions', () => ({ useCan: () => ({ can: () => false }) }))

import VoidFormPage from './VoidForm'

const show = (path: string) => render(
  <MemoryRouter initialEntries={[path]}>
    <Routes>
      <Route path="/accounts/voids/new" element={<VoidFormPage />} />
      <Route path="/accounts/voids/:id" element={<VoidFormPage />} />
      <Route path="/accounts/voids" element={<p>void list</p>} />
    </Routes>
  </MemoryRouter>,
)
const INVOICE = { document: { master: { docNo: 'I-000001', docDate: '2026-12-01T00:00:00', debtorCode: '300-T001', debtorName: 'Customer One', finalTotal: 108, cancelled: false }, details: [] }, settledBy: [] }
const draft = (over: Partial<AcDraft>) => ({
  id: 'v1', doc_type: 'void', status: 'draft', created_by: 'me', fail_kind: null, reject_reason: null, last_error: null, voided_at: null,
  payload: { target: { docType: 'invoice', docNo: 'I-000001' }, voidReason: 'Wrong customer', docDate: '2026-12-10' }, ...over,
}) as AcDraft

beforeEach(() => {
  api.fetchDocument.mockResolvedValue(INVOICE)
  api.saveDraft.mockResolvedValue(undefined)
  api.submitDraft.mockResolvedValue(undefined)
  api.sendNow.mockResolvedValue(undefined)
})
afterEach(() => { cleanup(); vi.clearAllMocks() })

describe('VoidFormPage', () => {
  it('shows what will be voided and saves the void as a draft', async () => {
    show('/accounts/voids/new?type=invoice&no=I-000001')
    expect(await screen.findByText('I-000001')).toBeTruthy()
    expect(screen.getByText('300-T001 · Customer One')).toBeTruthy()
    expect(screen.getByText('2026-12-01')).toBeTruthy()
    expect(screen.getByText('108.00')).toBeTruthy()
    expect(api.fetchDocument).toHaveBeenCalledWith('invoice', 'I-000001')
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: '  Wrong customer ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }))
    await waitFor(() => expect(api.saveDraft).toHaveBeenCalledTimes(1))
    expect(api.saveDraft.mock.calls[0][0]).toMatchObject({
      docType: 'void', payload: { target: { docType: 'invoice', docNo: 'I-000001' }, voidReason: 'Wrong customer', docDate: '2026-12-10' },
      docDate: '2026-12-10', partyCode: null, total: 108, description: 'Void I-000001',
    })
    expect(api.submitDraft).not.toHaveBeenCalled()
    expect(await screen.findByText('void list')).toBeTruthy()
  })

  it('submits for approval after saving', async () => {
    show('/accounts/voids/new?type=invoice&no=I-000001')
    await screen.findByText('I-000001')
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'Duplicate' } })
    fireEvent.click(screen.getByRole('button', { name: 'Submit for approval' }))
    await waitFor(() => expect(api.submitDraft).toHaveBeenCalledTimes(1))
    expect(api.submitDraft.mock.calls[0][0]).toBe(api.saveDraft.mock.calls[0][0].id)
    await screen.findByText('void list')
    expect(api.sendNow).not.toHaveBeenCalled()
  })

  it('sends the void of a quotation without approval', async () => {
    api.fetchDocument.mockResolvedValue({ document: { master: { docNo: 'QT-000001', docDate: '2026-12-01T00:00:00', debtorName: 'Customer One', finalTotal: 55, cancelled: false }, details: [] }, settledBy: [] })
    show('/accounts/voids/new?type=quotation&no=QT-000001')
    await screen.findByText('QT-000001')
    expect(screen.getByText('Nothing is voided in AutoCount until you send it')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'Customer withdrew' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send to AutoCount' }))
    await screen.findByText('void list')
    const id = api.saveDraft.mock.calls[0][0].id
    expect(api.submitDraft).toHaveBeenCalledWith(id)
    expect(api.sendNow).toHaveBeenCalledWith(id)
  })

  it('needs a reason of at most 300 characters before it saves or submits', async () => {
    show('/accounts/voids/new?type=invoice&no=I-000001')
    await screen.findByText('I-000001')
    fireEvent.click(screen.getByRole('button', { name: 'Submit for approval' }))
    expect((await screen.findByRole('alert')).textContent).toContain('Give the reason for the void')
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }))
    expect(api.saveDraft).not.toHaveBeenCalled()
    expect((screen.getByLabelText('Reason') as HTMLTextAreaElement).maxLength).toBe(300)
  })

  it('shows a save failure', async () => {
    api.saveDraft.mockRejectedValue(new Error('A void of invoice I-000001 is already entered in Craft OS.'))
    show('/accounts/voids/new?type=invoice&no=I-000001')
    await screen.findByText('I-000001')
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'x' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }))
    expect(await screen.findByText('A void of invoice I-000001 is already entered in Craft OS.')).toBeTruthy()
  })

  it('refuses to start on a document that is already void', async () => {
    api.fetchDocument.mockResolvedValue({ document: { master: { docNo: 'I-000001', cancelled: true } }, settledBy: [] })
    show('/accounts/voids/new?type=invoice&no=I-000001')
    expect(await screen.findByText('This document is already void.')).toBeTruthy()
    expect(screen.queryByLabelText('Reason')).toBeNull()
  })

  it('says how to start a void when no document is named, and refuses a type that cannot be voided', async () => {
    show('/accounts/voids/new')
    expect(await screen.findByText('Open a document and press Void to start one.')).toBeTruthy()
    cleanup()
    show('/accounts/voids/new?type=customer&no=X')
    expect(await screen.findByText('Open a document and press Void to start one.')).toBeTruthy()
    expect(api.fetchDocument).not.toHaveBeenCalled()
  })

  it('words a knock-off\'s void as a deletion', async () => {
    api.fetchDocument.mockResolvedValue({ document: { master: { docNo: 'KO-1', accNo: '300-T001' }, details: [{ docNo: 'I-1', sourceType: 'IV', knockOffAmount: 50 }] }, settledBy: [] })
    show('/accounts/voids/new?type=knock_off&no=KO-1')
    expect(await screen.findByRole('heading', { name: 'Delete knock-off KO-1' })).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'Matched wrongly' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }))
    await waitFor(() => expect(api.saveDraft).toHaveBeenCalled())
    expect(api.saveDraft.mock.calls[0][0]).toMatchObject({ description: 'Void KO-1', total: 50, payload: { target: { docType: 'knock_off', docNo: 'KO-1' } } })
  })

  it('reopens a saved void with its reason, and lets only its author edit it', async () => {
    api.fetchDraft.mockResolvedValue(draft({ status: 'rejected', reject_reason: 'Check with the customer first' }))
    show('/accounts/voids/v1')
    expect((await screen.findByLabelText('Reason') as HTMLTextAreaElement).value).toBe('Wrong customer')
    expect(screen.getByText('Check with the customer first')).toBeTruthy()
    expect(api.fetchDocument).toHaveBeenCalledWith('invoice', 'I-000001')
    cleanup()
    api.fetchDraft.mockResolvedValue(draft({ status: 'submitted' }))
    show('/accounts/voids/v1')
    expect(((await screen.findByLabelText('Reason')) as HTMLTextAreaElement).disabled).toBe(true)
    expect(screen.queryByRole('button', { name: 'Submit for approval' })).toBeNull()
  })

  it('says so when a saved void does not exist', async () => {
    api.fetchDraft.mockResolvedValue(null)
    show('/accounts/voids/nope')
    expect(await screen.findByText('This document does not exist.')).toBeTruthy()
  })
})

describe('VoidFormPage resave', () => {
  it('keeps the stored total when the target cannot be loaded', async () => {
    api.fetchDraft.mockResolvedValue(draft({ total: 108 }))
    api.fetchDocument.mockRejectedValue(new Error('AutoCount down'))
    show('/accounts/voids/v1')
    await screen.findByLabelText('Reason')
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }))
    await waitFor(() => expect(api.saveDraft).toHaveBeenCalled())
    expect(api.saveDraft.mock.calls[0][0].total).toBe(108)
  })
})
