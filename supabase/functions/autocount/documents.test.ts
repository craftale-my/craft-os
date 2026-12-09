import { describe, expect, it } from 'vitest'
import {
  DOC, PUSHABLE, checkPayload, docNoFromBody, docNoFromLocation, findByRef, findKnockOff, findLive, listingBody, withPushRef,
} from './documents.ts'

const journal = (lines: Array<{ accNo?: string; dr?: number; cr?: number; description?: unknown }>, master: Record<string, unknown> = {}) => ({
  master: { docDate: '2026-12-09', currencyCode: 'MYR', currencyRate: 1, journalType: 'GENERAL', description: 'Accrual', ...master },
  details: lines,
})

describe('DOC', () => {
  it('knows every document type and which master field carries our reference', () => {
    expect(DOC.journal).toEqual({ path: '/journalentry', refField: 'docNo2' })
    expect(DOC.receipt).toEqual({ path: '/payment', refField: 'docNo2', cashDocType: 'OR' })
    expect(DOC.payment).toEqual({ path: '/payment', refField: 'docNo2', cashDocType: 'PV' })
    expect(DOC.invoice.refField).toBe('ref')
    expect(DOC.knock_off.refField).toBeNull()
    expect(PUSHABLE).toEqual(['journal', 'receipt', 'payment', 'knock_off'])
  })
})

describe('withPushRef', () => {
  it('writes the reference into the master and leaves the caller\'s object alone', () => {
    const p = journal([])
    const out = withPushRef('journal', p, 'CO-0123456789abcdef0123')
    expect((out.master as Record<string, unknown>).docNo2).toBe('CO-0123456789abcdef0123')
    expect((p.master as Record<string, unknown>).docNo2).toBeUndefined()
    expect((withPushRef('invoice', { master: {}, details: [] }, 'CO-x').master as Record<string, unknown>).ref).toBe('CO-x')
  })

  it('never lets a draft choose its own AutoCount number', () => {
    const out = withPushRef('journal', journal([], { docNo: 'JV-999999' }), 'CO-x')
    expect((out.master as Record<string, unknown>).docNo).toBeNull()
  })

  it('sends a journal built from an allow-list, dropping every other field', () => {
    const payload = {
      master: {
        docDate: '2026-12-09', currencyCode: 'MYR', currencyRate: 1, journalType: 'GENERAL', description: 'Accrual', note: 'n',
        docNo: 'JV-9', docNo2: 'mine', cancelled: true, extra: 'x',
      },
      details: [
        { accNo: '904-0000', toAccountRate: 1, description: 'a', dr: 5, cr: 0, taxCode: 'SV', deptNo: 'D1', inclusiveTax: false, projNo: 'P', sneaky: 1 },
        'not a line',
      ],
      autoFillOption: { taxCode: true, tariffCode: true, other: 1 },
      saveApprove: true,
      somethingElse: { a: 1 },
    }
    expect(withPushRef('journal', payload, 'CO-x')).toEqual({
      master: {
        docDate: '2026-12-09', currencyCode: 'MYR', currencyRate: 1, journalType: 'GENERAL', description: 'Accrual', note: 'n',
        docNo: null, docNo2: 'CO-x',
      },
      details: [
        { accNo: '904-0000', toAccountRate: 1, description: 'a', dr: 5, cr: 0, taxCode: 'SV', deptNo: 'D1', inclusiveTax: false },
        {},
      ],
      autoFillOption: { taxCode: false, tariffCode: false },
      saveApprove: null,
    })
  })

  it('leaves the other document types as they were', () => {
    expect(withPushRef('invoice', { master: { a: 1, docNo: 'X' }, details: [{ b: 2 }], extra: 3 }, 'CO-x'))
      .toEqual({ master: { a: 1, docNo: null, ref: 'CO-x' }, details: [{ b: 2 }], extra: 3 })
  })
})

