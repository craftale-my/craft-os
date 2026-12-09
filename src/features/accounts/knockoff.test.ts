import { describe, expect, it } from 'vitest'
import { emptyKo, fromKoPayload, koProblems, koTotals, mergeKoLines, toKoLines, toKoPayload, type KoFormState, type OpenItem } from './knockoff'

// What AutoCount's open-items call returned for the test customer on 2026-12-09, as the function reshapes it.
const OPEN: OpenItem[] = [
  { docNo: 'I-000001', docType: 'IV', docDate: '2026-12-09', amount: 100, outstanding: 100, side: 'debit' },
  { docNo: 'I-000002', docType: 'IV', docDate: '2026-12-09', amount: 60, outstanding: 60, side: 'debit' },
  { docNo: 'OR-000001', docType: 'OR', docDate: '2026-12-09', amount: -130, outstanding: 130, side: 'credit' },
]

const form = (apply: string[]): KoFormState => ({
  accNo: '300-T001', docDate: '2026-12-09', lines: toKoLines(OPEN).map((l, i) => ({ ...l, apply: apply[i] ?? '' })),
})

describe('koTotals', () => {
  it('adds each side and says whether they balance', () => {
    expect(koTotals(form(['100', '30', '130']).lines)).toEqual({ debit: 13000, credit: 13000, balanced: true })
    expect(koTotals(form(['100', '', '130']).lines)).toEqual({ debit: 10000, credit: 13000, balanced: false })
    expect(koTotals(form([]).lines)).toEqual({ debit: 0, credit: 0, balanced: false })
  })
})

describe('koProblems', () => {
  it('finds nothing wrong when debits equal credits', () => {
    expect(koProblems(form(['100', '30', '130']))).toEqual([])
  })

  it('names what stops a knock-off', () => {
    expect(koProblems(form(['100', '', '130']))).toEqual(['Debits (100.00) and credits (130.00) differ'])
    expect(koProblems(form(['100', '', '']))).toEqual(['Enter an amount on at least one debit and one credit'])
    expect(koProblems(form(['100.01', '', '100.01']))).toEqual(['I-000001: 100.01 is more than the 100.00 still open'])
    expect(koProblems(form(['x', '', '10']))).toEqual(['I-000001: the amount is not a number'])
    expect(koProblems({ ...form(['100', '30', '130']), accNo: ' ', docDate: '' })).toEqual(['Pick a customer or supplier', 'Pick a date'])
  })
})

describe('toKoPayload / fromKoPayload', () => {
  it('signs debits plus and credits minus, and leaves out untouched documents', () => {
    expect(toKoPayload(form(['100', '', '100']))).toEqual({
      master: { accNo: '300-T001', docDate: '2026-12-09' },
      details: [
        { docNo: 'I-000001', docType: 'IV', knockOffAmount: 100, docDate: '2026-12-09', outstanding: 100 },
        { docNo: 'OR-000001', docType: 'OR', knockOffAmount: -100, docDate: '2026-12-09', outstanding: 130 },
      ],
    })
  })

  it('reads a saved knock-off back, including one the system created with bare lines', () => {
    const back = fromKoPayload(toKoPayload(form(['100', '30', '130'])), '2026-01-01')
    expect(back.accNo).toBe('300-T001')
    expect(back.lines.map(l => [l.docNo, l.side, l.apply, l.outstanding])).toEqual([
      ['I-000001', 'debit', '100.00', 100], ['I-000002', 'debit', '30.00', 60], ['OR-000001', 'credit', '130.00', 130],
    ])
    expect(toKoPayload(back)).toEqual(toKoPayload(form(['100', '30', '130'])))
    const spawned = fromKoPayload({ master: { accNo: '400-T001', docDate: '2026-12-06' }, details: [
      { docNo: 'PI-000001', docType: 'PI', knockOffAmount: -80 }, { docNo: 'PV-000001', docType: 'PV', knockOffAmount: 80 },
    ] }, '2026-01-01')
    expect(spawned.lines.map(l => [l.docNo, l.side, l.apply, l.outstanding])).toEqual([['PI-000001', 'credit', '80.00', 80], ['PV-000001', 'debit', '80.00', 80]])
    expect(koProblems(spawned)).toEqual([])
    expect(fromKoPayload(null, '2026-12-09')).toEqual(emptyKo('2026-12-09'))
  })
})

describe('mergeKoLines', () => {
  it('refreshes what is open and keeps the amounts already typed', () => {
    const merged = mergeKoLines(form(['100', '', '100']).lines, [OPEN[1], { ...OPEN[2], outstanding: 30 }])
    expect(merged.map(l => [l.docNo, l.apply, l.outstanding])).toEqual([['I-000002', '', 60], ['OR-000001', '100', 30], ['I-000001', '100', 0]])
    expect(merged[2].gone).toBe(true)
    expect(koProblems({ ...form([]), lines: merged })).toContain('I-000001: 100.00 is more than the 0.00 still open')
  })
})

describe('document types the server cannot knock off', () => {
  it('refuses an amount on one', () => {
    const f = form(['100', '', '100'])
    f.lines[1] = { ...f.lines[1], docType: 'DN', apply: '5' }
    expect(koProblems(f).some(p => p.startsWith('I-000002') && /Match it in AutoCount/.test(p))).toBe(true)
  })
})
