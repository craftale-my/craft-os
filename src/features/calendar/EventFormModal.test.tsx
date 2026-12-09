// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'
import type { CalendarEvent, EventException } from './types'

const h = vi.hoisted(() => ({ api: { saveEvent: vi.fn(), restoreOccurrence: vi.fn() } }))
vi.mock('./api', () => h.api)

const { EventFormModal } = await import('./EventFormModal')

const BRANCHES = [{ id: 'b1', name: 'Cheras', is_active: true }, { id: 'b2', name: 'Kepong', is_active: true }]
const OPS: CalendarEvent = {
  id: 'e1', kind: 'meeting', title: 'Operation Hit Meeting', branch_id: null,
  starts_on: '2027-01-04', ends_on: null, all_day: true, start_time: null, end_time: null,
  location: null, notes: null, repeat_rule: 'biweekly', repeat_until: null,
  created_by: null, created_at: '', updated_at: '',
}

function renderForm(event: CalendarEvent | null = null, exceptions: EventException[] = []) {
  const onClose = vi.fn(); const onSaved = vi.fn()
  render(<EventFormModal event={event} defaultDate="2027-01-15" branches={BRANCHES} exceptions={exceptions} onClose={onClose} onSaved={onSaved} />)
  return { onClose, onSaved }
}

beforeEach(() => {
  h.api.saveEvent.mockResolvedValue({ ok: true })
  h.api.restoreOccurrence.mockResolvedValue({ ok: true })
})
afterEach(() => { cleanup(); vi.clearAllMocks() })

const TIMED_OPS: CalendarEvent = { ...OPS, all_day: false, start_time: '10:00:00', end_time: '11:00:00' }
const CANCELLED: EventException = { event_id: 'e1', occurrence_date: '2027-01-18', is_cancelled: true, moved_to: null, start_time: null, end_time: null }

describe('EventFormModal', () => {
  it('adds an event on the default date', async () => {
    const { onSaved } = renderForm()
    expect((screen.getByLabelText('Date') as HTMLInputElement).value).toBe('2027-01-15')
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Product and Marketing Meeting' } })
    fireEvent.change(screen.getByLabelText('Repeat'), { target: { value: 'biweekly' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(onSaved).toHaveBeenCalled())
    expect(h.api.saveEvent).toHaveBeenCalledWith(null, expect.objectContaining({
      kind: 'meeting', title: 'Product and Marketing Meeting', starts_on: '2027-01-15', repeat_rule: 'biweekly', all_day: true, branch_id: null,
    }))
  })

  it('a save that throws shows a connection message and re-enables Save', async () => {
    h.api.saveEvent.mockRejectedValue(new Error('offline'))
    const { onSaved } = renderForm()
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Buffet night' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText("Couldn't save: please check your connection and try again.")).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(false)
    expect(onSaved).not.toHaveBeenCalled()
  })

  it('does not send an invalid form', () => {
    renderForm()
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(screen.getByText('Title is required.')).toBeTruthy()
    expect(h.api.saveEvent).not.toHaveBeenCalled()
  })

  it('a failed save shows the reason and keeps the form open with its values', async () => {
    h.api.saveEvent.mockResolvedValue({ ok: false, reason: 'it was not saved — you may have been signed out.' })
    const { onSaved, onClose } = renderForm()
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Buffet night' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText("Couldn't save: it was not saved — you may have been signed out.")).toBeTruthy()
    expect(onSaved).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
    expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('Buffet night')
  })

  it('times appear only when All day is off; End date only when it does not repeat', () => {
    renderForm()
    expect(screen.queryByLabelText('Start time')).toBeNull()
    expect(screen.getByLabelText('End date (optional)')).toBeTruthy()
    fireEvent.click(screen.getByLabelText('All day'))
    expect(screen.getByLabelText('Start time')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Repeat'), { target: { value: 'weekly' } })
    expect(screen.queryByLabelText('End date (optional)')).toBeNull()
    expect(screen.getByLabelText('Repeat until (optional)')).toBeTruthy()
  })

  it('editing sends the id and lists cancelled dates with Restore', async () => {
    const { onSaved } = renderForm(OPS, [
      { event_id: 'e1', occurrence_date: '2027-01-18', is_cancelled: true, moved_to: null, start_time: null, end_time: null },
      { event_id: 'e1', occurrence_date: '2027-02-01', is_cancelled: false, moved_to: '2027-02-03', start_time: null, end_time: null },
      { event_id: 'other', occurrence_date: '2027-03-01', is_cancelled: true, moved_to: null, start_time: null, end_time: null },
    ])
    expect(screen.getByRole('heading', { name: 'Edit series' })).toBeTruthy()
    expect(screen.getByText('Mon, 18 Jan 2027 · cancelled')).toBeTruthy()
    expect(screen.getByText('Mon, 1 Feb 2027 · moved to Wed, 3 Feb 2027')).toBeTruthy()
    expect(screen.queryByText(/1 Mar 2027/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Restore Mon, 18 Jan 2027' }))
    await waitFor(() => expect(h.api.restoreOccurrence).toHaveBeenCalledWith('e1', '2027-01-18'))
    await waitFor(() => expect(onSaved).toHaveBeenCalled())
  })

  it('editing pre-fills the form and Save sends the id with the changed title', async () => {
    const { onSaved } = renderForm(TIMED_OPS)
    expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('Operation Hit Meeting')
    expect((screen.getByLabelText('Repeat') as HTMLSelectElement).value).toBe('biweekly')
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Ops Review' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(onSaved).toHaveBeenCalled())
    expect(h.api.saveEvent).toHaveBeenCalledWith('e1', expect.objectContaining({
      title: 'Ops Review', starts_on: '2027-01-04', repeat_rule: 'biweekly',
    }))
  })

  it('a failed restore shows the reason and does not close the form', async () => {
    h.api.restoreOccurrence.mockResolvedValue({ ok: false, reason: 'boom' })
    const { onSaved } = renderForm(OPS, [CANCELLED])
    fireEvent.click(screen.getByRole('button', { name: 'Restore Mon, 18 Jan 2027' }))
    expect(await screen.findByText("Couldn't restore: boom")).toBeTruthy()
    expect(onSaved).not.toHaveBeenCalled()
  })

  it('is a labelled dialog and Escape closes it', () => {
    const { onClose } = renderForm(OPS)
    const dialog = screen.getByRole('dialog', { name: 'Edit series' })
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('shows a failed save as an alert', async () => {
    h.api.saveEvent.mockResolvedValue({ ok: false, reason: 'nope' })
    renderForm()
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'X' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect((await screen.findByRole('alert')).textContent).toBe("Couldn't save: nope")
  })

  it('a double click on Restore sends one write, and Save is disabled meanwhile', async () => {
    let finish: (v: { ok: true }) => void = () => {}
    h.api.restoreOccurrence.mockReturnValue(new Promise(res => { finish = res }))
    const { onSaved } = renderForm(OPS, [CANCELLED])
    const restore = screen.getByRole('button', { name: 'Restore Mon, 18 Jan 2027' })
    fireEvent.click(restore)
    fireEvent.click(restore)
    expect(h.api.restoreOccurrence).toHaveBeenCalledTimes(1)
    expect((screen.getByRole('button', { name: 'Saving...' }) as HTMLButtonElement).disabled).toBe(true)
    finish({ ok: true })
    await waitFor(() => expect(onSaved).toHaveBeenCalled())
  })
})
