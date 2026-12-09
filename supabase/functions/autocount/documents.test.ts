import { describe, expect, it, vi } from 'vitest'
import {
  DOC, PUSHABLE, STATUS_CODES, agingRows, agingUnknownParties, checkPayload, isCashDocOf, partyBody, readOpenItems, readPages, settledBy, statusBody, statusLogLine, docNoFromBody, docNoFromLocation, findByRef, findKnockOff, findLive, listingBody, rowsCarryRef, withPushRef,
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
    expect([...PUSHABLE].sort()).toEqual([...Object.keys(DOC), 'void', 'customer', 'supplier', 'amend'].sort())
    expect(PUSHABLE).toHaveLength(14)
    expect(DOC.purchase_order).toEqual({ path: '/purchaseorder', refField: 'ref' })
    expect(DOC.purchase_return).toEqual({ path: '/purchasereturn', refField: 'ref' })
    for (const t of ['void', 'customer', 'supplier', 'amend']) expect(Object.hasOwn(DOC, t)).toBe(false)
  })
})

describe('withPushRef', () => {
  it('writes the reference into the master and leaves the caller\'s object alone', () => {
    const p = journal([])
    const out = withPushRef('journal', p, 'CO-0123456789abcdef0123')
    expect((out.master as Record<string, unknown>).docNo2).toBe('CO-0123456789abcdef0123')
    expect((p.master as Record<string, unknown>).docNo2).toBeUndefined()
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

// ── Plan 3: purchase invoice, quotation, invoice, credit note ───────────────
type M = Record<string, unknown>
const line = (over: M = {}) => ({ accNo: '500-0000', description: 'Consulting', qty: 2, unitPrice: 12.5, taxCode: '', deptNo: '', ...over })
const invoice = (master: M = {}, details: unknown[] = [line()]) => ({
  master: {
    docDate: '2026-12-10', debtorCode: '300-T001', debtorName: 'Customer One', creditTerm: 'C.O.D.', salesLocation: 'HQ',
    currencyRate: 1, description: 'December work', note: '', inclusiveTax: false, submitEInvoice: false, ...master,
  },
  details,
})
const creditNote = (master: M = {}, details: unknown[] = [line()]) => invoice({ reason: 'Price correction', ourInvoiceNo: 'I-000002', ...master }, details)
const quotation = (master: M = {}, details: unknown[] = [{ description: 'Consulting', qty: 1, unitPrice: 55, taxCode: '', deptNo: '' }]) => ({
  master: { docDate: '2026-12-10', debtorCode: '', debtorName: 'A prospect', creditTerm: 'C.O.D.', salesLocation: 'HQ', currencyRate: 1, description: 'Offer', note: '', inclusiveTax: false, ...master },
  details,
})
const bill = (master: M = {}, details: unknown[] = [line({ accNo: '610-0000' })]) => ({
  master: {
    docDate: '2026-12-10', creditorCode: '400-T001', creditorName: 'Supplier One', creditTerm: 'C.O.D.', purchaseLocation: 'HQ',
    currencyRate: 1, description: 'Beans', note: '', inclusiveTax: false, supplierInvoiceNo: 'SUP-1', ...master,
  },
  details,
})

describe('withPushRef (purchase and sales)', () => {
  it('sends an invoice built from an allow-list', () => {
    const payload = { ...invoice({ docNo: 'I-9', ref: 'mine', cancelled: true, paymentAmt: 5, supplierInvoiceNo: 'no', reason: 'no' }, [line({ productCode: 'P1', discount: '10%', taxCode: 'SV-8' })]), extra: 1, saveApprove: true }
    expect(withPushRef('invoice', payload, 'CO-abc')).toEqual({
      master: {
        docDate: '2026-12-10', debtorCode: '300-T001', debtorName: 'Customer One', creditTerm: 'C.O.D.', salesLocation: 'HQ',
        currencyRate: 1, description: 'December work', note: '', inclusiveTax: false, submitEInvoice: false, docNo: null, ref: 'CO-abc',
      },
      details: [{ accNo: '500-0000', description: 'Consulting', qty: 2, unitPrice: 12.5, taxCode: 'SV-8', deptNo: null }],
      autoFillOption: { accNo: false, taxCode: false, tariffCode: false, localTotalCost: false },
      saveApprove: null,
    })
  })

  it('sends a credit note with its reason and the invoice it credits', () => {
    const out = withPushRef('credit_note', creditNote(), 'CO-abc')
    expect(out.master).toEqual({
      docDate: '2026-12-10', debtorCode: '300-T001', debtorName: 'Customer One', creditTerm: 'C.O.D.', salesLocation: 'HQ',
      currencyRate: 1, description: 'December work', note: '', inclusiveTax: false, submitEInvoice: false,
      reason: 'Price correction', ourInvoiceNo: 'I-000002', docNo: null, ref: 'CO-abc',
    })
    expect(out.details).toEqual([{ accNo: '500-0000', description: 'Consulting', qty: 2, unitPrice: 12.5, taxCode: null, deptNo: null }])
    expect(out.autoFillOption).toEqual({ accNo: false, taxCode: false, tariffCode: false, unitCost: false })
  })

  it('sends a quotation without accounts, e-Invoice or a blank customer code', () => {
    const out = withPushRef('quotation', quotation({ submitEInvoice: true }, [{ accNo: '500-0000', description: 'Consulting', qty: 1, unitPrice: 55, taxCode: '', deptNo: 'D1' }]), 'CO-abc')
    expect(out).toEqual({
      master: {
        docDate: '2026-12-10', debtorCode: null, debtorName: 'A prospect', creditTerm: 'C.O.D.', salesLocation: 'HQ',
        currencyRate: 1, description: 'Offer', note: '', inclusiveTax: false, docNo: null, ref: 'CO-abc',
      },
      details: [{ description: 'Consulting', qty: 1, unitPrice: 55, taxCode: null, deptNo: 'D1' }],
      autoFillOption: { taxCode: false },
      saveApprove: null,
    })
  })

  it('sends a purchase invoice with the supplier\'s bill number and no sales fields', () => {
    const out = withPushRef('purchase_invoice', bill({ debtorCode: 'x', salesLocation: 'x', submitEInvoice: true }), 'CO-abc')
    expect(out).toEqual({
      master: {
        docDate: '2026-12-10', creditorCode: '400-T001', creditorName: 'Supplier One', creditTerm: 'C.O.D.', purchaseLocation: 'HQ',
        currencyRate: 1, description: 'Beans', note: '', inclusiveTax: false, supplierInvoiceNo: 'SUP-1', docNo: null, ref: 'CO-abc',
      },
      details: [{ accNo: '610-0000', description: 'Consulting', qty: 2, unitPrice: 12.5, taxCode: null, deptNo: null }],
      autoFillOption: { accNo: false, taxCode: false, tariffCode: false },
      saveApprove: null,
    })
  })

  it('never lets one of them choose its own AutoCount number or reference', () => {
    for (const t of ['invoice', 'credit_note', 'quotation', 'purchase_invoice'] as const) {
      const m = withPushRef(t, { master: { docNo: 'X-1', ref: 'theirs' }, details: [] }, 'CO-ours').master as M
      expect([m.docNo, m.ref]).toEqual([null, 'CO-ours'])
    }
  })
})

describe('checkPayload (purchase and sales)', () => {
  it('accepts a good document of each type', () => {
    expect(checkPayload('invoice', invoice())).toBeNull()
    expect(checkPayload('credit_note', creditNote())).toBeNull()
    expect(checkPayload('credit_note', creditNote({ ourInvoiceNo: '' }))).toBeNull()
    expect(checkPayload('quotation', quotation())).toBeNull()
    expect(checkPayload('purchase_invoice', bill())).toBeNull()
    expect(checkPayload('invoice', invoice({}, [line({ qty: 0.3333, unitPrice: 9.99 })]))).toBeNull()
  })

  it('refuses a bad master', () => {
    expect(checkPayload('invoice', invoice({ docDate: '' }))).toBe('The invoice has no date')
    expect(checkPayload('invoice', invoice({ currencyRate: 4.2 }))).toBe('The invoice must be in MYR at rate 1')
    expect(checkPayload('invoice', invoice({ debtorCode: ' ' }))).toBe('The invoice has no customer')
    expect(checkPayload('credit_note', creditNote({ debtorCode: '' }))).toBe('The credit note has no customer')
    expect(checkPayload('purchase_invoice', bill({ creditorCode: '' }))).toBe('The purchase invoice has no supplier')
    expect(checkPayload('quotation', quotation({ debtorName: '' }))).toBe('The quotation has no customer name')
    expect(checkPayload('purchase_invoice', bill({ creditorName: '' }))).toBe('The purchase invoice has no supplier name')
    expect(checkPayload('invoice', invoice({ debtorName: 'x'.repeat(101) }))).toBe('The name is over 100 characters')
    expect(checkPayload('invoice', invoice({ creditTerm: '' }))).toBe('The invoice has no credit term')
    expect(checkPayload('invoice', invoice({ salesLocation: '' }))).toBe('The invoice has no location')
    expect(checkPayload('purchase_invoice', bill({ purchaseLocation: '' }))).toBe('The purchase invoice has no location')
    expect(checkPayload('quotation', quotation({ description: 'x'.repeat(81) }))).toBe('The quotation description is over 80 characters')
    expect(checkPayload('invoice', invoice({ inclusiveTax: true }))).toBe('Prices that include tax are not supported')
  })

  it('refuses what is wrong with one type only', () => {
    expect(checkPayload('purchase_invoice', bill({ supplierInvoiceNo: ' ' }))).toBe('The purchase invoice has no supplier bill number')
    expect(checkPayload('purchase_invoice', bill({ supplierInvoiceNo: 'x'.repeat(51) }))).toBe('The supplier bill number is over 50 characters')
    expect(checkPayload('credit_note', creditNote({ reason: '' }))).toBe('The credit note has no reason')
    expect(checkPayload('credit_note', creditNote({ reason: 'x'.repeat(81) }))).toBe('The reason is over 80 characters')
    expect(checkPayload('credit_note', creditNote({ ourInvoiceNo: 'x'.repeat(51) }))).toBe('The invoice number is over 50 characters')
    expect(checkPayload('invoice', invoice({ submitEInvoice: undefined }))).toBe('The invoice does not say whether to submit an e-Invoice')
    expect(checkPayload('credit_note', creditNote({ submitEInvoice: 'yes' }))).toBe('The credit note does not say whether to submit an e-Invoice')
    expect(checkPayload('quotation', quotation({ submitEInvoice: undefined }))).toBeNull()
  })

  it('refuses bad lines', () => {
    expect(checkPayload('invoice', invoice({}, []))).toBe('The invoice has no lines')
    expect(checkPayload('invoice', invoice({}, [line(), line({ accNo: '' })]))).toBe('Line 2 has no account')
    expect(checkPayload('quotation', quotation({}, [{ description: 'x', qty: 1, unitPrice: 1 }]))).toBeNull()
    expect(checkPayload('invoice', invoice({}, [line({ description: ' ' })]))).toBe('Line 1 has no description')
    expect(checkPayload('invoice', invoice({}, [line({ description: 'x'.repeat(101) })]))).toBe('Line 1 description is over 100 characters')
    expect(checkPayload('invoice', invoice({}, [line({ qty: 0 })]))).toBe('Line 1 has no quantity')
    expect(checkPayload('invoice', invoice({}, [line({ qty: '2' })]))).toBe('Line 1 has no quantity')
    expect(checkPayload('invoice', invoice({}, [line({ qty: -1 })]))).toBe('Line 1 has no quantity')
    expect(checkPayload('invoice', invoice({}, [line({ qty: 1.00001 })]))).toBe('Line 1 quantity has more than 4 decimal places')
    expect(checkPayload('invoice', invoice({}, [line({ unitPrice: -1 })]))).toBe('Line 1 has a negative price')
    expect(checkPayload('invoice', invoice({}, [line({ unitPrice: 1.005 })]))).toBe('Line 1 price has more than 2 decimal places')
    expect(checkPayload('invoice', invoice({}, [line({ unitPrice: 0 })]))).toBe('Line 1 has no amount')
    expect(checkPayload('invoice', invoice({}, [line({ unitPrice: '5' })]))).toBe('Line 1 has no amount')
    expect(checkPayload('invoice', invoice({}, [line({ qty: 0.0001, unitPrice: 0.01 })]))).toBe('Line 1 has no amount')
  })
})

describe('finding a purchase or sales document again', () => {
  it('searches without a cash type or an account filter', () => {
    expect(listingBody('invoice', 2, '2026-12-08T00:00:00.000Z', invoice())).toEqual({ page: 2, filter: { createdDate: { from: '2026-12-08T00:00:00.000Z' } } })
  })

  it('matches on master.ref and skips a cancelled document', () => {
    const rows = [
      { master: { docNo: 'I-000007', ref: 'CO-abc', cancelled: true } },
      { master: { docNo: 'I-000008', ref: 'CO-other', cancelled: false } },
      { master: { docNo: 'I-000009', ref: 'CO-abc', cancelled: false } },
    ]
    expect(findLive('invoice', rows, 'CO-abc', invoice(), [])).toBe('I-000009')
    expect(findLive('purchase_invoice', rows, 'CO-none', bill(), [])).toBeNull()
  })

  it('matches the reference whatever its letter case, and says when rows carry no reference at all', () => {
    expect(findLive('invoice', [{ master: { docNo: 'I-1', ref: ' co-ABC ' } }], 'CO-abc', invoice(), [])).toBe('I-1')
    expect(rowsCarryRef('invoice', [{ master: { docNo: 'I-1', ref: null } }])).toBe(true)
    expect(rowsCarryRef('invoice', [{ master: { docNo: 'I-1', ref: 'x' } }, { master: { docNo: 'I-2' } }])).toBe(false)
    expect(rowsCarryRef('knock_off', [{ master: { docNo: 'KO-1' } }])).toBe(true)
  })
})

describe('purchase and sales values that are not what they should be', () => {
  it('refuses a date that is not YYYY-MM-DD, a truthy inclusiveTax and absurd numbers', () => {
    expect(checkPayload('invoice', invoice({ docDate: '12/10/2026' }))).toBe('The invoice date is not a date (YYYY-MM-DD)')
    expect(checkPayload('invoice', invoice({ inclusiveTax: 'true' }))).toBe('Prices that include tax are not supported')
    expect(checkPayload('invoice', invoice({}, [line({ qty: 1e20 })]))).toBe('Line 1 quantity is too large')
    expect(checkPayload('invoice', invoice({}, [line({ unitPrice: 1e12 })]))).toBe('Line 1 price is too large')
    expect(checkPayload('invoice', invoice({}, [line({ unitPrice: Number.NaN })]))).toBe('Line 1 has no amount')
  })

  it('sends text trimmed and as text only', () => {
    const out = withPushRef('purchase_invoice', bill({ supplierInvoiceNo: ' SUP-1\t', note: { a: 1 }, description: ' Beans ' }, [line({ accNo: ' 610-0000 ', description: ['x'] })]), 'CO-abc')
    expect(out.master).toMatchObject({ supplierInvoiceNo: 'SUP-1', note: '', description: 'Beans', inclusiveTax: false })
    expect(out.details).toEqual([{ accNo: '610-0000', description: '', qty: 2, unitPrice: 12.5, taxCode: null, deptNo: null }])
    expect((withPushRef('credit_note', creditNote({ ourInvoiceNo: ' ' }), 'CO-abc').master as M).ourInvoiceNo).toBeNull()
  })
})

// ── Plan 4: purchase order, purchase return, void, customer and supplier ────
const order = (master: M = {}, details: unknown[] = [{ description: 'Beans 1 kg', qty: 3, unitPrice: 40, taxCode: '', deptNo: '' }]) => ({
  master: {
    docDate: '2026-12-12', creditorCode: '400-T001', creditorName: 'Supplier One', creditTerm: '30 Days', purchaseLocation: 'HQ',
    currencyRate: 1, description: 'Beans order', note: '', inclusiveTax: false, ...master,
  },
  details,
})
const ret = (master: M = {}, details: unknown[] = [line({ accNo: '610-0000' })]) =>
  bill({ reason: 'Damaged', supplierInvoiceNo: 'SUP-1', supplierCNNo: 'SCN-9', ...master }, details)

describe('purchase order and purchase return', () => {
  it('sends a purchase order without accounts, e-Invoice or sales fields', () => {
    const out = withPushRef('purchase_order', order({ debtorCode: 'x', submitEInvoice: true, supplierInvoiceNo: 'x' },
      [{ accNo: '610-0000', description: ' Beans 1 kg ', qty: 3, unitPrice: 40, taxCode: '', deptNo: '' }]), 'CO-abc')
    expect(out).toEqual({
      master: {
        docDate: '2026-12-12', creditorCode: '400-T001', creditorName: 'Supplier One', creditTerm: '30 Days', purchaseLocation: 'HQ',
        currencyRate: 1, description: 'Beans order', note: '', inclusiveTax: false, docNo: null, ref: 'CO-abc',
      },
      details: [{ description: 'Beans 1 kg', qty: 3, unitPrice: 40, taxCode: null, deptNo: null }],
      autoFillOption: { taxCode: false },
      saveApprove: null,
    })
  })

  it('sends a purchase return with its reason and the supplier\'s numbers, a blank credit note number as null', () => {
    const out = withPushRef('purchase_return', ret({ supplierCNNo: ' SCN-9 ', reason: ' Damaged ' }), 'CO-abc')
    expect(out.master).toEqual({
      docDate: '2026-12-10', creditorCode: '400-T001', creditorName: 'Supplier One', creditTerm: 'C.O.D.', purchaseLocation: 'HQ',
      currencyRate: 1, description: 'Beans', note: '', inclusiveTax: false, reason: 'Damaged', supplierInvoiceNo: 'SUP-1',
      supplierCNNo: 'SCN-9', docNo: null, ref: 'CO-abc',
    })
    expect(out.details).toEqual([{ accNo: '610-0000', description: 'Consulting', qty: 2, unitPrice: 12.5, taxCode: null, deptNo: null }])
    expect(out.autoFillOption).toEqual({ accNo: false, taxCode: false, tariffCode: false })
    expect((withPushRef('purchase_return', ret({ supplierCNNo: '  ' }), 'CO-abc').master as M).supplierCNNo).toBeNull()
  })

  it('checks a purchase order like a quotation on the supplier side, with a supplier code required', () => {
    expect(checkPayload('purchase_order', order())).toBeNull()
    expect(checkPayload('purchase_order', order({ creditorCode: ' ' }))).toBe('The purchase order has no supplier')
    expect(checkPayload('purchase_order', order({ purchaseLocation: '' }))).toBe('The purchase order has no location')
    expect(checkPayload('purchase_order', order({ submitEInvoice: undefined }))).toBeNull()
  })

  it('checks a purchase return\'s reason and the supplier\'s numbers', () => {
    expect(checkPayload('purchase_return', ret())).toBeNull()
    expect(checkPayload('purchase_return', ret({ supplierInvoiceNo: '', supplierCNNo: '' }))).toBeNull()
    expect(checkPayload('purchase_return', ret({ reason: ' ' }))).toBe('The purchase return has no reason')
    expect(checkPayload('purchase_return', ret({ reason: 'x'.repeat(81) }))).toBe('The reason is over 80 characters')
    expect(checkPayload('purchase_return', ret({ supplierInvoiceNo: 'x'.repeat(51) }))).toBe('The supplier bill number is over 50 characters')
    expect(checkPayload('purchase_return', ret({ supplierCNNo: 'x'.repeat(51) }))).toBe('The supplier credit note number is over 50 characters')
    expect(checkPayload('purchase_return', ret({}, [line({ accNo: '' })]))).toBe('Line 1 has no account')
  })

  it('finds both again by master.ref', () => {
    expect(findLive('purchase_order', [{ master: { docNo: 'PO-1', ref: 'CO-abc' } }], 'CO-abc', order(), [])).toBe('PO-1')
    expect(findLive('purchase_return', [{ master: { docNo: 'PR-1', ref: 'CO-abc' } }], 'CO-abc', ret(), [])).toBe('PR-1')
  })
})

const voidOf = (over: M = {}) => ({ target: { docType: 'invoice', docNo: 'I-000010' }, voidReason: 'Entered twice', docDate: '2026-12-12', ...over })

describe('checkPayload (void)', () => {
  it('accepts a void of each document type', () => {
    for (const t of ['journal', 'receipt', 'payment', 'purchase_invoice', 'quotation', 'invoice', 'credit_note', 'knock_off', 'purchase_order', 'purchase_return']) {
      expect(checkPayload('void', voidOf({ target: { docType: t, docNo: 'X-1' } }))).toBeNull()
    }
  })

  it('refuses a void with no document, an unknown type or no reason', () => {
    expect(checkPayload('void', voidOf({ target: undefined }))).toBe('The void has no document')
    expect(checkPayload('void', voidOf({ target: { docType: 'customer', docNo: 'X' } }))).toBe('The void has no document')
    expect(checkPayload('void', voidOf({ target: { docType: 'void', docNo: 'X' } }))).toBe('The void has no document')
    expect(checkPayload('void', voidOf({ target: { docType: 'invoice', docNo: ' ' } }))).toBe('The void has no document')
    expect(checkPayload('void', voidOf({ voidReason: ' ' }))).toBe('The void has no reason')
    expect(checkPayload('void', voidOf({ voidReason: 5 }))).toBe('The void has no reason')
    expect(checkPayload('void', voidOf({ voidReason: 'x'.repeat(300) }))).toBeNull()
    expect(checkPayload('void', voidOf({ voidReason: 'x'.repeat(301) }))).toBe('The void reason is over 300 characters')
  })
})

const record = (over: M = {}) => ({
  accNo: '300-A001', companyName: 'Alpha Sdn Bhd', registerNo: '202001000001', address: '1 Jalan Satu', postCode: '50000',
  phone1: '03-1234567', emailAddress: 'ap@alpha.test', attention: 'Ms Lim', currencyCode: 'MYR', creditTerm: '30 Days', isActive: true, ...over,
})
const party = (over: M = {}, mode: unknown = 'create') => ({ mode, record: record(over) })

describe('checkPayload (customer and supplier)', () => {
  it('accepts a full record and one with only what is required', () => {
    expect(checkPayload('customer', party())).toBeNull()
    expect(checkPayload('supplier', { ...party({}, 'edit'), original: record() })).toBeNull()
    expect(checkPayload('customer', party({ registerNo: '', address: null, postCode: undefined, phone1: '', emailAddress: '', attention: '' }))).toBeNull()
  })

  it('refuses what AutoCount would refuse', () => {
    expect(checkPayload('customer', party({}, 'new'))).toBe('The record does not say whether it is new')
    expect(checkPayload('customer', { mode: 'create' })).toBe('The record has no code')
    expect(checkPayload('customer', party({ accNo: ' ' }))).toBe('The record has no code')
    expect(checkPayload('customer', party({ accNo: 'x'.repeat(13) }))).toBe('The code is over 12 characters')
    expect(checkPayload('customer', party({ accNo: ' 300-A001234 ' }))).toBeNull()
    expect(checkPayload('supplier', party({ companyName: '' }))).toBe('The record has no name')
    expect(checkPayload('supplier', party({ companyName: 'x'.repeat(101) }))).toBe('The name is over 100 characters')
    expect(checkPayload('supplier', party({ creditTerm: ' ' }))).toBe('The record has no credit term')
    expect(checkPayload('supplier', party({ currencyCode: 'USD' }))).toBe('The record must be in MYR')
    expect(checkPayload('supplier', party({ isActive: 'yes' }))).toBe('The record does not say whether it is active')
  })

  it('needs what an edit started from, and checks the currency of a new record only', () => {
    expect(checkPayload('customer', party({}, 'edit'))).toBe('The change does not say what it started from')
    expect(checkPayload('customer', { ...party({}, 'edit'), original: [] })).toBe('The change does not say what it started from')
    expect(checkPayload('customer', { ...party({}, 'edit'), original: null })).toBe('The change does not say what it started from')
    expect(checkPayload('customer', { ...party({ currencyCode: 'USD' }, 'edit'), original: record({ currencyCode: 'USD' }) })).toBeNull()
    expect(checkPayload('customer', { ...party({ currencyCode: undefined }, 'edit'), original: record() })).toBeNull()
    expect(checkPayload('customer', { ...party(), original: 'ignored' })).toBeNull()
  })

  it('refuses optional text over its limit or not text', () => {
    expect(checkPayload('customer', party({ registerNo: 'x'.repeat(26) }))).toBe('The registration number is over 25 characters')
    expect(checkPayload('customer', party({ address: 'x'.repeat(201) }))).toBe('The address is over 200 characters')
    expect(checkPayload('customer', party({ postCode: 'x'.repeat(11) }))).toBe('The postcode is over 10 characters')
    expect(checkPayload('customer', party({ phone1: 'x'.repeat(26) }))).toBe('The phone is over 25 characters')
    expect(checkPayload('customer', party({ emailAddress: 'x'.repeat(256) }))).toBe('The email is over 255 characters')
    expect(checkPayload('customer', party({ attention: 'x'.repeat(41) }))).toBe('The attention is over 40 characters')
    expect(checkPayload('customer', party({ phone1: 123 }))).toBe('The phone is not text')
  })
})

describe('partyBody', () => {
  it('sends the eleven record fields only, trimmed, the code in capitals and blank optional text as null', () => {
    expect(partyBody({ ...record({ accNo: ' 300-a001 ', companyName: ' Alpha ', address: ' ', phone1: undefined }), taxRegisterNo: 'x', balance: 9 })).toEqual({
      accNo: '300-A001', companyName: 'Alpha', registerNo: '202001000001', address: null, postCode: '50000', phone1: null,
      emailAddress: 'ap@alpha.test', attention: 'Ms Lim', currencyCode: 'MYR', creditTerm: '30 Days', isActive: true,
    })
  })
})

describe('settledBy', () => {
  it('reads AutoCount\'s knock-off details', () => {
    expect(settledBy([{ knockOffDocNo: 'OR-1', knockOffDate: '2026-12-11T00:00:00', knockOffAmount: 40 }, { KnockOffDocNo: 'CN-1', KnockOffDate: '2026-12-12', KnockOffAmount: '10.50' }]))
      .toEqual([{ docNo: 'OR-1', date: '2026-12-11', amount: 40 }, { docNo: 'CN-1', date: '2026-12-12', amount: 10.5 }])
    expect(settledBy(null)).toEqual([])
  })
})

describe('readPages', () => {
  const full = Array.from({ length: 100 }, (_, i) => i)
  it('stops on an empty page', async () => {
    const pages = [full, [1, 2], []]
    const seen: number[] = []
    const out = await readPages(async (p) => { seen.push(p); return pages[p - 1] }, 20)
    expect(seen).toEqual([1, 2, 3])
    expect(out).toEqual({ rows: [...full, 1, 2], truncated: false })
  })
  it('stops after the last page and says when that page was full', async () => {
    let calls = 0
    const out = await readPages(async () => { calls++; return full }, 20)
    expect(calls).toBe(20)
    expect(out.truncated).toBe(true)
    expect(out.rows).toHaveLength(2000)
    expect((await readPages(async () => [1], 3)).truncated).toBe(false)
  })
})

describe('agingRows', () => {
  it('keeps live documents with something outstanding, from either side', () => {
    const rows = [
      { master: { docNo: 'I-1', docDate: '2026-11-01T00:00:00', dueDate: '2026-12-01T00:00:00', debtorCode: '300-A001', debtorName: 'Alpha', netTotal: 100, outstandingAmount: 40, cancelled: false } },
      { master: { docNo: 'I-2', docDate: '2026-11-02', debtorCode: '300-A001', debtorName: 'Alpha', netTotal: 50, outstandingAmount: 0 } },
      { master: { docNo: 'I-3', docDate: '2026-11-03', debtorCode: '300-A001', debtorName: 'Alpha', netTotal: 50, outstandingAmount: 50, cancelled: true } },
      { Master: { DocNo: 'I-4', DocDate: '2026-11-04', DebtorCode: '300-B001', DebtorName: 'Beta', NetTotal: 20, OutstandingAmount: 20 } },
    ]
    expect(agingRows('customer', rows)).toEqual([
      { partyCode: '300-A001', partyName: 'Alpha', docNo: 'I-1', docDate: '2026-11-01', dueDate: '2026-12-01', total: 100, outstanding: 40 },
      { partyCode: '300-B001', partyName: 'Beta', docNo: 'I-4', docDate: '2026-11-04', dueDate: '', total: 20, outstanding: 20 },
    ])
    expect(agingRows('supplier', [{ master: { docNo: 'PI-1', docDate: '2026-11-01', creditorCode: '400-A', creditorName: 'Sup', netTotal: 9, outstandingAmount: 9 } }]))
      .toEqual([{ partyCode: '400-A', partyName: 'Sup', docNo: 'PI-1', docDate: '2026-11-01', dueDate: '', total: 9, outstanding: 9 }])
  })
})

describe('statusBody', () => {
  it('knows the status codes', () => {
    expect(STATUS_CODES).toEqual({ quotation: { pending: 0, success: 1, lost: 2 }, purchase_order: { pending: 0, closed: 1 } })
  })
  it('builds the status update and sends a lost reason only when lost', () => {
    expect(statusBody('quotation', 'success', 'ignored')).toEqual({ body: { documentStatus: 1 } })
    expect(statusBody('quotation', 'lost', ' Too dear ')).toEqual({ body: { documentStatus: 2, lostReason: 'Too dear' } })
    expect(statusBody('purchase_order', 'closed')).toEqual({ body: { documentStatus: 1 } })
    expect(statusBody('purchase_order', 'pending')).toEqual({ body: { documentStatus: 0 } })
  })
  it('refuses an unknown type or status, and a lost quotation without a reason', () => {
    expect(statusBody('invoice', 'success')).toEqual({ error: 'docType must be quotation or purchase_order' })
    expect(statusBody('purchase_order', 'lost')).toEqual({ error: 'status must be one of: pending, closed' })
    expect(statusBody('quotation', 'toString')).toEqual({ error: 'status must be one of: pending, success, lost' })
    expect(statusBody('quotation', 'lost', ' ')).toEqual({ error: 'A lost quotation needs a reason' })
    expect(statusBody('quotation', 'lost', 'x'.repeat(101))).toEqual({ error: 'The lost reason is over 100 characters' })
  })
})

describe('aging without an outstanding amount (purchase invoices)', () => {
  const rows = [
    { master: { docNo: 'PI-1', docDate: '2026-11-01', creditorCode: '400-A', creditorName: 'A', netTotal: 9, outstandingAmount: null, status: 'Due Today' } },
    { master: { docNo: 'PI-2', docDate: '2026-11-01', creditorCode: '400-B', creditorName: 'B', netTotal: 5, outstandingAmount: null, status: 'Full Payment' } },
    { master: { docNo: 'PI-3', docDate: '2026-11-01', creditorCode: '400-C', creditorName: 'C', netTotal: 5, outstandingAmount: null, status: 'Overdue', cancelled: true } },
    { master: { docNo: 'PI-4', docDate: '2026-11-01', creditorCode: '400-A', creditorName: 'A', netTotal: 7, outstandingAmount: null, status: 'Partial Payment' } },
  ]
  it('names the parties whose open items must be read', () => {
    expect(agingUnknownParties('supplier', rows)).toEqual(['400-A'])
  })
  it('fills the amount from the open items and leaves out what it cannot fill', () => {
    const got = agingRows('supplier', rows, new Map([['PI-1', 4]]))
    expect(got.map(r => [r.docNo, r.outstanding])).toEqual([['PI-1', 4]])
  })
})

describe('isCashDocOf', () => {
  it('holds a receipt or payment voucher to its own AutoCount type', () => {
    expect(isCashDocOf('receipt', { master: { docNo: 'OR-1', docType: 'OR' } })).toBe(true)
    expect(isCashDocOf('receipt', { master: { docNo: 'PV-1', docType: 'PV' } })).toBe(false)
    expect(isCashDocOf('payment', { master: { docNo: 'PV-1', docType: 'PV' } })).toBe(true)
    expect(isCashDocOf('payment', { master: { docNo: 'OR-1', docType: 'OR' } })).toBe(false)
    expect(isCashDocOf('payment', { master: { docNo: 'X' } })).toBe(false)
    expect(isCashDocOf('payment', null)).toBe(false)
  })
  it('lets every other type through', () => {
    expect(isCashDocOf('invoice', { master: { docNo: 'I-1' } })).toBe(true)
    expect(isCashDocOf('journal', null)).toBe(true)
  })
})

describe('statusLogLine', () => {
  it('says what was marked and by whom, and nothing else', () => {
    expect(statusLogLine('quotation', 'QT-1', 'lost', 'u-1')).toBe('autocount set_status quotation QT-1 lost by u-1')
  })
})

describe('readOpenItems', () => {
  const ok = (body: unknown) => ({ kind: 'ok' as const, status: 200, body, location: null })
  it('reads each supplier in turn with a pause between, keeping what is still owed', async () => {
    const sleep = vi.fn(async () => {})
    const read = vi.fn(async (accNo: string) => ok(accNo === '400-A'
      ? [{ docNo: 'PI-1', amount: -100, knockOffAmount: 60 }, { DocNo: 'PI-2', Amount: -5, KnockOffAmount: 0 }, { docNo: '', amount: -1 }]
      : [{ docNo: 'PI-9', amount: -10.1, knockOffAmount: 0 }]))
    const got = await readOpenItems(['400-A', '400-B'], read, sleep)
    expect(read.mock.calls.map(c => c[0])).toEqual(['400-A', '400-B'])
    expect(sleep.mock.calls).toEqual([[150]])
    expect(got.truncated).toBe(false)
    expect([...got.open]).toEqual([['PI-1', 40], ['PI-2', 5], ['PI-9', 10.1]])
  })
  it('stops at a refusal or a failure, keeping what was read', async () => {
    for (const bad of [
      async () => ({ kind: 'rate_limited' as const, retryAt: null }),
      async () => ({ kind: 'unknown' as const, message: 'HTTP 502' }),
      async () => { throw new Error('network') },
    ]) {
      const read = vi.fn(async (accNo: string) => (accNo === '400-B' ? bad() : ok([{ docNo: 'PI-1', amount: -9, knockOffAmount: 0 }])))
      const got = await readOpenItems(['400-A', '400-B', '400-C'], read, async () => {})
      expect(read).toHaveBeenCalledTimes(2)
      expect(got.truncated).toBe(true)
      expect([...got.open]).toEqual([['PI-1', 9]])
    }
  })
})

// ── Plan 5: change a posted document, tax details ───────────────────────────
import {
  AMENDABLE, PUT_DROP_KEYS, TAX_KEYS, VOLATILE_KEYS, amendBody, amendTarget, canonical, fillOwned, fingerprint, linksToTaxEntity, pacer,
  taxCreateBody, taxDifferences, taxEntityLink, taxEntityMatching,
} from './documents.ts'

const tradeRecord = (over: Record<string, unknown> = {}, lines?: unknown[]) => ({
  master: {
    docDate: '2026-12-09', debtorCode: '300-T001', debtorName: 'Test Customer', creditTerm: '30 Days', currencyRate: 1,
    description: 'Coffee beans', note: '', inclusiveTax: false, salesLocation: 'HQ', submitEInvoice: false, ...over,
  },
  details: lines ?? [{ accNo: '500-0000', description: 'Beans 1kg', qty: 2, unitPrice: 45.5, taxCode: '', deptNo: '' }],
})
/** The same invoice as AutoCount's GET returns it: more fields, dates with a time, nulls for blanks. */
const liveInvoice = (over: Record<string, unknown> = {}, lines?: unknown[]) => ({
  master: {
    docNo: 'I-000004', docDate: '2026-12-09T00:00:00', debtorCode: '300-T001', debtorName: 'Test Customer ', creditTerm: '30 Days',
    description: 'Coffee beans', note: null, ref: 'CO-abc', salesLocation: 'HQ', inclusiveTax: false, cancelled: false, netTotal: 91,
    currencyCode: 'MYR', ...over,
  },
  details: lines ?? [{ accNo: '500-0000', description: 'Beans 1kg', qty: 2.0, unitPrice: '45.50', taxCode: null, deptNo: null, discount: '', subTotal: 91 }],
})

describe('canonical', () => {
  it('maps an invoice to the fields our form owns, on AutoCount names, the same for the live document and our body', () => {
    const live = canonical('invoice', liveInvoice())
    expect(live).toEqual({
      master: {
        docDate: '2026-12-09', debtorCode: '300-T001', debtorName: 'Test Customer', creditTerm: '30 Days', salesLocation: 'HQ',
        description: 'Coffee beans', note: '', inclusiveTax: false,
      },
      details: [{ accNo: '500-0000', description: 'Beans 1kg', qty: '2.0000', unitPrice: '45.5000', taxCode: '', deptNo: '' }],
    })
    expect(canonical('invoice', withPushRef('invoice', tradeRecord(), 'CO-x'))).toEqual(live)
  })

  it('reads PascalCase too, and treats null, missing and blank alike', () => {
    const m = liveInvoice().master
    const pascal = { Master: Object.fromEntries(Object.entries(m).map(([k, v]) => [k[0].toUpperCase() + k.slice(1), v])), Details: liveInvoice().details }
    expect(canonical('invoice', pascal)).toEqual(canonical('invoice', liveInvoice()))
    expect(canonical('invoice', liveInvoice({ note: '  ' }))).toEqual(canonical('invoice', liveInvoice({ note: undefined })))
  })

  it('sees a change to any owned field, line order, and an extra line', () => {
    const base = JSON.stringify(canonical('invoice', liveInvoice()))
    for (const over of [{ docDate: '2026-12-10' }, { description: 'Other' }, { note: 'n' }, { creditTerm: 'C.O.D.' }, { salesLocation: 'KL' }, { inclusiveTax: true }]) {
      expect(JSON.stringify(canonical('invoice', liveInvoice(over)))).not.toBe(base)
    }
    const l = liveInvoice().details[0]
    for (const line of [{ qty: 3 }, { unitPrice: 45.51 }, { description: 'x' }, { accNo: '500-0001' }, { taxCode: 'SV-8' }, { deptNo: 'D1' }]) {
      expect(JSON.stringify(canonical('invoice', liveInvoice({}, [{ ...l, ...line }])))).not.toBe(base)
    }
    const two = [l, { ...l, description: 'Cups' }]
    expect(canonical('invoice', liveInvoice({}, two))).not.toEqual(canonical('invoice', liveInvoice({}, [two[1], two[0]])))
  })

  it('ignores what our forms do not own: numbers, totals, our reference, line sub-totals', () => {
    expect(canonical('invoice', liveInvoice({ docNo: 'I-9', ref: 'other', netTotal: 1, cancelled: true })))
      .toEqual(canonical('invoice', liveInvoice()))
  })

  it('keeps each trade type\'s own fields: party, location, extras, and no line account where the form has none', () => {
    const pi = canonical('purchase_invoice', { master: { creditorCode: '400-t001', creditorName: 'S', purchaseLocation: 'HQ', supplierInvoiceNo: ' B-1 ' }, details: [{ accNo: '610', qty: 1, unitPrice: 1 }] })
    expect(Object.keys((pi as { master: object }).master)).toEqual([
      'docDate', 'creditorCode', 'creditorName', 'creditTerm', 'purchaseLocation', 'description', 'note', 'inclusiveTax', 'supplierInvoiceNo',
    ])
    expect((pi as { master: Record<string, unknown> }).master.creditorCode).toBe('400-T001')
    expect((pi as { master: Record<string, unknown> }).master.supplierInvoiceNo).toBe('B-1')
    expect(Object.keys(canonical('credit_note', {}).master)).toContain('ourInvoiceNo')
    expect(Object.keys(canonical('purchase_return', {}).master)).toEqual(expect.arrayContaining(['reason', 'supplierInvoiceNo', 'supplierCNNo']))
    const q = canonical('quotation', { master: {}, details: [{ accNo: '500', description: 'a', qty: 1, unitPrice: 1 }] })
    expect(Object.keys(q.details[0])).toEqual(['description', 'qty', 'unitPrice', 'taxCode', 'deptNo'])
    expect(Object.keys(canonical('purchase_order', { details: [{}] }).details[0])).not.toContain('accNo')
  })

  it('maps a journal: type, text, lines with debit and credit to the cent', () => {
    const record = journal([{ accNo: '100-0000', dr: 10.1 }, { accNo: '200-0000', cr: 10.1, description: ' x ' }], { note: 'n' })
    const mine = canonical('journal', withPushRef('journal', record, 'CO-j'))
    expect(mine).toEqual({
      master: { docDate: '2026-12-09', journalType: 'GENERAL', description: 'Accrual', note: 'n' },
      details: [
        { accNo: '100-0000', description: '', dr: '10.10', cr: '0.00', taxCode: '', deptNo: '' },
        { accNo: '200-0000', description: 'x', dr: '0.00', cr: '10.10', taxCode: '', deptNo: '' },
      ],
    })
    const live = {
      master: { docNo: 'JV-1', docDate: '2026-12-09T00:00:00', journalType: 'GENERAL', description: 'Accrual', note: 'n', docNo2: 'CO-j' },
      details: [{ accNo: '100-0000', description: null, dr: 10.1, cr: 0, ref: 'r' }, { accNo: '200-0000', description: 'x', dr: null, cr: '10.10' }],
    }
    expect(canonical('journal', live)).toEqual(mine)
  })

  it('maps a receipt and a payment: master, lines and payment methods', () => {
    const record = {
      partyCode: '300-T001',
      master: { docDate: '2026-12-09', currencyCode: 'MYR', currencyRate: 1, journalType: 'BANK', dealWith: 'Test Customer', description: 'Paid', note: '' },
      details: [{ accNo: '300-T001', toAccountRate: 1, description: 'I-1', amount: 50, taxCode: '', deptNo: '', inclusiveTax: false }],
      paymentDetails: [{ paymentMethod: 'MAYBANK', chequeNo: '', paymentAmt: 50, toBankRate: 1, bankCharge: 0 }],
    }
    const mine = canonical('receipt', withPushRef('receipt', record, 'CO-r'))
    expect(mine).toEqual({
      master: { docDate: '2026-12-09', dealWith: 'Test Customer', description: 'Paid', note: '' },
      details: [{ accNo: '300-T001', description: 'I-1', amount: '50.00', taxCode: '', deptNo: '' }],
      paymentDetails: [{ paymentMethod: 'MAYBANK', chequeNo: '', paymentAmt: '50.00', bankCharge: '0.00' }],
    })
    const live = {
      master: { docType: 'OR', docNo: 'OR-1', docDate: '2026-12-09T00:00:00', dealWith: 'Test Customer', description: 'Paid', note: null, docNo2: 'CO-r' },
      details: [{ accNo: '300-T001', description: 'I-1', amount: 50, taxCode: null, deptNo: null }],
      paymentDetails: [{ paymentMethod: 'MAYBANK', paymentAmt: 50, chequeNo: null, bankCharge: 0, paymentBy: 'x' }],
    }
    expect(canonical('receipt', live)).toEqual(mine)
    expect(canonical('payment', live)).toEqual(mine)
    expect(canonical('receipt', { ...live, paymentDetails: [{ ...live.paymentDetails[0], bankCharge: 1 }] })).not.toEqual(mine)
  })
})

describe('fingerprint', () => {
  it('is a hex SHA-256 of the whole live document: any field, owned or not, changes it', async () => {
    const a = await fingerprint('invoice', liveInvoice())
    expect(a).toMatch(/^[0-9a-f]{64}$/)
    expect(await fingerprint('invoice', liveInvoice())).toBe(a)
    for (const over of [{ description: 'Changed' }, { netTotal: 5 }, { docNo: 'other' }, { agent: 'X' }, { documentStatus: 1 }]) {
      expect(await fingerprint('invoice', liveInvoice(over))).not.toBe(a)
    }
    expect(await fingerprint('invoice', liveInvoice({}, [{ ...liveInvoice().details[0], subTotal: 90 }]))).not.toBe(a)
    expect(await fingerprint('receipt', { master: { docNo: 'OR-1' }, details: [], paymentDetails: [{ paymentBy: 'a' }] }))
      .not.toBe(await fingerprint('receipt', { master: { docNo: 'OR-1' }, details: [], paymentDetails: [{ paymentBy: 'b' }] }))
  })

  it('ignores key order and the keys AutoCount changes by itself, whatever their case', async () => {
    const a = await fingerprint('invoice', liveInvoice())
    const m = liveInvoice().master
    const reordered = { master: Object.fromEntries(Object.entries(m).reverse()), details: liveInvoice().details }
    expect(await fingerprint('invoice', reordered)).toBe(a)
    expect(VOLATILE_KEYS).toEqual(expect.arrayContaining(['lastModified', 'lastModifiedUserID', 'lastUpdate', 'outstandingAmount', 'outstanding']))
    const noisy = liveInvoice({ LastModified: '2026-12-14T01:00:00', lastmodifieduserid: 'u', LastUpdate: 9, OutstandingAmount: 3, outstanding: 1, status: 'Partial Payment' })
    expect(await fingerprint('invoice', noisy)).toBe(a)
    expect(await fingerprint('invoice', liveInvoice({}, [{ ...liveInvoice().details[0], lastModified: 'x' }]))).toBe(a)
  })
})

describe('amendBody', () => {
  const live = {
    master: { docNo: 'I-1', ref: 'CO-1', description: 'Old', agent: 'A1', submitEInvoice: true, NetTotal: 91 },
    details: [{ accNo: '500', description: 'a', qty: 1, subTotal: 1, classificationCode: '022' }, { accNo: '501', description: 'b', qty: 1 }],
    paymentDetails: [{ paymentMethod: 'CASH', paymentAmt: 2, paymentBy: 'x' }],
    extra: 'not sent',
  }
  it('lays our fields over the live document, master and lines alike, keeping what we do not own', () => {
    const ours = {
      master: { docNo: 'I-1', ref: 'CO-1', description: 'New' }, details: [{ description: 'A', qty: 2 }, { description: 'B', qty: 3 }],
      paymentDetails: [{ paymentMethod: 'BANK', paymentAmt: 5 }], autoFillOption: { taxCode: false }, saveApprove: null,
    }
    expect(amendBody(live, ours)).toEqual({
      master: { docNo: 'I-1', ref: 'CO-1', description: 'New', agent: 'A1', submitEInvoice: true, NetTotal: 91 },
      details: [
        { accNo: '500', description: 'A', qty: 2, subTotal: 1, classificationCode: '022' },
        { accNo: '501', description: 'B', qty: 3 },
      ],
      paymentDetails: [{ paymentMethod: 'BANK', paymentAmt: 5, paymentBy: 'x' }],
      autoFillOption: { taxCode: false }, saveApprove: null,
    })
  })
  it('sends our lines alone when their number differs from the live document\'s', () => {
    const got = amendBody(live, { master: {}, details: [{ description: 'only' }], paymentDetails: [{ paymentMethod: 'A' }, { paymentMethod: 'B' }] })
    expect(got.details).toEqual([{ description: 'only' }])
    expect(got.paymentDetails).toEqual([{ paymentMethod: 'A' }, { paymentMethod: 'B' }])
  })
  it('replaces a live key in another letter case, and leaves paymentDetails out when we send none', () => {
    const got = amendBody({ Master: { Description: 'Old', Note: 'n' }, Details: [] }, { master: { description: 'New' }, details: [] })
    expect(got).toEqual({ master: { description: 'New', Note: 'n' }, details: [] })
  })
  it('drops the keys AutoCount refuses on a change (none yet)', () => {
    expect(PUT_DROP_KEYS).toEqual([])
  })
})

describe('fillOwned', () => {
  it('writes every field our form owns, blank when the record leaves it out, so the live value never stays by accident', () => {
    const j = fillOwned('journal', { master: { docDate: '2026-12-09' }, details: [{ accNo: '100', dr: 5 }] })
    expect(j).toEqual({
      master: { docDate: '2026-12-09', journalType: null, description: null, note: null },
      details: [{ accNo: '100', dr: 5, description: null, cr: 0, taxCode: null, deptNo: null }],
    })
    const r = fillOwned('receipt', { master: {}, details: [], paymentDetails: [{ paymentMethod: 'CASH' }] }) as { paymentDetails: unknown[] }
    expect(r.paymentDetails).toEqual([{ paymentMethod: 'CASH', chequeNo: null, paymentAmt: 0, bankCharge: 0 }])
    expect((fillOwned('invoice', { master: {}, details: [] }) as { master: Record<string, unknown> }).master.inclusiveTax).toBe(false)
  })
  it('keeps the same canonical form', () => {
    const body = withPushRef('invoice', tradeRecord(), 'CO-x')
    expect(canonical('invoice', fillOwned('invoice', body))).toEqual(canonical('invoice', body))
  })
})

describe('readPages pacing', () => {
  it('runs the pause before every page after the first', async () => {
    const pause = vi.fn(async () => {})
    const pages = [[1], [2], []]
    await readPages(async (p) => pages[p - 1], 5, 100, pause)
    expect(pause).toHaveBeenCalledTimes(2)
  })
  it('a pacer lets its first call through and pauses every later one', async () => {
    const sleep = vi.fn(async () => {})
    const pace = pacer(sleep)
    await pace(); await pace(); await pace()
    expect(sleep.mock.calls).toEqual([[150], [150]])
  })
})

const amend = (over: Record<string, unknown> = {}, record: unknown = tradeRecord()) => ({
  target: { docType: 'invoice', docNo: ' I-000004 ' }, basis: 'abc', docDate: '2026-12-09', record, before: tradeRecord({ description: 'Old' }), ...over,
})

describe('checkPayload (amend)', () => {
  it('accepts a change of each of the nine types', () => {
    expect(AMENDABLE).toEqual(['journal', 'receipt', 'payment', 'purchase_invoice', 'quotation', 'invoice', 'credit_note', 'purchase_order', 'purchase_return'])
    expect(checkPayload('amend', amend())).toBeNull()
    expect(amendTarget(amend())).toEqual({ docType: 'invoice', docNo: 'I-000004' })
  })

  it('refuses a change with no target, a knock-off target, no basis or no record', () => {
    expect(checkPayload('amend', amend({ target: { docType: 'knock_off', docNo: 'KO-1' } }))).toBe('The change has no document')
    expect(checkPayload('amend', amend({ target: { docType: 'invoice', docNo: ' ' } }))).toBe('The change has no document')
    expect(checkPayload('amend', amend({ target: undefined }))).toBe('The change has no document')
    expect(checkPayload('amend', amend({ basis: ' ' }))).toBe('The change does not say what it started from')
    expect(checkPayload('amend', amend({ basis: 5 }))).toBe('The change does not say what it started from')
    expect(checkPayload('amend', amend({ record: [] }))).toBe('The change has no record')
    expect(amendTarget(amend({ target: { docType: 'void', docNo: 'X' } }))).toBeNull()
  })

  it('checks the record with its own type\'s checks', () => {
    expect(checkPayload('amend', amend({}, tradeRecord({ debtorName: '' })))).toBe('The invoice has no customer name')
    const j = amend({ target: { docType: 'journal', docNo: 'JV-1' } }, journal([{ accNo: 'a', dr: 1 }]))
    expect(checkPayload('amend', j)).toBe('A journal needs at least two lines')
  })

  it('refuses a receipt or payment change that settles documents', () => {
    const record = {
      partyCode: '300-T001',
      master: { docDate: '2026-12-09', currencyCode: 'MYR', currencyRate: 1, journalType: 'BANK', dealWith: 'A' },
      details: [{ accNo: '300-T001', amount: 5 }], paymentDetails: [{ paymentMethod: 'CASH', paymentAmt: 5 }],
    }
    const target = { docType: 'receipt', docNo: 'OR-1' }
    expect(checkPayload('amend', amend({ target }, record))).toBeNull()
    expect(checkPayload('amend', amend({ target }, { ...record, settle: [] }))).toBeNull()
    expect(checkPayload('amend', amend({ target }, { ...record, settle: [{ docNo: 'I-1', docType: 'IV', amount: 5 }] })))
      .toBe('A change cannot settle documents; use Open Items')
  })
})

const tax = (over: Record<string, unknown> = {}) => ({
  name: 'Alpha Sdn Bhd', tin: 'C1234567890', businessRegistrationNumber: '201901000001', sstRegistrationNumber: '', identityType: 'BRN',
  identityNo: '201901000001', address: '1 Jalan Satu', postCode: '50000', city: 'Kuala Lumpur', stateCode: '14', countryCode: 'MYS',
  phone: '03-1234', emailAddress: 'a@alpha.test', ...over,
})
const partyPayload = (extra: Record<string, unknown> = {}) => ({
  mode: 'create', record: { accNo: '300-A001', companyName: 'Alpha', currencyCode: 'MYR', creditTerm: '30 Days', isActive: true }, ...extra,
})

describe('checkPayload (party tax details)', () => {
  it('accepts a party with or without tax details', () => {
    expect(TAX_KEYS).toEqual(['name', 'tin', 'businessRegistrationNumber', 'sstRegistrationNumber', 'identityType', 'identityNo',
      'address', 'postCode', 'city', 'stateCode', 'countryCode', 'phone', 'emailAddress'])
    expect(checkPayload('customer', partyPayload())).toBeNull()
    expect(checkPayload('customer', partyPayload({ tax: tax() }))).toBeNull()
  })

  it('needs the six fields AutoCount\'s own form needs', () => {
    const need: Array<[string, string]> = [['name', 'name'], ['tin', 'TIN'], ['address', 'address'], ['postCode', 'post code'], ['city', 'city'], ['phone', 'phone'], ['emailAddress', 'email']]
    for (const [k, label] of need) {
      expect(checkPayload('supplier', partyPayload({ tax: tax({ [k]: ' ' }) }))).toBe(`The tax details have no ${label}`)
    }
    expect(checkPayload('customer', partyPayload({ tax: 'x' }))).toBe('The tax details are not a record')
    expect(checkPayload('customer', partyPayload({ tax: tax(), taxOriginal: 'x' }))).toBe('The tax details do not say what they started from')
  })

  it('keeps every field within AutoCount\'s length', () => {
    const max: Array<[string, number, string]> = [
      ['name', 100, 'name'], ['tin', 20, 'TIN'], ['businessRegistrationNumber', 20, 'business registration number'],
      ['sstRegistrationNumber', 17, 'SST number'], ['identityType', 8, 'identity type'], ['identityNo', 30, 'identity number'],
      ['address', 200, 'address'], ['postCode', 10, 'post code'], ['city', 50, 'city'],
      ['countryCode', 3, 'country'], ['phone', 25, 'phone'], ['emailAddress', 255, 'email'],
    ]
    for (const [k, n, label] of max) {
      expect(checkPayload('customer', partyPayload({ tax: tax({ [k]: 'x'.repeat(n) }) }))).toBeNull()
      expect(checkPayload('customer', partyPayload({ tax: tax({ [k]: 'x'.repeat(n + 1) }) }))).toBe(`The tax ${label} is over ${n} characters`)
    }
    expect(checkPayload('customer', partyPayload({ tax: tax({ tin: 5 }) }))).toBe('The tax TIN is not text')
  })
})

describe('checkPayload (tax details of a linked entity)', () => {
  it('refuses a TIN change on tax details already linked; case and spaces are no change', () => {
    expect(checkPayload('customer', partyPayload({ mode: 'edit', original: {}, tax: tax({ tin: 'C999' }), taxOriginal: tax() })))
      .toBe('The TIN of existing tax details cannot be changed here. Change it in AutoCount.')
    expect(checkPayload('customer', partyPayload({ mode: 'edit', original: {}, tax: tax({ tin: ' c1234567890 ' }), taxOriginal: tax() }))).toBeNull()
  })
  it('takes the original tax details without new ones as "leave the link alone"', () => {
    expect(checkPayload('customer', partyPayload({ mode: 'edit', original: {}, taxOriginal: tax() }))).toBeNull()
  })
})

describe('taxDifferences', () => {
  const entity = { TaxEntityId: 7, Name: 'ALPHA SDN BHD ', TIN: 'C1234567890', BusinessRegistrationNumber: '201901000001', SSTRegistrationNumber: null,
    IdentityType: 'brn', IdentityNo: '201901000001', Address: '1 Jalan Satu', PostCode: '50000', City: 'Kuala Lumpur', StateCode: '14',
    CountryCode: 'MYS', Phone: '03-1234', EmailAddress: 'A@alpha.test', Classification: 'B' }
  it('finds none when only case, spaces and blank-against-null differ', () => {
    expect(taxDifferences(entity, tax())).toEqual([])
    expect(taxDifferences({ ...entity, CountryCode: 'MYS' }, tax({ countryCode: '' }))).toEqual([])
  })
  it('names each field that differs', () => {
    expect(taxDifferences({ ...entity, City: 'Ipoh', Phone: null }, tax())).toEqual(['city', 'phone'])
  })
})

describe('checkPayload (tax state)', () => {
  it('takes a two-digit state code, or none', () => {
    expect(checkPayload('customer', partyPayload({ tax: tax({ stateCode: '10' }) }))).toBeNull()
    expect(checkPayload('customer', partyPayload({ tax: tax({ stateCode: '' }) }))).toBeNull()
    for (const bad of ['Selangor', '1', '100', '1a'])
      expect(checkPayload('customer', partyPayload({ tax: tax({ stateCode: bad }) }))).toBe('The tax state is not a state code')
  })
})

describe('tax entity helpers', () => {
  const rows = [
    { TaxEntityId: 7, Name: 'Alpha Sdn Bhd', TIN: 'C1234567890' },
    { TaxEntityId: 8, Name: 'Beta Trading', TIN: '' },
    { TaxEntityId: 9, Name: 'Gamma', TIN: null },
  ]

  it('links a party as TIN:<tin>, and not at all without a TIN', () => {
    expect(taxEntityLink(rows[0])).toBe('TIN:C1234567890')
    expect(taxEntityLink(rows[1])).toBe('')
    expect(taxEntityLink({ tin: ' T-1 ', name: 'x' })).toBe('TIN:T-1')
  })

  it('finds the entity a link names, whatever the case, or by its id', () => {
    expect(rows.find(r => linksToTaxEntity(r, 'tin:c1234567890'))).toBe(rows[0])
    expect(rows.find(r => linksToTaxEntity(r, ' TIN:C1234567890 '))).toBe(rows[0])
    expect(rows.find(r => linksToTaxEntity(r, 'beta trading'))).toBeUndefined()
    expect(rows.find(r => linksToTaxEntity(r, '9'))).toBe(rows[2])
    expect(rows.find(r => linksToTaxEntity(r, 'nobody'))).toBeUndefined()
    expect(rows.find(r => linksToTaxEntity(r, ''))).toBeUndefined()
  })

  it('matches new tax details to an entity by TIN only', () => {
    expect(taxEntityMatching(rows, { tin: ' c1234567890 ', name: 'Other' })).toBe(rows[0])
    expect(taxEntityMatching(rows, { tin: 'C999', name: 'Alpha Sdn Bhd' })).toBeUndefined()
    expect(taxEntityMatching(rows, { tin: '', name: 'GAMMA ' })).toBeUndefined()
    expect(taxEntityMatching(rows, { tin: '', name: '' })).toBeUndefined()
  })

  it('builds a new entity with AutoCount\'s defaults', () => {
    expect(taxCreateBody(tax({ sstRegistrationNumber: ' ', countryCode: '' }))).toEqual({
      name: 'Alpha Sdn Bhd', tin: 'C1234567890', businessRegistrationNumber: '201901000001', sstRegistrationNumber: null, identityType: 'BRN',
      identityNo: '201901000001', address: '1 Jalan Satu', postCode: '50000', city: 'Kuala Lumpur', stateCode: '14', countryCode: 'MYS',
      phone: '03-1234', emailAddress: 'a@alpha.test',
      classification: 'B', msicCode: '00000', businessActivityDescription: 'NOT APPLICABLE',
    })
    expect(taxCreateBody(tax({ countryCode: 'sgp' })).countryCode).toBe('SGP')
  })
})
