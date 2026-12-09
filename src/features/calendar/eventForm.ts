import type { CalendarEvent, EventKind, EventPayload, Repeat } from './types'

/** The form's values. '' means empty; branchId '' means all outlets. */
export interface EventInput {
  kind: EventKind
  title: string
  branchId: string
  date: string
  endDate: string
  allDay: boolean
  startTime: string
  endTime: string
  location: string
  notes: string
  repeat: Repeat
  repeatUntil: string
}

export function blankInput(date: string): EventInput {
  return {
    kind: 'meeting', title: '', branchId: '', date, endDate: '', allDay: true,
    startTime: '', endTime: '', location: '', notes: '', repeat: 'none', repeatUntil: '',
  }
}

export function inputFromEvent(ev: CalendarEvent): EventInput {
  return {
    kind: ev.kind,
    title: ev.title,
    branchId: ev.branch_id ?? '',
    date: ev.starts_on,
    endDate: ev.ends_on ?? '',
    allDay: ev.all_day,
    startTime: ev.start_time?.slice(0, 5) ?? '',
    endTime: ev.end_time?.slice(0, 5) ?? '',
    location: ev.location ?? '',
    notes: ev.notes ?? '',
    repeat: ev.repeat_rule,
    repeatUntil: ev.repeat_until ?? '',
  }
}

/** The first problem with the form, or null when it can be saved. */
export function validateInput(i: EventInput): string | null {
  if (!i.title.trim()) return 'Title is required.'
  if (!i.date) return 'Date is required.'
  if (i.repeat === 'none' && i.endDate && i.endDate < i.date) return 'End date cannot be before the date.'
  if (!i.allDay) {
    if (!i.startTime) return 'Start time is required.'
    if (i.endTime && i.endTime <= i.startTime) return 'End time must be after the start time.'
  }
  if (i.repeat !== 'none' && i.repeatUntil && i.repeatUntil < i.date) return 'Repeat until cannot be before the date.'
  return null
}

const orNull = (s: string) => (s.trim() ? s.trim() : null)

/** Form values → the row to send. Mirrors the table's check constraints. */
export function toPayload(i: EventInput): EventPayload {
  const oneOff = i.repeat === 'none'
  return {
    kind: i.kind,
    title: i.title.trim(),
    branch_id: i.branchId || null,
    starts_on: i.date,
    ends_on: oneOff && i.endDate && i.endDate > i.date ? i.endDate : null,
    all_day: i.allDay,
    start_time: i.allDay ? null : i.startTime || null,
    end_time: i.allDay ? null : i.endTime || null,
    location: orNull(i.location),
    notes: orNull(i.notes),
    repeat_rule: i.repeat,
    repeat_until: oneOff ? null : i.repeatUntil || null,
  }
}
