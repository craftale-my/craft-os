import { describe, expect, it } from 'vitest'
import {
  cashProblems, cashTotals, emptyCash, emptyCashLine, emptyCashMethod, fromCashPayload, liveToCash, mergeSettle, prefillSettle, toCashPayload,
  type CashFormState, type MethodInfo,
} from './cashbook'

const METHODS: MethodInfo[] = [
  { code: 'BANK', journalType: 'BANK', acceptChequeNo: true },
  { code: 'CASH', journalType: 'CASH', acceptChequeNo: false },
]

const form = (over: Partial<CashFormState> = {}): CashFormState => ({
  docDate: '2026-12-09', partyCode: '300-T001', dealWith: 'Customer One', description: 'Payment received', note: '',
  lines: [{ ...emptyCashLine(), accNo: '300-T001', description: 'Payment received', amount: '130' }],
  methods: [{ paymentMethod: 'BANK', chequeNo: 'CHQ001', amount: '130.00' }],
  settle: [
    { docNo: 'I-000001', docType: 'IV', docDate: '2026-12-01', outstanding: 100, amount: '100' },
    { docNo: 'I-000002', docType: 'IV', docDate: '2026-12-02', outstanding: 60, amount: '30' },
  ],
  ...over,
})

describe('cashTotals', () => {
  it('adds the lines, the methods, what is settled and what sits on the party account', () => {
    expect(cashTotals(form())).toEqual({ lines: 13000, methods: 13000, settle: 13000, onParty: 13000 })
    expect(cashTotals(form({ partyCode: '', settle: [] }))).toEqual({ lines: 13000, methods: 13000, settle: 0, onParty: 0 })
    const two = form({ lines: [{ ...emptyCashLine(), accNo: '300-T001', amount: '100' }, { ...emptyCashLine(), accNo: '902-0000', amount: '30' }] })
    expect(cashTotals(two).onParty).toBe(10000)
  })
})

describe('cashProblems', () => {
  it('finds nothing wrong with a complete receipt or payment', () => {
    expect(cashProblems('receipt', form(), METHODS)).toEqual([])
    expect(cashProblems('payment', form({ settle: [] }), METHODS)).toEqual([])
  })

  it('lists every reason a receipt cannot be submitted', () => {
    const bad = form({
      docDate: '', dealWith: ' ', description: '',
      lines: [{ ...emptyCashLine(), accNo: '', amount: '10' }, { ...emptyCashLine(), accNo: 'a', amount: 'x' }, { ...emptyCashLine(), accNo: 'b', description: 'no amount' }],
      methods: [{ paymentMethod: '', chequeNo: '', amount: '5' }, { paymentMethod: 'BANK', chequeNo: 'x'.repeat(21), amount: '0' }],
      settle: [],
    })
    expect(cashProblems('receipt', bad, METHODS)).toEqual([
      'Pick a date',
      'Say who the receipt is from',
      'Add a description',
      'Line 1: pick an account',
      'Line 2: the amount is not a number',
      'Line 3: enter an amount',
      'Payment method 1: pick a method',
      'Payment method 2: the cheque number is over 20 characters',
      'Payment method 2: enter an amount',
    ])
    expect(cashProblems('payment', form({ dealWith: '', settle: [] }), METHODS)).toEqual(['Say who the payment is to'])
  })

  it('wants a line and a payment method', () => {
    expect(cashProblems('receipt', form({ lines: [emptyCashLine()], methods: [emptyCashMethod()], settle: [] }), METHODS))
      .toEqual(['Add at least one line', 'Add a payment method'])
  })

  it('wants the lines and the payment methods to agree', () => {
    expect(cashProblems('receipt', form({ methods: [{ paymentMethod: 'BANK', chequeNo: '', amount: '100' }, { paymentMethod: 'CASH', chequeNo: '', amount: '29.99' }] }), METHODS))
      .toEqual(['Lines (130.00) and payment methods (129.99) differ'])
    expect(cashProblems('receipt', form({ methods: [{ paymentMethod: 'BANK', chequeNo: '', amount: '100' }, { paymentMethod: 'CASH', chequeNo: '', amount: '30' }] }), METHODS)).toEqual([])
  })

  it('checks the settlements against what is open and what the party line holds', () => {
    const over = form({ settle: [{ docNo: 'I-000002', docType: 'IV', docDate: '', outstanding: 60, amount: '60.01' }] })
    expect(cashProblems('receipt', over, METHODS)).toEqual(['I-000002: 60.01 is more than the 60.00 still open'])
    const tooMuch = form({ lines: [{ ...emptyCashLine(), accNo: '300-T001', amount: '100' }, { ...emptyCashLine(), accNo: '902-0000', amount: '30' }] })
    expect(cashProblems('receipt', tooMuch, METHODS)).toEqual(['130.00 is settled but only 100.00 is on 300-T001'])
    expect(cashProblems('receipt', form({ partyCode: '' }), METHODS)).toEqual(['Pick the customer whose invoices this pays'])
    expect(cashProblems('payment', form({ partyCode: '' }), METHODS)).toEqual(['Pick the supplier whose bills this pays'])
    expect(cashProblems('receipt', form({ settle: [{ docNo: 'I-000001', docType: 'IV', docDate: '', outstanding: 100, amount: 'abc' }] }), METHODS))
      .toEqual(['I-000001: the amount is not a number'])
  })

  it('refuses names and descriptions longer than AutoCount allows', () => {
    expect(cashProblems('receipt', form({ dealWith: 'x'.repeat(101) }), METHODS)).toEqual(['The name is over 100 characters'])
    expect(cashProblems('receipt', form({ description: 'x'.repeat(81) }), METHODS)).toEqual(['Description is over 80 characters'])
    expect(cashProblems('receipt', form({ lines: [{ ...emptyCashLine(), accNo: '300-T001', description: 'x'.repeat(101), amount: '130' }] }), METHODS))
      .toEqual(['Line 1: description is over 100 characters'])
  })
})