describe('checkPayload (journal)', () => {
  it('accepts a balanced entry', () => {
    expect(checkPayload('journal', journal([{ accNo: '904-0000', dr: 100.1 }, { accNo: '410-0000', cr: 100.1 }]))).toBeNull()
  })

  it('refuses an entry that does not balance, to the cent', () => {
    expect(checkPayload('journal', journal([{ accNo: 'a', dr: 100 }, { accNo: 'b', cr: 99.99 }])))
      .toBe('Debits (100.00) and credits (99.99) differ')
  })

  it('refuses fewer than two lines, a line with no account, a line with both sides, and a zero entry', () => {
    expect(checkPayload('journal', journal([{ accNo: 'a', dr: 1 }]))).toBe('A journal needs at least two lines')
    expect(checkPayload('journal', journal([{ dr: 1 }, { accNo: 'b', cr: 1 }]))).toBe('Line 1 has no account')
    expect(checkPayload('journal', journal([{ accNo: 'a', dr: 1, cr: 1 }, { accNo: 'b', cr: 0 }]))).toBe('Line 1 has both a debit and a credit')
    expect(checkPayload('journal', journal([{ accNo: 'a' }, { accNo: 'b' }]))).toBe('The journal has no amounts')
  })

  it('refuses descriptions longer than AutoCount allows, counting trimmed length', () => {
    const lines = [{ accNo: 'a', dr: 1 }, { accNo: 'b', cr: 1 }]
    expect(checkPayload('journal', journal(lines, { description: 'x'.repeat(80) }))).toBeNull()
    expect(checkPayload('journal', journal(lines, { description: ` ${'x'.repeat(80)} ` }))).toBeNull()
    expect(checkPayload('journal', journal(lines, { description: 'x'.repeat(81) }))).toBe('The journal description is over 80 characters')
    expect(checkPayload('journal', journal([{ accNo: 'a', dr: 1, description: 'y'.repeat(100) }, { accNo: 'b', cr: 1, description: 'y'.repeat(101) }])))
      .toBe('Line 2 description is over 100 characters')
    expect(checkPayload('journal', journal([{ accNo: 'a', dr: 1, description: 42 }, { accNo: 'b', cr: 1 }]))).toBeNull()
  })

  it('refuses a missing date, journal type or currency', () => {
    const lines = [{ accNo: 'a', dr: 1 }, { accNo: 'b', cr: 1 }]
    expect(checkPayload('journal', journal(lines, { docDate: '' }))).toBe('The journal has no date')
    expect(checkPayload('journal', journal(lines, { journalType: ' ' }))).toBe('The journal has no journal type')
    expect(checkPayload('journal', journal(lines, { currencyCode: null }))).toBe('The journal has no currency')
    expect(checkPayload('journal', null)).toBe('The document is empty')
  })

  it('refuses a journal that is not in MYR at rate 1', () => {
    const lines = [{ accNo: 'a', dr: 1 }, { accNo: 'b', cr: 1 }]
    expect(checkPayload('journal', journal(lines, { currencyCode: 'USD' }))).toBe('The journal must be in MYR at rate 1')
    expect(checkPayload('journal', journal(lines, { currencyRate: 4.2 }))).toBe('The journal must be in MYR at rate 1')
    expect(checkPayload('journal', journal(lines, { currencyRate: '1' }))).toBe('The journal must be in MYR at rate 1')
    expect(checkPayload('journal', journal(lines, { currencyRate: undefined }))).toBe('The journal must be in MYR at rate 1')
  })
})

describe('docNoFromLocation', () => {
  it('reads docNo from the created document\'s link', () => {
    expect(docNoFromLocation('https://accounting-api.autocountcloud.com/1/journalentry?docNo=JV-000140')).toBe('JV-000140')
    expect(docNoFromLocation('https://x/1/payment?DocNo=PV%2DAB1226%2F001')).toBe('PV-AB1226/001')
    expect(docNoFromLocation(null)).toBeNull()
    expect(docNoFromLocation('not a url')).toBeNull()
  })

  it('reads docNo from a relative link', () => {
    expect(docNoFromLocation('/34225/journalentry?docNo=JV-1')).toBe('JV-1')
    expect(docNoFromLocation('journalentry?DOCNO=JV-2')).toBe('JV-2')
    expect(docNoFromLocation('/34225/journalentry')).toBeNull()
  })
})

