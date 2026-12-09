import { describe, expect, it } from 'vitest'
import {
  emptyJournal, emptyLine, formatCents, fromPayload, journalProblems, journalTotals, liveAmount, liveToJournal, toCents, toPayload,
  type JournalFormState,
} from './journal'

const form = (over: Partial<JournalFormState> = {}): JournalFormState => ({
  docDate: '2026-12-09', journalType: 'GENERAL', description: 'December accrual', note: '',
  lines: [
    { ...emptyLine(), accNo: '904-0000', description: 'Salaries', dr: '1,250.50' },
    { ...emptyLine(), accNo: '410-0000', description: 'Accruals', cr: '1250.5' },
  ],
  ...over,
})

describe('toCents / formatCents', () => {
  it('reads amounts the way people type them', () => {
    expect(toCents('1,250.50')).toBe(125050)
    expect(toCents(' 12 ')).toBe(1200)
    expect(toCents('0.1')).toBe(10)
    expect(toCents('')).toBe(0)
  })

  it('refuses what is not an amount', () => {
    expect(toCents('abc')).toBeNull()
    expect(toCents('-5')).toBeNull()
    expect(toCents('1.234')).toBeNull()
  })

  it('prints cents as money', () => {
    expect(formatCents(125050)).toBe('1,250.50')
    expect(formatCents(0)).toBe('0.00')
  })
})

describe('journalTotals', () => {
  it('adds each side and says whether they balance', () => {
    expect(journalTotals(form().lines)).toEqual({ dr: 125050, cr: 125050, balanced: true })
    expect(journalTotals(form({ lines: [{ ...emptyLine(), accNo: 'a', dr: '10' }] }).lines)).toEqual({ dr: 1000, cr: 0, balanced: false })
    expect(journalTotals([emptyLine()])).toEqual({ dr: 0, cr: 0, balanced: false })
  })
})

describe('journalProblems', () => {
  it('finds nothing wrong with a complete entry', () => {
    expect(journalProblems(form())).toEqual([])
  })

  it('lists every reason an entry cannot be submitted', () => {
    const bad = form({
      docDate: '', journalType: '', description: ' ',
      lines: [
        { ...emptyLine(), accNo: '', dr: '10' },
        { ...emptyLine(), accNo: 'b', dr: '5', cr: '5' },
        { ...emptyLine(), accNo: 'c', cr: 'x' },
      ],
    })
    expect(journalProblems(bad)).toEqual([
      'Pick a date',
      'Pick a journal type',
      'Add a description',
      'Line 1: pick an account',
      'Line 2: enter a debit or a credit, not both',
      'Line 3: the amount is not a number',
    ])
  })

  it('refuses a master description over 80 characters and a line description over 100', () => {
    expect(journalProblems(form({ description: 'x'.repeat(80) }))).toEqual([])
    expect(journalProblems(form({ description: 'x'.repeat(81) }))).toEqual(['Description is over 80 characters'])
    const lines = [
      { ...emptyLine(), accNo: 'a', description: 'y'.repeat(100), dr: '1' },
      { ...emptyLine(), accNo: 'b', description: 'y'.repeat(101), cr: '1' },
    ]
    expect(journalProblems(form({ lines }))).toEqual(['Line 2: description is over 100 characters'])
  })

  it('says "a debit or a credit" when a line has neither', () => {
    const lines = [{ ...emptyLine(), accNo: 'a', dr: '1' }, { ...emptyLine(), accNo: 'b', description: 'note' }, { ...emptyLine(), accNo: 'c', cr: '1' }]
    expect(journalProblems(form({ lines }))).toEqual(['Line 2: enter a debit or a credit'])
  })

  it('wants two lines and equal sides', () => {
    expect(journalProblems(form({ lines: [{ ...emptyLine(), accNo: 'a', dr: '1' }] }))).toEqual(['Add at least two lines', 'Debits and credits differ by 1.00'])
    expect(journalProblems(form({ lines: [{ ...emptyLine(), accNo: 'a', dr: '10' }, { ...emptyLine(), accNo: 'b', cr: '9' }] }))).toEqual(['Debits and credits differ by 1.00'])
  })

  it('ignores lines left completely blank', () => {
    expect(journalProblems(form({ lines: [...form().lines, emptyLine()] }))).toEqual([])
  })
})

