// Who may call each action of the `autocount` function.
// job = pg_cron with the job secret; approve = accounts_approve; any = accounts_entry or accounts_approve.
// push is 'any' so the person who entered a quotation can send it at once; for every other document the push
// action itself still asks for accounts_approve (index.ts actionPush, with skipsApproval below).
export type Access = 'job' | 'approve' | 'any'

export const ACTIONS: Record<string, Access> = {
  test_connection: 'approve',
  sync_master: 'approve',
  push: 'any',
  list_documents: 'any',
  get_document: 'any',
  open_items: 'any',
  aging: 'any',
  get_party: 'any',
  company_profile: 'any',
  tax_entities: 'any',
  get_tax_entity: 'any',
  statement: 'any',
  dashboard: 'any',
  // Status marks change no ledger figure, so they need no second person (plan Global Constraints).
  set_status: 'any',
  push_queue: 'job',
  sync_job: 'job',
}

/**
 * Whether a document goes to AutoCount without a second person: a quotation, a change to one, the void of one.
 * A quotation changes no ledger figure. SQL holds the same rule (ac_skips_approval): keep the two in step.
 */
export function skipsApproval(docType: unknown, payload: unknown): boolean {
  if (docType === 'quotation') return true
  if (docType !== 'void' && docType !== 'amend') return false
  const target = payload !== null && typeof payload === 'object' ? (payload as Record<string, unknown>).target : null
  return target !== null && typeof target === 'object' && (target as Record<string, unknown>).docType === 'quotation'
}

export interface Caller {
  jobSecretOk: boolean
  hasUser: boolean
  canApprove: boolean
  canEntry: boolean
}

/** Whether a caller may run an action of this access level: 200, 401 (not who it claims) or 403 (no permission). */
export function decide(access: Access, c: Caller): 200 | 401 | 403 {
  if (access === 'job') return c.jobSecretOk ? 200 : 401
  if (!c.hasUser) return 401
  if (c.canApprove) return 200
  return access === 'any' && c.canEntry ? 200 : 403
}

/** Constant-time comparison; an unset or empty secret matches nothing. */
export function secretMatches(given: string | null, expected: string | undefined): boolean {
  if (!given || !expected || given.length !== expected.length) return false
  let diff = 0
  for (let i = 0; i < given.length; i++) diff |= given.charCodeAt(i) ^ expected.charCodeAt(i)
  return diff === 0
}
