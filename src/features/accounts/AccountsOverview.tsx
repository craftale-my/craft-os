import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext'
import { businessDateMYT } from '../../shared/lib/procurement'
import { ButtonLink, Card, PageHeader } from '../../shared/components/ui'
import { fetchDrafts } from './accountsApi'
import { hasKeyProblem, overviewCounts } from './overview'
import type { AcDraft } from './types'

export default function AccountsOverviewPage() {
  const { staff } = useAuth()
  const today = useMemo(() => businessDateMYT(new Date()), [])
  const [drafts, setDrafts] = useState<AcDraft[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    fetchDrafts({ limit: 1000 }).then(setDrafts).catch(e => setError(e instanceof Error ? e.message : String(e)))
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
