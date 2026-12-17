import type { Stage } from './types'

/** Pure rules of the Product Launch module. Dates are 'YYYY-MM-DD'; all maths
 *  is done in UTC so the browser's time zone can never shift a date. */

const DAY_MS = 86_400_000
const toMs = (ds: string) => Date.UTC(Number(ds.slice(0, 4)), Number(ds.slice(5, 7)) - 1, Number(ds.slice(8, 10)))

export const CYCLE_DAYS = 42

export const addDays = (ds: string, n: number) => new Date(toMs(ds) + n * DAY_MS).toISOString().slice(0, 10)
export const daysBetween = (a: string, b: string) => Math.round((toMs(b) - toMs(a)) / DAY_MS)

/** Today in Malaysia, whatever the device's clock zone is. */
export function todayMY(now: Date = new Date()): string {
  return new Date(now.getTime() + 8 * 3_600_000).toISOString().slice(0, 10)
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

/** '2027-01-04' → '4 Jan 2027'. */
export function fmtDate(ds: string | null | undefined): string {
  if (!ds) return '—'
  const d = ds.slice(0, 10)
  return `${Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`
}

/** '2027-01-04' → 'Mon 4 Jan'. */
export function fmtDay(ds: string | null | undefined): string {
  if (!ds) return '—'
  const d = ds.slice(0, 10)
  return `${WEEKDAYS[new Date(toMs(d)).getUTCDay()]} ${Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1]}`
}

/** One slot every six weeks, starting on `first`. */
export function slotDates(first: string, count: number): string[] {
  return Array.from({ length: Math.max(0, count) }, (_, i) => addDays(first, i * CYCLE_DAYS))
}

/** Where the next batch of slots should start: six weeks after the last one, or six weeks from today. */
export function nextSlotStart(existing: string[], today: string): string {
  if (existing.length === 0) return addDays(today, CYCLE_DAYS)
  const last = existing.reduce((a, b) => (a > b ? a : b))
  return addDays(last, CYCLE_DAYS)
}

export const taskDueDate = (launchDate: string, daysBefore: number) => addDays(launchDate, -daysBefore)

/** The stages a launch walks through, in order. 'cancelled' is off the path. */
export const STAGE_PATH: Stage[] = ['approval', 'development', 'preparation', 'live', 'review', 'closed']

export function stageIndex(stage: Stage): number {
  return STAGE_PATH.indexOf(stage)
}

export interface TaskCounts { total: number; done: number; overdue: number }

export function countTasks(tasks: { done: boolean; due_date: string | null }[], today: string): TaskCounts {
  let done = 0
  let overdue = 0
  for (const t of tasks) {
    if (t.done) done++
    else if (t.due_date && t.due_date < today) overdue++
  }
  return { total: tasks.length, done, overdue }
}

export interface BehindInput {
  /** null = an empty slot. */
  stage: Stage | null
  launchDate: string
  today: string
  overdueTasks?: number
  /** The day the review became due. */
  reviewDueOn?: string | null
}

/** Why a slot is behind schedule, or null when it is on track. The text is shown to the user. */
export function behindReason({ stage, launchDate, today, overdueTasks = 0, reviewDueOn }: BehindInput): string | null {
  const daysLeft = daysBetween(today, launchDate)
  if (stage === null) {
    if (daysLeft < 0) return null // a slot that passed empty is history, not a warning
    return daysLeft < CYCLE_DAYS ? 'No product chosen yet' : null
  }
  switch (stage) {
    case 'approval':
      return daysLeft < 35 ? 'Still waiting for approval' : null
    case 'development':
      return daysLeft < 21 ? 'Testing is not passed yet' : null
    case 'preparation':
      if (daysLeft < 0) return 'Launch date has passed'
      return overdueTasks > 0 ? `${overdueTasks} task${overdueTasks === 1 ? '' : 's'} overdue` : null
    case 'review':
      return reviewDueOn && daysBetween(reviewDueOn, today) > 14 ? 'Review is not closed yet' : null
    default:
      return null
  }
}

/** Revenue less cost, in sen; null while either is unknown. */
export function marginSen(revenueSen: number | null, costSen: number | null): number | null {
  if (revenueSen == null || costSen == null) return null
  return revenueSen - costSen
}

/** Margin as a share of revenue, one decimal; null when it cannot be worked out. */
export function marginPct(revenueSen: number | null, costSen: number | null): number | null {
  const m = marginSen(revenueSen, costSen)
  if (m == null || !revenueSen) return null
  return Math.round((m / revenueSen) * 1000) / 10
}

export function fmtRM(sen: number | null | undefined): string {
  if (sen == null) return '—'
  return `RM ${(sen / 100).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

/** 'RM 1,234.50' typed by a person → sen; null when it is not a number. */
export function parseRM(text: string): number | null {
  const clean = text.replace(/[^0-9.]/g, '')
  if (clean === '' || clean.split('.').length > 2) return null
  const n = Number(clean)
  return Number.isFinite(n) ? Math.round(n * 100) : null
}

/** The storage path of an uploaded file: <kind>/<owner id>/<unique>.<ext>. */
export function filePath(kind: string, ownerId: string, fileName: string, unique: string): string {
  const dot = fileName.lastIndexOf('.')
  const ext = dot > 0 ? fileName.slice(dot + 1).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8) : ''
  return `${kind}/${ownerId}/${unique}${ext ? `.${ext}` : ''}`
}