describe('toPayload / fromPayload', () => {
  it('builds AutoCount\'s journal input model', () => {
    expect(toPayload(form({ note: 'Per payroll summary' }))).toEqual({
      master: { docDate: '2026-12-09', currencyCode: 'MYR', currencyRate: 1, journalType: 'GENERAL', description: 'December accrual', note: 'Per payroll summary' },
      details: [
        { accNo: '904-0000', toAccountRate: 1, description: 'Salaries', dr: 1250.5, cr: 0, taxCode: '', deptNo: '', inclusiveTax: false },
        { accNo: '410-0000', toAccountRate: 1, description: 'Accruals', dr: 0, cr: 1250.5, taxCode: '', deptNo: '', inclusiveTax: false },
      ],
      autoFillOption: { taxCode: false, tariffCode: false },
      saveApprove: null,
    })
  })

  it('reads a saved payload back into the same form', () => {
    const f = form({ note: 'n' })
    const back = fromPayload(toPayload(f), '2026-01-01')
    expect(back.docDate).toBe('2026-12-09')
    expect(back.lines.map(l => [l.accNo, l.dr, l.cr])).toEqual([['904-0000', '1250.50', ''], ['410-0000', '', '1250.50']])
    expect(toPayload(back)).toEqual(toPayload(f))
  })

  it('gives an empty form for a payload it cannot read', () => {
    expect(fromPayload(null, '2026-12-09')).toEqual(emptyJournal('2026-12-09'))
  })

  it('uses only fields AutoCount\'s Journal Entry input model has, and every required one', () => {
    // Copied from https://accounting-api.autocountcloud.com/swagger/v1/swagger.json on 2026-12-09:
    // JournalEntryInputModel, JournalEntryMasterInputModel, JournalEntryDetailInputModel.
    const TOP = ['master', 'details', 'autoFillOption', 'saveApprove']
    const MASTER = ['docNo', 'docNo2', 'docNoFormatName', 'docDate', 'taxDate', 'currencyCode', 'currencyRate',
      'toTaxCurrencyRate', 'journalType', 'description', 'note']
    const DETAIL = ['accNo', 'toAccountRate', 'ref', 'description', 'furtherDescription', 'dr', 'cr', 'taxCode',
      'taxAdjustment', 'localTaxAdjustment', 'tariffCode', 'taxExportCountry', 'taxPermitNo', 'taxBRNo', 'taxRefNo',
      'taxRegisterNo', 'taxEntity', 'taxBillDate', 'salesAgent', 'name', 'inclusiveTax', 'deptNo']
    const p = toPayload(form()) as { master: Record<string, unknown>; details: Record<string, unknown>[] }
    expect(Object.keys(p).filter(k => !TOP.includes(k))).toEqual([])
    expect(Object.keys(p.master).filter(k => !MASTER.includes(k))).toEqual([])
    for (const line of p.details) expect(Object.keys(line).filter(k => !DETAIL.includes(k))).toEqual([])
    expect(p.master.currencyCode && p.master.journalType).toBeTruthy()   // required by the master model
    expect(p.details.every(l => !!l.accNo)).toBe(true)                    // required by the detail model
    expect(String(p.master.description).length).toBeLessThanOrEqual(80)
  })
})

describe('liveToJournal', () => {
  const live = {
    master: { docNo: 'GJ-000004', docDate: '2026-12-01T00:00:00', journalType: 'GENERAL', description: 'December accrual', note: ' keep ', docNo2: 'CO-1' },
    details: [
      { accNo: '904-0000', description: 'Salaries', dr: 1250.5, cr: 0, taxCode: 'SV-8', deptNo: 'KITCHEN', ref: '' },
      { accNo: '410-0000', description: 'Accruals', dr: 0, cr: 1250.5, taxCode: '', deptNo: '' },
    ],
  }
  it('reads a live entry into the form, lines in order, amounts as typed', () => {
    expect(liveToJournal(live, '2026-12-10')).toEqual({
      docDate: '2026-12-01', journalType: 'GENERAL', description: 'December accrual', note: 'keep',
      lines: [
        { accNo: '904-0000', description: 'Salaries', dr: '1250.50', cr: '', taxCode: 'SV-8', deptNo: 'KITCHEN' },
        { accNo: '410-0000', description: 'Accruals', dr: '', cr: '1250.50', taxCode: '', deptNo: '' },
      ],
    })
  })
  it('saves back to the same payload a new entry carries', () => {
    const p = toPayload(liveToJournal(live, '2026-12-10')) as { master: Record<string, unknown>; details: Record<string, unknown>[] }
    expect(p.master).toMatchObject({ docDate: '2026-12-01', journalType: 'GENERAL', description: 'December accrual', note: 'keep' })
    expect(p.details.map(l => [l.accNo, l.dr, l.cr])).toEqual([['904-0000', 1250.5, 0], ['410-0000', 0, 1250.5]])
  })
  it('keeps an amount with more than two decimals as it is, so the checks flag it', () => {
    expect(liveToJournal({ details: [{ accNo: 'A', dr: 10.125, cr: 0 }] }, '2026-12-10').lines[0].dr).toBe('10.125')
  })
  it('falls back to today and two blank lines for an empty answer', () => {
    const f = liveToJournal(null, '2026-12-10')
    expect(f.docDate).toBe('2026-12-10')
    expect(f.lines).toHaveLength(2)
  })
})

describe('liveAmount', () => {
  it('keeps two decimals for a positive amount and whatever more it holds', () => {
    expect(liveAmount(12.5)).toBe('12.50')
    expect(liveAmount(3)).toBe('3.00')
    expect(liveAmount(1.005)).toBe('1.005')
  })
  it('leaves nothing and zero blank', () => {
    expect(liveAmount(null)).toBe('')
    expect(liveAmount(0)).toBe('')
    expect(liveAmount(-0)).toBe('')
    expect(liveAmount('0.00')).toBe('')
    expect(liveAmount('')).toBe('')
    expect(liveAmount('abc')).toBe('')
  })
  it('keeps a negative amount as its decimal string, so a check can flag it', () => {
    expect(liveAmount(-5)).toBe('-5.00')
    expect(liveAmount(-0.125)).toBe('-0.125')
    expect(liveAmount('-7.5')).toBe('-7.50')
  })
  it('reads a numeric string', () => {
    expect(liveAmount('12.5')).toBe('12.50')
    expect(liveAmount(' 4 ')).toBe('4.00')
  })
})
