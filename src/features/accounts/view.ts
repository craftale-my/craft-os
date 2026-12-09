// Shapes a document as AutoCount answers it into what the view, the void form and the print page show.
// Pure, and tolerant: AutoCount's field names are read without regard to case and what is missing stays empty.
import type { LedgerDocType, LiveDocument } from './types'
import { asObj, asRows, centsOf, dayOf, numberOf, textOf, type Obj } from './liveDoc'
import { isChangeable } from './docs'

export type ViewLayout = 'trade' | 'journal' | 'cash' | 'knockoff'

export interface ViewLine {
  accNo: string
  description: string
  /** Kept as AutoCount gives it (up to 4 decimals), so it is text. */
  qty: string
  /** Ringgit; null when absent. */
  unitPrice: number | null
  taxCode: string
  /** Cents; null when absent. */
  amount: number | null
  dr: number | null
  cr: number | null
}

export interface ViewMethod { method: string; chequeNo: string; amount: number | null }

export interface ViewModel {
  docType: LedgerDocType
  layout: ViewLayout
  docNo: string
  docDate: string
  dueDate: string
  creditTerm: string
  partyCode: string
  partyName: string
  description: string
  note: string
  ref: string
  /** AutoCount's own status text, e.g. 'Full Payment'. */
  status: string
  cancelled: boolean
  voidReason: string
  lines: ViewLine[]
  methods: ViewMethod[]
  /** All in cents; null when AutoCount did not say. */
  beforeTax: number | null
  tax: number | null
  total: number | null
  outstanding: number | null
}

export const layoutOf = (t: LedgerDocType): ViewLayout =>
  t === 'journal' ? 'journal' : t === 'receipt' || t === 'payment' ? 'cash' : t === 'knock_off' ? 'knockoff' : 'trade'

const sum = (xs: (number | null)[]) => xs.reduce<number>((n, x) => n + (x ?? 0), 0)

function lineOf(layout: ViewLayout, l: Obj): ViewLine {
  const qty = numberOf(l, 'qty')
  const unitPrice = numberOf(l, 'unitPrice')
  const base = { accNo: textOf(l, 'accNo'), description: textOf(l, 'description'), qty: '', unitPrice: null, taxCode: '', amount: null, dr: null, cr: null }
  if (layout === 'journal') return { ...base, dr: centsOf(l, 'dr', 'debit'), cr: centsOf(l, 'cr', 'credit') }
  if (layout === 'cash') return { ...base, amount: centsOf(l, 'amount', 'subTotal'), taxCode: textOf(l, 'taxCode') }
  if (layout === 'knockoff') {
    return { ...base, accNo: textOf(l, 'docNo'), description: textOf(l, 'sourceType'), amount: centsOf(l, 'knockOffAmount') }
  }
  return {
    ...base, qty: qty === null ? '' : String(qty), unitPrice, taxCode: textOf(l, 'taxCode'),
    amount: centsOf(l, 'subTotal') ?? (qty !== null && unitPrice !== null ? Math.round(qty * unitPrice * 100) : null),
  }
}

export function toViewModel(docType: LedgerDocType, document: LiveDocument | null | undefined): ViewModel {
  const doc = asObj(document)
  const m = asObj(doc.master)
  const layout = layoutOf(docType)
  const lines = asRows(doc.details).map(l => lineOf(layout, l))
  const methods = asRows(doc.paymentDetails).map(p => ({ method: textOf(p, 'paymentMethod'), chequeNo: textOf(p, 'chequeNo'), amount: centsOf(p, 'paymentAmt') }))
  const beforeTax = layout === 'trade' ? centsOf(m, 'totalExTax') : null
  const tax = layout === 'trade' ? centsOf(m, 'tax') : null

  let total: number | null
  if (layout === 'trade') total = centsOf(m, 'finalTotal') ?? centsOf(m, 'netTotal') ?? (beforeTax !== null && tax !== null ? beforeTax + tax : null)
  else if (layout === 'journal') total = lines.length ? sum(lines.map(l => l.dr)) : null
  else if (layout === 'cash') total = methods.length ? sum(methods.map(p => p.amount)) : lines.length ? sum(lines.map(l => l.amount)) : centsOf(m, 'finalTotal', 'total')
  else total = lines.length ? sum(lines.filter(l => (l.amount ?? 0) > 0).map(l => l.amount)) : null

  const cancelled = pickCancelled(m)
  return {
    docType, layout,
    docNo: textOf(m, 'docNo'), docDate: dayOf(textOf(m, 'docDate')), dueDate: dayOf(textOf(m, 'dueDate')), creditTerm: textOf(m, 'creditTerm'),
    partyCode: textOf(m, 'debtorCode', 'creditorCode') || (layout === 'knockoff' ? textOf(m, 'accNo') : ''),
    partyName: textOf(m, 'debtorName', 'creditorName', 'dealWith'),
    description: textOf(m, 'description'), note: textOf(m, 'note'), ref: textOf(m, layout === 'trade' ? 'ref' : 'docNo2'),
    status: textOf(m, 'status'), cancelled, voidReason: cancelled ? textOf(m, 'voidReason') : '',
    lines, methods, beforeTax, tax, total,
    outstanding: !cancelled && (layout === 'trade' || layout === 'cash') ? centsOf(m, 'outstandingAmount') : null,
  }
}

