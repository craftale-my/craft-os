import { describe, expect, it } from 'vitest'
import { isOverdue, toViewModel, viewActions } from './view'

const invoice = {
  master: {
    docNo: 'I-000001', docDate: '2026-12-01T00:00:00', dueDate: '2026-12-31T00:00:00', debtorCode: '300-T001', debtorName: 'Customer One', description: 'Coffee',
    note: 'Thanks', ref: 'CO-1', creditTerm: '30 DAYS', status: 'Partial Payment', cancelled: false, totalExTax: 100, tax: 8, netTotal: 108, finalTotal: 108, outstandingAmount: 58,
  },
  details: [{ accNo: '500-0000', description: 'Service', qty: 2, unitPrice: 50, taxCode: 'SV-8', subTotal: 100 }],
}

describe('toViewModel', () => {
  it('reads a trade document: party, dates, lines in cents and totals', () => {
    const v = toViewModel('invoice', invoice)
    expect(v).toMatchObject({
      layout: 'trade', docNo: 'I-000001', docDate: '2026-12-01', dueDate: '2026-12-31', partyCode: '300-T001', partyName: 'Customer One', status: 'Partial Payment',
      cancelled: false, voidReason: '', beforeTax: 10000, tax: 800, total: 10800, outstanding: 5800, creditTerm: '30 DAYS', ref: 'CO-1', note: 'Thanks',
    })
    expect(v.lines).toEqual([{ accNo: '500-0000', description: 'Service', qty: '2', unitPrice: 50, taxCode: 'SV-8', amount: 10000, dr: null, cr: null }])
  })

  it('works out a line\'s amount when AutoCount sends no subtotal, and reads supplier fields and any case', () => {
    const v = toViewModel('purchase_order', { master: { DocNo: 'PO-1', CreditorCode: '400-T001', CreditorName: 'Supplier One', NetTotal: 45 }, details: [{ description: 'Beans', qty: 10, unitPrice: 4.5 }] })
    expect(v).toMatchObject({ docNo: 'PO-1', partyCode: '400-T001', partyName: 'Supplier One', total: 4500, beforeTax: null, outstanding: null })
    expect(v.lines[0].amount).toBe(4500)
  })

  it('reads a voided document with its reason, and ignores a reason on a live one', () => {
    expect(toViewModel('invoice', { master: { docNo: 'I-1', cancelled: true, voidReason: 'Wrong customer' } })).toMatchObject({ cancelled: true, voidReason: 'Wrong customer' })
    expect(toViewModel('invoice', { master: { docNo: 'I-1', cancelled: false, voidReason: 'old' } }).voidReason).toBe('')
  })

  it('reads a journal with debit and credit columns and totals the debits', () => {
    const v = toViewModel('journal', { master: { docNo: 'J-1', description: 'Accrual' }, details: [{ accNo: '904-0000', description: 'Salaries', dr: 100, cr: 0 }, { accNo: '410-0000', description: 'Accruals', dr: 0, cr: 100 }] })
    expect(v.layout).toBe('journal')
    expect(v.lines.map(l => [l.dr, l.cr])).toEqual([[10000, 0], [0, 10000]])
    expect(v.total).toBe(10000)
  })

  it('reads a receipt with its payer, lines and payment methods', () => {
    const v = toViewModel('receipt', {
      master: { docNo: 'OR-1', dealWith: 'Customer One', outstandingAmount: 0 },
      details: [{ accNo: '300-T001', description: 'Payment', amount: 130 }], paymentDetails: [{ paymentMethod: 'BANK', chequeNo: 'CHQ1', paymentAmt: 130 }],
    })
    expect(v).toMatchObject({ layout: 'cash', partyName: 'Customer One', total: 13000, methods: [{ method: 'BANK', chequeNo: 'CHQ1', amount: 13000 }] })
    expect(v.lines[0]).toMatchObject({ accNo: '300-T001', amount: 13000 })
  })

  it('reads a knock-off\'s account and its documents', () => {
    const v = toViewModel('knock_off', { master: { docNo: 'KO-1', accNo: '300-T001' }, details: [{ docNo: 'I-000001', sourceType: 'IV', knockOffAmount: 50 }, { docNo: 'OR-1', sourceType: 'OR', knockOffAmount: -50 }] })
    expect(v).toMatchObject({ layout: 'knockoff', partyCode: '300-T001', total: 5000 })
    expect(v.lines.map(l => [l.accNo, l.description, l.amount])).toEqual([['I-000001', 'IV', 5000], ['OR-1', 'OR', -5000]])
  })

  it('shows nothing for what is missing, from nothing at all', () => {
    expect(toViewModel('invoice', null)).toMatchObject({ docNo: '', docDate: '', lines: [], total: null, outstanding: null, cancelled: false })
    expect(toViewModel('journal', {}).total).toBeNull()
  })
})

