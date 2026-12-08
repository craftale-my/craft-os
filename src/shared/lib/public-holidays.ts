import { supabase } from './supabase'
import type { PublicHoliday } from '../types'

export interface PublicHolidayRow {
  id: string
  date: string
  name: string
  public_holiday_branches: { branch_id: string }[] | null
}

export function toPublicHoliday(row: PublicHolidayRow): PublicHoliday {
  return {
    id: row.id,
    date: row.date,
    name: row.name,
    branch_ids: (row.public_holiday_branches ?? []).map(b => b.branch_id),
  }
}

/** Holidays dated from `from` to `to` (YYYY-MM-DD, inclusive), oldest first. */
export async function loadPublicHolidays(from: string, to: string): Promise<PublicHoliday[]> {
  const { data } = await supabase
    .from('public_holidays')
    .select('id, date, name, public_holiday_branches(branch_id)')
    .gte('date', from)
    .lte('date', to)
    .order('date')
  return ((data as PublicHolidayRow[] | null) ?? []).map(toPublicHoliday)
}
