// The Overview's figures: the pure part, turning the function's answer (ringgit) into cents and bar heights.
export interface Amount { count: number; total: number }

export interface DashboardAnswer {
  asOf: string
  sales: { total: number; days: { date: string; total: number }[] }
  receivable: { total: number; overdue: number; count: number; truncated?: boolean }
  payable: { total: number; overdue: number; count: number; truncated?: boolean }
  quotations: { pending: Amount; won: Amount; lost: Amount }
}

export interface Bar { date: string; cents: number; pct: number }
export interface Owed { total: number; overdue: number; count: number; truncated: boolean }
export interface DashboardModel {
  asOf: string
  sales: { total: number; bars: Bar[] }
  receivable: Owed
  payable: Owed
  quotations: { pending: Amount; won: Amount; lost: Amount }
}

const cents = (n: unknown) => (typeof n === 'number' && Number.isFinite(n) ? Math.round(n * 100) : 0)
const count = (n: unknown) => (typeof n === 'number' && Number.isFinite(n) ? n : 0)
const owed = (o: Partial<DashboardAnswer['receivable']> | undefined): Owed =>
  ({ total: cents(o?.total), overdue: cents(o?.overdue), count: count(o?.count), truncated: o?.truncated === true })
const amount = (a: Partial<Amount> | undefined): Amount => ({ count: count(a?.count), total: cents(a?.total) })

export function toDashboardModel(a: DashboardAnswer): DashboardModel {
  const days = Array.isArray(a?.sales?.days) ? a.sales.days : []
  const values = days.map(d => cents(d.total))
  const max = Math.max(0, ...values)
  const bars = days.map((d, i) => ({
    date: String(d.date ?? ''), cents: values[i],
    // A day with sales never vanishes: at least a sliver.
    pct: values[i] <= 0 || max <= 0 ? 0 : Math.max(2, Math.round(values[i] / max * 1000) / 10),
  }))
  return {
    asOf: typeof a?.asOf === 'string' ? a.asOf : '',
    sales: { total: cents(a?.sales?.total), bars },
    receivable: owed(a?.receivable), payable: owed(a?.payable),
    quotations: { pending: amount(a?.quotations?.pending), won: amount(a?.quotations?.won), lost: amount(a?.quotations?.lost) },
  }
}
