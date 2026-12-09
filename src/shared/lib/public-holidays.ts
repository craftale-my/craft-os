import { supabase } from './supabase'
import { holidayFor, holidayOn } from '../types'
import type { PublicHoliday, Staff } from '../types'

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

/**
 * Holidays dated from `from` to `to` (YYYY-MM-DD, inclusive), oldest first.
 * Returns null when the load failed, so callers can tell that apart from "none".
 */
export async function loadPublicHolidays(from: string, to: string): Promise<PublicHoliday[] | null> {
  try {
    const { data, error } = await supabase
      .from('public_holidays')
      .select('id, date, name, public_holiday_branches(branch_id)')
      .gte('date', from)
      .lte('date', to)
      .order('date')
    if (error) return null
    return ((data as PublicHolidayRow[] | null) ?? []).map(toPublicHoliday)
  } catch {
    return null
  }
}

/**
 * The holiday shown in a schedule column header: any holiday on the date when
 * all outlets are shown, otherwise the one that applies to the filtered outlet
 * (`filterBranch` is an outlet name; its id comes from the staff list).
 */
export function headerHoliday(
  holidays: PublicHoliday[],
  date: string,
  filterBranch: string,
  staff: Staff[],
): PublicHoliday | null {
  if (!filterBranch) return holidayOn(holidays, date)
  const branchId = staff.find(s => s.branch === filterBranch)?.branch_id ?? null
  return holidayFor(holidays, date, branchId)
}
