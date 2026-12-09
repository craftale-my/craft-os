import { supabase } from '../../shared/lib/supabase'
import { localDateStr } from '../../shared/lib/attendance'
import type { ExitReason, StaffExit } from '../../shared/lib/staffExit'

/** One staff member's exit record, or null (none recorded, or RLS hides it
 *  from the caller). A real failure throws. */
export async function fetchStaffExit(staffId: string): Promise<StaffExit | null> {
  const { data, error } = await supabase
    .from('staff_exit').select('*').eq('staff_id', staffId).maybeSingle()
  if (error) throw new Error(error.message)
  return (data ?? null) as StaffExit | null
}

/** Every exit record the caller may read, keyed by staff id. */
export async function fetchStaffExits(): Promise<Record<string, StaffExit>> {
  const { data, error } = await supabase.from('staff_exit').select('*')
  if (error) throw new Error(error.message)
  return Object.fromEntries(((data ?? []) as StaffExit[]).map(r => [r.staff_id, r]))
}

/** How many scheduled days would be removed by setting this last working
 *  day: rows after it, dated today or later (the database never rewrites
 *  schedule history). A preview only, so a failed count reads as 0. */
export async function countScheduledAfter(staffId: string, lastWorkingDate: string): Promise<number> {
  const { count, error } = await supabase
    .from('scheduled_shifts').select('id', { count: 'exact', head: true })
    .eq('staff_id', staffId).gt('date', lastWorkingDate).gte('date', localDateStr())
  return error ? 0 : count ?? 0
}

export interface SetExitResult {
  status: 'active' | 'resigned'
  cleared_shifts: number
}

/** Records or changes an exit. Today or earlier resigns at once; a future
 *  date keeps the person active until it has passed. */
export async function setStaffExit(
  staffId: string, lastWorkingDate: string, reason: ExitReason, note: string,
): Promise<SetExitResult> {
  const { data, error } = await supabase.rpc('set_staff_exit', {
    p_staff_id: staffId,
    p_last_working_date: lastWorkingDate,
    p_reason: reason,
    p_note: note.trim() || null,
  })
  if (error) throw new Error(error.message)
  return data as SetExitResult
}

/** Cancels a planned exit, or reactivates a resigned staff member. */
export async function clearStaffExit(staffId: string): Promise<void> {
  const { error } = await supabase.rpc('clear_staff_exit', { p_staff_id: staffId })
  if (error) throw new Error(error.message)
}
