import { describe, expect, it } from 'vitest'
import {
  TRADE_WORDS, emptyTrade, emptyTradeLine, fromTradePayload, lineCents, liveToTrade, liveToTradeForm, orderToBill, quotationToInvoice, toTradePayload, tradeProblems, tradeTotal,
  type TradeFormState, type TradeKind, type TradeLine,
} from './trade'

const line = (over: Partial<TradeLine> = {}): TradeLine => ({ ...emptyTradeLine(), accNo: '500-0000', description: 'Coffee service', unitPrice: '100.00', ...over })

const form = (over: Partial<TradeFormState> = {}): TradeFormState => ({
  ...emptyTrade('2026-12-10'), partyCode: '300-T001', partyName: 'Customer One', creditTerm: 'C.O.D.', location: 'HQ',
  description: 'December service', lines: [line()], ...over,
})

const KINDS: TradeKind[] = ['purchase_invoice', 'quotation', 'invoice', 'credit_note', 'purchase_order', 'purchase_return']

describe('TRADE_WORDS', () => {
  it('knows each type\'s party, whether lines carry an account and whether it can go to LHDN', () => {
    expect(TRADE_WORDS.purchase_invoice).toEqual({ one: 'purchase invoice', party: 'Supplier', partyKind: 'creditor', hasAccount: true, eInvoice: false })
    expect(TRADE_WORDS.quotation).toEqual({ one: 'quotation', party: 'Customer', partyKind: 'debtor', hasAccount: false, eInvoice: false })
    expect(TRADE_WORDS.invoice).toEqual({ one: 'invoice', party: 'Customer', partyKind: 'debtor', hasAccount: true, eInvoice: true })
    expect(TRADE_WORDS.credit_note).toEqual({ one: 'credit note', party: 'Customer', partyKind: 'debtor', hasAccount: true, eInvoice: true })
    expect(TRADE_WORDS.purchase_order).toEqual({ one: 'purchase order', party: 'Supplier', partyKind: 'creditor', hasAccount: false, eInvoice: false })
    expect(TRADE_WORDS.purchase_return).toEqual({ one: 'purchase return', party: 'Supplier', partyKind: 'creditor', hasAccount: true, eInvoice: false })
  })
})

describe('emptyTrade', () => {
  it('starts on today with one line of quantity 1 and e-Invoice off', () => {
    const f = emptyTrade('2026-12-10')
    expect(f.docDate).toBe('2026-12-10')
    expect(f.submitEInvoice).toBe(false)
    expect(f.lines).toEqual([{ accNo: '', description: '', qty: '1', unitPrice: '', taxCode: '', deptNo: '' }])
  })
})

describe('lineCents and tradeTotal', () => {
  it('rounds each line, then adds', () => {
    const f = form({ lines: [line({ qty: '3', unitPrice: '33.33' }), line({ qty: '1', unitPrice: '0.01' })] })
    expect(lineCents(f.lines[0])).toBe(9999)
    expect(tradeTotal(f)).toBe(10000)
  })

  it('rounds a half cent up, whatever binary floating point makes of it', () => {
    expect(lineCents(line({ qty: '1.005', unitPrice: '1.00' }))).toBe(101)
    expect(lineCents(line({ qty: '0.3333', unitPrice: '10' }))).toBe(333)
    expect(lineCents(line({ qty: '1000', unitPrice: '1,234.50' }))).toBe(123450000)
  })

  it('has no amount for a quantity or price that is not a number, and leaves it out of the total', () => {
    expect(lineCents(line({ qty: 'two' }))).toBeNull()
    expect(lineCents(line({ qty: '1.00001' }))).toBeNull()
    expect(lineCents(line({ qty: '' }))).toBeNull()
    expect(lineCents(line({ unitPrice: '1.999' }))).toBeNull()
    expect(lineCents(line({ unitPrice: '' }))).toBe(0)
    expect(tradeTotal(form({ lines: [line(), line({ qty: 'x' })] }))).toBe(10000)
  })
})

