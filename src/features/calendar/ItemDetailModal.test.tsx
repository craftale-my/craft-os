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
})
