import { describe, expect, it } from 'vitest'
import { STATEMENT_SOURCES, addDays, buildDashboard, buildStatement, movements, openBalance, statementPeriodProblem } from './ledger.ts'

// Listing rows come in PascalCase.
const trade = (docNo: string, date: string, party: Record<string, string>, netTotal: number, over: Record<string, unknown> = {}) =>
  ({ Master: { DocNo: docNo, DocDate: `${date}T00:00:00`, Description: `${docNo} text`, NetTotal: netTotal, Cancelled: false, ...party, ...over }, Details: [] })
const inv = (docNo: string, date: string, total: number, over: Record<string, unknown> = {}) => trade(docNo, date, { DebtorCode: '300-T001' }, total, over)
const cash = (docNo: string, date: string, lines: Array<[string, number]>, over: Record<string, unknown> = {}) =>
  ({ Master: { DocNo: docNo, DocDate: date, Description: 'Paid', Cancelled: false, ...over }, Details: lines.map(([AccNo, Amount]) => ({ AccNo, Amount })) })
const jv = (docNo: string, date: string, lines: Array<[string, number, number]>) =>
  ({ Master: { DocNo: docNo, DocDate: date, Description: 'Adjust', Cancelled: false }, Details: lines.map(([AccNo, DR, CR]) => ({ AccNo, DR, CR })) })
const open = (docNo: string, amount: number, knockOffAmount = 0) => ({ docNo, amount, knockOffAmount })

describe('statementPeriodProblem', () => {
  it('takes a period of up to 366 days, from before to', () => {
    expect(statementPeriodProblem('2026-01-01', '2026-12-31')).toBeNull()
    expect(statementPeriodProblem('2028-01-01', '2028-12-31')).toBeNull()
    expect(statementPeriodProblem('2026-12-09', '2026-12-09')).toBeNull()
    expect(statementPeriodProblem('2026-01-01', '2027-01-01')).toBeNull()
    expect(statementPeriodProblem('2026-01-01', '2027-01-02')).toBe('The period is over 366 days')
    expect(statementPeriodProblem('2026-12-10', '2026-12-09')).toBe('The period starts after it ends')
    expect(statementPeriodProblem('2026-12-1', '2026-12-09')).toBe('from and to are dates (YYYY-MM-DD)')
    expect(statementPeriodProblem('2026-02-30', '2026-03-09')).toBe('from and to are dates (YYYY-MM-DD)')
  })

  it('adds days across months and years', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28')
  })
})

describe('openBalance', () => {
  it('sums what is still open, signed: debit raises a customer\'s balance, credit a supplier\'s', () => {
    const rows = [open('I-1', 100, 30), open('OR-1', -50, 0), open('I-2', 20, 20)]
    expect(openBalance('customer', rows)).toBe(2000)
    expect(openBalance('supplier', [open('PI-1', -100, 40), open('PV-1', 10)])).toBe(5000)
    expect(openBalance('customer', [{ docNo: 'x', amount: '12.50', knockOffAmount: null }])).toBe(1250)
  })
})