describe('docNoFromBody', () => {
  it('reads docNo from the reply body, top level or under master, whatever the letter case', () => {
    expect(docNoFromBody({ docNo: 'JV-1' })).toBe('JV-1')
    expect(docNoFromBody({ DocNo: 'JV-2' })).toBe('JV-2')
    expect(docNoFromBody({ master: { docNo: 'JV-3' } })).toBe('JV-3')
    expect(docNoFromBody({ Master: { DOCNO: 'JV-4' } })).toBe('JV-4')
    expect(docNoFromBody({ docNo: '  ' })).toBeNull()
    expect(docNoFromBody({ docNo: 5 })).toBeNull()
    expect(docNoFromBody(null)).toBeNull()
    expect(docNoFromBody('JV-5')).toBeNull()
  })
})

describe('listingBody', () => {
  it('asks for documents created since a moment, one page at a time', () => {
    expect(listingBody('journal', 2, '2026-12-08T00:00:00.000Z'))
      .toEqual({ page: 2, filter: { createdDate: { from: '2026-12-08T00:00:00.000Z' } } })
    expect(listingBody('receipt', 1, '2026-12-08T00:00:00.000Z'))
      .toEqual({ page: 1, docType: 'OR', filter: { createdDate: { from: '2026-12-08T00:00:00.000Z' } } })
  })
})

describe('findByRef', () => {
  it('finds the document that carries our reference, whatever the letter case of the row', () => {
    const rows = [
      { master: { docNo: 'JV-000138', docNo2: '' }, details: [] },
      { Master: { DocNo: 'JV-000139', DocNo2: 'CO-0123456789abcdef0123' } },
    ]
    expect(findByRef('journal', rows, 'CO-0123456789abcdef0123')).toBe('JV-000139')
    expect(findByRef('journal', rows, 'CO-ffffffffffffffffffff')).toBeNull()
  })

  it('ignores a cancelled document', () => {
    const rows = [{ master: { docNo: 'JV-000139', docNo2: 'CO-a', cancelled: true } }]
    expect(findByRef('journal', rows, 'CO-a')).toBeNull()
  })

  it('cannot find a knock-off, which has no reference field', () => {
    expect(findByRef('knock_off', [{ master: { docNo: 'KO-1' } }], 'CO-a')).toBeNull()
  })
})

// ── Plan 2: cash book (receipt OR, payment PV) and knock-off ─────────────────
const receipt = (over: Record<string, unknown> = {}, master: Record<string, unknown> = {}) => ({
  master: { docDate: '2026-12-09', currencyCode: 'MYR', currencyRate: 1, journalType: 'BANK', dealWith: 'Customer One', description: 'Payment received', note: '', ...master },
  details: [{ accNo: '300-T001', toAccountRate: 1, description: 'Payment received', amount: 130, taxCode: '', deptNo: '', inclusiveTax: false }],
  paymentDetails: [{ paymentMethod: 'BANK', chequeNo: 'CHQ001', paymentAmt: 130, toBankRate: 1, bankCharge: 0 }],
  ...over,
})

