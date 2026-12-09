// The printed page's content, shaped from the live document and the company profile. No browser needed to test it.
import { formatCents } from './journal'
import { asObj, textOf, type Obj } from './liveDoc'
import type { LiveDocument } from './types'
import { toViewModel, type ViewModel } from './view'

export type PrintableType = 'quotation' | 'invoice' | 'credit_note' | 'purchase_order' | 'purchase_return' | 'receipt' | 'payment'

const TITLE: Record<PrintableType, string> = {
  quotation: 'QUOTATION', invoice: 'INVOICE', credit_note: 'CREDIT NOTE', purchase_order: 'PURCHASE ORDER', purchase_return: 'PURCHASE RETURN',
  receipt: 'OFFICIAL RECEIPT', payment: 'PAYMENT VOUCHER',
}
const PARTY: Record<PrintableType, string> = {
  quotation: 'Customer', invoice: 'Customer', credit_note: 'Customer', purchase_order: 'Supplier', purchase_return: 'Supplier', receipt: 'Received from', payment: 'Paid to',
}

export const isPrintable = (t: string): t is PrintableType => Object.prototype.hasOwnProperty.call(TITLE, t)

export interface PrintLine { no: number; accNo: string; description: string; qty: string; unitPrice: string; taxCode: string; amount: string }

export interface PrintModel {
  type: PrintableType
  title: string
  /** True for a cash document (receipt, payment): no quantity or price columns. */
  cash: boolean
  voided: boolean
  company: { name: string; registerNo: string; address: string[]; phone: string; email: string }
  docNo: string
  date: string
  dueDate: string
  creditTerm: string
  ref: string
  partyLabel: string
  partyCode: string
  partyName: string
  partyAddress: string[]
  lines: PrintLine[]
  methods: { method: string; chequeNo: string; amount: string }[]
  totals: { label: string; value: string }[]
  description: string
  note: string
}

/** DD/MM/YYYY from YYYY-MM-DD, as a Malaysian reader expects; '' stays ''. */
export const printDate = (iso: string) => (iso ? iso.split('-').reverse().join('/') : '')

const money = (c: number | null) => (c === null ? '' : formatCents(c))

/** Address lines: one multi-line field, else the numbered fields AutoCount uses (address1…4, invAddr1…4). */
function addressOf(o: Obj, whole: string[], numbered: string[]): string[] {
  const one = textOf(o, ...whole)
  if (one) return one.split(/\r?\n/).map(l => l.trim()).filter(Boolean)
  for (const p of numbered) {
    const parts = [1, 2, 3, 4].map(n => textOf(o, `${p}${n}`)).filter(Boolean)
    if (parts.length) return parts
  }
  return []
}

/** The company block at the head of a printed page, from the company profile. */
export function companyOf(profile: Record<string, unknown> | null | undefined): PrintModel['company'] {
  const p = asObj(profile)
  const towns = [textOf(p, 'postCode'), textOf(p, 'city')].filter(Boolean).join(' ')
  return {
    name: textOf(p, 'companyName', 'name'), registerNo: textOf(p, 'registerNo', 'registrationNo'),
    address: [...addressOf(p, ['address'], ['address']), ...(towns ? [towns] : [])], phone: textOf(p, 'phone1'), email: textOf(p, 'emailAddress'),
  }
}

/** A customer's or supplier's address lines from their record. */
export const partyAddressOf = (record: Record<string, unknown> | null | undefined): string[] => {
  const r = asObj(record)
  const lines = addressOf(r, ['address'], ['address'])
  const postCode = textOf(r, 'postCode')
  return postCode ? [...lines, postCode] : lines
}

export function toPrintModel(type: PrintableType, document: LiveDocument | null | undefined, profile: Record<string, unknown> | null | undefined): PrintModel {
  const vm: ViewModel = toViewModel(type, document)
  const master = asObj(asObj(document).master)
  const cash = vm.layout === 'cash'
  const totals = cash
    ? [{ label: 'Total', value: money(vm.total) }]
    : [{ label: 'Total before tax', value: money(vm.beforeTax) }, { label: 'Tax', value: money(vm.tax) }, { label: 'Total', value: money(vm.total) }]
  return {
    type, title: TITLE[type], cash, voided: vm.cancelled,
    company: companyOf(profile),
    docNo: vm.docNo, date: printDate(vm.docDate), dueDate: printDate(vm.dueDate), creditTerm: vm.creditTerm, ref: vm.ref.startsWith('CO-') ? '' : vm.ref,
    partyLabel: PARTY[type], partyCode: vm.partyCode, partyName: vm.partyName,
    partyAddress: addressOf(master, ['address', 'invoiceAddress'], ['address', 'invAddr']),
    lines: vm.lines.map((l, i) => ({
      no: i + 1, accNo: l.accNo, description: l.description, qty: l.qty,
      unitPrice: l.unitPrice === null ? '' : formatCents(Math.round(l.unitPrice * 100)), taxCode: l.taxCode, amount: money(l.amount),
    })),
    methods: vm.methods.map(m => ({ method: m.method, chequeNo: m.chequeNo, amount: money(m.amount) })),
    totals: totals.filter(t => t.value !== ''),
    description: vm.description, note: vm.note,
  }
}

