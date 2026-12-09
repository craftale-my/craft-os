// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import type { CalendarEvent, CalendarItem } from './types'

const h = vi.hoisted(() => ({ api: { cancelOccurrence: vi.fn(), moveOccurrence: vi.fn(), deleteEvent: vi.fn() } }))
vi.mock('./api', () => h.api)

const { ItemDetailModal } = await import('./ItemDetailModal')

const OPS: CalendarEvent = {
  id: 'e1', kind: 'meeting', title: 'Operation Hit Meeting', branch_id: null,
  starts_on: '2027-01-04', ends_on: null, all_day: false, start_time: '10:00:00', end_time: '11:00:00',
  location: 'HQ meeting room', notes: 'Bring last week\'s numbers', repeat_rule: 'biweekly', repeat_until: null,
  created_by: null, created_at: '', updated_at: '',
}
const OCCURRENCE: CalendarItem = {
  key: 'meeting:e1:2027-01-18', layer: 'meeting', date: '2027-01-18', title: 'Operation Hit Meeting',
  time: '10:00', endTime: '11:00', detail: null, link: null, event: OPS, occurrenceDate: '2027-01-18', moved: false,
}
const MOVED: CalendarItem = {
  ...OCCURRENCE, key: 'meeting:e1:2027-01-18:2027-01-20', date: '2027-01-20', occurrenceDate: '2027-01-18',
  moved: true, ownTimes: true, time: '15:00', endTime: '16:00',
}
const BUFFET: CalendarItem = {
  key: 'outlet_event:e2:2027-01-09', layer: 'outlet_event', date: '2027-01-09', title: 'Buffet',
  time: null, endTime: null, detail: 'Kepong', link: null, occurrenceDate: '2027-01-09', moved: false,
  event: { ...OPS, id: 'e2', kind: 'outlet_event', title: 'Buffet', branch_id: 'b2', starts_on: '2027-01-09', all_day: true, start_time: null, end_time: null, repeat_rule: 'none', location: null, notes: null },
}
const TASK: CalendarItem = {
  key: 'task_due:t1', layer: 'task_due', date: '2027-01-08', title: 'Order cups', time: null, endTime: null, detail: null, link: '/team/tasks',
}

function renderModal(item: CalendarItem, canManage: boolean) {
  const onClose = vi.fn(); const onEdit = vi.fn(); const onChanged = vi.fn()
  render(<MemoryRouter><ItemDetailModal item={item} canManage={canManage} onClose={onClose} onEdit={onEdit} onChanged={onChanged} /></MemoryRouter>)
  return { onClose, onEdit, onChanged }
}

beforeEach(() => {
  h.api.cancelOccurrence.mockResolvedValue({ ok: true })
  h.api.moveOccurrence.mockResolvedValue({ ok: true })
  h.api.deleteEvent.mockResolvedValue({ ok: true })
  vi.spyOn(window, 'confirm').mockReturnValue(true)
})
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.restoreAllMocks() })