describe('withPushRef (cash book)', () => {
  it('sends a receipt as OR and a payment as PV, with our reference and only the fields we set', () => {
    const out = withPushRef('receipt', { ...receipt(), partyCode: '300-T001', settle: [{ docNo: 'I-000001', docType: 'IV', amount: 100 }], extra: 1 }, 'CO-r')
    expect(out).toEqual({
      master: { docDate: '2026-12-09', currencyCode: 'MYR', currencyRate: 1, journalType: 'BANK', dealWith: 'Customer One', description: 'Payment received', note: '', docType: 'OR', docNo: null, docNo2: 'CO-r' },
      details: [{ accNo: '300-T001', toAccountRate: 1, description: 'Payment received', amount: 130, taxCode: '', deptNo: '', inclusiveTax: false }],
      paymentDetails: [{ paymentMethod: 'BANK', chequeNo: 'CHQ001', paymentAmt: 130, toBankRate: 1, bankCharge: 0 }],
      autoFillOption: { taxCode: false, tariffCode: false },
      saveApprove: null,
    })
    expect((withPushRef('payment', receipt({}, { docType: 'OR' }), 'CO-p').master as Record<string, unknown>).docType).toBe('PV')
  })

  it('sends a knock-off with no reference and only document, type and amount per line', () => {
    const out = withPushRef('knock_off', {
      master: { accNo: '300-T001', docDate: '2026-12-09', docNo: 'KO-9', deptNo: 'X' },
      details: [{ docNo: 'I-000001', docType: 'IV', knockOffAmount: 100, outstanding: 100 }, { docNo: 'OR-000001', docType: 'OR', knockOffAmount: -100 }],
    }, 'CO-k')
    expect(out).toEqual({
      master: { accNo: '300-T001', docDate: '2026-12-09', docNo: null },
      details: [{ docNo: 'I-000001', docType: 'IV', knockOffAmount: 100 }, { docNo: 'OR-000001', docType: 'OR', knockOffAmount: -100 }],
    })
  })
})

