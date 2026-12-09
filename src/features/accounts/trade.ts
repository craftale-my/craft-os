// Purchase invoices, quotations, invoices and credit notes: one form model for the four.
// supabase/functions/autocount/documents.ts repeats the checks on the server; that copy is the one that counts.

export type TradeKind = 'purchase_invoice' | 'quotation' | 'invoice' | 'credit_note'

export const TRADE_WORDS: Record<TradeKind, { one: string; party: 'Customer' | 'Supplier'; partyKind: 'debtor' | 'creditor'; hasAccount: boolean; eInvoice: boolean }> = {
  purchase_invoice: { one: 'purchase invoice', party: 'Supplier', partyKind: 'creditor', hasAccount: true, eInvoice: false },
  quotation: { one: 'quotation', party: 'Customer', partyKind: 'debtor', hasAccount: false, eInvoice: false },
  invoice: { one: 'invoice', party: 'Customer', partyKind: 'debtor', hasAccount: true, eInvoice: true },
  credit_note: { one: 'credit note', party: 'Customer', partyKind: 'debtor', hasAccount: true, eInvoice: true },
}

export interface TradeLine { accNo: string; description: string; qty: string; unitPrice: string; taxCode: string; deptNo: string }

export interface TradeFormState {
  docDate: string
  /** The customer's or supplier's account; a quotation may leave it '' for someone who is not a customer yet. */
  partyCode: string
  partyName: string
  creditTerm: string
  location: string
  description: string
  note: string
  /** Purchase invoice only. */
  supplierInvoiceNo: string
  /** Credit note only. */
  ourInvoiceNo: string
  reason: string
  submitEInvoice: boolean
  lines: TradeLine[]
}

export const emptyTradeLine = (): TradeLine => ({ accNo: '', description: '', qty: '1', unitPrice: '', taxCode: '', deptNo: '' })

export const emptyTrade = (today: string): TradeFormState => ({
  docDate: today, partyCode: '', partyName: '', creditTerm: '', location: '', description: '', note: '',
  supplierInvoiceNo: '', ourInvoiceNo: '', reason: '', submitEInvoice: false, lines: [emptyTradeLine()],
})

const QTY_MAX = 10_000_000
const PRICE_MAX = 1_000_000_000

type Parsed = { ok: number } | { bad: 'format' | 'decimals' | 'large' }

/** A typed quantity in ten-thousandths. No thousands comma: it is the quantity AutoCount stores. */
function parseQty(s: string): Parsed {
  const t = s.trim()
  const m = /^(\d*)(?:\.(\d*))?$/.exec(t)
  if (!m || t === '' || t === '.' || (m[1] === '' && !m[2])) return { bad: 'format' }
  if ((m[2] ?? '').length > 4) return { bad: 'decimals' }
  const n = Number(t)
  if (n > QTY_MAX) return { bad: 'large' }
  return { ok: Math.round(n * 10000) }
}

/** A typed price in cents; blank is 0, and a comma may group thousands. */
function parsePrice(s: string): Parsed {
  const t = s.replace(/,/g, '').trim()
  if (t === '') return { ok: 0 }
  const m = /^(\d*)(?:\.(\d*))?$/.exec(t)
  if (!m || t === '.' || (m[1] === '' && !m[2])) return { bad: 'format' }
  if ((m[2] ?? '').length > 2) return { bad: 'decimals' }
  const n = Number(t)
  if (n > PRICE_MAX) return { bad: 'large' }
  return { ok: Math.round(n * 100) }
}

const qtyE4 = (s: string): number | null => { const r = parseQty(s); return 'ok' in r ? r.ok : null }
const priceCents = (s: string): number | null => { const r = parsePrice(s); return 'ok' in r ? r.ok : null }

/** A line's amount in cents, or null when its quantity or price is not a number. */
export function lineCents(l: TradeLine): number | null {
  const q = qtyE4(l.qty)
  const p = priceCents(l.unitPrice)
  if (q === null || p === null) return null
  // Whole numbers until the last step, so a half cent rounds up the way SQL's round() does.
  return Math.round((q * p) / 10000)
}

// A new line already holds quantity 1, so the quantity alone does not make a line used.
const lineBlank = (l: TradeLine) => !l.accNo.trim() && !l.description.trim() && !l.unitPrice.trim() && !l.taxCode.trim() && !l.deptNo.trim()
const usedLines = (f: TradeFormState) => f.lines.filter(l => !lineBlank(l))

/** The document total in cents, before tax. */
export const tradeTotal = (f: TradeFormState): number => f.lines.reduce((n, l) => n + (lineCents(l) ?? 0), 0)