describe('tradeProblems', () => {
  it('finds nothing wrong with a complete document of each type', () => {
    expect(tradeProblems('invoice', form())).toEqual([])
    expect(tradeProblems('quotation', form({ lines: [line({ accNo: '' })] }))).toEqual([])
    expect(tradeProblems('credit_note', form({ reason: 'Returned goods' }))).toEqual([])
    expect(tradeProblems('purchase_invoice', form({ partyCode: '400-T001', partyName: 'Supplier One', supplierInvoiceNo: 'SUP-1' }))).toEqual([])
  })

  it('lists every reason an invoice cannot be submitted', () => {
    const bad = form({
      docDate: '', partyCode: ' ', partyName: '', creditTerm: '', location: '', description: '',
      lines: [
        line({ accNo: '', description: '' }), line({ qty: '0' }), line({ qty: 'x', unitPrice: 'y' }), line({ unitPrice: '' }),
      ],
    })
    expect(tradeProblems('invoice', bad)).toEqual([
      'Pick a date',
      'Pick the customer',
      'Enter the customer\'s name',
      'Pick a credit term',
      'Pick a location',
      'Add a description',
      'Line 1: pick an account',
      'Line 1: add a description',
      'Line 2: the quantity is not a number above 0',
      'Line 3: the quantity is not a number above 0',
      'Line 3: the price is not a number',
      'Line 4: enter a price',
    ])
  })

  it('wants a line, and a description of 80 characters at most', () => {
    expect(tradeProblems('invoice', form({ lines: [emptyTradeLine()], description: 'x'.repeat(81) })))
      .toEqual(['Description is over 80 characters', 'Add at least one line'])
  })

  it('asks a purchase invoice for the supplier and the supplier\'s bill number', () => {
    expect(tradeProblems('purchase_invoice', form({ partyCode: '', partyName: '' })))
      .toEqual(['Pick the supplier', 'Enter the supplier\'s name', 'Enter the supplier\'s bill number'])
    expect(tradeProblems('invoice', form())).not.toContain('Enter the supplier\'s bill number')
  })

  it('asks a credit note for its reason', () => {
    expect(tradeProblems('credit_note', form())).toEqual(['Give the reason for the credit note'])
  })

  it('lets a quotation go to someone who is not a customer yet, and has no accounts', () => {
    expect(tradeProblems('quotation', form({ partyCode: '', partyName: 'Prospect Sdn Bhd', lines: [line({ accNo: '' })] }))).toEqual([])
    expect(tradeProblems('quotation', form({ partyCode: '', partyName: '' }))).toEqual(['Enter the customer\'s name'])
  })

  it('refuses text longer than AutoCount stores', () => {
    expect(tradeProblems('purchase_invoice', form({ partyName: 'n'.repeat(101), supplierInvoiceNo: 's'.repeat(51), lines: [line({ description: 'd'.repeat(101) })] })))
      .toEqual(['The name is over 100 characters', 'The supplier bill number is over 50 characters', 'Line 1: description is over 100 characters'])
    expect(tradeProblems('credit_note', form({ reason: 'r'.repeat(81), ourInvoiceNo: 'i'.repeat(51) })))
      .toEqual(['The reason is over 80 characters', 'The invoice number is over 50 characters'])
  })
})

