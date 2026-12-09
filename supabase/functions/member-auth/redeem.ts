// redeem_send: the cashier's POS asks for a reward code to go to the member's WhatsApp. The redemption id
// (from pos_reward_send) is the capability; this function never sees a staff JWT. SQL picks the code's
// owner and number (member_redeem_code_set); the code and the number are never logged.

import type { Deps } from './handler.ts'
import { REAL_PROVIDERS } from './handler.ts'
import { makeCode as makeCodeReal, maskForLog, selectProvider, SendFailure } from './logic.ts'

export type RedeemReply = { ok: true } | { ok: false; reason: 'gone' | 'busy' | 'unavailable' }

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

export async function redeemSend(deps: Deps, log: NonNullable<Deps['log']>, redemptionId: string): Promise<RedeemReply> {
  const provider = selectProvider(deps.env, deps.realProviders ?? REAL_PROVIDERS)
  if (!provider) { log.error('member-auth: no code provider for redeem_send'); return { ok: false, reason: 'unavailable' } }
  const code = (deps.makeCode ?? makeCodeReal)()
  const { data, error } = await deps.rpc('member_redeem_code_set', {
    p_redemption_id: redemptionId, p_code: code, p_keep_dev: provider.kind === 'log',
  })
  if (error) { log.error('member_redeem_code_set', error.message); return { ok: false, reason: 'unavailable' } }
  const d = data as { status?: string; phone?: string } | null
  if (d?.status === 'cap') return { ok: false, reason: 'busy' }
  if (d?.status !== 'ok' || typeof d.phone !== 'string') return { ok: false, reason: 'gone' }
  try {
    await provider.sendCode(d.phone, code)
  } catch (e) {
    const reason = e instanceof SendFailure && e.reason === 'busy' ? 'busy' : 'unavailable'
    // a SendFailure's detail holds only status / codes / trace id; any other message may echo the number
    // or the code, so it is not logged
    const what = e instanceof SendFailure ? e.detail : 'error'
    log.error('redeem sendCode', provider.name, maskForLog(d.phone), reason, what)
    const { error: voidErr } = await deps.rpc('member_redeem_code_void', { p_redemption_id: redemptionId })
    if (voidErr) log.error('member_redeem_code_void', voidErr.message)
    return { ok: false, reason }
  }
  return { ok: true }
}
