import { useEffect, useState } from 'react'
import { loadPublicHolidays } from '../../shared/lib/public-holidays'
import type { BranchRow } from '../../shared/lib/branches'
import { loadBranches, loadDueProjects, loadDueTasks, loadEvents, loadStaffDates } from './api'
import { gridRange } from './dates'
import { eventItems, holidayItems, projectItems, sortItems, staffDateItems, taskItems } from './layers'
import type { CalendarItem, EventException } from './types'

export interface MonthData {
  loading: boolean
  /** Every layer, merged and sorted, for the month padded to whole weeks. */
  items: CalendarItem[]
  exceptions: EventException[]
  branches: BranchRow[]
  /** Names of the layers that failed to load. */
  failed: string[]
}

const EMPTY: MonthData = { loading: true, items: [], exceptions: [], branches: [], failed: [] }

/** Loads one month. `withWork` false ⇒ tasks and projects are not requested
 *  (their RLS would return nothing to this viewer anyway). */
export function useCalendarMonth(year: number, month: number, withWork: boolean, reloadKey: number): MonthData {
  const [data, setData] = useState<MonthData>(EMPTY)

  useEffect(() => {
    let live = true
    const { from, to } = gridRange(year, month)
    setData(d => ({ ...d, loading: true }))
    // A loader that throws counts as failed (null), same as one that returns null.
    const safe = <T,>(p: Promise<T | null>): Promise<T | null> => p.catch(() => null)
    Promise.all([
      safe(loadEvents(from, to)),
      safe(loadPublicHolidays(from, to)),
      withWork ? safe(loadDueTasks(from, to)) : Promise.resolve([]),
      withWork ? safe(loadDueProjects(from, to)) : Promise.resolve([]),
      safe(loadStaffDates()),
      safe(loadBranches()),
    ]).then(([ev, holidays, tasks, projects, staff, branchRows]) => {
      if (!live) return
      const branches = branchRows ?? []
      const failed: string[] = []
      if (ev === null) failed.push('Meetings and outlet events')
      if (holidays === null) failed.push('Public holidays')
      if (tasks === null) failed.push('Task due dates')
      if (projects === null) failed.push('Project due dates')
      if (staff === null) failed.push('Birthdays and anniversaries')
      if (branchRows === null) failed.push('Outlet names')
      setData({
        loading: false,
        items: sortItems([
          ...(ev ? eventItems(ev.events, ev.exceptions, branches, from, to) : []),
          ...holidayItems(holidays ?? [], branches),
          ...taskItems(tasks ?? []),
          ...projectItems(projects ?? []),
          ...staffDateItems(staff ?? [], from, to),
        ]),
        exceptions: ev?.exceptions ?? [],
        branches,
        failed,
      })
    })
    return () => { live = false }
  }, [year, month, withWork, reloadKey])

  return data
}