describe('checkPayload (receipt and payment)', () => {
  it('accepts a receipt whose lines equal its payment methods', () => {
    expect(checkPayload('receipt', receipt())).toBeNull()
    expect(checkPayload('payment', receipt())).toBeNull()
  })

  it('refuses a missing date, journal type, payer, line, method or a foreign currency', () => {
    expect(checkPayload('receipt', receipt({}, { docDate: '' }))).toBe('The receipt has no date')
    expect(checkPayload('payment', receipt({}, { journalType: '' }))).toBe('The payment has no journal type')
    expect(checkPayload('receipt', receipt({}, { currencyCode: 'USD' }))).toBe('The receipt must be in MYR at rate 1')
    expect(checkPayload('receipt', receipt({}, { dealWith: ' ' }))).toBe('The receipt does not say who it is from')
    expect(checkPayload('payment', receipt({}, { dealWith: '' }))).toBe('The payment does not say who it is to')
    expect(checkPayload('receipt', receipt({ details: [] }))).toBe('The receipt has no lines')
    expect(checkPayload('receipt', receipt({ paymentDetails: [] }))).toBe('The receipt has no payment method')
    expect(checkPayload('receipt', receipt({ details: [{ accNo: '', amount: 1 }] }))).toBe('Line 1 has no account')
    expect(checkPayload('receipt', receipt({ details: [{ accNo: 'a', amount: 0 }] }))).toBe('Line 1 has no amount')
    expect(checkPayload('receipt', receipt({ details: [{ accNo: 'a', amount: -5 }] }))).toBe('Line 1 has no amount')
    expect(checkPayload('receipt', receipt({ paymentDetails: [{ paymentMethod: '', paymentAmt: 130 }] }))).toBe('Payment method 1 is not chosen')
    expect(checkPayload('receipt', receipt({ paymentDetails: [{ paymentMethod: 'BANK', paymentAmt: 130, chequeNo: 'x'.repeat(21) }] })))
      .toBe('Payment method 1: the cheque number is over 20 characters')
  })

  it('refuses lines and payment methods that differ, to the cent', () => {
    expect(checkPayload('receipt', receipt({ paymentDetails: [{ paymentMethod: 'BANK', paymentAmt: 100 }, { paymentMethod: 'CASH', paymentAmt: 29.99 }] })))
      .toBe('The lines (130.00) and the payment methods (129.99) differ')
    expect(checkPayload('receipt', receipt({ paymentDetails: [{ paymentMethod: 'BANK', paymentAmt: 100 }, { paymentMethod: 'CASH', paymentAmt: 30 }] }))).toBeNull()
  })

  it('checks what a receipt or payment settles', () => {
    const settle = (s: unknown[], over: Record<string, unknown> = {}) => receipt({ partyCode: '300-T001', settle: s, ...over })
    expect(checkPayload('receipt', settle([{ docNo: 'I-000001', docType: 'IV', amount: 100 }, { docNo: 'I-000002', docType: 'IV', amount: 30 }]))).toBeNull()
    expect(checkPayload('receipt', settle([{ docNo: 'I-000001', docType: 'IV', amount: 100 }], { partyCode: '' }))).toBe('Settling invoices needs a customer or supplier')
    expect(checkPayload('receipt', settle([{ docNo: 'PI-000001', docType: 'PI', amount: 10 }]))).toBe('Settlement 1 is not a customer invoice')
    expect(checkPayload('payment', settle([{ docNo: 'I-000001', docType: 'IV', amount: 10 }]))).toBe('Settlement 1 is not a supplier bill')
    expect(checkPayload('receipt', settle([{ docNo: 'I-000001', docType: 'IV', amount: 0 }]))).toBe('Settlement 1 has no amount')
    expect(checkPayload('receipt', settle([{ docNo: 'I-000001', docType: 'IV', amount: 10 }, { docNo: 'I-000001', docType: 'IV', amount: 10 }]))).toBe('Settlement 2 repeats I-000001')
    expect(checkPayload('receipt', settle([{ docNo: 'I-000001', docType: 'IV', amount: 130.01 }])))
      .toBe('The settlements (130.01) are more than the amount on 300-T001 (130.00)')
    expect(checkPayload('receipt', settle([{ docNo: 'I-000001', docType: 'IV', amount: 10 }], { partyCode: '300-OTHER' })))
      .toBe('The settlements (10.00) are more than the amount on 300-OTHER (0.00)')
  })

  it('refuses amounts with more than 2 decimal places', () => {
    expect(checkPayload('receipt', receipt({ details: [{ accNo: '300-T001', amount: 130.001 }] }))).toBe('Line 1 has more than 2 decimal places')
    expect(checkPayload('receipt', receipt({ paymentDetails: [{ paymentMethod: 'BANK', paymentAmt: 130.004 }] })))
      .toBe('Payment method 1 has more than 2 decimal places')
    expect(checkPayload('receipt', receipt({ partyCode: '300-T001', settle: [{ docNo: 'I-000001', docType: 'IV', amount: 10.005 }] })))
      .toBe('Settlement 1 has more than 2 decimal places')
    // binary floating-point noise is not a third decimal
    expect(checkPayload('receipt', receipt({ details: [{ accNo: '300-T001', amount: 0.1 + 0.2 }], paymentDetails: [{ paymentMethod: 'BANK', paymentAmt: 0.3 }] }))).toBeNull()
    expect(checkPayload('receipt', receipt({ details: [{ accNo: '300-T001', amount: 129.99 }], paymentDetails: [{ paymentMethod: 'BANK', paymentAmt: 129.99 }] }))).toBeNull()
  })
})

