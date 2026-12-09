import { Attachments } from './Attachments'
import { Link } from 'react-router-dom'
import { changeDiff } from './change'
import { TYPE_LABEL, isLedgerType, viewPath } from './docs'
import { formatCents } from './journal'
import { TRADE_WORDS, type TradeKind } from './trade'
import type { AcDraft } from './types'

type Row = Record<string, unknown>
const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
const rows = (v: unknown) => (Array.isArray(v) ? v as Row[] : [])
const money = (v: unknown) => formatCents(Math.round(num(v) * 100))

const TD = 'py-1.5 pr-3'
const isTrade = (t: string): t is TradeKind => t in TRADE_WORDS
// Whole numbers until the last step, as trade.ts and SQL's round() do.
const lineCents = (l: Row) => Math.round((Math.round(num(l.qty) * 10000) * Math.round(num(l.unitPrice) * 100)) / 10000)

/** A line's description with its department and tax code underneath when it has them. */
function LineText({ l }: { l: Row }) {
  return (
    <>
      {text(l.description)}
      {(text(l.deptNo) || text(l.taxCode)) && (
        <span className="block text-xs">
          {text(l.deptNo) && <span className="mr-3">{`Dept ${text(l.deptNo)}`}</span>}
          {text(l.taxCode) && <span>{`Tax ${text(l.taxCode)}`}</span>}
        </span>
      )}
    </>
  )
}

const PARTY_FIELDS: [string, string][] = [
  ['accNo', 'Code'], ['companyName', 'Name'], ['registerNo', 'Registration no.'], ['address', 'Address'], ['postCode', 'Postcode'],
  ['phone1', 'Phone'], ['emailAddress', 'Email'], ['attention', 'Attention'], ['creditTerm', 'Credit term'],
]

const TAX_FIELDS: [string, string][] = [
  ['name', 'Tax name'], ['tin', 'TIN'], ['businessRegistrationNumber', 'Business registration no.'], ['sstRegistrationNumber', 'SST no.'],
  ['identityType', 'Identity type'], ['identityNo', 'Identity no.'], ['address', 'Tax address'], ['postCode', 'Post code'], ['city', 'City'],
  ['stateCode', 'State'], ['countryCode', 'Country'], ['phone', 'Tax phone'], ['emailAddress', 'Tax email'],
]

/** The tax lines of a customer or supplier draft: every filled field on a new one, only what changed beside the original. */
function taxLines(tax: unknown, original: unknown): string[] {
  if (tax === null || typeof tax !== 'object') return []
  const t = tax as Row
  if (original === null || typeof original !== 'object') return TAX_FIELDS.filter(([k]) => text(t[k])).map(([k, label]) => `${label}: ${text(t[k])}`)
  const o = original as Row
  return TAX_FIELDS.filter(([k]) => text(t[k]) !== text(o[k])).map(([k, label]) => `${label}: ${text(o[k]) || '(none)'} → ${text(t[k]) || '(none)'}`)
}

