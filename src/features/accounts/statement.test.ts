import { describe, expect, it } from 'vitest'
import { closingWords, defaultPeriod, periodProblem, printStatementPath, statementDocPath, statementPath, toStatementModel } from './statement'

describe('defaultPeriod', () => {
  it('runs from the first day of last month through today', () => {
    expect(defaultPeriod('2026-12-10')).toEqual({ from: '2026-11-01', to: '2026-12-10' })
    expect(defaultPeriod('2026-01-05')).toEqual({ from: '2025-12-01', to: '2026-01-05' })
  })
})

describe('periodProblem', () => {
  it('accepts a normal period and refuses a missing, backwards or over-long one', () => {
    expect(periodProblem('2026-11-01', '2026-12-10')).toBeNull()
    expect(periodProblem('', '2026-12-10')).toBe('Choose both dates')
    expect(periodProblem('2026-12-11', '2026-12-10')).toBe('The start date is after the end date')
    expect(periodProblem('2025-01-01', '2026-12-10')).toBe('Choose a period of one year or less')
    expect(periodProblem('2025-12-10', '2026-12-10')).toBeNull()
  })
})

describe('toStatementModel', () => {
  it('turns ringgit into cents and keeps the order', () => {
    const m = toStatementModel({
      party: { code: '300-T001', name: 'Customer One' }, from: '2026-11-01', to: '2026-12-10', opening: 10.1, closing: 98.35, truncated: false,
      rows: [
        { date: '2026-11-02', docNo: 'I-1', docType: 'invoice', description: 'Coffee', debit: 100.2, credit: 0, balance: 110.3 },
        { date: '2026-11-05', docNo: 'OR-1', docType: 'receipt', description: '', debit: 0, credit: 11.95, balance: 98.35 },
      ],
    })
    expect(m.opening).toBe(1010)
    expect(m.closing).toBe(9835)
    expect(m.rows.map(r => [r.docNo, r.debit, r.credit, r.balance])).toEqual([['I-1', 10020, 0, 11030], ['OR-1', 0, 1195, 9835]])
    expect(m.party).toEqual({ code: '300-T001', name: 'Customer One' })
    expect(m.truncated).toBe(false)
  })

  it('is tolerant of a thin answer', () => {
    const m = toStatementModel({} as never)
    expect(m).toMatchObject({ opening: 0, closing: 0, rows: [], truncated: false })
  })
})

describe('paths', () => {
  it('builds the statement and print addresses', () => {
    expect(statementPath('customer', '300-T001')).toBe('/accounts/customers/300-T001/statement')
    expect(statementPath('supplier', 'A/B')).toBe('/accounts/suppliers/A%2FB/statement')
    expect(printStatementPath('customer', '300-T001', '2026-11-01', '2026-12-10')).toBe('/accounts/print/statement/customer/300-T001?from=2026-11-01&to=2026-12-10')
  })
  it('links a row to its view page only for a type that has one', () => {
    expect(statementDocPath('invoice', 'I-1')).toBe('/accounts/view/invoice/I-1')
    expect(statementDocPath('mystery', 'X')).toBeNull()
  })
})

describe('closingWords', () => {
  it('names a negative balance credit held, unsigned, and a positive one by side', () => {
    expect(closingWords('customer', 12050)).toEqual({ label: 'Balance due', cents: 12050 })
    expect(closingWords('supplier', 0)).toEqual({ label: 'Balance we owe', cents: 0 })
    expect(closingWords('customer', -2000)).toEqual({ label: 'In credit', cents: 2000 })
    expect(closingWords('supplier', -2000)).toEqual({ label: 'Paid in advance', cents: 2000 })
  })
})