describe('viewActions', () => {
  const vm = (docType: Parameters<typeof toViewModel>[0], master: Record<string, unknown>) =>
    toViewModel(docType, { master: { docNo: 'X/1', ...(['journal', 'receipt', 'payment'].includes(docType) ? { docNo2: 'CO-1' } : { ref: 'CO-1' }), ...master } })

  it('lets only a document entered in Craft OS be changed', () => {
    for (const t of ['invoice', 'quotation', 'purchase_order', 'purchase_invoice', 'credit_note', 'purchase_return'] as const) {
      expect(viewActions(vm(t, {})).canChange).toBe(true)
      expect(viewActions(vm(t, { ref: 'INV-9' })).canChange).toBe(false)
      expect(viewActions(vm(t, { ref: '' })).canChange).toBe(false)
    }
    for (const t of ['journal', 'receipt', 'payment'] as const) {
      expect(toViewModel(t, { master: { docNo2: 'CO-7' } }).ref).toBe('CO-7')
      expect(viewActions(vm(t, {})).canChange).toBe(true)
      expect(viewActions(vm(t, { docNo2: 'x' })).canChange).toBe(false)
      expect(viewActions(vm(t, { docNo2: '' })).canChange).toBe(false)
    }
  })

  it('offers won and lost on a pending quotation, reopen otherwise, and copies it to an invoice', () => {
    expect(viewActions(vm('quotation', { status: 'Pending' }))).toEqual({
      canVoid: true, canChange: true, status: ['won', 'lost'], copy: { label: 'Copy to invoice', to: '/accounts/invoices/new?fromDoc=quotation:X%2F1' }, pay: null,
    })
    expect(viewActions(vm('quotation', { status: 'Success' })).status).toEqual(['reopen'])
    expect(viewActions(vm('quotation', { status: 'Lost' })).status).toEqual(['reopen'])
  })

  it('offers close on a pending or blank purchase order, reopen otherwise', () => {
    expect(viewActions(vm('purchase_order', { status: '' })).status).toEqual(['close'])
    expect(viewActions(vm('purchase_order', { status: 'Pending' })).status).toEqual(['close'])
    expect(viewActions(vm('purchase_order', { status: 'Open' })).status).toEqual(['close'])
    expect(viewActions(vm('purchase_order', { status: 'Closed' })).status).toEqual(['reopen'])
    expect(viewActions(vm('purchase_order', {})).copy).toEqual({ label: 'Copy to purchase invoice', to: '/accounts/bills/new?fromDoc=purchase_order:X%2F1' })
  })

  it('offers only a void on other types, and nothing on a voided document', () => {
    expect(viewActions(vm('invoice', {}))).toEqual({ canVoid: true, canChange: true, status: [], copy: null, pay: null })
    expect(viewActions(vm('quotation', { status: 'Pending', cancelled: true }))).toEqual({ canVoid: false, canChange: false, status: [], copy: null, pay: null })
    expect(viewActions(vm('knock_off', {})).canChange).toBe(false)
    expect(viewActions(vm('journal', {})).canChange).toBe(true)
  })
})

describe('pay from a document', () => {
  const vm = (docType: Parameters<typeof toViewModel>[0], master: Record<string, unknown>) =>
    toViewModel(docType, { master: { docNo: 'I/1', ...(docType === 'purchase_invoice' ? { creditorCode: '400-T001' } : { debtorCode: '300-T001' }), ...master } })

  it('offers Receive payment on an invoice with money outstanding', () => {
    expect(viewActions(vm('invoice', { outstandingAmount: 58 })).pay).toEqual({ label: 'Receive payment', to: '/accounts/receipts/new?party=300-T001&settle=I%2F1' })
    expect(viewActions(vm('invoice', { outstandingAmount: 0 })).pay).toBeNull()
    expect(viewActions(vm('invoice', {})).pay).toBeNull()
    expect(viewActions(vm('invoice', { outstandingAmount: 10, cancelled: true })).pay).toBeNull()
  })

  it('offers Pay on a bill unless its status says it is fully paid', () => {
    expect(viewActions(vm('purchase_invoice', {})).pay).toEqual({ label: 'Pay', to: '/accounts/payments/new?party=400-T001&settle=I%2F1' })
    expect(viewActions(vm('purchase_invoice', { status: 'Partial Payment' })).pay?.label).toBe('Pay')
    expect(viewActions(vm('purchase_invoice', { status: 'Full Payment' })).pay).toBeNull()
    expect(viewActions(vm('purchase_invoice', { status: 'fully paid' })).pay).toBeNull()
    expect(viewActions(vm('purchase_invoice', { cancelled: true })).pay).toBeNull()
  })

  it('offers nothing on other types or without a party', () => {
    expect(viewActions(vm('credit_note', { outstandingAmount: 5 })).pay).toBeNull()
    expect(viewActions(vm('quotation', {})).pay).toBeNull()
    expect(viewActions(toViewModel('invoice', { master: { docNo: 'I-1', outstandingAmount: 5 } })).pay).toBeNull()
  })
})

describe('status buttons by status text', () => {
  const st = (docType: Parameters<typeof toViewModel>[0], status: string) => viewActions(toViewModel(docType, { master: { docNo: 'X', status } })).status
  it('offers a button only for recognised text, in any case', () => {
    expect(st('quotation', 'PENDING')).toEqual(['won', 'lost'])
    expect(st('quotation', 'Closed')).toEqual(['reopen'])
    expect(st('quotation', 'won')).toEqual(['reopen'])
    expect(st('quotation', 'Something else')).toEqual([])
    expect(st('quotation', '')).toEqual([])
    expect(st('purchase_order', 'PENDING')).toEqual(['close'])
    expect(st('purchase_order', '  ')).toEqual(['close'])
    expect(st('purchase_order', 'CLOSED')).toEqual(['reopen'])
    expect(st('purchase_order', 'Partially received')).toEqual([])
  })
})

describe('cancelled document', () => {
  it('has no outstanding amount', () => {
    expect(toViewModel('invoice', { master: { docNo: 'I-1', cancelled: true, outstandingAmount: 58 } }).outstanding).toBeNull()
  })
})

describe('isOverdue', () => {
  it('needs a balance and a due date before today', () => {
    expect(isOverdue(100, '2026-12-01', '2026-12-10')).toBe(true)
    expect(isOverdue(100, '2026-12-10', '2026-12-10')).toBe(false)
    expect(isOverdue(0, '2026-12-01', '2026-12-10')).toBe(false)
    expect(isOverdue(null, '2026-12-01', '2026-12-10')).toBe(false)
    expect(isOverdue(100, '', '2026-12-10')).toBe(false)
  })
})
