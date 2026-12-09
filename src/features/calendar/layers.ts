import type { PublicHoliday } from '../../shared/types'
import type { BranchRow } from '../../shared/lib/branches'
import { daysInMonth, fmtTime, ymd } from './dates'
import { occurrences } from './recurrence'
import type { CalendarEvent, CalendarItem, EventException, Layer, StaffDate } from './types'

/** Display order of the filter chips, and each layer's colour. */
export const LAYERS: { key: Layer; label: string; color: string }[] = [
  { key: 'meeting',        label: 'Meetings',           color: '#C4813A' },
  { key: 'outlet_event',   label: 'Outlet events',      color: '#7A5AA6' },
  { key: 'public_holiday', label: 'Public holidays',    color: '#B8443A' },
  { key: 'task_due',       label: 'Task due',           color: '#3F7CAC' },
  { key: 'project_due',    label: 'Project due',        color: '#2F8F83' },
  { key: 'birthday',       label: 'Birthdays',          color: '#D4699A' },
  { key: 'anniversary',    label: 'Work anniversaries', color: '#6B8E3D' },
]

export function layerColor(layer: Layer): string {
  return LAYERS.find(l => l.key === layer)?.color ?? '#8B7355'
}

const hhmm = (t: string | null) => (t ? t.slice(0, 5) : null)

export function eventItems(
  events: CalendarEvent[], exceptions: EventException[], branches: BranchRow[], from: string, to: string,
): CalendarItem[] {
  return events.flatMap(ev => {
    const outlet = ev.branch_id ? branches.find(b => b.id === ev.branch_id)?.name ?? null : null
    return occurrences(ev, exceptions, from, to).map(o => ({
      key: `${ev.kind}:${ev.id}:${o.occurrenceDate}:${o.date}`,
      layer: ev.kind,
      date: o.date,
      title: ev.title,
      time: ev.all_day && !o.moved ? null : hhmm(o.startTime),
      endTime: ev.all_day && !o.moved ? null : hhmm(o.endTime),
      detail: outlet,
      link: null,
      event: ev,
      occurrenceDate: o.occurrenceDate,
      moved: o.moved,
      ownTimes: o.ownTimes,
    }))
  })
}

export function holidayItems(holidays: PublicHoliday[], branches: BranchRow[]): CalendarItem[] {
  const active = branches.filter(b => b.is_active !== false)
  return holidays.map(h => {
    const everywhere = active.length > 0 && active.every(b => h.branch_ids.includes(b.id))
    const names = branches.filter(b => h.branch_ids.includes(b.id)).map(b => b.name)
    return {
      key: `public_holiday:${h.id}`,
      layer: 'public_holiday' as const,
      date: h.date,
      title: h.name,
      time: null, endTime: null,
      detail: everywhere || names.length === 0 ? null : names.join(', '),
      link: null,
    }
  })
}

export interface DueTask { id: string; title: string; due_date: string }
export interface DueProject { id: string; name: string; due_date: string }

export function taskItems(tasks: DueTask[]): CalendarItem[] {
  return tasks.map(t => ({
    key: `task_due:${t.id}`, layer: 'task_due' as const, date: t.due_date, title: t.title,
    time: null, endTime: null, detail: null, link: '/team/tasks',
  }))
}

export function projectItems(projects: DueProject[]): CalendarItem[] {
  return projects.map(p => ({
    key: `project_due:${p.id}`, layer: 'project_due' as const, date: p.due_date, title: p.name,
    time: null, endTime: null, detail: null, link: `/team/projects/${p.id}`,
  }))
}

/** A yearly date in year `y`; 29 Feb falls back to 28 Feb when `y` has none. */
function yearly(y: number, month: number, day: number): string {
  return ymd(y, month, Math.min(day, daysInMonth(y, month)))
}

export function staffDateItems(staff: StaffDate[], from: string, to: string): CalendarItem[] {
  const out: CalendarItem[] = []
  const firstYear = Number(from.slice(0, 4))
  const lastYear = Number(to.slice(0, 4))
  for (const s of staff) {
    const who = s.nickname?.trim() || s.name
    for (let y = firstYear; y <= lastYear; y++) {
      if (s.birth_month && s.birth_day) {
        const d = yearly(y, s.birth_month, s.birth_day)
        if (d >= from && d <= to) {
          out.push({
            key: `birthday:${s.staff_id}:${y}`, layer: 'birthday', date: d, title: `${who}'s birthday`,
            time: null, endTime: null, detail: null, link: null,
          })
        }
      }
      if (s.joined_at) {
        const years = y - Number(s.joined_at.slice(0, 4))
        const d = yearly(y, Number(s.joined_at.slice(5, 7)), Number(s.joined_at.slice(8, 10)))
        if (years >= 1 && d >= from && d <= to) {
          out.push({
            key: `anniversary:${s.staff_id}:${y}`, layer: 'anniversary', date: d, title: who,
            time: null, endTime: null, detail: `${years} year${years === 1 ? '' : 's'} at Craft`, link: null,
          })
        }
      }
    }
  }
  return out
}

/** By date, then all-day before timed, then start time, then title. */
export function sortItems(items: CalendarItem[]): CalendarItem[] {
  return [...items].sort((a, b) =>
    a.date.localeCompare(b.date)
    || Number(a.time !== null) - Number(b.time !== null)
    || (a.time ?? '').localeCompare(b.time ?? '')
    || a.title.localeCompare(b.title))
}

export function timeLabel(item: CalendarItem): string {
  if (!item.time) return 'All day'
  return item.endTime ? `${fmtTime(item.time)} – ${fmtTime(item.endTime)}` : fmtTime(item.time)
}
