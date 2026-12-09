import { describe, expect, it } from 'vitest'
import { DOC, PUSHABLE, checkPayload, docNoFromLocation, findByRef, listingBody, withPushRef } from './documents.ts'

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
    expect(PUSHABLE).toEqual(['journal'])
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
})

describe('docNoFromLocation', () => {
  it('reads docNo from the created document\'s link', () => {
    expect(docNoFromLocation('https://accounting-api.autocountcloud.com/1/journalentry?docNo=JV-000140')).toBe('JV-000140')
    expect(docNoFromLocation('https://x/1/payment?DocNo=PV%2DAB1226%2F001')).toBe('PV-AB1226/001')
    expect(docNoFromLocation(null)).toBeNull()
    expect(docNoFromLocation('not a url')).toBeNull()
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
