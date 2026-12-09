/** Date-string helpers. Dates are 'YYYY-MM-DD'; months are 1–12. All maths is
 *  done in UTC so the browser's time zone can never shift a date. */

const DAY_MS = 86_400_000

const toMs = (ds: string) => Date.UTC(Number(ds.slice(0, 4)), Number(ds.slice(5, 7)) - 1, Number(ds.slice(8, 10)))
const fromMs = (ms: number) => new Date(ms).toISOString().slice(0, 10)
const pad = (n: number) => String(n).padStart(2, '0')

export const ymd = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`
export const addDays = (ds: string, n: number) => fromMs(toMs(ds) + n * DAY_MS)
export const daysBetween = (a: string, b: string) => Math.round((toMs(b) - toMs(a)) / DAY_MS)
export const daysInMonth = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate()

/** 0 = Monday … 6 = Sunday. */
const mondayIndex = (ds: string) => (new Date(toMs(ds)).getUTCDay() + 6) % 7

export function monthRange(y: number, m: number): { from: string; to: string } {
  return { from: ymd(y, m, 1), to: ymd(y, m, daysInMonth(y, m)) }
}

/** The month padded out to whole Monday-to-Sunday weeks. */
export function gridRange(y: number, m: number): { from: string; to: string } {
  const { from, to } = monthRange(y, m)
  return { from: addDays(from, -mondayIndex(from)), to: addDays(to, 6 - mondayIndex(to)) }
}

export function eachDay(from: string, to: string): string[] {
  const out: string[] = []
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d)
  return out
}

/** Today's date in Malaysia (UTC+8, no daylight saving). */
export function todayMY(now: Date = new Date()): string {
  return new Date(now.getTime() + 8 * 3_600_000).toISOString().slice(0, 10)
}

/** '14:30' or '14:30:00' → '2:30 PM'. */
export function fmtTime(t: string): string {
  const h = Number(t.slice(0, 2))
  return `${h % 12 || 12}:${t.slice(3, 5)} ${h < 12 ? 'AM' : 'PM'}`
}

/** 'Fri, 15 Jan 2027' */
export function fmtDay(ds: string): string {
  return new Date(toMs(ds)).toLocaleDateString('en-MY', {
    weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
  })
}

/** 'January 2027' */
export function monthTitle(y: number, m: number): string {
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-MY', { month: 'long', year: 'numeric', timeZone: 'UTC' })
}
