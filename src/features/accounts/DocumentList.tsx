import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext'
import { businessDateMYT } from '../../shared/lib/procurement'
import { Badge, ButtonLink, Card, PageHeader } from '../../shared/components/ui'
import { callAutocount, fetchDrafts } from './accountsApi'
import { DraftStatusBadge } from './DraftStatusBadge'
import { formatCents } from './journal'
import { TYPE_LABEL, draftPath, isLedgerType, viewPath } from './docs'
import { filterDrafts, type ListFilter } from './overview'
import type { AcDraft, DocType, LiveRow } from './types'
import { isOverdue } from './view'

const FILTERS: { id: ListFilter; label: string }[] = [
  { id: 'all', label: 'All' }, { id: 'mine', label: 'My drafts' }, { id: 'awaiting', label: 'Awaiting approval' },
  { id: 'failed', label: 'Push failed' }, { id: 'posted', label: 'Posted today' },
]

const monthEnd = (month: string) => {
  const [y, m] = month.split('-').map(Number)
  return `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`
}

export interface DocumentListProps {
  /** One document type with its live AutoCount list, or every type (drafts only) when left out. */
  docType?: DocType
  title: string
  subtitle: string
  /** Where "new" goes and what the button says; no button when left out. */
  newPath?: string
  newLabel?: string
  /** Drafts only, no AutoCount list: for a type that is not a document in AutoCount (a void). */
  draftsOnly?: boolean
  /** Plural noun for the live list's empty line, e.g. 'journal entries'. */
  noun?: string
  /** What to tell the user about changing a posted document of this type. */
  footnote?: string
}

