import { describe, expect, it } from 'vitest'
import { ACTIONS, decide, secretMatches } from './access.ts'

describe('ACTIONS', () => {
  it('names who may call each action', () => {
    expect(ACTIONS).toEqual({
      test_connection: 'approve', sync_master: 'approve', push: 'approve',
      list_documents: 'any', get_document: 'any', open_items: 'any',
      aging: 'any', get_party: 'any', company_profile: 'any', tax_entities: 'any', get_tax_entity: 'any', set_status: 'any',
      statement: 'any', dashboard: 'any',
      push_queue: 'job', sync_job: 'job',
    })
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