describe('cashProblems payment method journal type', () => {
  it('refuses a first payment method AutoCount does not know or that has no journal type', () => {
    const msg = (c: string) => `Payment method 1: AutoCount has no journal type for "${c}". Sync master data in Accounts Settings.`
    expect(cashProblems('receipt', form(), [])).toEqual([msg('BANK')])
    expect(cashProblems('receipt', form(), [{ code: 'BANK', journalType: ' ', acceptChequeNo: true }])).toEqual([msg('BANK')])
    expect(cashProblems('receipt', form({ methods: [{ paymentMethod: 'ZZZ', chequeNo: '', amount: '130' }] }), METHODS)).toEqual([msg('ZZZ')])
  })
})

describe('toCashPayload / fromCashPayload', () => {
  it('builds the cash book input model, with the journal type of the first payment method', () => {
    expect(toCashPayload(form({ note: 'By cheque' }), METHODS)).toEqual({
      partyCode: '300-T001',
      master: { docDate: '2026-12-09', currencyCode: 'MYR', currencyRate: 1, journalType: 'BANK', dealWith: 'Customer One', description: 'Payment received', note: 'By cheque' },
      details: [{ accNo: '300-T001', toAccountRate: 1, description: 'Payment received', amount: 130, taxCode: '', deptNo: '', inclusiveTax: false }],
      paymentDetails: [{ paymentMethod: 'BANK', chequeNo: 'CHQ001', paymentAmt: 130, toBankRate: 1, bankCharge: 0 }],
      settle: [
        { docNo: 'I-000001', docType: 'IV', docDate: '2026-12-01', outstanding: 100, amount: 100 },
        { docNo: 'I-000002', docType: 'IV', docDate: '2026-12-02', outstanding: 60, amount: 30 },
      ],
      autoFillOption: { taxCode: false, tariffCode: false },
      saveApprove: null,
    })
  })

  it('leaves settle out when nothing is settled and takes CASH from a cash method', () => {
    const p = toCashPayload(form({ methods: [{ paymentMethod: 'CASH', chequeNo: '', amount: '130' }], settle: [{ docNo: 'PI-1', docType: 'PI', docDate: '', outstanding: 5, amount: '' }] }), METHODS)
    expect('settle' in p).toBe(false)
    expect((p.master as Record<string, unknown>).journalType).toBe('CASH')
  })

  it('uses only fields AutoCount\'s Cash Book input model has', () => {
    // Copied from https://accounting-api.autocountcloud.com/swagger/v1/swagger.json on 2026-12-09:
    // CashBookEntryMasterInputModel, CashBookEntryDetailInputModel, CashBookEntryPaymentDetailInputModel.
    const MASTER = ['docNo', 'docNo2', 'docNoFormatName', 'docType', 'docDate', 'taxDate', 'currencyCode', 'currencyRate',
      'toTaxCurrencyRate', 'journalType', 'dealWith', 'description', 'taxEntity', 'note']
    const DETAIL = ['accNo', 'toAccountRate', 'description', 'furtherDescription', 'amount', 'taxCode', 'taxAdjustment',
      'localTaxAdjustment', 'tariffCode', 'taxExportCountry', 'taxPermitNo', 'taxBRNo', 'taxBName', 'taxRefNo', 'taxRegisterNo',
      'taxEntity', 'taxBillDate', 'salesAgent', 'inclusiveTax', 'deptNo']
    const METHOD = ['paymentMethod', 'paymentBy', 'chequeNo', 'floatDay', 'bankCharge', 'toBankRate', 'paymentAmt',
      'bankChargeTaxCode', 'bankChargeTaxRate', 'bankChargeTax', 'bankChargeTaxRefNo']
    const p = toCashPayload(form(), METHODS) as { master: Record<string, unknown>; details: Record<string, unknown>[]; paymentDetails: Record<string, unknown>[] }
    expect(Object.keys(p.master).filter(k => !MASTER.includes(k))).toEqual([])
    for (const l of p.details) expect(Object.keys(l).filter(k => !DETAIL.includes(k))).toEqual([])
    for (const m of p.paymentDetails) expect(Object.keys(m).filter(k => !METHOD.includes(k))).toEqual([])
  })

  it('reads a saved payload back into the same form', () => {
    const f = form({ note: 'n' })
    const back = fromCashPayload(toCashPayload(f, METHODS), '2026-01-01')
    expect(back.partyCode).toBe('300-T001')
    expect(back.settle.map(s => [s.docNo, s.amount, s.outstanding])).toEqual([['I-000001', '100.00', 100], ['I-000002', '30.00', 60]])
    expect(toCashPayload(back, METHODS)).toEqual(toCashPayload(f, METHODS))
    expect(fromCashPayload(null, '2026-12-09')).toEqual(emptyCash('2026-12-09'))
  })
})

