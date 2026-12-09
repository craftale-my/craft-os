// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import type { CalendarEvent } from './types'

const h = vi.hoisted(() => ({
  caps: new Set<string>(),
  api: {
    loadEvents: vi.fn(),
    loadDueTasks: vi.fn(),
    loadDueProjects: vi.fn(),
    loadStaffDates: vi.fn(),
    loadBranches: vi.fn(),
    saveEvent: vi.fn(),
    deleteEvent: vi.fn(),
    cancelOccurrence: vi.fn(),
    moveOccurrence: vi.fn(),
    restoreOccurrence: vi.fn(),
  },
  loadPublicHolidays: vi.fn(),
}))

vi.mock('./api', () => h.api)
vi.mock('../../shared/lib/public-holidays', () => ({ loadPublicHolidays: h.loadPublicHolidays }))
vi.mock('../../shared/lib/permissions', () => ({ useCan: () => ({ can: (c: string) => h.caps.has(c) }) }))

const { default: CalendarPage } = await import('./Calendar')

const OPS: CalendarEvent = {
  id: 'e1', kind: 'meeting', title: 'Operation Hit Meeting', branch_id: null,
  starts_on: '2027-01-04', ends_on: null, all_day: false, start_time: '10:00:00', end_time: '11:00:00',
  location: 'HQ', notes: null, repeat_rule: 'biweekly', repeat_until: null,
  created_by: null, created_at: '', updated_at: '',
}

function renderPage() {
  return render(<MemoryRouter><CalendarPage /></MemoryRouter>)
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2027-01-15T04:00:00Z'))
  localStorage.clear()
  h.caps.clear()
  h.api.loadEvents.mockResolvedValue({ events: [OPS], exceptions: [] })
  h.api.loadDueTasks.mockResolvedValue([{ id: 't1', title: 'Order cups', due_date: '2027-01-08' }])
  h.api.loadDueProjects.mockResolvedValue([])
  h.api.loadStaffDates.mockResolvedValue([
    { staff_id: 's1', name: 'Aina Binti Ali', nickname: 'Aina', birth_month: 1, birth_day: 15, joined_at: '2025-01-20' },
  ])
  h.api.loadBranches.mockResolvedValue([{ id: 'b1', name: 'Cheras', is_active: true }])
  h.loadPublicHolidays.mockResolvedValue([{ id: 'h1', date: '2027-01-01', name: "New Year's Day", branch_ids: ['b1'] }])
})
afterEach(() => { cleanup(); vi.useRealTimers(); vi.clearAllMocks() })

