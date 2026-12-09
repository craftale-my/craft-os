import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext'
import { businessDateMYT } from '../../shared/lib/procurement'
import { ButtonLink, Card, PageHeader } from '../../shared/components/ui'
import { fetchDashboard, fetchDrafts } from './accountsApi'
import { asOfTime, toDashboardModel, type Bar, type DashboardModel, type Owed } from './dashboard'
import { formatCents } from './journal'
import { hasKeyProblem, overviewCounts } from './overview'
import type { AcDraft } from './types'

const rm = (c: number) => `RM ${formatCents(c)}`

/** One bar per day, scaled to the busiest day; no chart library. */
function SalesBars({ bars }: { bars: Bar[] }) {
  if (!bars.length) return null
  const W = 300
  const H = 48
  const step = W / bars.length
  return (
    <svg role="img" aria-label="Sales per day" viewBox={`0 0 ${W} ${H}`} className="mt-2 h-12 w-full" preserveAspectRatio="none">
      {bars.map((b, i) => {
        const h = (b.pct / 100) * H
        return (
          <rect key={b.date || i} data-testid="sales-bar" x={i * step + 0.5} y={H - h} width={Math.max(step - 1, 0.5)} height={h} className="fill-brown-btn" rx="1">
            <title>{`${b.date}: ${rm(b.cents)}`}</title>
          </rect>
        )
      })}
    </svg>
  )
}

function OwedCard({ label, owed, to, testId }: { label: string; owed: Owed; to: string; testId: string }) {
  return (
    <Link to={to} data-testid={testId}>
      <Card className="h-full hover:shadow-card">
        <p className="text-xs text-brown-muted">{label}</p>
        <p className="text-2xl font-semibold text-brown-dark mt-1">{`${owed.truncated ? 'at least ' : ''}${rm(owed.total)}`}</p>
        <p className={`text-xs mt-1 ${owed.overdue > 0 ? 'text-bad' : 'text-brown-muted'}`}>{`${rm(owed.overdue)} overdue`}</p>
        <p className="text-xs text-brown-muted">{`${owed.count} ${owed.count === 1 ? 'document' : 'documents'} open`}</p>
      </Card>
    </Link>
  )
}

function Figures({ d }: { d: DashboardModel }) {
  const q = d.quotations
  const rows: [string, { count: number; total: number }][] = [['Pending', q.pending], ['Won', q.won], ['Lost', q.lost]]
  return (
    <div className="grid gap-4 grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 mb-4">
      <Card data-testid="dash-sales">
        <p className="text-xs text-brown-muted">Sales, last 30 days</p>
        <p className="text-2xl font-semibold text-brown-dark mt-1">{`${d.salesTruncated ? 'at least ' : ''}${rm(d.sales.total)}`}</p>
        <SalesBars bars={d.sales.bars} />
      </Card>
      <OwedCard label="Customers owe us" owed={d.receivable} to="/accounts/aging" testId="dash-receivable" />
      <OwedCard label="We owe suppliers" owed={d.payable} to="/accounts/aging?side=supplier" testId="dash-payable" />
      <Card data-testid="dash-quotations">
        <p className="text-xs text-brown-muted">Quotations, last 12 months</p>
        <table className="mt-1 w-full text-sm">
          <tbody>
            {rows.map(([name, v]) => (
              <tr key={name}><td className="py-0.5 text-brown-muted">{name}</td><td className="py-0.5 text-right">{v.count}</td><td className="py-0.5 text-right text-brown-dark">{`${d.quotationsTruncated ? 'at least ' : ''}${rm(v.total)}`}</td></tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  )
}

export default function AccountsOverviewPage() {
  const { staff } = useAuth()
  const today = useMemo(() => businessDateMYT(new Date()), [])
  const [drafts, setDrafts] = useState<AcDraft[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [dash, setDash] = useState<DashboardModel | null>(null)
  const [dashError, setDashError] = useState<string | null>(null)

  useEffect(() => {
    fetchDrafts({ limit: 1000 }).then(setDrafts).catch(e => setError(e instanceof Error ? e.message : String(e)))
  }, [])

  // Live from AutoCount and slower than the queue: it must never hold the queue cards back.
  useEffect(() => {
    let alive = true
    fetchDashboard()
      .then(r => { if (alive) setDash(toDashboardModel(r)) })
      .catch(e => { if (alive) setDashError(e instanceof Error ? e.message : String(e)) })
    return () => { alive = false }
  }, [])

  const c = overviewCounts(drafts ?? [], staff?.id, today)
  const tiles = [
    { label: 'My drafts', value: c.mine, to: '/accounts/documents?show=mine' },
    { label: 'Awaiting approval', value: c.awaiting, to: '/accounts/documents?show=awaiting' },
    { label: 'Push failed', value: c.failed, to: '/accounts/documents?show=failed' },
    { label: 'Posted today', value: c.postedToday, to: '/accounts/documents?show=posted' },
  ]

  return (
    <div className="mx-auto max-w-5xl p-4 sm:p-6">
      <PageHeader eyebrow="Accounts" title="Overview" subtitle="Documents entered here are approved, then posted to AutoCount"
        actions={<>
          <ButtonLink to="/accounts/invoices/new" variant="secondary">New invoice</ButtonLink>
          <ButtonLink to="/accounts/bills/new" variant="secondary">New purchase invoice</ButtonLink>
          <ButtonLink to="/accounts/receipts/new" variant="secondary">New receipt</ButtonLink>
          <ButtonLink to="/accounts/payments/new" variant="secondary">New payment</ButtonLink>
          <ButtonLink to="/accounts/journal/new">New journal entry</ButtonLink>
        </>} />
      {error && <Card className="mb-4 border border-bad/25"><p className="text-sm text-bad">{error}</p></Card>}
      {hasKeyProblem(drafts ?? []) && (
        <Card className="mb-4 border border-bad/25">
          <p className="text-sm text-bad"><strong>AutoCount API key problem.</strong> AutoCount refused the key, so approved documents are not being posted. An approver should check Accounts Settings, then press Retry on Approvals.</p>
        </Card>
      )}
      {dash && <Figures d={dash} />}
      {dash && asOfTime(dash.asOf) && <p className="mb-4 -mt-2 text-xs text-brown-muted">{`As of ${asOfTime(dash.asOf)}`}</p>}
      {dashError && <p role="status" className="mb-4 text-xs text-brown-muted">{`The figures from AutoCount could not be loaded: ${dashError}`}</p>}
      {!dash && !dashError && <p className="mb-4 text-xs text-brown-muted">Loading figures from AutoCount…</p>}
      <div className="grid gap-4 grid-cols-2 lg:grid-cols-4">
        {tiles.map(t => (
          <Link key={t.label} to={t.to}>
            <Card className="hover:shadow-card">
              <p className="text-xs text-brown-muted">{t.label}</p>
              <p className="text-3xl font-semibold text-brown-dark mt-1">{drafts ? t.value : '–'}</p>
            </Card>
          </Link>
        ))}
      </div>
    </div>
  )
}