describe('numbers', () => {
  it('reads ".5" and "1." the way they are meant, and refuses a comma in a quantity', () => {
    expect(lineCents(line({ qty: '.5', unitPrice: '10' }))).toBe(500)
    expect(lineCents(line({ qty: '1.', unitPrice: '10' }))).toBe(1000)
    expect(lineCents(line({ qty: '1', unitPrice: '.5' }))).toBe(50)
    expect(lineCents(line({ qty: '1,000', unitPrice: '10' }))).toBeNull()
    expect(tradeProblems('invoice', form({ lines: [line({ qty: '1,000' })] }))).toEqual(['Line 1: the quantity is not a number above 0'])
    expect(toTradePayload('invoice', form({ lines: [line({ qty: '.5' })] })).details).toMatchObject([{ qty: 0.5 }])
  })

  it('names the limit that was broken', () => {
    const one = (over: Partial<TradeLine>) => tradeProblems('invoice', form({ lines: [line(over)] }))
    expect(one({ qty: '1.00001' })).toEqual(['Line 1: the quantity has more than 4 decimal places'])
    expect(one({ unitPrice: '1.999' })).toEqual(['Line 1: the price has more than 2 decimal places'])
    expect(one({ qty: '10000001' })).toEqual(['Line 1: the quantity is too large'])
    expect(one({ qty: '10000000', unitPrice: '1' })).toEqual([])
    expect(one({ unitPrice: '1000000001' })).toEqual(['Line 1: the price is too large'])
    expect(one({ unitPrice: '1000000000' })).toEqual([])
  })

  it('numbers a line by the row the person sees, blank rows counted', () => {
    const f = form({ lines: [emptyTradeLine(), line({ description: '' }), emptyTradeLine(), line({ qty: '0' })] })
    expect(tradeProblems('invoice', f)).toEqual(['Line 2: add a description', 'Line 4: the quantity is not a number above 0'])
  })

  it('counts a row with only a tax code or department as used', () => {
    expect(tradeProblems('invoice', form({ lines: [line(), { ...emptyTradeLine(), taxCode: 'SV-8' }] }))).toEqual([
      'Line 2: pick an account', 'Line 2: add a description', 'Line 2: enter a price',
    ])
    expect(tradeProblems('invoice', form({ lines: [line(), { ...emptyTradeLine(), deptNo: 'HQ' }] }))).toContain('Line 2: add a description')
    expect(toTradePayload('invoice', form({ lines: [line(), emptyTradeLine(), { ...emptyTradeLine(), qty: '5' }] })).details).toHaveLength(1)
  })
})

describe('a party that is not in the active list', () => {
  const known = ['300-T001']
  it('is a problem on Submit when a list is given', () => {
    expect(tradeProblems('invoice', form({ partyCode: 'ZZZ' }), known)).toEqual(['This customer is not in the active customer list'])
    expect(tradeProblems('credit_note', form({ partyCode: 'ZZZ', reason: 'r' }), known)).toEqual(['This customer is not in the active customer list'])
    expect(tradeProblems('purchase_invoice', form({ partyCode: 'ZZZ', supplierInvoiceNo: 'S1' }), ['400-T001'])).toEqual(['This supplier is not in the active supplier list'])
    expect(tradeProblems('invoice', form({ partyCode: ' 300-T001 ' }), known)).toEqual([])
    expect(tradeProblems('invoice', form({ partyCode: 'ZZZ' }))).toEqual([])
  })

  it('is a problem on a quotation too, but a blank code is not', () => {
    expect(tradeProblems('quotation', form({ partyCode: 'new guy' }), known)).toEqual(['This customer is not in the active customer list'])
    expect(tradeProblems('quotation', form({ partyCode: '' }), known)).toEqual([])
  })
})

