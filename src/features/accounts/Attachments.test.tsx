// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

const api = vi.hoisted(() => ({ fetchAttachments: vi.fn(), uploadAttachment: vi.fn(), removeAttachment: vi.fn(), attachmentUrl: vi.fn() }))
vi.mock('../../shared/lib/supabase', () => ({ supabase: {} }))
vi.mock('./attachmentsApi', async (original) => ({ ...(await original<typeof import('./attachmentsApi')>()), ...api }))

import { Attachments } from './Attachments'

const BILL = { id: 'a1', draft_id: 'd1', path: 'd1/x.pdf', file_name: 'bill.pdf', mime_type: 'application/pdf', size_bytes: 2048, created_at: '2026-12-10T00:00:00Z' }
const PHOTO = { ...BILL, id: 'a2', path: 'd1/y.jpg', file_name: 'photo.jpg', mime_type: 'image/jpeg', size_bytes: 3 * 1024 * 1024 }
const pick = (...files: File[]) => fireEvent.change(screen.getByLabelText('Add a photo or PDF'), { target: { files } })
const pdf = () => new File(['x'], 'new.pdf', { type: 'application/pdf' })

beforeEach(() => {
  api.fetchAttachments.mockResolvedValue([BILL])
  api.uploadAttachment.mockResolvedValue(PHOTO)
  api.removeAttachment.mockResolvedValue(undefined)
})
afterEach(() => { cleanup(); vi.clearAllMocks() })

describe('Attachments', () => {
  it('reports busy while it uploads and again when it is done', async () => {
    let release: (v: unknown) => void = () => {}
    api.uploadAttachment.mockReturnValue(new Promise(r => { release = r }))
    const onBusy = vi.fn()
    render(<Attachments draftId="d1" editable onBusy={onBusy} />)
    await screen.findByRole('button', { name: 'Open bill.pdf' })
    pick(pdf())
    await waitFor(() => expect(onBusy).toHaveBeenLastCalledWith(true))
    release(PHOTO)
    await waitFor(() => expect(onBusy).toHaveBeenLastCalledWith(false))
  })

  it('reports busy while it removes a file', async () => {
    let release: (v?: unknown) => void = () => {}
    api.removeAttachment.mockReturnValue(new Promise(r => { release = r }))
    const onBusy = vi.fn()
    render(<Attachments draftId="d1" editable onBusy={onBusy} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Remove bill.pdf' }))
    await waitFor(() => expect(onBusy).toHaveBeenLastCalledWith(true))
    release()
    await waitFor(() => expect(onBusy).toHaveBeenLastCalledWith(false))
  })

  it('does not navigate this window when the pop-up is blocked, and offers a link instead', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    api.attachmentUrl.mockResolvedValue('https://signed/x')
    render(<Attachments draftId="d1" editable={false} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Open bill.pdf' }))
    const link = await screen.findByRole('link', { name: 'Open bill.pdf in a new tab' })
    expect(link.getAttribute('href')).toBe('https://signed/x')
    expect(link.getAttribute('target')).toBe('_blank')
    expect(link.getAttribute('rel')).toBe('noopener noreferrer')
    expect(open).toHaveBeenCalled()
    open.mockRestore()
  })

  it('lists the draft\'s files with their size, and lets the author add and remove', async () => {
    api.fetchAttachments.mockResolvedValue([BILL, PHOTO])
    render(<Attachments draftId="d1" editable />)
    expect(await screen.findByRole('button', { name: 'Open bill.pdf' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Files' })).toBeTruthy()
    expect(screen.getByText('2 KB')).toBeTruthy()
    expect(screen.getByText('3.0 MB')).toBeTruthy()
    expect(api.fetchAttachments).toHaveBeenCalledWith('d1')
    const input = screen.getByLabelText('Add a photo or PDF') as HTMLInputElement
    expect(input.accept).toBe('image/*,application/pdf')
    expect(input.multiple).toBe(true)

    fireEvent.click(screen.getByRole('button', { name: 'Remove photo.jpg' }))
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Open photo.jpg' })).toBeNull())
    expect(api.removeAttachment).toHaveBeenCalledWith(PHOTO)
  })

  it('hides add and remove when the draft is not editable', async () => {
    render(<Attachments draftId="d1" editable={false} />)
    expect(await screen.findByRole('button', { name: 'Open bill.pdf' })).toBeTruthy()
    expect(screen.queryByLabelText('Add a photo or PDF')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Remove bill.pdf' })).toBeNull()
  })

  it('renders nothing for a read-only draft without files', async () => {
    api.fetchAttachments.mockResolvedValue([])
    const { container } = render(<Attachments draftId="d1" editable={false} />)
    await waitFor(() => expect(api.fetchAttachments).toHaveBeenCalled())
    expect(container.innerHTML).toBe('')
  })

  it('refuses a .zip with the reason and uploads nothing', async () => {
    const beforeUpload = vi.fn(async () => true)
    render(<Attachments draftId="d1" editable beforeUpload={beforeUpload} />)
    await screen.findByRole('button', { name: 'Open bill.pdf' })
    pick(pdf(), new File(['x'], 'books.zip', { type: 'application/zip' }))
    expect((await screen.findByRole('alert')).textContent).toBe('books.zip is not a photo or PDF')
    expect(beforeUpload).not.toHaveBeenCalled()
    expect(api.uploadAttachment).not.toHaveBeenCalled()
  })

  it('runs beforeUpload first, then uploads and lists the new file', async () => {
    const order: string[] = []
    const beforeUpload = vi.fn(async () => { order.push('before'); return true })
    api.uploadAttachment.mockImplementation(async () => { order.push('upload'); return PHOTO })
    render(<Attachments draftId="d1" editable beforeUpload={beforeUpload} />)
    await screen.findByRole('button', { name: 'Open bill.pdf' })
    const file = pdf()
    pick(file)
    expect(await screen.findByRole('button', { name: 'Open photo.jpg' })).toBeTruthy()
    expect(order).toEqual(['before', 'upload'])
    expect(api.uploadAttachment).toHaveBeenCalledWith('d1', file)
  })

  it('uploads nothing when beforeUpload says no', async () => {
    render(<Attachments draftId="d1" editable beforeUpload={async () => false} />)
    await screen.findByRole('button', { name: 'Open bill.pdf' })
    pick(pdf())
    await waitFor(() => expect((screen.getByLabelText('Add a photo or PDF') as HTMLInputElement).disabled).toBe(false))
    expect(api.uploadAttachment).not.toHaveBeenCalled()
  })

  it('shows why an upload failed', async () => {
    api.uploadAttachment.mockRejectedValue(new Error('Uploading new.pdf failed: too big'))
    render(<Attachments draftId="d1" editable />)
    await screen.findByRole('button', { name: 'Open bill.pdf' })
    pick(pdf())
    expect((await screen.findByRole('alert')).textContent).toBe('Uploading new.pdf failed: too big')
  })

  it('shows why the list did not load', async () => {
    api.fetchAttachments.mockRejectedValue(new Error('Loading files failed: offline'))
    render(<Attachments draftId="d1" editable={false} />)
    expect((await screen.findByRole('alert')).textContent).toBe('Loading files failed: offline')
  })
})
