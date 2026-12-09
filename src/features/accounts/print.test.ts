import { describe, expect, it } from 'vitest'
import { isPrintable, printDate, toPrintModel } from './print'

const PROFILE = { companyName: 'Craftale Sdn Bhd', registerNo: '202001000001', address1: '1 Jalan Kopi', address2: 'Kepong', postCode: '52100', city: 'Kuala Lumpur', phone1: '03-1111', emailAddress: 'hello@craftale.my' }
const INVOICE = {
  master: {
    docNo: 'I-000001', docDate: '2026-12-01T00:00:00', dueDate: '2026-12-31', creditTerm: '30 DAYS', debtorCode: '300-T001', debtorName: 'Customer One',
    address1: '9 Jalan Teh', address2: 'Puchong', ref: 'CO-1', description: 'Coffee service', note: 'Thank you', cancelled: false, totalExTax: 100, tax: 8, finalTotal: 108, outstandingAmount: 58,
  },
  details: [{ accNo: '500-0000', description: 'Service', qty: 2, unitPrice: 50, taxCode: 'SV-8', subTotal: 100 }],
}

describe('toPrintModel', () => {
  it('shapes an invoice: company, party, dates, lines and totals as text', () => {
    const m = toPrintModel('invoice', INVOICE, PROFILE)
    expect(m).toMatchObject({
      title: 'INVOICE', cash: false, voided: false, docNo: 'I-000001', date: '01/12/2026', dueDate: '31/12/2026', creditTerm: '30 DAYS', ref: '',
      partyLabel: 'Customer', partyCode: '300-T001', partyName: 'Customer One', partyAddress: ['9 Jalan Teh', 'Puchong'], description: 'Coffee service', note: 'Thank you',
      company: { name: 'Craftale Sdn Bhd', registerNo: '202001000001', address: ['1 Jalan Kopi', 'Kepong', '52100 Kuala Lumpur'], phone: '03-1111', email: 'hello@craftale.my' },
    })
    expect(m.lines).toEqual([{ no: 1, accNo: '500-0000', description: 'Service', qty: '2', unitPrice: '50.00', taxCode: 'SV-8', amount: '100.00' }])
    expect(m.totals).toEqual([{ label: 'Total before tax', value: '100.00' }, { label: 'Tax', value: '8.00' }, { label: 'Total', value: '108.00' }])
  })

  it('marks a cancelled document void', () => {
    expect(toPrintModel('invoice', { master: { docNo: 'I-1', cancelled: true } }, PROFILE).voided).toBe(true)
  })

  it('titles each printable type and words the party for a receipt and a payment', () => {
    const titles = (['quotation', 'invoice', 'credit_note', 'purchase_order', 'purchase_return', 'receipt', 'payment'] as const).map(t => toPrintModel(t, {}, {}).title)
    expect(titles).toEqual(['QUOTATION', 'INVOICE', 'CREDIT NOTE', 'PURCHASE ORDER', 'PURCHASE RETURN', 'OFFICIAL RECEIPT', 'PAYMENT VOUCHER'])
    expect(toPrintModel('purchase_order', {}, {}).partyLabel).toBe('Supplier')
    expect(toPrintModel('receipt', {}, {}).partyLabel).toBe('Received from')
    expect(toPrintModel('payment', {}, {}).partyLabel).toBe('Paid to')
  })

  it('shapes a receipt with payment methods and a single total', () => {
    const m = toPrintModel('receipt', {
      master: { docNo: 'OR-1', docDate: '2026-12-05', dealWith: 'Customer One', address: '9 Jalan Teh\nPuchong' },
      details: [{ accNo: '300-T001', description: 'Payment', amount: 130 }], paymentDetails: [{ paymentMethod: 'BANK', chequeNo: 'CHQ1', paymentAmt: 130 }],
    }, PROFILE)
    expect(m.cash).toBe(true)
    expect(m.partyName).toBe('Customer One')
    expect(m.partyAddress).toEqual(['9 Jalan Teh', 'Puchong'])
    expect(m.methods).toEqual([{ method: 'BANK', chequeNo: 'CHQ1', amount: '130.00' }])
    expect(m.totals).toEqual([{ label: 'Total', value: '130.00' }])
    expect(m.lines[0]).toMatchObject({ description: 'Payment', amount: '130.00' })
  })

  it('copes with no profile and no document', () => {
    const m = toPrintModel('invoice', null, null)
    expect(m.company).toEqual({ name: '', registerNo: '', address: [], phone: '', email: '' })
    expect(m).toMatchObject({ docNo: '', date: '', lines: [], totals: [], partyAddress: [] })
  })
})

describe('print helpers', () => {
  it('knows the seven printable types and formats dates day first', () => {
    expect(isPrintable('credit_note')).toBe(true)
    expect(isPrintable('journal')).toBe(false)
    expect(isPrintable('knock_off')).toBe(false)
    expect(printDate('2026-01-09')).toBe('09/01/2026')
    expect(printDate('')).toBe('')
  })
})

describe('isPrintable prototype names', () => {
  it('rejects them', () => { expect(isPrintable('toString')).toBe(false) })
})