describe('toTradePayload', () => {
  it('builds an invoice exactly as the contract says, dropping blank lines', () => {
    const f = form({ note: ' thanks ', submitEInvoice: true, lines: [line({ qty: '2.5', unitPrice: '12.50', taxCode: 'SV-8', deptNo: 'HQ' }), emptyTradeLine()] })
    expect(toTradePayload('invoice', f)).toEqual({
      master: {
        docDate: '2026-12-10', debtorCode: '300-T001', debtorName: 'Customer One', salesLocation: 'HQ', creditTerm: 'C.O.D.',
        currencyRate: 1, description: 'December service', note: 'thanks', inclusiveTax: false, submitEInvoice: true,
      },
      details: [{ accNo: '500-0000', description: 'Coffee service', qty: 2.5, unitPrice: 12.5, taxCode: 'SV-8', deptNo: 'HQ' }],
    })
  })

  it('builds a purchase invoice with the supplier, its location and the bill number', () => {
    const f = form({ partyCode: '400-T001', partyName: 'Supplier One', supplierInvoiceNo: ' SUP-1 ', submitEInvoice: true, reason: 'ignored', ourInvoiceNo: 'ignored' })
    expect(toTradePayload('purchase_invoice', f)).toEqual({
      master: {
        docDate: '2026-12-10', creditorCode: '400-T001', creditorName: 'Supplier One', purchaseLocation: 'HQ', creditTerm: 'C.O.D.',
        currencyRate: 1, description: 'December service', note: '', inclusiveTax: false, supplierInvoiceNo: 'SUP-1',
      },
      details: [{ accNo: '500-0000', description: 'Coffee service', qty: 1, unitPrice: 100, taxCode: '', deptNo: '' }],
    })
  })

  it('builds a credit note with its reason and the invoice it credits', () => {
    const p = toTradePayload('credit_note', form({ reason: 'Returned goods', ourInvoiceNo: 'I-000002' })) as { master: Record<string, unknown> }
    expect(p.master).toMatchObject({ debtorCode: '300-T001', reason: 'Returned goods', ourInvoiceNo: 'I-000002', submitEInvoice: false })
    expect(p.master).not.toHaveProperty('supplierInvoiceNo')
  })

  it('gives a quotation no account and no e-Invoice flag', () => {
    const p = toTradePayload('quotation', form({ partyCode: '', submitEInvoice: true })) as { master: Record<string, unknown>; details: Record<string, unknown>[] }
    expect(p.master.debtorCode).toBe('')
    expect(p.master).not.toHaveProperty('submitEInvoice')
    expect(p.master).not.toHaveProperty('reason')
    expect(p.details).toEqual([{ description: 'Coffee service', qty: 1, unitPrice: 100, taxCode: '', deptNo: '' }])
  })
})

describe('fromTradePayload', () => {
  it('reads back what toTradePayload wrote, for every type', () => {
    const base = form({ note: 'thanks', lines: [line({ qty: '2.5', unitPrice: '12.50', taxCode: 'SV-8', deptNo: 'HQ' }), line({ qty: '3', unitPrice: '33.33' })] })
    const each: Record<TradeKind, TradeFormState> = {
      purchase_invoice: { ...base, supplierInvoiceNo: 'SUP-1' },
      quotation: { ...base, lines: base.lines.map(l => ({ ...l, accNo: '' })) },
      invoice: { ...base, submitEInvoice: true },
      credit_note: { ...base, reason: 'Returned goods', ourInvoiceNo: 'I-000002', submitEInvoice: true },
      purchase_order: { ...base, lines: base.lines.map(l => ({ ...l, accNo: '' })) },
      purchase_return: { ...base, reason: 'Damaged', supplierInvoiceNo: 'SUP-9', supplierCNNo: 'CN-77' },
    }
    for (const kind of KINDS) expect(fromTradePayload(kind, toTradePayload(kind, each[kind]), '2026-01-01')).toEqual(each[kind])
  })

  it('starts empty from nothing, and with one line from a payload without lines', () => {
    expect(fromTradePayload('invoice', null, '2026-12-10')).toEqual(emptyTrade('2026-12-10'))
    expect(fromTradePayload('invoice', { master: { docDate: '2026-12-01T00:00:00' } }, '2026-12-10')).toEqual({ ...emptyTrade('2026-12-10'), docDate: '2026-12-01' })
  })
})