describe('CalendarPage', () => {
  it('shows the current Malaysian month with every layer a plain staff member may see', async () => {
    renderPage()
    expect(screen.getByRole('heading', { name: 'January 2027' })).toBeTruthy()
    const list = await screen.findByTestId('agenda-list')
    await waitFor(() => expect(within(list).getAllByText('Operation Hit Meeting')).toHaveLength(2))
    expect(within(list).getByText("New Year's Day")).toBeTruthy()
    expect(within(list).getByText("Aina's birthday")).toBeTruthy()
    expect(within(list).getByText('2 years at Craft')).toBeTruthy()
    // Loaded for the padded grid: 28 Dec 2026 – 31 Jan 2027.
    expect(h.api.loadEvents).toHaveBeenCalledWith('2026-12-28', '2027-01-31')
  })

  it('does not ask for tasks or projects without view_team, and hides Add event without manage_calendar', async () => {
    renderPage()
    await screen.findByTestId('agenda-list')
    await waitFor(() => expect(h.api.loadEvents).toHaveBeenCalled())
    expect(h.api.loadDueTasks).not.toHaveBeenCalled()
    expect(h.api.loadDueProjects).not.toHaveBeenCalled()
    expect(screen.queryByText('Order cups')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Task due' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Add event' })).toBeNull()
  })

  it('shows task due dates with view_team and Add event with manage_calendar', async () => {
    h.caps.add('view_team'); h.caps.add('manage_calendar')
    renderPage()
    const list = await screen.findByTestId('agenda-list')
    await waitFor(() => expect(within(list).getByText('Order cups')).toBeTruthy())
    expect(screen.getByRole('button', { name: 'Add event' })).toBeTruthy()
  })

  it('a layer that fails to load is named and the others still draw', async () => {
    h.api.loadStaffDates.mockResolvedValue(null)
    renderPage()
    const list = await screen.findByTestId('agenda-list')
    await waitFor(() => expect(within(list).getAllByText('Operation Hit Meeting')).toHaveLength(2))
    expect(screen.getByText("Couldn't load: Birthdays and anniversaries.")).toBeTruthy()
  })

  it('a filter chip hides its layer and the choice is remembered', async () => {
    renderPage()
    const list = await screen.findByTestId('agenda-list')
    await waitFor(() => expect(within(list).getByText("Aina's birthday")).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: 'Birthdays' }))
    expect(within(list).queryByText("Aina's birthday")).toBeNull()
    cleanup()
    renderPage()
    const again = await screen.findByTestId('agenda-list')
    await waitFor(() => expect(within(again).getAllByText('Operation Hit Meeting')).toHaveLength(2))
    expect(within(again).queryByText("Aina's birthday")).toBeNull()
  })

  it('Next month loads February; Today comes back', async () => {
    renderPage()
    await screen.findByTestId('agenda-list')
    fireEvent.click(screen.getByRole('button', { name: 'Next month' }))
    expect(screen.getByRole('heading', { name: 'February 2027' })).toBeTruthy()
    await waitFor(() => expect(h.api.loadEvents).toHaveBeenCalledWith('2027-02-01', '2027-02-28'))
    fireEvent.click(screen.getByRole('button', { name: 'Today' }))
    expect(screen.getByRole('heading', { name: 'January 2027' })).toBeTruthy()
  })

  it('clicking a day in the grid lists all of that day\'s items below it', async () => {
    renderPage()
    const grid = await screen.findByTestId('month-grid')
    await waitFor(() => expect(within(grid).getAllByText('Operation Hit Meeting')).toHaveLength(2))
    const fifteenth = within(grid).getByRole('button', { name: 'Fri, 15 Jan 2027' })
    expect(fifteenth.getAttribute('aria-current')).toBe('date')
    expect(fifteenth.getAttribute('aria-pressed')).toBe('false')
    expect(within(grid).getByRole('button', { name: 'Thu, 14 Jan 2027' }).getAttribute('aria-current')).toBeNull()
    fireEvent.click(fifteenth)
    expect(within(grid).getByRole('button', { name: 'Fri, 15 Jan 2027' }).getAttribute('aria-pressed')).toBe('true')
    const panel = screen.getByTestId('day-panel')
    expect(within(panel).getByText("Aina's birthday")).toBeTruthy()
  })

  it('a loader that throws is reported as failed and does not hang the page', async () => {
    h.api.loadStaffDates.mockRejectedValue(new Error('offline'))
    renderPage()
    const list = await screen.findByTestId('agenda-list')
    await waitFor(() => expect(within(list).getAllByText('Operation Hit Meeting')).toHaveLength(2))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toBe("Couldn't load: Birthdays and anniversaries.")
    expect(screen.queryByText('Loading…')).toBeNull()
  })

  it('a one-outlet event shows its outlet in the month grid chip', async () => {
    h.api.loadEvents.mockResolvedValue({
      events: [OPS, { ...OPS, id: 'e2', kind: 'outlet_event', title: 'Buffet', branch_id: 'b1', starts_on: '2027-01-09', all_day: true, start_time: null, end_time: null, repeat_rule: 'none', location: null }],
      exceptions: [],
    })
    renderPage()
    const grid = await screen.findByTestId('month-grid')
    await waitFor(() => expect(within(grid).getByText('Buffet')).toBeTruthy())
    const chip = within(grid).getByTitle('Buffet · Cheras')
    expect(chip.textContent).toContain('Cheras')
    // Other layers' chips stay as they were.
    expect(within(grid).getByTitle("New Year's Day")).toBeTruthy()
  })

  it('Previous month goes back across the year; Next month twice reaches February', async () => {
    renderPage()
    await screen.findByTestId('agenda-list')
    fireEvent.click(screen.getByRole('button', { name: 'Previous month' }))
    expect(screen.getByRole('heading', { name: 'December 2026' })).toBeTruthy()
    await waitFor(() => expect(h.api.loadEvents).toHaveBeenCalledWith('2026-11-30', '2027-01-03'))
    fireEvent.click(screen.getByRole('button', { name: 'Next month' }))
    fireEvent.click(screen.getByRole('button', { name: 'Next month' }))
    expect(screen.getByRole('heading', { name: 'February 2027' })).toBeTruthy()
    await waitFor(() => expect(h.api.loadEvents).toHaveBeenCalledWith('2027-02-01', '2027-02-28'))
  })

  it('a day with more than three items shows three chips and +N more, which opens the day panel', async () => {
    h.caps.add('view_team')
    h.api.loadDueTasks.mockResolvedValue(
      ['A', 'B', 'C', 'D', 'E'].map((x, i) => ({ id: `t${i}`, title: `Task ${x}`, due_date: '2027-01-12' })),
    )
    renderPage()
    const grid = await screen.findByTestId('month-grid')
    await waitFor(() => expect(within(grid).getByText('Task A')).toBeTruthy())
    expect(within(grid).queryByText('Task D')).toBeNull()
    expect(within(grid).queryByText('Task E')).toBeNull()
    fireEvent.click(within(grid).getByRole('button', { name: '+2 more' }))
    const panel = screen.getByTestId('day-panel')
    for (const x of ['A', 'B', 'C', 'D', 'E']) expect(within(panel).getByText(`Task ${x}`)).toBeTruthy()
  })

  it('Add event defaults to the 1st of another month on screen', async () => {
    h.caps.add('manage_calendar')
    renderPage()
    await screen.findByTestId('agenda-list')
    fireEvent.click(screen.getByRole('button', { name: 'Next month' }))
    fireEvent.click(screen.getByRole('button', { name: 'Add event' }))
    expect((screen.getByLabelText('Date') as HTMLInputElement).value).toBe('2027-02-01')
  })

  it('Add event opens the form, and a save reloads the month', async () => {
    h.caps.add('manage_calendar')
    h.api.saveEvent.mockResolvedValue({ ok: true })
    renderPage()
    await screen.findByTestId('agenda-list')
    await waitFor(() => expect(h.api.loadEvents).toHaveBeenCalledTimes(1))
    fireEvent.click(screen.getByRole('button', { name: 'Add event' }))
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Crossover night' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(h.api.loadEvents).toHaveBeenCalledTimes(2))
    expect(h.api.saveEvent).toHaveBeenCalledWith(null, expect.objectContaining({ title: 'Crossover night', starts_on: '2027-01-15' }))
    expect(screen.queryByRole('heading', { name: 'Add event' })).toBeNull()
  })

  it('opening an occurrence and cancelling it reloads the month', async () => {
    h.caps.add('manage_calendar')
    h.api.cancelOccurrence.mockResolvedValue({ ok: true })
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    renderPage()
    const list = await screen.findByTestId('agenda-list')
    await waitFor(() => expect(within(list).getAllByText('Operation Hit Meeting')).toHaveLength(2))
    fireEvent.click(within(list).getAllByText('Operation Hit Meeting')[1])
    fireEvent.click(screen.getByRole('button', { name: 'Cancel this one' }))
    await waitFor(() => expect(h.api.cancelOccurrence).toHaveBeenCalledWith('e1', '2027-01-18'))
    await waitFor(() => expect(h.api.loadEvents).toHaveBeenCalledTimes(2))
    expect(screen.queryByRole('button', { name: 'Cancel this one' })).toBeNull()
    vi.restoreAllMocks()
  })
})
