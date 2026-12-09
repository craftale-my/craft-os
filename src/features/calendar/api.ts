import { supabase } from '../../shared/lib/supabase'
import { writeOutcome } from '../../shared/lib/db-write'
import type { WriteOutcome } from '../../shared/lib/db-write'
import type { BranchRow } from '../../shared/lib/branches'
import { isRuleDate } from './recurrence'
import type { DueProject, DueTask } from './layers'
import type { CalendarEvent, EventException, EventPayload, StaffDate } from './types'

// Every read returns null when it failed, so the page can tell "none" from "couldn't load".

/** Events that can put something between `from` and `to`. Every repeating
 *  event is fetched (there are few, and a moved occurrence can land anywhere);
 *  one-off events only when they overlap the range. */
export async function loadEvents(
  from: string, to: string,
): Promise<{ events: CalendarEvent[]; exceptions: EventException[] } | null> {
  const evRes = await supabase
    .from('calendar_events')
    .select('*')
    .or(`repeat_rule.neq.none,and(starts_on.lte.${to},ends_on.gte.${from}),and(ends_on.is.null,starts_on.gte.${from},starts_on.lte.${to})`)
  if (evRes.error) return null
  const events = (evRes.data as CalendarEvent[] | null) ?? []

  const repeatingIds = events.filter(e => e.repeat_rule !== 'none').map(e => e.id)
  if (repeatingIds.length === 0) return { events, exceptions: [] }

  const exRes = await supabase
    .from('calendar_event_exceptions')
    .select('event_id, occurrence_date, is_cancelled, moved_to, start_time, end_time')
    .in('event_id', repeatingIds)
  if (exRes.error) return null
  return { events, exceptions: (exRes.data as EventException[] | null) ?? [] }
}

/** Open tasks due in the range. RLS decides which the caller may see. */
export async function loadDueTasks(from: string, to: string): Promise<DueTask[] | null> {
  const { data, error } = await supabase
    .from('tasks')
    .select('id, title, due_date')
    .gte('due_date', from)
    .lte('due_date', to)
    .neq('status', 'done')
  if (error) return null
  return (data as DueTask[] | null) ?? []
}

/** Projects still running that are due in the range. */
export async function loadDueProjects(from: string, to: string): Promise<DueProject[] | null> {
  const { data, error } = await supabase
    .from('projects')
    .select('id, name, due_date')
    .gte('due_date', from)
    .lte('due_date', to)
    .in('status', ['active', 'on_hold'])
  if (error) return null
  return (data as DueProject[] | null) ?? []
}

/** Birthdays (day and month only) and joining dates of active staff. */
export async function loadStaffDates(): Promise<StaffDate[] | null> {
  const { data, error } = await supabase.rpc('calendar_staff_dates')
  if (error) return null
  return (data as StaffDate[] | null) ?? []
}

export async function loadBranches(): Promise<BranchRow[] | null> {
  const { data, error } = await supabase.from('branches').select('id, name, is_active').order('name')
  if (error) return null
  return (data as BranchRow[] | null) ?? []
}

/** Insert (id null) or update an event. After an update, exceptions on dates
 *  the new rule no longer produces are deleted. That clean-up is housekeeping
 *  only — `occurrences()` already ignores such rows — so its failure is not
 *  reported. */
export async function saveEvent(id: string | null, payload: EventPayload): Promise<WriteOutcome> {
  const res = id
    ? await supabase.from('calendar_events').update(payload).eq('id', id).select('id')
    : await supabase.from('calendar_events').insert(payload).select('id')
  const outcome = writeOutcome(res)
  if (outcome.ok && id) await pruneExceptions(id, payload)
  return outcome
}

async function pruneExceptions(id: string, payload: EventPayload): Promise<void> {
  const { data } = await supabase.from('calendar_event_exceptions').select('occurrence_date').eq('event_id', id)
  const stale = ((data as { occurrence_date: string }[] | null) ?? [])
    .map(r => r.occurrence_date)
    .filter(d => payload.repeat_rule === 'none' || !isRuleDate(payload, d))
  if (stale.length === 0) return
  await supabase.from('calendar_event_exceptions').delete().eq('event_id', id).in('occurrence_date', stale)
}

/** Delete an event; its exceptions go with it (on delete cascade). */
export async function deleteEvent(id: string): Promise<WriteOutcome> {
  return writeOutcome(await supabase.from('calendar_events').delete().eq('id', id).select('id'))
}

export async function cancelOccurrence(eventId: string, occurrenceDate: string): Promise<WriteOutcome> {
  return writeOutcome(await supabase
    .from('calendar_event_exceptions')
    .upsert(
      { event_id: eventId, occurrence_date: occurrenceDate, is_cancelled: true, moved_to: null, start_time: null, end_time: null },
      { onConflict: 'event_id,occurrence_date' },
    )
    .select('event_id'))
}

export async function moveOccurrence(
  eventId: string, occurrenceDate: string, movedTo: string, startTime: string | null, endTime: string | null,
): Promise<WriteOutcome> {
  return writeOutcome(await supabase
    .from('calendar_event_exceptions')
    .upsert(
      { event_id: eventId, occurrence_date: occurrenceDate, is_cancelled: false, moved_to: movedTo, start_time: startTime, end_time: endTime },
      { onConflict: 'event_id,occurrence_date' },
    )
    .select('event_id'))
}

/** Undo a cancel or a move: the occurrence goes back to what the rule says. */
export async function restoreOccurrence(eventId: string, occurrenceDate: string): Promise<WriteOutcome> {
  return writeOutcome(await supabase
    .from('calendar_event_exceptions')
    .delete()
    .eq('event_id', eventId)
    .eq('occurrence_date', occurrenceDate)
    .select('event_id'))
}