describe('movements', () => {
  it('lists the sources of each side', () => {
    expect(STATEMENT_SOURCES).toEqual({
      customer: ['invoice', 'credit_note', 'receipt', 'payment', 'journal'],
      supplier: ['purchase_invoice', 'purchase_return', 'payment', 'receipt', 'journal'],
    })
  })

  it('takes invoices up and credit notes down, for this customer only, live ones only', () => {
    const rows = [inv('I-1', '2026-12-01', 100), inv('I-2', '2026-12-02', 5, { DebtorCode: '300-T002' }), inv('I-3', '2026-12-03', 7, { Cancelled: true }), inv('I-4', '2026-12-04', 1, { DebtorCode: ' 300-t001 ' })]
    expect(movements('customer', '300-T001', 'invoice', rows)).toEqual([
      { date: '2026-12-01', docNo: 'I-1', docType: 'invoice', description: 'I-1 text', amount: 10000 },
      { date: '2026-12-04', docNo: 'I-4', docType: 'invoice', description: 'I-4 text', amount: 100 },
    ])
    expect(movements('customer', '300-T001', 'credit_note', [inv('CN-1', '2026-12-05', 20)])[0].amount).toBe(-2000)
  })

  it('takes a receipt\'s lines on the customer\'s account down, and skips one with none', () => {
    const rows = [cash('OR-1', '2026-12-05', [['300-T001', 30], ['300-T001', 5.5], ['500-0000', 9]]), cash('OR-2', '2026-12-06', [['300-T002', 1]])]
    expect(movements('customer', '300-T001', 'receipt', rows)).toEqual([{ date: '2026-12-05', docNo: 'OR-1', docType: 'receipt', description: 'Paid', amount: -3550 }])
  })

  it('signs cash lines by what they do to the account: a receipt credits it, a payment debits it', () => {
    // Customer (balance = what they owe): a receipt from them lowers it, a payment to them (a refund) raises it.
    expect(movements('customer', '300-T001', 'receipt', [cash('OR-1', '2026-12-05', [['300-T001', 30]])])[0].amount).toBe(-3000)
    expect(movements('customer', '300-T001', 'payment', [cash('PV-1', '2026-12-05', [['300-T001', 12]])])[0].amount).toBe(1200)
    // Supplier (balance = what we owe): a payment to them lowers it, a receipt from them (a refund) raises it.
    expect(movements('supplier', '400-T001', 'payment', [cash('PV-2', '2026-12-05', [['400-T001', 50]])])[0].amount).toBe(-5000)
    expect(movements('supplier', '400-T001', 'receipt', [cash('OR-2', '2026-12-05', [['400-T001', 8]])])[0].amount).toBe(800)
    // A row of the other cash type that slipped into the listing is left out.
    expect(movements('customer', '300-T001', 'receipt', [cash('PV-3', '2026-12-05', [['300-T001', 1]], { DocType: 'PV' })])).toEqual([])
  })

  it('takes a trade document at its final total when AutoCount sends one, else its net total', () => {
    expect(movements('customer', '300-T001', 'invoice', [inv('I-1', '2026-12-01', 100, { FinalTotal: 100.05 })])[0].amount).toBe(10005)
    expect(movements('customer', '300-T001', 'invoice', [inv('I-2', '2026-12-01', 100, { FinalTotal: null })])[0].amount).toBe(10000)
    expect(movements('supplier', '400-T001', 'purchase_return', [trade('PR-1', '2026-12-01', { CreditorCode: '400-T001' }, 9, { FinalTotal: '8.95' })])[0].amount).toBe(-895)
  })

  it('takes a journal\'s lines on the account: debit up for a customer, credit up for a supplier', () => {
    const rows = [jv('JV-1', '2026-12-07', [['300-T001', 10, 0], ['300-T001', 0, 4], ['100-0000', 0, 6]])]
    expect(movements('customer', '300-T001', 'journal', rows)[0].amount).toBe(600)
    expect(movements('supplier', '300-T001', 'journal', rows)[0].amount).toBe(-600)
    expect(movements('customer', '300-T001', 'journal', [jv('JV-2', '2026-12-07', [['300-T001', 5, 5]])])).toEqual([])
  })

  it('supplier: purchase invoices up, returns and payments down', () => {
    const pi = trade('PI-1', '2026-12-01', { CreditorCode: '400-T001' }, 80)
    expect(movements('supplier', '400-T001', 'purchase_invoice', [pi])[0].amount).toBe(8000)
    expect(movements('supplier', '400-T001', 'purchase_return', [pi])[0].amount).toBe(-8000)
    expect(movements('supplier', '400-T001', 'payment', [cash('PV-1', '2026-12-02', [['400-T001', 50]])])[0].amount).toBe(-5000)
    expect(movements('supplier', '400-T001', 'payment', [cash('PV-2', '2026-12-02', [['400-T001', 50]], { Cancelled: true })])).toEqual([])
  })
})

describe('buildStatement', () => {
  const listings = {
    invoice: [inv('I-1', '2026-11-20', 100), inv('I-3', '2026-12-05', 40), inv('I-2', '2026-12-05', 60), inv('I-4', '2026-12-08', 7)],
    credit_note: [inv('CN-1', '2026-12-06', 10)],
    receipt: [cash('OR-1', '2026-12-07', [['300-T001', 50]])],
    journal: [],
  }

  it('works the opening balance back from what is open today, then runs the period\'s documents by date and number', () => {
    // Open today: 200 owed. Since 2026-12-01: +40 +60 -10 -50 +7 = +47, so 153 was owed on 2026-12-01.
    const s = buildStatement({
      side: 'customer', party: { code: '300-T001', name: 'Test Customer' }, from: '2026-12-01', to: '2026-12-07',
      open: [open('I-9', 200)], listings, truncated: false,
    })
    expect(s.opening).toBe(153)
    expect(s.rows.map(r => [r.docNo, r.debit, r.credit, r.balance])).toEqual([
      ['I-2', 60, 0, 213], ['I-3', 40, 0, 253], ['CN-1', 0, 10, 243], ['OR-1', 0, 50, 193],
    ])
    expect(s.rows[0]).toEqual({ date: '2026-12-05', docNo: 'I-2', docType: 'invoice', description: 'I-2 text', debit: 60, credit: 0, balance: 213 })
    expect(s.closing).toBe(193)
    expect(s).toMatchObject({ party: { code: '300-T001', name: 'Test Customer' }, from: '2026-12-01', to: '2026-12-07', truncated: false })
  })

  it('closes at the opening balance when the period has no documents, and passes truncated through', () => {
    const s = buildStatement({ side: 'customer', party: { code: '300-T001', name: 'X' }, from: '2026-12-09', to: '2026-12-09', open: [open('I-9', 12.34)], listings: {}, truncated: true })
    expect(s).toMatchObject({ opening: 12.34, closing: 12.34, rows: [], truncated: true })
  })

  it('a supplier\'s balance is what we owe', () => {
    const s = buildStatement({
      side: 'supplier', party: { code: '400-T001', name: 'S' }, from: '2026-12-01', to: '2026-12-31', open: [open('PI-1', -30)],
      listings: { purchase_invoice: [trade('PI-1', '2026-12-02', { CreditorCode: '400-T001' }, 30)] }, truncated: false,
    })
    expect(s.opening).toBe(0)
    expect(s.rows).toEqual([{ date: '2026-12-02', docNo: 'PI-1', docType: 'purchase_invoice', description: 'PI-1 text', debit: 30, credit: 0, balance: 30 }])
    expect(s.closing).toBe(30)
  })
})