describe('checkPayload (knock-off)', () => {
  const ko = (details: unknown[], master: Record<string, unknown> = {}) => ({ master: { accNo: '300-T001', docDate: '2026-12-09', ...master }, details })
  const good = [{ docNo: 'I-000001', docType: 'IV', knockOffAmount: 100 }, { docNo: 'I-000002', docType: 'IV', knockOffAmount: 30 }, { docNo: 'OR-000001', docType: 'OR', knockOffAmount: -130 }]

  it('accepts debits that equal credits, each document on the side AutoCount allows', () => {
    expect(checkPayload('knock_off', ko(good))).toBeNull()
    expect(checkPayload('knock_off', ko([{ docNo: 'PI-000001', docType: 'PI', knockOffAmount: -80 }, { docNo: 'PV-000001', docType: 'PV', knockOffAmount: 80 }]))).toBeNull()
  })

  it('refuses what AutoCount would refuse, before sending', () => {
    expect(checkPayload('knock_off', ko(good, { accNo: '' }))).toBe('The knock-off has no account')
    expect(checkPayload('knock_off', ko(good, { docDate: '' }))).toBe('The knock-off has no date')
    expect(checkPayload('knock_off', ko([good[0]]))).toBe('A knock-off needs at least two documents')
    expect(checkPayload('knock_off', ko([{ docNo: 'I-000001', docType: 'IV', knockOffAmount: 100 }, { docNo: 'OR-000001', docType: 'OR', knockOffAmount: -99.99 }])))
      .toBe('Debits (100.00) and credits (99.99) differ')
    expect(checkPayload('knock_off', ko([{ docNo: 'PI-000001', docType: 'PI', knockOffAmount: 80 }, { docNo: 'PV-000001', docType: 'PV', knockOffAmount: -80 }])))
      .toBe('Line 1: PI-000001 is on the wrong side')
    expect(checkPayload('knock_off', ko([{ docNo: 'I-000001', docType: 'XX', knockOffAmount: 1 }, good[2]]))).toBe('Line 1 has an unknown document type')
    expect(checkPayload('knock_off', ko([{ docNo: '', docType: 'IV', knockOffAmount: 1 }, good[2]]))).toBe('Line 1 has no document number')
    expect(checkPayload('knock_off', ko([{ docNo: 'I-000001', docType: 'IV', knockOffAmount: 0 }, good[2]]))).toBe('Line 1 has no amount')
    expect(checkPayload('knock_off', ko([good[0], good[0], good[2]]))).toBe('Line 2 repeats I-000001')
  })

  it('refuses amounts with more than 2 decimal places', () => {
    expect(checkPayload('knock_off', ko([{ docNo: 'I-000001', docType: 'IV', knockOffAmount: 100.001 }, { docNo: 'OR-000001', docType: 'OR', knockOffAmount: -100.001 }])))
      .toBe('Line 1 has more than 2 decimal places')
  })
})

describe('listingBody (knock-off)', () => {
  it('searches knock-offs within the draft\'s own account', () => {
    expect(listingBody('knock_off', 1, '2026-12-08T00:00:00.000Z', { master: { accNo: '300-T001' }, details: [] }))
      .toEqual({ page: 1, filter: { createdDate: { from: '2026-12-08T00:00:00.000Z' }, accNo: { multiSelect: ['300-T001'] } } })
    expect(listingBody('payment', 1, '2026-12-08T00:00:00.000Z', { master: {} }))
      .toEqual({ page: 1, docType: 'PV', filter: { createdDate: { from: '2026-12-08T00:00:00.000Z' } } })
  })
})