/** Everything in a draft that will be posted, for the person approving it. */
export function DraftSummary({ d }: { d: AcDraft }) {
  const master = (d.payload.master ?? {}) as Row
  const lines = rows(d.payload.details)
  const memo = text(master.note)

  if (d.doc_type === 'void') {
    const target = (d.payload.target ?? {}) as Row
    const type = text(target.docType)
    const label = type === 'knock_off' ? 'Delete knock-off' : `Void ${TYPE_LABEL[type as keyof typeof TYPE_LABEL] ?? type}`
    const reason = text(d.payload.voidReason)
    return (
      <div className="mt-3">
        <p className="text-sm font-medium text-brown-dark">{`${label} ${text(target.docNo)}`}</p>
        {reason ? <p className="text-sm text-brown-dark whitespace-pre-line mt-1">{`Reason: ${reason}`}</p> : <p className="text-sm text-bad mt-1">reason missing</p>}
        {isLedgerType(type) && <Link className="text-sm text-brown-dark underline underline-offset-2 mt-1 inline-block" to={viewPath(type, text(target.docNo))}>View document</Link>}
      </div>
    )
  }

  if (d.doc_type === 'amend') {
    const target = (d.payload.target ?? {}) as Row
    const type = text(target.docType)
    const diff = changeDiff(type, d.payload.before, d.payload.record)
    return (
      <div className="mt-3">
        <p className="text-sm font-medium text-brown-dark">{`Change ${text(target.docNo)}`}</p>
        {isLedgerType(type) && <Link className="text-sm text-brown-dark underline underline-offset-2 mt-1 inline-block" to={viewPath(type, text(target.docNo))}>View document</Link>}
        {diff.fields.length === 0 && !diff.lines && <p className="text-sm text-bad mt-1">nothing differs from the document</p>}
        {diff.fields.length > 0 && (
          <ul className="text-sm text-brown-dark mt-2 space-y-0.5">
            {diff.fields.map(f => <li key={f.label}>{`${f.label}: ${f.from} → ${f.to}`}</li>)}
          </ul>
        )}
        {diff.lines && (
          <div className="grid gap-4 sm:grid-cols-2 mt-3">
            {([['Before', diff.lines.before], ['After', diff.lines.after]] as const).map(([title, rows]) => (
              <div key={title}>
                <p className="text-xs font-medium text-brown-muted mb-1">{title}</p>
                <table className="w-full text-xs">
                  <thead><tr className="text-left text-brown-muted">{diff.lines!.head.map(h => <th key={h} className="py-1 pr-2 font-normal">{h}</th>)}</tr></thead>
                  <tbody>
                    {rows.map((r, i) => (
                      <tr key={i} className="border-t border-border-mid/60">{r.map((c, n) => <td key={n} className="py-1 pr-2 align-top">{c}</td>)}</tr>
                    ))}
                    {rows.length === 0 && <tr className="border-t border-border-mid/60"><td className="py-1 text-brown-muted" colSpan={diff.lines!.head.length}>No lines</td></tr>}
                  </tbody>
                </table>
              </div>
            ))}
          </div>
        )}
      </div>
    )
  }

  if (d.doc_type === 'customer' || d.doc_type === 'supplier') {
    const record = (d.payload.record ?? {}) as Row
    const what = d.doc_type
    const tax = taxLines(d.payload.tax, d.payload.taxOriginal)
    return (
      <div className="mt-3">
        <p className="text-sm font-medium text-brown-dark">{d.payload.mode === 'edit' ? `Change ${what}` : `New ${what}`}</p>
        <table className="w-full text-sm mt-2"><tbody>
          {PARTY_FIELDS.filter(([k]) => text(record[k])).map(([k, label]) => (
            <tr key={k} className="border-t border-border-mid/60">
              <td className={`${TD} w-40 text-xs text-brown-muted`}>{label}</td>
              <td className="py-1.5">{text(record[k])}</td>
            </tr>
          ))}
          {typeof record.isActive === 'boolean' && (
            <tr className="border-t border-border-mid/60">
              <td className={`${TD} w-40 text-xs text-brown-muted`}>Active</td>
              <td className="py-1.5">{record.isActive ? 'Yes' : 'No'}</td>
            </tr>
          )}
        </tbody></table>
        {tax.length > 0 && (
          <div className="mt-3">
            <p className="text-xs font-medium text-brown-muted mb-1">Tax details</p>
            <ul className="text-sm text-brown-dark space-y-0.5">{tax.map(l => <li key={l}>{l}</li>)}</ul>
          </div>
        )}
      </div>
    )
  }

  if (d.doc_type === 'knock_off') {
    return (
      <div className="mt-3">
        <p className="text-xs text-brown-muted">{`Account ${text(master.accNo)}`}{d.parent_id ? ' · settles a receipt or payment entered in Craft OS' : ''}</p>
        <table className="w-full text-sm mt-2"><tbody>
          {lines.map((l, i) => (
            <tr key={i} className="border-t border-border-mid/60">
              <td className={`${TD} w-40 font-mono text-xs`}>{text(l.docNo)}</td>
              <td className={`${TD} text-brown-muted`}>{num(l.knockOffAmount) >= 0 ? 'Debit' : 'Credit'}</td>
              <td className="py-1.5 w-28 text-right">{money(Math.abs(num(l.knockOffAmount)))}</td>
            </tr>
          ))}
        </tbody></table>
      </div>
    )
  }

  if (d.doc_type === 'receipt' || d.doc_type === 'payment') {
    const methods = rows(d.payload.paymentDetails)
    const settle = rows(d.payload.settle)
    return (
      <div className="mt-3">
        <p className="text-xs text-brown-muted">
          {`${d.doc_type === 'receipt' ? 'From' : 'To'} ${text(master.dealWith)}`}{d.party_code ? ` · ${d.party_code}` : ''}
          {text(master.journalType) ? ` · journal type ${text(master.journalType)}` : <span className="text-bad">{' · journal type missing'}</span>}
        </p>
        {memo && <p className="text-sm text-brown-dark whitespace-pre-line mt-1">{memo}</p>}
        <table className="w-full text-sm mt-2"><tbody>
          {lines.map((l, i) => (
            <tr key={i} className="border-t border-border-mid/60">
              <td className={`${TD} w-32 font-mono text-xs`}>{text(l.accNo)}</td>
              <td className={`${TD} text-brown-muted`}><LineText l={l} /></td>
              <td className="py-1.5 w-28 text-right">{money(l.amount)}</td>
            </tr>
          ))}
          {methods.map((m, i) => (
            <tr key={`m${i}`} className="border-t border-border-mid/60">
              <td className={`${TD} w-32 text-xs`}>{`Paid by ${text(m.paymentMethod)}`}</td>
              <td className={`${TD} text-brown-muted`}>{text(m.chequeNo) ? `No. ${text(m.chequeNo)}` : ''}</td>
              <td className="py-1.5 w-28 text-right">{money(m.paymentAmt)}</td>
            </tr>
          ))}
          {settle.map((s, i) => (
            <tr key={`s${i}`} className="border-t border-border-mid/60">
              <td className={`${TD} w-32 font-mono text-xs`}>{text(s.docNo)}</td>
              <td className={`${TD} text-brown-muted`}>Settled by this document once it is posted</td>
              <td className="py-1.5 w-28 text-right">{money(s.amount)}</td>
            </tr>
          ))}
        </tbody></table>
      </div>
    )
  }

  if (isTrade(d.doc_type)) {
    const w = TRADE_WORDS[d.doc_type]
    const supplier = w.partyKind === 'creditor'
    const code = text(supplier ? master.creditorCode : master.debtorCode)
    const term = text(master.creditTerm)
    const location = text(supplier ? master.purchaseLocation : master.salesLocation)
    return (
      <div className="mt-3">
        <p className="text-xs text-brown-muted">
          {`${supplier ? 'From' : 'To'} ${text(supplier ? master.creditorName : master.debtorName)}`}{code ? ` · ${code}` : d.doc_type === 'quotation' ? <>{' · '}<span>no customer account yet</span></> : ''}
          {term ? ` · credit term ${term}` : <span className="text-bad">{' · credit term missing'}</span>}
          {location ? ` · location ${location}` : <span className="text-bad">{' · location missing'}</span>}
        </p>
        {d.doc_type === 'purchase_invoice' && (text(master.supplierInvoiceNo)
          ? <p className="text-sm text-brown-dark mt-1">{`Supplier bill ${text(master.supplierInvoiceNo)}`}</p>
          : <p className="text-sm text-bad mt-1">supplier bill number missing</p>)}
        {(d.doc_type === 'credit_note' || d.doc_type === 'purchase_return') && (text(master.reason)
          ? <p className="text-sm text-brown-dark mt-1">{`Reason: ${text(master.reason)}`}</p>
          : <p className="text-sm text-bad mt-1">reason missing</p>)}
        {d.doc_type === 'purchase_return' && text(master.supplierInvoiceNo) && <p className="text-sm text-brown-dark">{`Supplier bill ${text(master.supplierInvoiceNo)}`}</p>}
        {d.doc_type === 'purchase_return' && text(master.supplierCNNo) && <p className="text-sm text-brown-dark">{`Supplier credit note ${text(master.supplierCNNo)}`}</p>}
        {d.doc_type === 'credit_note' && text(master.ourInvoiceNo) && <p className="text-xs text-brown-muted">{`Credits ${text(master.ourInvoiceNo)}`}</p>}
        {w.eInvoice && (master.submitEInvoice === true
          ? <p className="text-sm font-medium text-brown-dark mt-1">e-Invoice: will be submitted to LHDN</p>
          : <p className="text-xs text-brown-muted mt-1">e-Invoice: not submitted</p>)}
        {memo && <p className="text-sm text-brown-dark whitespace-pre-line mt-1">{memo}</p>}
        <table className="w-full text-sm mt-2"><tbody>
          {lines.map((l, i) => (
            <tr key={i} className="border-t border-border-mid/60">
              {w.hasAccount && <td className={`${TD} w-32 font-mono text-xs`}>{text(l.accNo)}</td>}
              <td className={`${TD} text-brown-muted`}><LineText l={l} /></td>
              <td className={`${TD} w-36 text-right text-brown-muted`}>{`${num(l.qty)} × ${money(l.unitPrice)}`}</td>
              <td className="py-1.5 w-28 text-right">{formatCents(lineCents(l))}</td>
            </tr>
          ))}
          <tr className="border-t border-border-mid">
            <td className={`${TD} text-xs text-brown-muted`} colSpan={w.hasAccount ? 3 : 2}>Total before tax</td>
            <td className="py-1.5 w-28 text-right font-medium">{formatCents(lines.reduce((n, l) => n + lineCents(l), 0))}</td>
          </tr>
        </tbody></table>
        <Attachments draftId={d.id} editable={false} plain />
      </div>
    )
  }

  const journalType = d.doc_type === 'journal' ? text(master.journalType) : ''
  return (
    <>
      {(journalType || memo) && (
        <div className="mt-3 text-sm">
          {journalType && <p className="text-xs text-brown-muted">{`Journal type ${journalType}`}</p>}
          {memo && <p className="text-brown-dark whitespace-pre-line">{memo}</p>}
        </div>
      )}
      {lines.length > 0 && (
        <table className="w-full text-sm mt-3"><tbody>
          {lines.map((l, i) => (
            <tr key={i} className="border-t border-border-mid/60">
              <td className={`${TD} w-32 font-mono text-xs`}>{text(l.accNo)}</td>
              <td className={`${TD} text-brown-muted`}><LineText l={l} /></td>
              <td className={`${TD} w-28 text-right`}>{num(l.dr) ? money(l.dr) : ''}</td>
              <td className="py-1.5 w-28 text-right">{num(l.cr) ? money(l.cr) : ''}</td>
            </tr>
          ))}
        </tbody></table>
      )}
    </>
  )
}
