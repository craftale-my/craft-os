// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { DraftSummary } from './DraftSummary'
import type { AcDraft } from './types'

afterEach(cleanup)
const d = (over: Partial<AcDraft>) => ({ id: 'x', doc_type: 'journal', party_code: null, parent_id: null, payload: {}, ...over }) as AcDraft

describe('DraftSummary', () => {
  it('shows a receipt\'s payer, lines, payment methods and what it settles', () => {
    render(<DraftSummary d={d({ doc_type: 'receipt', party_code: '300-T001', payload: {
      master: { dealWith: 'Customer One', journalType: 'BANK', note: 'By cheque' },
      details: [{ accNo: '300-T001', description: 'Payment received', amount: 130 }],
      paymentDetails: [{ paymentMethod: 'BANK', chequeNo: 'CHQ001', paymentAmt: 130 }],
      settle: [{ docNo: 'I-000001', docType: 'IV', amount: 100 }],
    } })} />)
    expect(screen.getByText('From Customer One · 300-T001 · journal type BANK')).toBeTruthy()
    expect(screen.getByText('By cheque')).toBeTruthy()
    expect(screen.getByText('Paid by BANK')).toBeTruthy()
    expect(screen.getByText('No. CHQ001')).toBeTruthy()
    expect(screen.getByText('I-000001')).toBeTruthy()
    expect(screen.getByText('Settled by this document once it is posted')).toBeTruthy()
    expect(screen.getAllByText('130.00')).toHaveLength(2)
  })

  it('shows a receipt line\'s tax code and department, and flags a missing journal type', () => {
    render(<DraftSummary d={d({ doc_type: 'payment', payload: {
      master: { dealWith: 'TNB' }, details: [{ accNo: '500-0000', description: 'Power', amount: 10, taxCode: 'TX-6', deptNo: 'KITCHEN' }],
    } })} />)
    expect(screen.getByText('Dept KITCHEN')).toBeTruthy()
    expect(screen.getByText('Tax TX-6')).toBeTruthy()
    expect(screen.getByText(/journal type missing/).className).toMatch(/text-bad/)
  })

  it('shows a knock-off\'s account and each document\'s side', () => {
    render(<DraftSummary d={d({ doc_type: 'knock_off', parent_id: 'p1', payload: {
      master: { accNo: '400-T001' }, details: [{ docNo: 'PI-000001', docType: 'PI', knockOffAmount: -80 }, { docNo: 'PV-000001', docType: 'PV', knockOffAmount: 80 }],
    } })} />)
    expect(screen.getByText('Account 400-T001 · settles a receipt or payment entered in Craft OS')).toBeTruthy()
    expect(screen.getByText('Credit')).toBeTruthy()
    expect(screen.getByText('Debit')).toBeTruthy()
    expect(screen.getAllByText('80.00')).toHaveLength(2)
  })

  it('still shows a journal\'s type, note, lines, department and tax code', () => {
    render(<DraftSummary d={d({ payload: {
      master: { journalType: 'GENERAL', note: 'Per payroll' },
      details: [{ accNo: '904-0000', description: 'Salaries', dr: 100, cr: 0, deptNo: 'KITCHEN', taxCode: 'SV-8' }, { accNo: '410-0000', description: 'Accruals', dr: 0, cr: 100 }],
    } })} />)
    expect(screen.getByText('Journal type GENERAL')).toBeTruthy()
    expect(screen.getByText('Dept KITCHEN')).toBeTruthy()
    expect(screen.getByText('Tax SV-8')).toBeTruthy()
    expect(screen.getAllByText('100.00')).toHaveLength(2)
  })
})