describe('mergeSettle', () => {
  const open = [
    { docNo: 'I-000002', docType: 'IV', docDate: '2026-12-02', outstanding: 60 },
    { docNo: 'I-000003', docType: 'IV', docDate: '2026-12-03', outstanding: 10 },
    { docNo: 'OR-000002', docType: 'OR', docDate: '2026-12-04', outstanding: 30 },
    { docNo: 'PI-000001', docType: 'PI', docDate: '2026-12-04', outstanding: 80 },
  ]

  it('shows the open invoices for a receipt and the open bills for a payment, keeping typed amounts', () => {
    const merged = mergeSettle('receipt', form().settle, open)
    expect(merged.map(s => [s.docNo, s.amount, s.outstanding])).toEqual([
      ['I-000002', '30', 60], ['I-000003', '', 10], ['I-000001', '100', 0],
    ])
    expect(mergeSettle('payment', [], open).map(s => s.docNo)).toEqual(['PI-000001'])
  })

  it('keeps a saved document that is no longer open with nothing outstanding, so the checks flag it', () => {
    const merged = mergeSettle('receipt', form().settle, open)
    const gone = merged.find(s => s.docNo === 'I-000001')
    expect(gone).toMatchObject({ outstanding: 0, gone: true, amount: '100' })
    expect(cashProblems('receipt', form({ settle: merged }), METHODS)).toContain('I-000001: 100.00 is more than the 0.00 still open')
  })
})