export function DocumentList({ docType, title, subtitle, newPath, newLabel, noun = 'documents', footnote, draftsOnly = false }: DocumentListProps) {
  const liveType = docType && !draftsOnly ? docType : undefined
  const { staff } = useAuth()
  const [params, setParams] = useSearchParams()
  const today = useMemo(() => businessDateMYT(new Date()), [])
  const show = (FILTERS.find(f => f.id === params.get('show'))?.id ?? 'all') as ListFilter
  const [drafts, setDrafts] = useState<AcDraft[]>([])
  const [month, setMonth] = useState(today.slice(0, 7))
  const [live, setLive] = useState<LiveRow[] | null>(null)
  const [liveMore, setLiveMore] = useState(false)
  const [liveError, setLiveError] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    fetchDrafts({ ...(docType ? { docType } : {}), limit: 500 })
      .then(rows => { if (alive) setDrafts(rows) })
      .catch(e => { if (alive) setError(e instanceof Error ? e.message : String(e)) })
    return () => { alive = false }
  }, [docType])

  useEffect(() => {
    if (!liveType) return
    let alive = true
    setLive(null); setLiveError(null); setLiveMore(false)
    callAutocount<{ rows: LiveRow[]; more?: boolean }>({ action: 'list_documents', docType: liveType, from: `${month}-01`, to: monthEnd(month), page: 1 })
      .then(r => {
        if (!alive) return
        if (r.ok) { setLive(r.data.rows); setLiveMore(r.data.more === true) } else setLiveError(r.error)
      })
      .catch(e => { if (alive) setLiveError(e instanceof Error ? e.message : String(e)) })
    return () => { alive = false }
  }, [month, liveType])

  const rows = filterDrafts(drafts, show, staff?.id, today)

  return (
    <div className="mx-auto max-w-5xl p-4 sm:p-6">
      <PageHeader eyebrow="Accounts" title={title} subtitle={subtitle}
        actions={newPath ? <ButtonLink to={newPath}>{newLabel ?? 'New'}</ButtonLink> : undefined} />
      {error && <Card className="mb-4 border border-bad/25"><p className="text-sm text-bad">{error}</p></Card>}

      <div className="flex gap-2 flex-wrap mb-3">
        {FILTERS.map(f => (
          <button key={f.id} type="button" onClick={() => setParams(f.id === 'all' ? {} : { show: f.id })}
            className={`h-8 px-3 rounded-lg text-xs border ${show === f.id ? 'bg-brown-btn text-white border-brown-btn' : 'bg-white text-brown-muted border-border-mid'}`}>
            {f.label}
          </button>
        ))}
      </div>

      <Card padded={false} className="mb-8 overflow-x-auto">
        <table className="w-full text-sm min-w-[640px]">
          <thead><tr className="text-left text-xs text-brown-muted border-b border-border-mid">
            <th className="p-3 w-28">Date</th>{!docType && <th className="p-3 w-32">Type</th>}<th className="p-3">Description</th><th className="p-3 w-32 text-right">Amount</th>
            <th className="p-3 w-40">Status</th><th className="p-3 w-32">AutoCount no.</th>
          </tr></thead>
          <tbody>
            {rows.map(d => (
              <tr key={d.id} className="border-b border-border-mid/60 hover:bg-cream">
                <td className="p-3">{d.doc_date}</td>
                {!docType && <td className="p-3 text-xs text-brown-muted">{TYPE_LABEL[d.doc_type]}</td>}
                <td className="p-3">
                  {draftPath(d)
                    ? <Link className="text-brown-dark underline-offset-2 hover:underline" to={draftPath(d)!}>{d.description || '(no description)'}</Link>
                    : (d.description || '(no description)')}
                </td>
                <td className="p-3 text-right">{formatCents(Math.round(d.total * 100))}</td>
                <td className="p-3"><DraftStatusBadge status={d.status} voided={!!d.voided_at} /></td>
                <td className="p-3 font-mono text-xs">{d.autocount_doc_no ?? ''}</td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td className="p-4 text-brown-muted" colSpan={docType ? 5 : 6}>No documents here.</td></tr>}
          </tbody>
        </table>
      </Card>

      {liveType && (
        <>
        <div className="flex items-end justify-between gap-3 mb-3 flex-wrap">
          <h2 className="text-base font-medium text-brown-dark">In AutoCount</h2>
          <label className="text-xs text-brown-muted">Month{' '}
            <input type="month" className="ml-1 rounded-lg border border-border-mid h-8 px-2 text-sm" value={month} onChange={e => e.target.value && setMonth(e.target.value)} />
          </label>
        </div>
        <Card padded={false} className="overflow-x-auto">
          {liveError && <p className="p-4 text-sm text-bad">{liveError}</p>}
          {!liveError && live === null && <p className="p-4 text-sm text-brown-muted">Loading from AutoCount…</p>}
          {live && (
            <table className="w-full text-sm min-w-[640px]">
              <thead><tr className="text-left text-xs text-brown-muted border-b border-border-mid">
                <th className="p-3 w-28">Date</th><th className="p-3 w-32">No.</th><th className="p-3">Description</th>
                <th className="p-3 w-32 text-right">Amount</th><th className="p-3 w-44">Status</th><th className="p-3 w-36" />
              </tr></thead>
              <tbody>
                {live.map(r => (
                  <tr key={r.docNo} className="border-b border-border-mid/60">
                    <td className="p-3">{r.docDate}</td>
                    <td className="p-3 font-mono text-xs">
                      {isLedgerType(liveType)
                        ? <Link className="text-brown-dark underline-offset-2 hover:underline" to={viewPath(liveType, r.docNo)}>{r.docNo}</Link>
                        : r.docNo}
                    </td>
                    <td className="p-3">{[r.party, r.description].filter(Boolean).join(' · ')}</td>
                    <td className="p-3 text-right">{formatCents(Math.round(r.total * 100))}</td>
                    <td className="p-3 text-xs">
                      {r.status && <span className="block text-brown-dark">{r.status}</span>}
                      {!r.cancelled && (r.outstanding ?? 0) > 0 && (
                        <span className="block text-brown-muted">
                          {`RM ${formatCents(Math.round((r.outstanding ?? 0) * 100))} due`}
                          {isOverdue(Math.round((r.outstanding ?? 0) * 100), r.dueDate, today) && <Badge tone="danger" className="ml-1">Overdue</Badge>}
                        </span>
                      )}
                    </td>
                    <td className="p-3 space-x-1">
                      {r.cancelled && <Badge tone="danger">Void</Badge>}
                      {r.ref.startsWith('CO-') && <Badge tone="brand">From Craft OS</Badge>}
                    </td>
                  </tr>
                ))}
                {live.length === 0 && <tr><td className="p-4 text-brown-muted" colSpan={6}>{`No ${noun} in this month.`}</td></tr>}
              </tbody>
            </table>
          )}
        </Card>
        {live && liveMore && <p className="text-xs text-brown-dark mt-2">Showing the first 100 entries.</p>}
        {footnote && <p className="text-xs text-brown-muted mt-2">{footnote}</p>}
        </>
      )}
    </div>
  )
}

export default function JournalListPage() {
  return (
    <DocumentList docType="journal" title="Journal" subtitle="Journal entries in Craft OS and in AutoCount"
      newPath="/accounts/journal/new" newLabel="New journal entry" noun="journal entries"
      footnote="Shows up to 100 entries per month. Open an entry to void it; to change one, void it and enter a new one." />
  )
}