describe('findKnockOff / findLive', () => {
  const payload = { master: { accNo: '300-T001', docDate: '2026-12-09' }, details: [
    { docNo: 'OR-000001', docType: 'OR', knockOffAmount: -130 }, { docNo: 'I-000001', docType: 'IV', knockOffAmount: 100 }, { docNo: 'I-000002', docType: 'IV', knockOffAmount: 30 },
  ] }
  // The shape AutoCount's knock-off listing returned on the test book (2026-12-09).
  const live = (docNo: string, lines: Array<[string, string, number]>, accNo = '300-T001') => ({
    master: { knockOffKey: 1, accNo, docNo, totalDR: 130, totalCR: 130 },
    details: lines.map(([n, t, a]) => ({ docNo: n, sourceType: t, knockOffAmount: a, amount: 999 })),
  })
  const same: Array<[string, string, number]> = [['I-000001', 'IV', 100], ['I-000002', 'IV', 30], ['OR-000001', 'OR', -130]]

  it('matches a knock-off by account and exact lines, in any order', () => {
    expect(findKnockOff([live('KO-000007', same)], payload, [])).toBe('KO-000007')
    expect(findLive('knock_off', [live('KO-000007', same)], 'CO-ignored', payload, [])).toBe('KO-000007')
  })

  it('does not match another account, or fewer or more lines', () => {
    expect(findKnockOff([live('KO-1', same, '300-OTHER')], payload, [])).toBeNull()
    expect(findKnockOff([live('KO-1', same.slice(0, 2))], payload, [])).toBeNull()
    expect(findKnockOff([live('KO-1', [...same, ['I-000003', 'IV', 1]])], payload, [])).toBeNull()
    expect(findKnockOff([live('KO-1', same)], { master: { accNo: '300-T001' }, details: [] }, [])).toBeNull()
  })

  it('skips a knock-off another draft already owns', () => {
    expect(findKnockOff([live('KO-1', same), live('KO-2', same)], payload, ['KO-1'])).toBe('KO-2')
    expect(findKnockOff([live('KO-1', same)], payload, ['KO-1'])).toBeNull()
  })

  it('compares amounts by absolute value, to the cent', () => {
    expect(findKnockOff([live('KO-1', [['I-000001', 'IV', -100], ['I-000002', 'IV', 30], ['OR-000001', 'OR', 130]])], payload, [])).toBe('KO-1')
    expect(findKnockOff([live('KO-1', [['I-000001', 'IV', 100.004], ['I-000002', 'IV', 30], ['OR-000001', 'OR', -130]])], payload, [])).toBe('KO-1')
  })

  it('reads numeric strings as numbers in live rows only', () => {
    const asText = (docNo: string) => ({ master: { accNo: '300-T001', docNo }, details: [
      { docNo: 'I-000001', sourceType: 'IV', knockOffAmount: '100.00' }, { docNo: 'I-000002', sourceType: 'IV', knockOffAmount: ' 30 ' },
      { docNo: 'OR-000001', sourceType: 'OR', knockOffAmount: '-130' },
    ] })
    expect(findKnockOff([asText('KO-1')], payload, [])).toBe('KO-1')
    const ours = { ...payload, details: payload.details.map(l => ({ ...l, knockOffAmount: String(l.knockOffAmount) })) }
    expect(findKnockOff([live('KO-1', same)], ours, [])).not.toBe('KO-1')
  })

  it('skips a cancelled knock-off', () => {
    const cancelled = live('KO-1', same)
    ;(cancelled.master as Record<string, unknown>).cancelled = true
    expect(findKnockOff([cancelled], payload, [])).toBeNull()
    const near = live('KO-2', [['I-000001', 'IV', 1], ['I-000002', 'IV', 30], ['OR-000001', 'OR', -130]])
    ;(near.master as Record<string, unknown>).cancelled = true
    expect(findKnockOff([near], payload, [])).toBeNull()
  })

  it('cannot tell when a live knock-off has our documents but other amounts or types', () => {
    const otherAmount = live('KO-1', [['I-000001', 'IV', 100], ['I-000002', 'IV', 29.99], ['OR-000001', 'OR', -130]])
    const otherType = live('KO-1', [['I-000001', 'IV', 100], ['I-000002', 'CN', 30], ['OR-000001', 'OR', -130]])
    const unreadable = live('KO-1', same)
    ;(unreadable.details[0] as Record<string, unknown>).knockOffAmount = 'abc'
    for (const row of [otherAmount, otherType, unreadable]) {
      expect(findKnockOff([row], payload, [])).toEqual({ ambiguous: 'KO-1' })
      expect(findLive('knock_off', [row], 'CO-x', payload, [])).toEqual({ ambiguous: 'KO-1' })
    }
    // one another draft owns is not ours to doubt; an exact match wins over a near one
    expect(findKnockOff([otherAmount], payload, ['KO-1'])).toBeNull()
    expect(findKnockOff([otherAmount, live('KO-2', same)], payload, [])).toBe('KO-2')
  })

  it('still finds every other document type by its reference', () => {
    expect(findLive('receipt', [{ master: { docNo: 'OR-000001', docNo2: 'CO-r' } }], 'CO-r', {}, [])).toBe('OR-000001')
    expect(findByRef('receipt', [{ master: { docNo: 'OR-000001', docNo2: 'CO-r' } }], 'CO-r')).toBe('OR-000001')
  })
})