describe('quotationToInvoice', () => {
  it('keeps the customer, term, location, description and lines, blanks the accounts and dates it today', () => {
    const q = toTradePayload('quotation', form({ docDate: '2026-11-01', note: 'valid 30 days', lines: [line({ qty: '2', unitPrice: '55.00', taxCode: 'SV-8' })] }))
    expect(quotationToInvoice(q, '2026-12-10')).toEqual({
      ...emptyTrade('2026-12-10'), partyCode: '300-T001', partyName: 'Customer One', creditTerm: 'C.O.D.', location: 'HQ', description: 'December service',
      lines: [{ accNo: '', description: 'Coffee service', qty: '2', unitPrice: '55.00', taxCode: 'SV-8', deptNo: '' }],
    })
  })
})

describe('purchase orders and returns', () => {
  it('needs a supplier on an order, and a reason on a return, with the optional numbers capped at 50', () => {
    expect(tradeProblems('purchase_order', form({ partyCode: '' }))).toContain('Pick the supplier')
    expect(tradeProblems('purchase_order', form({ lines: [line({ accNo: '' })] }))).toEqual([])
    expect(tradeProblems('purchase_return', form())).toContain('Give the reason for the purchase return')
    expect(tradeProblems('purchase_return', form({ reason: 'Damaged' }))).toEqual([])
    const long = 'x'.repeat(51)
    expect(tradeProblems('purchase_return', form({ reason: 'r'.repeat(81), supplierInvoiceNo: long, supplierCNNo: long }))).toEqual([
      'The reason is over 80 characters', 'The supplier bill number is over 50 characters', 'The supplier credit note number is over 50 characters',
    ])
    expect(tradeProblems('purchase_return', form({ reason: 'Damaged', lines: [line({ accNo: '' })] }))).toContain('Line 1: pick an account')
  })

  it('sends a return\'s reason and supplier numbers on the supplier side', () => {
    const p = toTradePayload('purchase_return', form({ reason: ' Damaged ', supplierCNNo: ' CN-1 ' })) as { master: Record<string, unknown> }
    expect(p.master).toMatchObject({ creditorCode: '300-T001', purchaseLocation: 'HQ', reason: 'Damaged', supplierInvoiceNo: '', supplierCNNo: 'CN-1' })
    expect(p.master).not.toHaveProperty('submitEInvoice')
    const o = toTradePayload('purchase_order', form()) as { master: Record<string, unknown>; details: Record<string, unknown>[] }
    expect(o.master).not.toHaveProperty('reason')
    expect(o.details[0]).not.toHaveProperty('accNo')
  })
})

describe('orderToBill and liveToTrade', () => {
  it('copies a purchase order draft into a bill with the accounts blank', () => {
    const o = toTradePayload('purchase_order', form({ docDate: '2026-11-01', lines: [line({ accNo: '', qty: '2', unitPrice: '55.00' })] }))
    expect(orderToBill(o, '2026-12-10')).toEqual({
      ...emptyTrade('2026-12-10'), partyCode: '300-T001', partyName: 'Customer One', creditTerm: 'C.O.D.', location: 'HQ', description: 'December service',
      lines: [{ accNo: '', description: 'Coffee service', qty: '2', unitPrice: '55.00', taxCode: '', deptNo: '' }],
    })
  })

  it('maps a live quotation into an invoice, reading fields in any case and dropping the accounts', () => {
    const doc = {
      master: { DocNo: 'QT-1', debtorCode: '300-T001', DebtorName: 'Customer One', creditTerm: '30 DAYS', salesLocation: 'HQ', description: 'Coffee bar', docDate: '2026-11-01T00:00:00' },
      details: [{ accNo: '500-0000', description: 'Setup', qty: 2, unitPrice: 55, taxCode: 'SV-8', subTotal: 110 }],
    }
    expect(liveToTrade('quotation', doc, '2026-12-10')).toEqual({
      ...emptyTrade('2026-12-10'), partyCode: '300-T001', partyName: 'Customer One', creditTerm: '30 DAYS', location: 'HQ', description: 'Coffee bar',
      lines: [{ accNo: '', description: 'Setup', qty: '2', unitPrice: '55.00', taxCode: 'SV-8', deptNo: '' }],
    })
  })

  it('maps a live purchase order into a purchase invoice on the supplier side, and survives an empty document', () => {
    const f = liveToTrade('purchase_order', { master: { creditorCode: '400-T001', creditorName: 'Supplier One', purchaseLocation: 'HQ', creditTerm: 'C.O.D.', description: 'Beans' }, details: [{ description: 'Beans', qty: 10, unitPrice: 4.5 }] }, '2026-12-10')
    expect(f).toMatchObject({ partyCode: '400-T001', partyName: 'Supplier One', location: 'HQ', description: 'Beans', lines: [{ description: 'Beans', qty: '10', unitPrice: '4.50' }] })
    expect(liveToTrade('quotation', null, '2026-12-10')).toEqual(emptyTrade('2026-12-10'))
  })
})