describe('ItemDetailModal', () => {
  it('shows the details and no actions to someone who cannot manage the calendar', () => {
    renderModal(OCCURRENCE, false)
    expect(screen.getByRole('heading', { name: 'Operation Hit Meeting' })).toBeTruthy()
    expect(screen.getByText('Mon, 18 Jan 2027')).toBeTruthy()
    expect(screen.getByText('10:00 AM – 11:00 AM')).toBeTruthy()
    expect(screen.getByText('HQ meeting room')).toBeTruthy()
    expect(screen.getByText("Bring last week's numbers")).toBeTruthy()
    expect(screen.getByText('Repeats every 2 weeks')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Cancel this one' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Edit series' })).toBeNull()
  })

  it('Cancel this one writes an exception for the rule date', async () => {
    const { onChanged } = renderModal(OCCURRENCE, true)
    fireEvent.click(screen.getByRole('button', { name: 'Cancel this one' }))
    await waitFor(() => expect(h.api.cancelOccurrence).toHaveBeenCalledWith('e1', '2027-01-18'))
    await waitFor(() => expect(onChanged).toHaveBeenCalled())
  })

  it('does nothing when the confirm is declined', () => {
    vi.spyOn(window, 'confirm').mockReturnValue(false)
    renderModal(OCCURRENCE, true)
    fireEvent.click(screen.getByRole('button', { name: 'Cancel this one' }))
    expect(h.api.cancelOccurrence).not.toHaveBeenCalled()
  })

  it('Move this one sends the new date and times, keyed by the rule date', async () => {
    const { onChanged } = renderModal(OCCURRENCE, true)
    fireEvent.click(screen.getByRole('button', { name: 'Move this one' }))
    expect((screen.getByLabelText('New date') as HTMLInputElement).value).toBe('2027-01-18')
    fireEvent.change(screen.getByLabelText('New date'), { target: { value: '2027-01-20' } })
    fireEvent.change(screen.getByLabelText('Start time'), { target: { value: '15:00' } })
    fireEvent.change(screen.getByLabelText('End time (optional)'), { target: { value: '16:00' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save move' }))
    await waitFor(() => expect(h.api.moveOccurrence).toHaveBeenCalledWith('e1', '2027-01-18', '2027-01-20', '15:00', '16:00'))
    await waitFor(() => expect(onChanged).toHaveBeenCalled())
  })

  it('a failed write shows the reason and keeps the modal open', async () => {
    h.api.cancelOccurrence.mockResolvedValue({ ok: false, reason: 'it was not saved — you may have been signed out.' })
    const { onChanged } = renderModal(OCCURRENCE, true)
    fireEvent.click(screen.getByRole('button', { name: 'Cancel this one' }))
    expect(await screen.findByText("Couldn't save: it was not saved — you may have been signed out.")).toBeTruthy()
    expect(onChanged).not.toHaveBeenCalled()
  })

  it('Edit series hands the event to the page; Delete series deletes it', async () => {
    const { onEdit, onChanged } = renderModal(OCCURRENCE, true)
    fireEvent.click(screen.getByRole('button', { name: 'Edit series' }))
    expect(onEdit).toHaveBeenCalledWith(OPS)
    fireEvent.click(screen.getByRole('button', { name: 'Delete series' }))
    await waitFor(() => expect(h.api.deleteEvent).toHaveBeenCalledWith('e1'))
    await waitFor(() => expect(onChanged).toHaveBeenCalled())
  })

  it('a one-off event offers Edit and Delete, not the per-occurrence actions', () => {
    renderModal(BUFFET, true)
    expect(screen.getByText('Kepong')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Edit' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Delete' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Cancel this one' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Move this one' })).toBeNull()
  })

  it('a task item links to Tasks and has no edit actions even for a manager', () => {
    renderModal(TASK, true)
    expect(screen.getByRole('link', { name: 'Open in Tasks' }).getAttribute('href')).toBe('/team/tasks')
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull()
  })

  it('a moved occurrence says where it came from', () => {
    renderModal(MOVED, false)
    expect(screen.getByText('Moved from Mon, 18 Jan 2027')).toBeTruthy()
  })

  it('cancelling a moved occurrence keys the exception by the rule date, not the drawn date', async () => {
    renderModal(MOVED, true)
    fireEvent.click(screen.getByRole('button', { name: 'Cancel this one' }))
    await waitFor(() => expect(h.api.cancelOccurrence).toHaveBeenCalledWith('e1', '2027-01-18'))
  })

  it('moving a moved occurrence again keys by the rule date and keeps its own times', async () => {
    renderModal(MOVED, true)
    fireEvent.click(screen.getByRole('button', { name: 'Move this one' }))
    expect((screen.getByLabelText('Start time') as HTMLInputElement).value).toBe('15:00')
    expect((screen.getByLabelText('End time (optional)') as HTMLInputElement).value).toBe('16:00')
    fireEvent.change(screen.getByLabelText('New date'), { target: { value: '2027-01-21' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save move' }))
    await waitFor(() => expect(h.api.moveOccurrence).toHaveBeenCalledWith('e1', '2027-01-18', '2027-01-21', '15:00', '16:00'))
  })

  it('a move that kept the start time but has its own end pre-fills both', () => {
    renderModal({ ...MOVED, ownTimes: true, time: '10:00', endTime: '12:00' }, true)
    fireEvent.click(screen.getByRole('button', { name: 'Move this one' }))
    expect((screen.getByLabelText('Start time') as HTMLInputElement).value).toBe('10:00')
    expect((screen.getByLabelText('End time (optional)') as HTMLInputElement).value).toBe('12:00')
  })

  it('a moved occurrence without its own times shows empty time inputs', () => {
    renderModal({ ...MOVED, ownTimes: false, time: '10:00', endTime: '11:00' }, true)
    fireEvent.click(screen.getByRole('button', { name: 'Move this one' }))
    expect((screen.getByLabelText('Start time') as HTMLInputElement).value).toBe('')
    expect((screen.getByLabelText('End time (optional)') as HTMLInputElement).value).toBe('')
  })

  it('moving onto its own date with no times is refused', () => {
    renderModal(OCCURRENCE, true)
    fireEvent.click(screen.getByRole('button', { name: 'Move this one' }))
    fireEvent.click(screen.getByRole('button', { name: 'Save move' }))
    expect(screen.getByRole('alert').textContent).toBe('Pick a different date or time.')
    expect(h.api.moveOccurrence).not.toHaveBeenCalled()
  })

  it('moving a normal occurrence to another date does not store times', async () => {
    renderModal(OCCURRENCE, true)
    fireEvent.click(screen.getByRole('button', { name: 'Move this one' }))
    expect((screen.getByLabelText('Start time') as HTMLInputElement).value).toBe('')
    expect((screen.getByLabelText('End time (optional)') as HTMLInputElement).value).toBe('')
    fireEvent.change(screen.getByLabelText('New date'), { target: { value: '2027-01-20' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save move' }))
    await waitFor(() => expect(h.api.moveOccurrence).toHaveBeenCalledWith('e1', '2027-01-18', '2027-01-20', null, null))
  })

  it('setting only a Start time on a normal occurrence is accepted', async () => {
    renderModal(OCCURRENCE, true)
    fireEvent.click(screen.getByRole('button', { name: 'Move this one' }))
    fireEvent.change(screen.getByLabelText('Start time'), { target: { value: '15:00' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save move' }))
    await waitFor(() => expect(h.api.moveOccurrence).toHaveBeenCalledWith('e1', '2027-01-18', '2027-01-18', '15:00', null))
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('is a labelled dialog and Escape closes it', () => {
    const { onClose } = renderModal(OCCURRENCE, true)
    const dialog = screen.getByRole('dialog', { name: 'Operation Hit Meeting' })
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('a write that throws re-enables the buttons and shows a connection message', async () => {
    h.api.cancelOccurrence.mockRejectedValue(new Error('offline'))
    const { onChanged } = renderModal(OCCURRENCE, true)
    fireEvent.click(screen.getByRole('button', { name: 'Cancel this one' }))
    expect((await screen.findByRole('alert')).textContent).toBe("Couldn't save: please check your connection and try again.")
    expect((screen.getByRole('button', { name: 'Cancel this one' }) as HTMLButtonElement).disabled).toBe(false)
    expect(onChanged).not.toHaveBeenCalled()
  })

  it('Back in the move form clears the error', async () => {
    renderModal(OCCURRENCE, true)
    fireEvent.click(screen.getByRole('button', { name: 'Move this one' }))
    fireEvent.change(screen.getByLabelText('New date'), { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save move' }))
    expect(screen.getByRole('alert').textContent).toBe('New date is required.')
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(screen.queryByRole('alert')).toBeNull()
    expect(h.api.moveOccurrence).not.toHaveBeenCalled()
  })
})
