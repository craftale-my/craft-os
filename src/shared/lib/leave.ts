const round1 = (n: number) => Math.round(n * 10) / 10

/** AL balance from the accrual ledger. `balance` ignores pending requests;
 *  `available` also reserves pending annual days so double-applying can't
 *  overspend. */
export function calcAlBalance(
  entries: { amount: number }[],
  approvedDays: number,
  pendingDays: number,
): { balance: number; available: number } {
  const accrued = entries.reduce((sum, e) => sum + e.amount, 0)
  const balance = round1(accrued - approvedDays)
  return { balance, available: round1(balance - pendingDays) }
}

/** Earliest-expiring `days` grants (FIFO by expiry), or null if not enough. */
export function pickPhGrantsFifo<G extends { id: string; expires_at: string }>(
  grants: G[],
  days: number,
): G[] | null {
  if (grants.length < days) return null
  return [...grants].sort((a, b) => a.expires_at.localeCompare(b.expires_at)).slice(0, days)
}

type AlRequest = { leave_type: string; status: string; total_days: number; al_days?: number | null }

/** Annual-leave days already spent: annual requests in full, plus the part of
 *  each approved Emergency Leave that was taken out of annual leave. */
export function alDaysApproved(requests: AlRequest[]): number {
  return requests
    .filter(r => r.status === 'approved')
    .reduce((sum, r) => sum
      + (r.leave_type === 'annual' ? Number(r.total_days) : r.leave_type === 'emergency' ? Number(r.al_days ?? 0) : 0), 0)
}

/** Days held back by requests still waiting. A pending Emergency Leave reserves
 *  its full length, because approval takes as much of it from annual leave as
 *  the balance allows. */
export function alDaysPending(requests: AlRequest[]): number {
  return requests
    .filter(r => r.status === 'pending' && (r.leave_type === 'annual' || r.leave_type === 'emergency'))
    .reduce((sum, r) => sum + Number(r.total_days), 0)
}

/** Emergency Leave comes out of annual leave in half-day steps; whatever the
 *  balance cannot cover is unpaid. */
export function splitEmergencyLeave(totalDays: number, alBalance: number): { alDays: number; unpaidDays: number } {
  const usable = Math.max(0, Math.floor(alBalance * 2) / 2)
  const alDays = Math.min(totalDays, usable)
  return { alDays, unpaidDays: totalDays - alDays }
}

/** Leave days per year for a length of service: [under 2 years, 2 to under 5, 5 and over]. */
export function daysForService(joinedAt: string | null | undefined, bands: [number, number, number], on = new Date()): number {
  if (!joinedAt) return bands[0]
  const j = new Date(joinedAt)
  let years = on.getFullYear() - j.getFullYear()
  if (on.getMonth() < j.getMonth() || (on.getMonth() === j.getMonth() && on.getDate() < j.getDate())) years--
  return years >= 5 ? bands[2] : years >= 2 ? bands[1] : bands[0]
}

const LEAVE_BUCKET_MARK = '/leave-attachments/'
/** Path of an attachment inside the leave-attachments bucket. Old rows hold a
 *  full public URL from when the bucket was public; new rows hold the path. */
export function leaveAttachmentPath(stored: string): string {
  const i = stored.indexOf(LEAVE_BUCKET_MARK)
  if (!/^https?:\/\//.test(stored) || i < 0) return stored
  return decodeURIComponent(stored.slice(i + LEAVE_BUCKET_MARK.length).split('?')[0])
}