describe('buildDashboard', () => {
  const none = { sales: false, receivable: false, payable: false, quotations: false }
  const aging = (outstanding: number, dueDate: string) => ({ partyCode: 'p', partyName: 'n', docNo: 'd', docDate: '', dueDate, total: outstanding, outstanding })

  it('shows 30 days of sales, every day present, live invoices only', () => {
    const d = buildDashboard({
      asOf: '2026-12-09T04:00:00.000Z', today: '2026-12-09',
      invoices: [inv('I-1', '2026-12-09', 10.1), inv('I-2', '2026-12-09', 5), inv('I-3', '2026-11-10', 1), inv('I-4', '2026-11-09', 99), inv('I-5', '2026-12-01', 50, { Cancelled: true })],
      creditNotes: [], quotations: [], receivable: [], payable: [], truncated: none,
    })
    expect(d.asOf).toBe('2026-12-09T04:00:00.000Z')
    expect(d.sales.days).toHaveLength(30)
    expect(d.sales.days[0]).toEqual({ date: '2026-11-10', total: 1 })
    expect(d.sales.days[29]).toEqual({ date: '2026-12-09', total: 15.1 })
    expect(d.sales.days[10]).toEqual({ date: '2026-11-20', total: 0 })
    expect(d.sales.total).toBe(16.1)
  })

  it('takes live credit notes off the sales, each on its own day, a day may go negative', () => {
    const cn = (docNo: string, date: string, total: number, over: Record<string, unknown> = {}) => inv(docNo, date, total, over)
    const d = buildDashboard({
      asOf: 'x', today: '2026-12-09',
      invoices: [inv('I-1', '2026-12-09', 200)],
      creditNotes: [cn('C-1', '2026-12-09', 5), cn('C-2', '2026-12-01', 3), cn('C-3', '2026-12-02', 50, { Cancelled: true }), cn('C-4', '2026-10-01', 9)],
      quotations: [], receivable: [], payable: [], truncated: none,
    })
    expect(d.sales.days[29]).toEqual({ date: '2026-12-09', total: 195 })
    expect(d.sales.days.find(x => x.date === '2026-12-01')).toEqual({ date: '2026-12-01', total: -3 })
    expect(d.sales.days.find(x => x.date === '2026-12-02')).toEqual({ date: '2026-12-02', total: 0 })
    expect(d.sales.total).toBe(192)
  })

  it('sums what customers owe us and what we owe suppliers, overdue when due before today', () => {
    const d = buildDashboard({
      asOf: 'x', today: '2026-12-09', invoices: [], creditNotes: [], quotations: [],
      receivable: [aging(100, '2026-12-08'), aging(50, '2026-12-09'), aging(25.5, '')],
      payable: [aging(10, '2026-01-01')], truncated: { ...none, payable: true },
    })
    expect(d.receivable).toEqual({ total: 175.5, overdue: 100, count: 3, truncated: false })
    expect(d.payable).toEqual({ total: 10, overdue: 10, count: 1, truncated: true })
  })

  it('counts quotations by status: pending 0, won 1, lost 2, void ones left out', () => {
    const q = (no: string, status: unknown, total: number, over: Record<string, unknown> = {}) => inv(no, '2026-10-01', total, { DocumentStatus: status, ...over })
    const d = buildDashboard({
      asOf: 'x', today: '2026-12-09', invoices: [], creditNotes: [], receivable: [], payable: [], truncated: none,
      quotations: [q('Q1', 0, 10), q('Q2', 0, 5), q('Q3', 1, 100), q('Q4', '2', 7), q('Q5', 1, 1000, { Cancelled: true }), q('Q6', 9, 3)],
    })
    expect(d.quotations).toEqual({ pending: { count: 2, total: 15 }, won: { count: 1, total: 100 }, lost: { count: 1, total: 7 }, truncated: false })
  })

  it('says of each block whether its reading hit its cap', () => {
    const d = buildDashboard({
      asOf: 'x', today: '2026-12-09', invoices: [], creditNotes: [], quotations: [], receivable: [], payable: [],
      truncated: { sales: true, receivable: true, payable: false, quotations: true },
    })
    expect([d.sales.truncated, d.receivable.truncated, d.payable.truncated, d.quotations.truncated]).toEqual([true, true, false, true])
  })
})
