import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { fetchCompanyProfile, fetchDocument } from './accountsApi'
import { isPrintable, toPrintModel, type PrintModel, type PrintableType } from './print'

// Everything but the sheet disappears on paper; a screen shows the sheet on grey as a preview.
const CSS = `
@page { size: A4; margin: 12mm; }
.print-sheet { width: 210mm; min-height: 297mm; }
@media print {
  .no-print { display: none !important; }
  .print-page { background: #fff !important; padding: 0 !important; }
  .print-sheet { box-shadow: none !important; margin: 0 !important; width: auto; min-height: 0; padding: 0 !important; }
}
`

export default function PrintDocumentPage() {
  const { docType = '', docNo = '' } = useParams()
  if (!isPrintable(docType)) return <p className="p-6 text-sm text-bad">This type of document cannot be printed.</p>
  return <Sheet key={`${docType}/${docNo}`} docType={docType} docNo={docNo} />
}

function Sheet({ docType, docNo }: { docType: PrintableType; docNo: string }) {
  const [model, setModel] = useState<PrintModel | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    // The company block is a nicety: a document still prints when the profile cannot be read.
    Promise.all([fetchDocument(docType, docNo), fetchCompanyProfile().catch(() => ({}))])
      .then(([r, profile]) => { if (alive) setModel(toPrintModel(docType, r.document, profile)) })
      .catch(e => { if (alive) setError(e instanceof Error ? e.message : String(e)) })
    return () => { alive = false }
  }, [docType, docNo])

  const title = model ? `${model.title} ${model.docNo}` : null
  useEffect(() => {
    if (!title) return
    const before = document.title
    document.title = title
    return () => { document.title = before }
  }, [title])

  if (error) return <p className="p-6 text-sm text-bad">{error}</p>
  if (!model) return <p className="p-6 text-sm text-brown-muted">Loading…</p>

  const m = model
  const cell = 'py-1.5 px-2 align-top'
  return (
    <div className="print-page min-h-screen bg-neutral-200 p-4 sm:p-8">
      <style>{CSS}</style>
      <div className="no-print mx-auto mb-4 flex justify-end" style={{ maxWidth: '210mm' }}>
        <button type="button" className="h-10 px-4 rounded-xl bg-accent text-white text-sm font-semibold hover:bg-accent-hover" onClick={() => window.print()}>Print or save as PDF</button>
      </div>

      <div className="print-sheet relative mx-auto bg-white p-10 text-[13px] text-black shadow">
        {m.voided && (
          <div aria-hidden className="pointer-events-none absolute inset-0 print:fixed flex items-center justify-center">
            <span className="-rotate-[30deg] text-[140px] font-bold tracking-widest text-red-600/20">VOID</span>
          </div>
        )}

        <header className="flex items-start justify-between gap-6 border-b border-black pb-4">
          <div className="flex items-start gap-4">
            <img src="/craft-logo.jpg" alt="Craft logo" className="h-16 w-16 object-contain" />
            <div>
              {m.company.name && <p className="text-base font-bold">{m.company.name}</p>}
              {m.company.registerNo && <p className="text-xs">{`Registration no. ${m.company.registerNo}`}</p>}
              {m.company.address.map((l, i) => <p key={i} className="text-xs">{l}</p>)}
              {m.company.phone && <p className="text-xs">{`Tel ${m.company.phone}`}</p>}
              {m.company.email && <p className="text-xs">{m.company.email}</p>}
            </div>
          </div>
          <p className="text-2xl font-bold tracking-wide">{m.title}</p>
        </header>

        <section className="mt-4 grid grid-cols-2 gap-6">
          <div>
            <p className="text-xs uppercase text-neutral-500">{m.partyLabel}</p>
            <p className="font-semibold">{m.partyName}</p>
            {m.partyCode && <p className="text-xs">{m.partyCode}</p>}
            {m.partyAddress.map((l, i) => <p key={i} className="text-xs">{l}</p>)}
          </div>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-0.5 justify-self-end text-xs">
            <dt className="text-neutral-500">No.</dt><dd className="font-semibold">{m.docNo}</dd>
            {m.date && <><dt className="text-neutral-500">Date</dt><dd>{m.date}</dd></>}
            {m.dueDate && <><dt className="text-neutral-500">Due date</dt><dd>{m.dueDate}</dd></>}
            {m.creditTerm && <><dt className="text-neutral-500">Credit term</dt><dd>{m.creditTerm}</dd></>}
            {m.ref && <><dt className="text-neutral-500">Reference</dt><dd>{m.ref}</dd></>}
          </dl>
        </section>

        {m.description && <p className="mt-4 font-medium">{m.description}</p>}

        <table className="mt-4 w-full border-collapse">
          <thead>
            <tr className="border-y border-black text-left text-xs">
              <th className={cell}>No.</th><th className={cell}>Description</th>
              {!m.cash && <><th className={`${cell} text-right`}>Qty</th><th className={`${cell} text-right`}>Price</th><th className={cell}>Tax</th></>}
              <th className={`${cell} text-right`}>Amount</th>
            </tr>
          </thead>
          <tbody>
            {m.lines.map(l => (
              <tr key={l.no} className="border-b border-neutral-300">
                <td className={cell}>{l.no}</td><td className={cell}>{l.description}</td>
                {!m.cash && <><td className={`${cell} text-right`}>{l.qty}</td><td className={`${cell} text-right`}>{l.unitPrice}</td><td className={cell}>{l.taxCode}</td></>}
                <td className={`${cell} text-right`}>{l.amount}</td>
              </tr>
            ))}
          </tbody>
        </table>

        {m.methods.length > 0 && (
          <table className="mt-4 w-full border-collapse text-xs">
            <thead><tr className="border-y border-black text-left"><th className={cell}>Paid by</th><th className={cell}>Cheque no.</th><th className={`${cell} text-right`}>Amount</th></tr></thead>
            <tbody>
              {m.methods.map((p, i) => <tr key={i} className="border-b border-neutral-300"><td className={cell}>{p.method}</td><td className={cell}>{p.chequeNo}</td><td className={`${cell} text-right`}>{p.amount}</td></tr>)}
            </tbody>
          </table>
        )}

        <div className="mt-4 flex justify-end">
          <div className="w-64">
            {m.totals.map(t => (
              <div key={t.label} className={`flex justify-between py-0.5 ${t.label === 'Total' ? 'border-t border-black font-bold' : ''}`}><span>{t.label}</span><span>{t.value}</span></div>
            ))}
          </div>
        </div>

        {m.note && <p className="mt-6 whitespace-pre-line text-xs">{m.note}</p>}
        <p className="mt-10 text-center text-[11px] text-neutral-500">This is a computer-generated document.</p>
      </div>
    </div>
  )
}
