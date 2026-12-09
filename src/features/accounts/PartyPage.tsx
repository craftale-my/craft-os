import { useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { businessDateMYT } from '../../shared/lib/procurement'
import { Badge, ButtonLink, Card, PageHeader } from '../../shared/components/ui'
import { fetchOpenItems, fetchParty, type PartySide } from './accountsApi'
import { viewPath } from './docs'
import { formatCents } from './journal'
import type { OpenItem } from './knockoff'
import { PARTY_WORDS, openSummary, partyFromRecord, viewTypeOf } from './party'
import { statementPath } from './statement'

const TH = 'p-3 text-xs font-normal text-brown-muted'

function DocNo({ item }: { item: OpenItem }) {
  const type = viewTypeOf(item.docType)
  return type
    ? <Link className="font-mono text-xs text-brown-dark underline-offset-2 hover:underline" to={viewPath(type, item.docNo)}>{item.docNo}</Link>
    : <span className="font-mono text-xs">{item.docNo}</span>
}

function DocTable({ title, rows, note }: { title: string; rows: OpenItem[]; note?: string }) {
  return (
    <Card padded={false} className="mb-4 overflow-x-auto">
      <h2 className="px-3 pt-3 text-sm font-medium text-brown-dark">{title}</h2>
      {note && <p className="px-3 text-xs text-brown-muted">{note}</p>}
      <table className="w-full text-sm min-w-[520px]">
        <thead><tr className="text-left border-b border-border-mid"><th className={`${TH} w-32`}>No.</th><th className={`${TH} w-28`}>Date</th><th className={TH}>Type</th><th className={`${TH} w-32 text-right`}>Amount</th><th className={`${TH} w-32 text-right`}>Outstanding</th></tr></thead>
        <tbody>
          {rows.map(r => (
            <tr key={`${r.docType}/${r.docNo}`} className="border-b border-border-mid/60">
              <td className="p-3"><DocNo item={r} /></td>
              <td className="p-3">{r.docDate.slice(0, 10)}</td>
              <td className="p-3 text-xs text-brown-muted">{r.docType}</td>
              <td className="p-3 text-right">{formatCents(Math.round(Math.abs(r.amount) * 100))}</td>
              <td className="p-3 text-right">{formatCents(Math.round(r.outstanding * 100))}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  )
}

export default function PartyPage({ side }: { side: PartySide }) {
  const { code = '' } = useParams()
  const w = PARTY_WORDS[side]
  const today = useMemo(() => businessDateMYT(new Date()), [])
  const [record, setRecord] = useState<Record<string, unknown> | null>(null)
  const [tax, setTax] = useState<Record<string, unknown> | null>(null)
  const [items, setItems] = useState<OpenItem[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [itemsError, setItemsError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    setRecord(null); setTax(null); setItems(null); setError(null); setItemsError(null)
    fetchParty(side, code)
      .then(r => {
        if (!alive) return
        setRecord(r.record); setTax(r.tax)
        // The record is the page; a failure to list documents must not hide it.
        fetchOpenItems(code, today)
          .then(rows => { if (alive) setItems(rows) })
          .catch(e => { if (alive) setItemsError(e instanceof Error ? e.message : String(e)) })
      })
      .catch(e => { if (alive) setError(e instanceof Error ? e.message : String(e)) })
    return () => { alive = false }
  }, [side, code, today])

  const enc = encodeURIComponent(code)
  const back = <ButtonLink to={w.base} variant="ghost">Back</ButtonLink>
  if (!record) {
    return (
      <div className="mx-auto max-w-5xl p-4 sm:p-6">
        <PageHeader eyebrow="Accounts" title={code} subtitle="As AutoCount holds it" actions={back} />
        {error ? <Card className="border border-bad/25"><p className="text-sm text-bad">{error}</p></Card> : <p className="text-sm text-brown-muted">Loading from AutoCount…</p>}
      </div>
    )
  }

  const f = partyFromRecord(record)
  const summary = items ? openSummary(side, items, today) : null
  const fields: [string, string][] = [
    ['Registration no.', f.registerNo], ['Address', [f.address, f.postCode].filter(Boolean).join(' ')], ['Phone', f.phone1], ['Email', f.emailAddress],
    ['Attention', f.attention], ['Credit term', f.creditTerm],
    ['TIN', typeof tax?.tin === 'string' ? tax.tin : ''],
    ['Business registration no.', typeof tax?.businessRegistrationNumber === 'string' ? tax.businessRegistrationNumber : ''],
  ]

  return (
    <div className="mx-auto max-w-5xl p-4 sm:p-6">
      <PageHeader eyebrow="Accounts" title={f.companyName || code} subtitle={<span className="font-mono">{f.accNo || code}</span>}
        actions={<>
          <ButtonLink to={`${w.base}/new?code=${enc}`} variant="secondary">Edit</ButtonLink>
          <ButtonLink to={`${w.newDocPath}?party=${enc}`} variant="secondary">{w.newDocLabel}</ButtonLink>
          <ButtonLink to={`${w.cashPath}?party=${enc}`} variant="secondary">{w.cashLabel}</ButtonLink>
          <ButtonLink to={statementPath(side, code)} variant="secondary">Statement</ButtonLink>
          {back}
        </>} />

      <Card className="mb-4">
        {!f.isActive && <Badge className="mb-3">Inactive</Badge>}
        <div className="grid gap-4 sm:grid-cols-3">
          {fields.filter(([, v]) => v).map(([label, v]) => (
            <div key={label}><p className="text-xs text-brown-muted mb-0.5">{label}</p><p className="text-sm text-brown-dark whitespace-pre-line">{v}</p></div>
          ))}
        </div>
      </Card>

      {itemsError && <Card className="mb-4 border border-bad/25"><p role="alert" className="text-sm text-bad">{itemsError}</p></Card>}
      {!summary && !itemsError && <p className="text-sm text-brown-muted mb-4">Loading open documents…</p>}
      {summary && (
        <>
          <Card className="mb-4">
            <div className="flex items-end justify-between gap-4 flex-wrap">
              <div>
                <p className="text-xs text-brown-muted">{summary.owed < 0 ? (side === 'customer' ? 'In credit' : 'They owe us') : (side === 'customer' ? 'Owes us' : 'We owe')}</p>
                <p data-testid="owed" className="text-2xl text-brown-dark">{`RM ${formatCents(Math.abs(summary.owed))}`}</p>
              </div>
              <p className="text-xs text-brown-muted">{`Open documents on ${today}`}</p>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-4">
              {summary.buckets.map(b => (
                <div key={b.label} data-testid={`bucket-${b.label}`} className="rounded-lg border border-border-mid px-3 py-2">
                  <p className="text-xs text-brown-muted">{`${b.label} days`}</p>
                  <p className="text-sm text-brown-dark">{formatCents(b.cents)}</p>
                </div>
              ))}
            </div>
            <p className="text-xs text-brown-muted mt-2">By document date.</p>
          </Card>
          {summary.owedRows.length === 0 && summary.credits.length === 0 && <p className="text-sm text-brown-muted">Nothing is owed.</p>}
          {summary.owedRows.length > 0 && <DocTable title="Open documents" rows={summary.owedRows} />}
          {summary.credits.length > 0 && (
            <DocTable title="Unapplied credits" rows={summary.credits} note={`${formatCents(summary.creditTotal)} is taken off the total above.`} />
          )}
        </>
      )}
    </div>
  )
}
