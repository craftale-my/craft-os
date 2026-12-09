import { useEffect, useState } from 'react'
import { useParams, useSearchParams } from 'react-router-dom'
import { fetchCompanyProfile, fetchParty, fetchStatement, type PartySide } from './accountsApi'
import { formatCents } from './journal'
import { companyOf, partyAddressOf, printDate, type PrintModel } from './print'
import { TRUNCATED_NOTE, closingWords, periodProblem, toStatementModel, type StatementModel } from './statement'
import { TYPE_LABEL } from './docs'

// Same page rules as the document print page: only the sheet reaches paper.
const CSS = `
@page { size: A4; margin: 12mm; }
.print-sheet { width: 210mm; min-height: 297mm; }
@media print {
  .no-print { display: none !important; }
  .print-page { background: #fff !important; padding: 0 !important; }
  .print-sheet { box-shadow: none !important; margin: 0 !important; width: auto; min-height: 0; padding: 0 !important; }
}
`

export default function PrintStatementPage() {
  const { side = '', code = '' } = useParams()
  const [params] = useSearchParams()
  const from = params.get('from') ?? ''
  const to = params.get('to') ?? ''
  if (side !== 'customer' && side !== 'supplier') return <p className="p-6 text-sm text-bad">This type of statement cannot be printed.</p>
  const problem = periodProblem(from, to)
  if (problem) return <p className="p-6 text-sm text-bad">{problem}</p>
  return <Sheet key={`${side}/${code}/${from}/${to}`} side={side} code={code} from={from} to={to} />
}

const money = (c: number) => (c ? formatCents(c) : '')

function Sheet({ side, code, from, to }: { side: PartySide; code: string; from: string; to: string }) {
  const [model, setModel] = useState<StatementModel | null>(null)
  const [company, setCompany] = useState<PrintModel['company'] | null>(null)
  const [address, setAddress] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    // The company block and the party's address are niceties: the statement still prints without them.
    Promise.all([
      fetchStatement(side, code, from, to),
      fetchCompanyProfile().catch(() => ({})),
      fetchParty(side, code).then(r => partyAddressOf(r.record)).catch(() => [] as string[]),
    ])
      .then(([answer, profile, lines]) => { if (alive) { setModel(toStatementModel(answer)); setCompany(companyOf(profile)); setAddress(lines) } })
      .catch(e => { if (alive) setError(e instanceof Error ? e.message : String(e)) })
    return () => { alive = false }
  }, [side, code, from, to])

  const title = model ? `Statement ${model.party.code}` : null
  useEffect(() => {
    if (!title) return
    const before = document.title
    document.title = title
    return () => { document.title = before }
  }, [title])

  if (error) return <p className="p-6 text-sm text-bad">{error}</p>
  if (!model || !company) return <p className="p-6 text-sm text-brown-muted">Loading…</p>

  if (model.truncated) return <p className="p-6 text-sm text-bad">{TRUNCATED_NOTE}</p>
  const closing = closingWords(side, model.closing)
  const cell = 'py-1.5 px-2 align-top'
  return (
    <div className="print-page min-h-screen bg-neutral-200 p-4 sm:p-8">
      <style>{CSS}</style>
      <div className="no-print mx-auto mb-4 flex justify-end" style={{ maxWidth: '210mm' }}>
        <button type="button" className="h-10 px-4 rounded-xl bg-accent text-white text-sm font-semibold hover:bg-accent-hover" onClick={() => window.print()}>Print or save as PDF</button>
      </div>

      <div className="print-sheet relative mx-auto bg-white p-10 text-[13px] text-black shadow">
        <header className="flex items-start justify-between gap-6 border-b border-black pb-4">
          <div className="flex items-start gap-4">
            <img src="/craft-logo.jpg" alt="Craft logo" className="h-16 w-16 object-contain" />
            <div>
              {company.name && <p className="text-base font-bold">{company.name}</p>}
              {company.registerNo && <p className="text-xs">{`Registration no. ${company.registerNo}`}</p>}
              {company.address.map((l, i) => <p key={i} className="text-xs">{l}</p>)}
              {company.phone && <p className="text-xs">{`Tel ${company.phone}`}</p>}
              {company.email && <p className="text-xs">{company.email}</p>}
            </div>
          </div>
          <p className="text-2xl font-bold tracking-wide">STATEMENT OF ACCOUNT</p>
        </header>

        <section className="mt-4 grid grid-cols-2 gap-6">
          <div>
            <p className="text-xs text-neutral-500">{side === 'customer' ? 'Customer' : 'Supplier'}</p>
            <p className="font-bold">{model.party.name}</p>
            <p className="text-xs">{model.party.code}</p>
            {address.map((l, i) => <p key={i} className="text-xs">{l}</p>)}
          </div>
          <div className="text-right text-xs">
            <p><span className="text-neutral-500">Period </span>{`${printDate(model.from)} to ${printDate(model.to)}`}</p>
          </div>
        </section>

        <table className="mt-5 w-full border-collapse text-xs">
          <thead>
            <tr className="border-y border-black text-left">
              <th className={cell}>Date</th><th className={cell}>Number</th><th className={cell}>Type</th><th className={cell}>Description</th>
              <th className={`${cell} text-right`}>Debit</th><th className={`${cell} text-right`}>Credit</th><th className={`${cell} text-right`}>Balance</th>
            </tr>
          </thead>
          <tbody>
            <tr className="border-b border-neutral-300"><td className={cell}>{printDate(model.from)}</td><td className={cell} colSpan={5}>Balance brought forward</td><td className={`${cell} text-right`}>{formatCents(model.opening)}</td></tr>
            {model.rows.map((r, i) => (
              <tr key={i} className="border-b border-neutral-300">
                <td className={cell}>{printDate(r.date)}</td><td className={cell}>{r.docNo}</td>
                <td className={cell}>{(TYPE_LABEL as Record<string, string>)[r.docType] ?? r.docType}</td><td className={cell}>{r.description}</td>
                <td className={`${cell} text-right`}>{money(r.debit)}</td><td className={`${cell} text-right`}>{money(r.credit)}</td><td className={`${cell} text-right`}>{formatCents(r.balance)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t border-black font-bold"><td className={cell}>{printDate(model.to)}</td><td className={cell} colSpan={5}>Balance</td><td className={`${cell} text-right`}>{formatCents(model.closing)}</td></tr>
          </tfoot>
        </table>

        <div className="mt-6 flex justify-end">
          <div className="w-72 border-t border-black pt-1 font-bold flex justify-between">
            <span>{closing.label}</span><span>{`RM ${formatCents(closing.cents)}`}</span>
          </div>
        </div>
        <p className="mt-10 text-center text-[11px] text-neutral-500">This is a computer-generated document.</p>
      </div>
    </div>
  )
}