describe('liveToCash', () => {
  const live = {
    master: { docNo: 'OR-000007', docType: 'OR', docDate: '2026-12-05T00:00:00', dealWith: 'Customer One', description: 'Payment received', note: '', docNo2: 'CO-9' },
    details: [{ accNo: '300-T001', description: 'Payment', amount: 130, taxCode: '', deptNo: '' }],
    paymentDetails: [{ paymentMethod: 'BANK', paymentAmt: 130, chequeNo: 'CHQ1', bankCharge: 0 }],
  }
  it('reads a live receipt, naming the party by the first line whose account is on the active list', () => {
    expect(liveToCash(live, '2026-12-10', ['300-T001'])).toEqual({
      docDate: '2026-12-05', partyCode: '300-T001', dealWith: 'Customer One', description: 'Payment received', note: '',
      lines: [{ accNo: '300-T001', description: 'Payment', amount: '130.00', taxCode: '', deptNo: '' }],
      methods: [{ paymentMethod: 'BANK', chequeNo: 'CHQ1', amount: '130.00' }], settle: [],
    })
    expect(liveToCash(live, '2026-12-10', ['999']).partyCode).toBe('')
    expect(liveToCash(live, '2026-12-10').partyCode).toBe('')
  })
  it('saves back to the payload a new receipt carries, with no settle list', () => {
    const p = toCashPayload(liveToCash(live, '2026-12-10', ['300-T001']), METHODS)
    expect(p).toMatchObject({
      partyCode: '300-T001', master: { docDate: '2026-12-05', journalType: 'BANK', dealWith: 'Customer One', description: 'Payment received' },
      details: [{ accNo: '300-T001', amount: 130 }], paymentDetails: [{ paymentMethod: 'BANK', chequeNo: 'CHQ1', paymentAmt: 130 }],
    })
    expect('settle' in p).toBe(false)
  })
})

describe('prefillSettle', () => {
  const settled = (over: Partial<CashFormState> = {}) => form({
    lines: [emptyCashLine()], methods: [emptyCashMethod()],
    settle: [
      { docNo: 'I-000001', docType: 'IV', docDate: '2026-12-01', outstanding: 100.5, amount: '' },
      { docNo: 'I-000002', docType: 'IV', docDate: '2026-12-02', outstanding: 60, amount: '' },
    ], ...over,
  })

  it('fills that row with its full outstanding amount and the empty first line with the same', () => {
    const f = prefillSettle(settled(), 'I-000001')
    expect(f.settle.map(s => s.amount)).toEqual(['100.50', ''])
    expect(f.lines[0].amount).toBe('100.50')
    expect(f.methods[0].amount).toBe('100.50')
  })

  it('leaves a first payment method that already has an amount alone', () => {
    const f = prefillSettle(settled({ methods: [{ ...emptyCashMethod(), amount: '7' }] }), 'I-000002')
    expect(f.methods[0].amount).toBe('7')
    expect(f.lines[0].amount).toBe('60.00')
  })

  it('leaves a first line that already has an amount alone', () => {
    const f = prefillSettle(settled({ lines: [{ ...emptyCashLine(), amount: '5' }] }), 'I-000002')
    expect(f.settle[1].amount).toBe('60.00')
    expect(f.lines[0].amount).toBe('5')
  })

  it('does nothing for an unknown number, a row with nothing open, or an already filled row', () => {
    const base = settled()
    expect(prefillSettle(base, 'NOPE')).toBe(base)
    expect(prefillSettle(base, '')).toBe(base)
    const gone = settled({ settle: [{ docNo: 'I-1', docType: 'IV', docDate: '2026-12-01', outstanding: 0, amount: '' }] })
    expect(prefillSettle(gone, 'I-1')).toBe(gone)
    const typed = settled({ settle: [{ docNo: 'I-1', docType: 'IV', docDate: '2026-12-01', outstanding: 9, amount: '3' }] })
    expect(prefillSettle(typed, 'I-1')).toBe(typed)
  })
})
