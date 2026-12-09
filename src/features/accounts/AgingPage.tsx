import { Fragment, useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { businessDateMYT } from '../../shared/lib/procurement'
import { Badge, Card, PageHeader } from '../../shared/components/ui'
import { fetchAging, type PartySide } from './accountsApi'
import { AGING_BUCKETS, groupAging, type AgingGroups } from './aging'
import { viewPath } from './docs'
import { formatCents } from './journal'
import { PARTY_WORDS } from './party'

const TH = 'p-3 text-xs font-normal text-brown-muted text-right'

export default function AgingPage() {
  const [params, setParams] = useSearchParams()
  const side: PartySide = params.get('side') === 'supplier' ? 'supplier' : 'customer'
  const w = PARTY_WORDS[side]
  const today = useMemo(() => businessDateMYT(new Date()), [])
  const [groups, setGroups] = useState<AgingGroups | null>(null)
  const [truncated, setTruncated] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [open, setOpen] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    setGroups(null); setError(null); setOpen(null); setTruncated(false)
    fetchAging(side)
      .then(r => { if (alive) { setGroups(groupAging(r.rows, today)); setTruncated(r.truncated) } })
      .catch(e => { if (alive) setError(e instanceof Error ? e.message : String(e)) })
    return () => { alive = false }
  }, [side, today])

  const cell = (c: number) => <td className="p-3 text-right">{c ? formatCents(c) : ''}</td>
  const docType = side === 'customer' ? 'invoice' : 'purchase_invoice'

  return (
    <div className="mx-auto max-w-5xl p-4 sm:p-6">
      <PageHeader eyebrow="Accounts" title="Aging" subtitle={side === 'customer' ? 'What each customer still owes, by days past the due date' : 'What we still owe each supplier, by days past the due date'} />
      <div className="flex gap-2 mb-3">
        {(['customer', 'supplier'] as const).map(s => (
          <button key={s} type="button" onClick={() => setParams(s === 'customer' ? {} : { side: s })}
            className={`h-8 px-3 rounded-lg text-xs border ${side === s ? 'bg-brown-btn text-white border-brown-btn' : 'bg-white text-brown-muted border-border-mid'}`}>
            {PARTY_WORDS[s].Plural}
          </button>
        ))}
      </div>
      {error && <Card className="mb-4 border border-bad/25"><p className="text-sm text-bad">{error}</p></Card>}
      {truncated && <Card className="mb-4 border border-bad/25"><p role="alert" className="text-sm text-bad">The list is not complete: AutoCount has more documents than could be read, so the totals are lower than the true figures.</p></Card>}
      {!groups && !error && <p className="text-sm text-brown-muted">Loading from AutoCount…</p>}
      {groups && groups.parties.length === 0 && <p className="text-sm text-brown-muted">Nothing is outstanding.</p>}
      {groups && groups.parties.length > 0 && (
        <Card padded={false} className="overflow-x-auto">
          <table className="w-full text-sm min-w-[760px]">
            <thead><tr className="border-b border-border-mid">
              <th className={`${TH} text-left`}>{w.Plural.slice(0, -1)}</th>
              {AGING_BUCKETS.map(b => <th key={b} className={TH}>{b}</th>)}
              <th className={TH}>Total</th>
            </tr></thead>
            <tbody>
              {groups.parties.map(p => (
                <Fragment key={p.partyCode}>
                  <tr className="border-b border-border-mid/60 hover:bg-cream">
                    <td className="p-3">
                      <button type="button" aria-expanded={open === p.partyCode} className="text-left text-brown-dark" onClick={() => setOpen(open === p.partyCode ? null : p.partyCode)}>
                        <span className="font-mono text-xs mr-2">{p.partyCode}</span>{p.partyName}
                      </button>
                    </td>
                    {p.buckets.map((c, i) => <Fragment key={i}>{cell(c)}</Fragment>)}
                    <td className="p-3 text-right font-medium">{formatCents(p.total)}</td>
                  </tr>
                  {open === p.partyCode && (
                    <tr className="border-b border-border-mid/60 bg-cream/50">
                      <td className="p-3" colSpan={AGING_BUCKETS.length + 2}>
                        <table className="w-full text-xs">
                          <tbody>
                            {p.docs.map(d => (
                              <tr key={d.docNo}>
                                <td className="py-1 w-32"><Link className="font-mono text-brown-dark underline-offset-2 hover:underline" to={viewPath(docType, d.docNo)}>{d.docNo}</Link></td>
                                <td className="py-1 w-28 text-brown-muted">{d.docDate.slice(0, 10)}</td>
                                <td className="py-1 text-brown-muted">{d.dueDate ? `Due ${d.dueDate.slice(0, 10)}` : ''}</td>
                                <td className="py-1 w-24">{d.bucket !== 'Not due' && <Badge tone="danger">{d.bucket}</Badge>}</td>
                                <td className="py-1 w-28 text-right text-brown-muted">{`of ${formatCents(Math.round(d.total * 100))}`}</td>
                                <td className="py-1 w-28 text-right">{formatCents(d.cents)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
            <tfoot><tr className="font-medium">
              <td className="p-3">Total outstanding</td>
              {groups.totals.map((c, i) => <Fragment key={i}>{cell(c)}</Fragment>)}
              <td className="p-3 text-right">{formatCents(groups.total)}</td>
            </tr></tfoot>
          </table>
        </Card>
      )}
      <p className="text-xs text-brown-muted mt-2">
        {`This counts ${side === 'customer' ? 'invoices' : 'bills'} only; unapplied credits and ${side === 'customer' ? 'receipts' : 'payments'} show on the ${w.one}'s page.`}
      </p>
    </div>
  )
}
