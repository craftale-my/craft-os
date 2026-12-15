import { describe, expect, it } from 'vitest'
import { ACTIONS, decide, secretMatches, skipsApproval } from './access.ts'

describe('ACTIONS', () => {
  it('names who may call each action', () => {
    expect(ACTIONS).toEqual({
      test_connection: 'approve', sync_master: 'approve', push: 'any',
      list_documents: 'any', get_document: 'any', open_items: 'any',
      aging: 'any', get_party: 'any', company_profile: 'any', tax_entities: 'any', get_tax_entity: 'any', set_status: 'any',
      statement: 'any', dashboard: 'any',
      push_queue: 'job', sync_job: 'job',
    })
  })
})

describe('skipsApproval', () => {
  it('lets a quotation, a change to one and the void of one through', () => {
    expect(skipsApproval('quotation', {})).toBe(true)
    expect(skipsApproval('void', { target: { docType: 'quotation', docNo: 'QT-1' } })).toBe(true)
    expect(skipsApproval('amend', { target: { docType: 'quotation', docNo: 'QT-1' } })).toBe(true)
  })
  it('keeps every other document waiting for an approver', () => {
    for (const t of ['invoice', 'credit_note', 'purchase_invoice', 'purchase_order', 'purchase_return', 'journal', 'receipt', 'payment', 'knock_off', 'customer', 'supplier']) {
      expect(skipsApproval(t, {})).toBe(false)
      expect(skipsApproval('void', { target: { docType: t, docNo: 'X-1' } })).toBe(false)
      expect(skipsApproval('amend', { target: { docType: t, docNo: 'X-1' } })).toBe(false)
    }
  })
  it('never reads a target off a type that has none, or a malformed one', () => {
    expect(skipsApproval('invoice', { target: { docType: 'quotation' } })).toBe(false)
    expect(skipsApproval('void', { target: { docType: ['quotation'] } })).toBe(false)
    expect(skipsApproval('void', { target: 'quotation' })).toBe(false)
    expect(skipsApproval('void', null)).toBe(false)
    expect(skipsApproval(undefined, {})).toBe(false)
  })
})

describe('secretMatches', () => {
  it('accepts only the exact, non-empty secret', () => {
    expect(secretMatches('s3cret-value', 's3cret-value')).toBe(true)
    expect(secretMatches('s3cret-valuE', 's3cret-value')).toBe(false)
    expect(secretMatches('s3cret', 's3cret-value')).toBe(false)
    expect(secretMatches(null, 's3cret-value')).toBe(false)
    expect(secretMatches('', '')).toBe(false)
    expect(secretMatches('x', undefined)).toBe(false)
  })
})

describe('decide', () => {
  const who = { jobSecretOk: false, hasUser: true, canApprove: false, canEntry: false }
  it('lets a job in only with the secret, whoever else calls', () => {
    expect(decide('job', { ...who, canApprove: true })).toBe(401)
    expect(decide('job', { ...who, jobSecretOk: true, hasUser: false })).toBe(200)
  })
  it('needs a signed-in user for every other action', () => {
    expect(decide('approve', { ...who, hasUser: false, canApprove: true })).toBe(401)
    expect(decide('any', { ...who, hasUser: false, canEntry: true })).toBe(401)
    expect(decide('any', { ...who, jobSecretOk: true, hasUser: false })).toBe(401)
  })
  it('keeps entry-only users out of approve actions but lets them read', () => {
    expect(decide('approve', { ...who, canEntry: true })).toBe(403)
    expect(decide('any', { ...who, canEntry: true })).toBe(200)
    expect(decide('any', who)).toBe(403)
  })
  it('lets an approver call approve and any actions', () => {
    expect(decide('approve', { ...who, canApprove: true })).toBe(200)
    expect(decide('any', { ...who, canApprove: true })).toBe(200)
  })
})
