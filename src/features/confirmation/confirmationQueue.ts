import type { Staff } from '../../shared/types'

/**
 * 入职满多少天还没 confirmation_date 就算该转正了。
 * system_rules.probation_days 线上被设成了 1,不能用,所以这里固定 90 天(三个月)。
 */
export const CONFIRMATION_DUE_DAYS = 90

type QueueStaff = Pick<Staff, 'id' | 'name' | 'status' | 'is_active' | 'joined_at' | 'confirmation_date'>

export interface ConfirmationQueue<S> {
  /** Worked CONFIRMATION_DUE_DAYS or more and still not confirmed — oldest first. */
  due: { staff: S; days: number }[]
  /** Still inside the probation window — closest to due first. */
  probation: { staff: S; days: number }[]
}

export function daysSince(iso: string, now: Date): number {
  const start = new Date(iso.length === 10 ? `${iso}T00:00:00` : iso)
  return Math.floor((now.getTime() - start.getTime()) / 86_400_000)
}

/** Active staff without a confirmation date, split into "due" and "in probation". */
export function buildConfirmationQueue<S extends QueueStaff>(
  staff: S[],
  now: Date = new Date(),
  dueDays: number = CONFIRMATION_DUE_DAYS,
): ConfirmationQueue<S> {
  const due: ConfirmationQueue<S>['due'] = []
  const probation: ConfirmationQueue<S>['probation'] = []
  for (const s of staff) {
    if (s.confirmation_date || s.status !== 'active' || s.is_active === false) continue
    // No join date: we can't tell how long they've worked, so put them where someone will look.
    const days = s.joined_at ? daysSince(s.joined_at, now) : Number.POSITIVE_INFINITY
    ;(days >= dueDays ? due : probation).push({ staff: s, days })
  }
  due.sort((a, b) => b.days - a.days || a.staff.name.localeCompare(b.staff.name))
  probation.sort((a, b) => b.days - a.days || a.staff.name.localeCompare(b.staff.name))
  return { due, probation }
}

/** "4 mo", "3 wk", "5 days" — tenure at a glance. */
export function formatTenure(days: number): string {
  if (!Number.isFinite(days)) return 'Join date unknown'
  if (days >= 60) return `${Math.floor(days / 30)} mo`
  if (days >= 14) return `${Math.floor(days / 7)} wk`
  return `${Math.max(days, 0)} day${days === 1 ? '' : 's'}`
}
