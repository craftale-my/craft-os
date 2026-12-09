import type { Staff } from '../types'
import { localDateStr } from './attendance'

/** Why someone left. Mirrors the check on staff_exit.exit_reason
 *  (supabase/migration-2026-12-09-staff-exit.sql). */
export const EXIT_REASONS = [
  { value: 'resigned',       label: 'Resigned' },
  { value: 'terminated',     label: 'Terminated' },
  { value: 'contract_ended', label: 'Contract ended' },
  { value: 'absconded',      label: 'Absconded' },
  { value: 'other',          label: 'Other' },
] as const

export type ExitReason = typeof EXIT_REASONS[number]['value']

/** staff_exit row. RLS: hr/manager/admin/owner, never the staff member
 *  themself. exit_reason is null only on rows backfilled from old data. */
export interface StaffExit {
  staff_id: string
  exit_reason: ExitReason | null
  exit_note: string | null
  recorded_by: string | null
  recorded_at: string
}

export function exitReasonLabel(reason: string | null | undefined): string {
  return EXIT_REASONS.find(r => r.value === reason)?.label ?? ''
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** "2026-12-31" → "31 Dec 2026", or "31 Dec" with `short`. Pure string work:
 *  a YYYY-MM-DD date must never pass through a timezone. */
export function fmtExitDate(date: string, short = false): string {
  const [y, m, d] = date.split('-').map(Number)
  const base = `${d} ${MONTHS[m - 1]}`
  return short ? base : `${base} ${y}`
}

type ExitFields = Pick<Staff, 'status' | 'last_working_date'>

/** Still working, with a last working day set (today counts: they work it). */
export function isLeaving(staff: ExitFields, today: string = localDateStr()): boolean {
  return staff.status !== 'resigned' && !!staff.last_working_date && staff.last_working_date >= today
}

/** `date` falls after the person's last working day, so nothing can be
 *  scheduled on it. The database enforces the same rule. */
export function isAfterLastDay(staff: Pick<Staff, 'last_working_date'>, date: string): boolean {
  return !!staff.last_working_date && date > staff.last_working_date
}

/** Newest exit first; staff with no recorded date go last. */
export function byLastWorkingDateDesc(a: Pick<Staff, 'last_working_date'>, b: Pick<Staff, 'last_working_date'>): number {
  return (b.last_working_date ?? '').localeCompare(a.last_working_date ?? '')
}
