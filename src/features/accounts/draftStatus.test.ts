import { describe, expect, it } from 'vitest'
import { STATUS_LABEL, STATUS_TONE, canApprove, canEdit, canResolve, canRetry } from './draftStatus'
import type { AcDraft, DraftStatus } from './types'

const d = (status: DraftStatus, over: Partial<AcDraft> = {}) =>
  ({ id: 'x', status, created_by: 'me', fail_kind: null, ...over }) as AcDraft

describe('draft status rules', () => {
  it('labels every status', () => {
    expect(STATUS_LABEL).toEqual({
      draft: 'Draft', submitted: 'Awaiting approval', approved: 'Sending', pushing: 'Sending',
      posted: 'Posted', failed: 'Push failed', unknown: 'Checking AutoCount', needs_review: 'Needs checking', rejected: 'Rejected',
    })
    expect(STATUS_TONE.needs_review).toBe('danger')
    expect(STATUS_TONE.posted).toBe('success')
    expect(STATUS_TONE.failed).toBe('danger')
    expect(STATUS_TONE.rejected).toBe('danger')
  })

  it('lets only the person who entered it edit, and only before approval or after a failure', () => {
    expect(canEdit(d('draft'), 'me')).toBe(true)
    expect(canEdit(d('rejected'), 'me')).toBe(true)
    expect(canEdit(d('failed'), 'me')).toBe(true)
    expect(canEdit(d('submitted'), 'me')).toBe(false)
    expect(canEdit(d('posted'), 'me')).toBe(false)
    expect(canEdit(d('draft'), 'someone-else')).toBe(false)
  })

  it('never offers approval of your own document', () => {
    expect(canApprove(d('submitted'), 'someone-else')).toBe(true)
    expect(canApprove(d('submitted'), 'me')).toBe(false)
    expect(canApprove(d('draft'), 'someone-else')).toBe(false)
  })

  it('offers a retry only after an API key failure', () => {
    expect(canRetry(d('failed', { fail_kind: 'auth' }))).toBe(true)
    expect(canRetry(d('failed', { fail_kind: 'validation' }))).toBe(false)
    expect(canRetry(d('unknown'))).toBe(false)
    expect(canRetry(d('needs_review'))).toBe(false)
  })

  it('offers resolving only for a document that needs checking, and never editing it', () => {
    expect(canResolve(d('needs_review'))).toBe(true)
    expect(canResolve(d('unknown'))).toBe(false)
    expect(canResolve(d('failed'))).toBe(false)
    expect(canEdit(d('needs_review'), 'me')).toBe(false)
  })
})