function pickCancelled(m: Obj): boolean {
  const k = Object.keys(m).find(x => x.toLowerCase() === 'cancelled')
  return k !== undefined && m[k] === true
}

export type StatusButton = 'won' | 'lost' | 'reopen' | 'close'

export interface ViewActions {
  canVoid: boolean
  /** A change (Edit) can be entered: a live document of one of the nine changeable types. */
  canChange: boolean
  /** Quotation and purchase order status marks that fit the current status. */
  status: StatusButton[]
  /** Where "Copy to ..." goes and what it says, or null. */
  copy: { label: string; to: string } | null
  /** "Receive payment" / "Pay": a new receipt or payment that settles this document. */
  pay: { label: string; to: string } | null
}

const FULLY_PAID = /full payment|fully paid|^paid$/i

function payAction(vm: ViewModel): ViewActions['pay'] {
  if (!vm.partyCode) return null
  const to = (path: string) => `${path}?party=${encodeURIComponent(vm.partyCode)}&settle=${encodeURIComponent(vm.docNo)}`
  if (vm.docType === 'invoice') return (vm.outstanding ?? 0) > 0 ? { label: 'Receive payment', to: to('/accounts/receipts/new') } : null
  // AutoCount reports no outstanding amount on a purchase invoice, so only its status text can say it is paid.
  if (vm.docType === 'purchase_invoice') return FULLY_PAID.test(vm.status.trim()) ? null : { label: 'Pay', to: to('/accounts/payments/new') }
  return null
}

/** Whether Craft OS entered this document: its own reference (what the view shows as "Our reference") starts with CO-. */
export const enteredHere = (vm: Pick<ViewModel, 'ref'>): boolean => vm.ref.startsWith('CO-')

export function viewActions(vm: ViewModel): ViewActions {
  const status = vm.status.trim().toLowerCase()
  const pending = status === 'pending'
  const no = encodeURIComponent(vm.docNo)
  // A voided document can be neither re-marked nor copied: it no longer exists as a live document.
  if (vm.cancelled) return { canVoid: false, canChange: false, status: [], copy: null, pay: null }
  // Only what Craft OS entered can be changed: a change replaces the whole document, and our forms own only some of its fields.
  const mine = enteredHere(vm)
  if (vm.docType === 'quotation') {
    const decided = ['lost', 'success', 'won', 'closed'].some(w => status.includes(w))
    return { canVoid: true, canChange: mine, status: pending ? ['won', 'lost'] : decided ? ['reopen'] : [], copy: { label: 'Copy to invoice', to: `/accounts/invoices/new?fromDoc=quotation:${no}` }, pay: null }
  }
  if (vm.docType === 'purchase_order') {
    return {
      canVoid: true, canChange: mine, status: pending || status === 'open' || status === '' ? ['close'] : status.includes('closed') ? ['reopen'] : [],
      copy: { label: 'Copy to purchase invoice', to: `/accounts/bills/new?fromDoc=purchase_order:${no}` }, pay: null,
    }
  }
  return { canVoid: true, canChange: mine && isChangeable(vm.docType), status: [], copy: null, pay: payAction(vm) }
}

/** Past due: owing something, with a due date before today. Dates are YYYY-MM-DD, so text order is date order. */
export const isOverdue = (outstanding: number | null | undefined, dueDate: string | undefined, today: string): boolean =>
  (outstanding ?? 0) > 0 && !!dueDate && dueDate < today