/** `partyCodes` is the active customer or supplier list; when given, a typed code outside it is a problem. */
export function tradeProblems(kind: TradeKind, f: TradeFormState, partyCodes?: readonly string[]): string[] {
  const w = TRADE_WORDS[kind]
  const who = w.party.toLowerCase()
  const out: string[] = []
  if (!f.docDate) out.push('Pick a date')
  if (kind !== 'quotation' && !f.partyCode.trim()) out.push(`Pick the ${who}`)
  if (partyCodes && f.partyCode.trim() && !partyCodes.includes(f.partyCode.trim())) out.push(`This ${who} is not in the active ${who} list`)
  if (!f.partyName.trim()) out.push(`Enter the ${who}'s name`)
  if (f.partyName.trim().length > 100) out.push('The name is over 100 characters')
  if (!f.creditTerm.trim()) out.push('Pick a credit term')
  if (!f.location.trim()) out.push('Pick a location')
  if (!f.description.trim()) out.push('Add a description')
  if (f.description.trim().length > 80) out.push('Description is over 80 characters')
  if (kind === 'purchase_invoice') {
    if (!f.supplierInvoiceNo.trim()) out.push('Enter the supplier\'s bill number')
    if (f.supplierInvoiceNo.trim().length > 50) out.push('The supplier bill number is over 50 characters')
  }
  if (kind === 'credit_note') {
    if (!f.reason.trim()) out.push('Give the reason for the credit note')
    if (f.reason.trim().length > 80) out.push('The reason is over 80 characters')
    if (f.ourInvoiceNo.trim().length > 50) out.push('The invoice number is over 50 characters')
  }

  let used = 0
  f.lines.forEach((l, i) => {
    if (lineBlank(l)) return
    used++
    const n = `Line ${i + 1}`
    const q = parseQty(l.qty)
    const p = parsePrice(l.unitPrice)
    if (w.hasAccount && !l.accNo.trim()) out.push(`${n}: pick an account`)
    if (!l.description.trim()) out.push(`${n}: add a description`)
    if (l.description.trim().length > 100) out.push(`${n}: description is over 100 characters`)
    const qtyOk = 'ok' in q && q.ok > 0
    if ('bad' in q && q.bad === 'decimals') out.push(`${n}: the quantity has more than 4 decimal places`)
    else if ('bad' in q && q.bad === 'large') out.push(`${n}: the quantity is too large`)
    else if (!qtyOk) out.push(`${n}: the quantity is not a number above 0`)
    if ('bad' in p) {
      out.push(p.bad === 'decimals' ? `${n}: the price has more than 2 decimal places` : p.bad === 'large' ? `${n}: the price is too large` : `${n}: the price is not a number`)
    } else if (qtyOk && (lineCents(l) ?? 0) <= 0) out.push(`${n}: enter a price`)
  })
  if (used < 1) out.push('Add at least one line')
  return out
}

/** The stored payload: exactly the fields the `autocount` function sends on, nothing else. */
export function toTradePayload(kind: TradeKind, f: TradeFormState): Record<string, unknown> {
  const w = TRADE_WORDS[kind]
  const party = w.partyKind === 'creditor'
    ? { creditorCode: f.partyCode.trim(), creditorName: f.partyName.trim(), purchaseLocation: f.location.trim() }
    : { debtorCode: f.partyCode.trim(), debtorName: f.partyName.trim(), salesLocation: f.location.trim() }
  return {
    master: {
      docDate: f.docDate, ...party, creditTerm: f.creditTerm.trim(), currencyRate: 1,
      description: f.description.trim(), note: f.note.trim(), inclusiveTax: false,
      ...(kind === 'purchase_invoice' ? { supplierInvoiceNo: f.supplierInvoiceNo.trim() } : {}),
      ...(kind === 'credit_note' ? { ourInvoiceNo: f.ourInvoiceNo.trim(), reason: f.reason.trim() } : {}),
      ...(w.eInvoice ? { submitEInvoice: f.submitEInvoice } : {}),
    },
    details: usedLines(f).map(l => ({
      ...(w.hasAccount ? { accNo: l.accNo.trim() } : {}),
      description: l.description.trim(), qty: (qtyE4(l.qty) ?? 0) / 10000, unitPrice: (priceCents(l.unitPrice) ?? 0) / 100,
      taxCode: l.taxCode.trim(), deptNo: l.deptNo.trim(),
    })),
  }
}

const str = (v: unknown) => (typeof v === 'string' ? v : '')
const positive = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0

export function fromTradePayload(kind: TradeKind, p: unknown, today: string): TradeFormState {
  if (p === null || typeof p !== 'object') return emptyTrade(today)
  const w = TRADE_WORDS[kind]
  const o = p as { master?: Record<string, unknown>; details?: unknown }
  const m = o.master ?? {}
  const creditor = w.partyKind === 'creditor'
  const lines = (Array.isArray(o.details) ? o.details as Record<string, unknown>[] : []).map(l => ({
    accNo: w.hasAccount ? str(l.accNo) : '', description: str(l.description),
    qty: positive(l.qty) ? String(l.qty) : '', unitPrice: positive(l.unitPrice) ? l.unitPrice.toFixed(2) : '',
    taxCode: str(l.taxCode), deptNo: str(l.deptNo),
  }))
  return {
    docDate: str(m.docDate).slice(0, 10) || today,
    partyCode: str(creditor ? m.creditorCode : m.debtorCode), partyName: str(creditor ? m.creditorName : m.debtorName),
    creditTerm: str(m.creditTerm), location: str(creditor ? m.purchaseLocation : m.salesLocation),
    description: str(m.description), note: str(m.note),
    supplierInvoiceNo: kind === 'purchase_invoice' ? str(m.supplierInvoiceNo) : '',
    ourInvoiceNo: kind === 'credit_note' ? str(m.ourInvoiceNo) : '',
    reason: kind === 'credit_note' ? str(m.reason) : '',
    submitEInvoice: w.eInvoice && m.submitEInvoice === true,
    lines: lines.length ? lines : [emptyTradeLine()],
  }
}

/** A new invoice started from a quotation's payload: the accountant still picks an account per line. */
export function quotationToInvoice(p: unknown, today: string): TradeFormState {
  const q = fromTradePayload('quotation', p, today)
  return {
    ...emptyTrade(today), partyCode: q.partyCode, partyName: q.partyName, creditTerm: q.creditTerm, location: q.location,
    description: q.description, lines: q.lines.map(l => ({ ...l, accNo: '' })),
  }
}