describe('liveToTradeForm', () => {
  const invoice = {
    master: {
      docNo: 'I-000004', docDate: '2026-12-01T00:00:00', debtorCode: '300-T001', debtorName: 'Customer One', creditTerm: '30 DAYS', description: 'Coffee',
      note: 'Thanks', ref: 'CO-3', salesLocation: 'HQ', inclusiveTax: false, cancelled: false, netTotal: 25, submitEInvoice: true,
    },
    details: [{ accNo: '500-0000', description: 'Service', qty: 2, unitPrice: 12.5, taxCode: 'SV-8', deptNo: 'KITCHEN', discount: '' }],
  }
  it('reads every field the form owns, accounts and departments included', () => {
    expect(liveToTradeForm('invoice', invoice, '2026-12-10')).toEqual({
      docDate: '2026-12-01', partyCode: '300-T001', partyName: 'Customer One', creditTerm: '30 DAYS', location: 'HQ', description: 'Coffee', note: 'Thanks',
      supplierInvoiceNo: '', supplierCNNo: '', ourInvoiceNo: '', reason: '', submitEInvoice: true,
      lines: [{ accNo: '500-0000', description: 'Service', qty: '2', unitPrice: '12.50', taxCode: 'SV-8', deptNo: 'KITCHEN' }],
    })
  })
  it('saves back to the payload a new invoice carries', () => {
    const p = toTradePayload('invoice', liveToTradeForm('invoice', invoice, '2026-12-10')) as { master: Record<string, unknown>; details: Record<string, unknown>[] }
    expect(p.master).toMatchObject({ docDate: '2026-12-01', debtorCode: '300-T001', salesLocation: 'HQ', creditTerm: '30 DAYS', inclusiveTax: false, submitEInvoice: true })
    expect(p.details).toEqual([{ accNo: '500-0000', description: 'Service', qty: 2, unitPrice: 12.5, taxCode: 'SV-8', deptNo: 'KITCHEN' }])
  })
  it('reads the supplier side and the kind-specific fields', () => {
    const f = liveToTradeForm('purchase_return', {
      master: { creditorCode: '400-T001', creditorName: 'Supplier One', purchaseLocation: 'HQ', reason: 'Damaged', supplierInvoiceNo: 'B-1', supplierCNNo: 'CN-2' },
      details: [{ accNo: '610-0000', description: 'Beans', qty: 1.5, unitPrice: 10 }],
    }, '2026-12-10')
    expect(f).toMatchObject({ partyCode: '400-T001', partyName: 'Supplier One', location: 'HQ', reason: 'Damaged', supplierInvoiceNo: 'B-1', supplierCNNo: 'CN-2' })
    expect(f.lines[0]).toMatchObject({ qty: '1.5', unitPrice: '10.00' })
  })
  it('drops the account on a type that has none, and keeps a price with more than two decimals', () => {
    const f = liveToTradeForm('quotation', { master: { debtorCode: '300-T001' }, details: [{ accNo: 'X', description: 'Setup', qty: 1, unitPrice: 55.125 }] }, '2026-12-10')
    expect(f.lines[0]).toMatchObject({ accNo: '', unitPrice: '55.125' })
  })
})
