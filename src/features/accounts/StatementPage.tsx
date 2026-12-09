import { useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { businessDateMYT } from '../../shared/lib/procurement'
import { Button, ButtonLink, Card, PageHeader } from '../../shared/components/ui'
import { buttonClasses } from '../../shared/components/ui/Button'
import { fetchStatement, type PartySide } from './accountsApi'
import { TYPE_LABEL } from './docs'
import { formatCents } from './journal'
import { PARTY_WORDS } from './party'
import { TRUNCATED_NOTE, closingWords, defaultPeriod, periodProblem, printStatementPath, statementDocPath, toStatementModel, type StatementModel } from './statement'

const TH = 'p-3 text-xs font-normal text-brown-muted'
const INPUT = 'rounded-lg border border-border-mid bg-white px-3 h-10 text-sm text-brown-dark'

const typeWord = (t: string) => (TYPE_LABEL as Record<string, string>)[t] ?? t

/** A zero stays blank so the table shows only the side that moved. */
const money = (c: number) => (c ? formatCents(c) : '')

export default function StatementPage({ side }: { side: PartySide }) {
  const { code = '' } = useParams()
  const w = PARTY_WORDS[side]
  const today = useMemo(() => businessDateMYT(new Date()), [])
  const initial = useMemo(() => defaultPeriod(today), [today])
  const [from, setFrom] = useState(initial.from)
  const [to, setTo] = useState(initial.to)
  // The period last asked for; editing the inputs changes nothing until Show.
  const [asked, setAsked] = useState(initial)
  const [model, setModel] = useState<StatementModel | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    setModel(null); setError(null)
    fetchStatement(side, code, asked.from, asked.to)
      .then(r => { if (alive) setModel(toStatementModel(r)) })
      .catch(e => { if (alive) setError(e instanceof Error ? e.message : String(e)) })
    return () => { alive = false }
  }, [side, code, asked])

  const closing = closingWords(side, model?.closing ?? 0)
  const problem = periodProblem(from, to)
  const back = <ButtonLink to={`${w.base}/${encodeURIComponent(code)}`} variant="ghost">Back</ButtonLink>

  return (
    <div className="mx-auto max-w-5xl p-4 sm:p-6">
      <PageHeader eyebrow="Accounts" title="Statement" subtitle={<span>{model?.party.name ? `${model.party.name} · ` : ''}<span className="font-mono">{code}</span></span>}
        actions={<>
          {model && !model.truncated && <a href={printStatementPath(side, code, model.from, model.to)} target="_blank" rel="noopener noreferrer" className={buttonClasses('secondary')}>Print</a>}
          {back}
        </>} />

      <Card className="mb-4">
        <div className="flex items-end gap-3 flex-wrap">
          <div>
            <label className="block text-xs font-medium text-brown-muted mb-1" htmlFor="st-from">From</label>
            <input id="st-from" type="date" className={INPUT} value={from} onChange={e => setFrom(e.target.value)} />
          </div>
          <div>
            <label className="block text-xs font-medium text-brown-muted mb-1" htmlFor="st-to">To</label>
            <input id="st-to" type="date" className={INPUT} value={to} onChange={e => setTo(e.target.value)} />
          </div>
          <Button disabled={!!problem} onClick={() => setAsked({ from, to })}>Show</Button>
        </div>
        {problem && <p role="alert" className="mt-2 text-xs text-bad">{problem}</p>}
      </Card>

      {error && <Card className="mb-4 border border-bad/25"><p role="alert" className="text-sm text-bad">{error}</p></Card>}
      {!model && !error && <p className="text-sm text-brown-muted">Loading from AutoCount…</p>}
      {model?.truncated && <Card className="mb-4 border border-bad/25"><p role="alert" className="text-sm text-bad">{TRUNCATED_NOTE}</p></Card>}
      {model && !model.truncated && (
        <Card padded={false} className="overflow-x-auto">
          <table className="w-full text-sm min-w-[720px]">
            <thead><tr className="text-left border-b border-border-mid">
              <th className={`${TH} w-28`}>Date</th><th className={`${TH} w-32`}>Number</th><th className={`${TH} w-32`}>Type</th><th className={TH}>Description</th>
              <th className={`${TH} w-28 text-right`}>Debit</th><th className={`${TH} w-28 text-right`}>Credit</th><th className={`${TH} w-32 text-right`}>Balance</th>
            </tr></thead>
            <tbody>
              <tr className="border-b border-border-mid/60 text-brown-muted">
                <td className="p-3">{model.from}</td><td className="p-3" colSpan={5}>Balance brought forward</td>
                <td data-testid="opening" className="p-3 text-right">{formatCents(model.opening)}</td>
              </tr>
              {model.rows.map((r, i) => {
                const path = statementDocPath(r.docType, r.docNo)
                return (
                  <tr key={`${r.docType}/${r.docNo}/${i}`} className="border-b border-border-mid/60">
                    <td className="p-3">{r.date}</td>
                    <td className="p-3">{path
                      ? <Link className="font-mono text-xs text-brown-dark underline-offset-2 hover:underline" to={path}>{r.docNo}</Link>
                      : <span className="font-mono text-xs">{r.docNo}</span>}</td>
                    <td className="p-3 text-xs text-brown-muted">{typeWord(r.docType)}</td>
                    <td className="p-3">{r.description}</td>
                    <td className="p-3 text-right">{money(r.debit)}</td><td className="p-3 text-right">{money(r.credit)}</td>
                    <td className="p-3 text-right">{formatCents(r.balance)}</td>
                  </tr>
                )
              })}
            </tbody>
            <tfoot><tr className="font-medium">
              <td className="p-3">{model.to}</td><td className="p-3" colSpan={5}>{model.closing < 0 ? closing.label : 'Balance'}</td>
              <td data-testid="closing" className="p-3 text-right">{formatCents(closing.cents)}</td>
            </tr></tfoot>
          </table>
        </Card>
      )}
      {model && model.rows.length === 0 && !model.truncated && <p className="text-sm text-brown-muted mt-2">Nothing was posted in this period.</p>}
      {!model?.truncated && <p className="text-xs text-brown-muted mt-2">{side === 'customer' ? 'The balance is what the customer owes us.' : 'The balance is what we owe the supplier.'}</p>}
    </div>
  )
}
