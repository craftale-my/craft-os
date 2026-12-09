import { addDays, daysBetween, daysInMonth, ymd } from './dates'
import type { CalendarEvent, EventException } from './types'

/** The columns the repeat rule is made of. */
export type RuleFields = Pick<CalendarEvent, 'starts_on' | 'repeat_rule' | 'repeat_until'>

const STEP: Record<'weekly' | 'biweekly', number> = { weekly: 7, biweekly: 14 }

/** Is `date` one the rule produces? (Exceptions are not considered.) */
export function isRuleDate(ev: RuleFields, date: string): boolean {
  if (date < ev.starts_on) return false
  if (ev.repeat_rule === 'none') return date === ev.starts_on
  if (ev.repeat_until && date > ev.repeat_until) return false
  if (ev.repeat_rule === 'monthly') return date.slice(8) === ev.starts_on.slice(8)
  return daysBetween(ev.starts_on, date) % STEP[ev.repeat_rule] === 0
}

/** The dates among `dates` that the rule no longer produces. */
export function staleExceptionDates(ev: RuleFields, dates: string[]): string[] {
  return dates.filter(d => ev.repeat_rule === 'none' || !isRuleDate(ev, d))
}

/** Every date the rule produces from `from` to `to`, both inclusive. */
export function ruleDates(ev: RuleFields, from: string, to: string): string[] {
  const first = from > ev.starts_on ? from : ev.starts_on
  const last = ev.repeat_rule !== 'none' && ev.repeat_until && ev.repeat_until < to ? ev.repeat_until : to
  if (first > last) return []

  if (ev.repeat_rule === 'none') return ev.starts_on >= first && ev.starts_on <= last ? [ev.starts_on] : []

  const out: string[] = []
  if (ev.repeat_rule === 'monthly') {
    const day = Number(ev.starts_on.slice(8))
    let y = Number(first.slice(0, 4))
    let m = Number(first.slice(5, 7))
    for (;;) {
      if (ymd(y, m, 1) > last) break
      if (day <= daysInMonth(y, m)) {
        const d = ymd(y, m, day)
        if (d >= first && d <= last) out.push(d)
      }
      m += 1
      if (m > 12) { m = 1; y += 1 }
    }
    return out
  }

  const step = STEP[ev.repeat_rule]
  const skipped = Math.ceil(daysBetween(ev.starts_on, first) / step)
  for (let d = addDays(ev.starts_on, skipped * step); d <= last; d = addDays(d, step)) out.push(d)
  return out
}

export interface Occurrence {
  /** The day it is drawn on. */
  date: string
  /** The date the rule produced; for a one-off event, its first day. */
  occurrenceDate: string
  startTime: string | null
  endTime: string | null
  moved: boolean
  /** A moved occurrence whose exception carries its own start time. */
  ownTimes: boolean
}

/** What an event puts on the calendar from `from` to `to`, exceptions applied. */
export function occurrences(ev: CalendarEvent, exceptions: EventException[], from: string, to: string): Occurrence[] {
  if (ev.repeat_rule === 'none') {
    const out: Occurrence[] = []
    const end = ev.ends_on ?? ev.starts_on
    const first = from > ev.starts_on ? from : ev.starts_on
    const last = to < end ? to : end
    for (let d = first; d <= last; d = addDays(d, 1)) {
      out.push({ date: d, occurrenceDate: ev.starts_on, startTime: ev.start_time, endTime: ev.end_time, moved: false, ownTimes: false })
    }
    return out
  }

  const mine = exceptions.filter(x => x.event_id === ev.id && isRuleDate(ev, x.occurrence_date))
  const touched = new Set(mine.map(x => x.occurrence_date))
  const out: Occurrence[] = ruleDates(ev, from, to)
    .filter(d => !touched.has(d))
    .map(d => ({ date: d, occurrenceDate: d, startTime: ev.start_time, endTime: ev.end_time, moved: false, ownTimes: false }))

  for (const x of mine) {
    if (x.is_cancelled || !x.moved_to || x.moved_to < from || x.moved_to > to) continue
    out.push({
      date: x.moved_to,
      occurrenceDate: x.occurrence_date,
      startTime: x.start_time ?? ev.start_time,
      endTime: x.start_time ? x.end_time : ev.end_time,
      moved: true,
      ownTimes: x.start_time !== null,
    })
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
}
