import { describe, expect, it } from 'vitest'
import { ACTIONS, secretMatches } from './access.ts'

describe('ACTIONS', () => {
  it('names who may call each action', () => {
    expect(ACTIONS).toEqual({
      test_connection: 'approve', sync_master: 'approve', push: 'approve',
      list_documents: 'any', get_document: 'any',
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
