// Customer and supplier records as a form. supabase/functions/autocount/documents.ts repeats the checks on the server.
import { daysBetween } from './aging'
import type { OpenItem } from './knockoff'
import type { PartySide } from './accountsApi'
import type { LedgerDocType } from './types'

export const PARTY_WORDS: Record<PartySide, {
  one: string; plural: string; Plural: string; masterKind: 'debtor' | 'creditor'; docType: 'customer' | 'supplier'; base: string
  newDocLabel: string; newDocPath: string; cashLabel: string; cashPath: string
}> = {
  customer: {
    one: 'customer', plural: 'customers', Plural: 'Customers', masterKind: 'debtor', docType: 'customer', base: '/accounts/customers',
    newDocLabel: 'New invoice', newDocPath: '/accounts/invoices/new', cashLabel: 'New receipt', cashPath: '/accounts/receipts/new',
  },
  supplier: {
    one: 'supplier', plural: 'suppliers', Plural: 'Suppliers', masterKind: 'creditor', docType: 'supplier', base: '/accounts/suppliers',
    newDocLabel: 'New purchase invoice', newDocPath: '/accounts/bills/new', cashLabel: 'New payment', cashPath: '/accounts/payments/new',
  },
}

export interface PartyFormState {
  accNo: string
  companyName: string
  registerNo: string
  address: string
  postCode: string
  phone1: string
  emailAddress: string
  attention: string
  creditTerm: string
  isActive: boolean
}

export const emptyParty = (): PartyFormState => ({
  accNo: '', companyName: '', registerNo: '', address: '', postCode: '', phone1: '', emailAddress: '', attention: '', creditTerm: '', isActive: true,
})

/** The optional text fields with their server limits and the words the server's refusal uses. */
export const PARTY_LIMITS: [keyof PartyFormState, string, number][] = [
  ['registerNo', 'registration number', 25], ['address', 'address', 200], ['postCode', 'postcode', 10],
  ['phone1', 'phone', 25], ['emailAddress', 'email', 255], ['attention', 'attention', 40],
]

export function partyProblems(f: PartyFormState): string[] {
  const out: string[] = []
  const code = f.accNo.trim()
  if (!code) out.push('The record has no code')
  else if (code.length > 12) out.push('The code is over 12 characters')
  const name = f.companyName.trim()
  if (!name) out.push('The record has no name')
  else if (name.length > 100) out.push('The name is over 100 characters')
  if (!f.creditTerm.trim()) out.push('The record has no credit term')
  for (const [key, label, max] of PARTY_LIMITS) {
    if (String(f[key]).trim().length > max) out.push(`The ${label} is over ${max} characters`)
  }
  return out
}

const recordOf = (f: PartyFormState) => ({
  accNo: f.accNo.trim().toUpperCase(), companyName: f.companyName.trim(), registerNo: f.registerNo.trim(), address: f.address.trim(),
  postCode: f.postCode.trim(), phone1: f.phone1.trim(), emailAddress: f.emailAddress.trim(), attention: f.attention.trim(),
  creditTerm: f.creditTerm.trim(), currencyCode: 'MYR', isActive: f.isActive,
})

/**
 * The server upper-cases the code, so the form does too, and a draft shows what will be sent.
 * A change also carries what the form started from: the server sends only what differs, and refuses when
 * AutoCount's value moved in the meantime.
 */
export function toPartyPayload(mode: 'create' | 'edit', f: PartyFormState, original?: PartyFormState | null): Record<string, unknown> {
  return { mode, record: recordOf(f), ...(mode === 'edit' && original ? { original: recordOf(original) } : {}) }
}

const str = (v: unknown) => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '')

export function partyFromRecord(r: Record<string, unknown>): PartyFormState {
  return {
    accNo: str(r.accNo), companyName: str(r.companyName), registerNo: str(r.registerNo), address: str(r.address), postCode: str(r.postCode),
    phone1: str(r.phone1), emailAddress: str(r.emailAddress), attention: str(r.attention), creditTerm: str(r.creditTerm), isActive: r.isActive !== false,
  }
}

export function fromPartyPayload(p: unknown): { mode: 'create' | 'edit'; form: PartyFormState; original: PartyFormState | null } {
  if (p === null || typeof p !== 'object') return { mode: 'create', form: emptyParty(), original: null }
  const o = p as { mode?: unknown; record?: unknown; original?: unknown }
  const obj = (v: unknown) => (v !== null && typeof v === 'object' ? v as Record<string, unknown> : null)
  const original = obj(o.original)
  return { mode: o.mode === 'edit' ? 'edit' : 'create', form: partyFromRecord(obj(o.record) ?? {}), original: original ? partyFromRecord(original) : null }
}

/** Which open-item side is money owed to us (customer) or by us (supplier). */
export const ownedSide = (side: PartySide): 'debit' | 'credit' => (side === 'customer' ? 'debit' : 'credit')

export const AGE_LABELS = ['0–30', '31–60', '61–90', 'Over 90'] as const

export interface OpenSummary {
  /** What the party owes (customer) or is owed (supplier), net of unapplied credits, in cents. */
  owed: number
  owedRows: OpenItem[]
  /** Unapplied credits, listed apart from the owed rows. */
  credits: OpenItem[]
  creditTotal: number
  /** The owed rows only, by days since the document date. */
  buckets: { label: string; cents: number }[]
}

export function openSummary(side: PartySide, items: OpenItem[], today: string): OpenSummary {
  const mine = ownedSide(side)
  const owedRows = items.filter(i => i.side === mine)
  const credits = items.filter(i => i.side !== mine)
  const sum = (rows: OpenItem[]) => rows.reduce((n, r) => n + Math.round(r.outstanding * 100), 0)
  const cents = AGE_LABELS.map(() => 0)
  for (const r of owedRows) {
    const age = daysBetween(r.docDate, today) ?? 0
    cents[age <= 30 ? 0 : age <= 60 ? 1 : age <= 90 ? 2 : 3] += Math.round(r.outstanding * 100)
  }
  return {
    owed: sum(owedRows) - sum(credits), owedRows, credits, creditTotal: sum(credits),
    buckets: AGE_LABELS.map((label, i) => ({ label, cents: cents[i] })),
  }
}

/** AutoCount's short document codes (as `open_items` answers them) and the view page type each opens. */
const VIEW_TYPE: Record<string, LedgerDocType> = {
  IV: 'invoice', CN: 'credit_note', PI: 'purchase_invoice', PR: 'purchase_return', OR: 'receipt', PV: 'payment', JE: 'journal',
}
export const viewTypeOf = (code: string): LedgerDocType | null => VIEW_TYPE[code.toUpperCase()] ?? null
