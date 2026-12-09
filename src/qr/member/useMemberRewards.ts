/** Craft Rewards state of the member sheet (spec 2026-12-09-loyalty-rewards-design.md §5 Guest, §6): the rewards
 *  list, starting and cancelling a code, and noticing that the cashier used it.
 *  - `on` only once the list's first reply says `enabled: true` (until then the sheet shows the balance as before).
 *  - The list is read on open, whenever the balance moves, after a birthday save and after a refused start.
 *  - A start reply that lands after the view or the token changed (or the sheet closed) is dropped; if the server
 *    made a code for it, that code is cancelled, so no live code is left unseen.
 *  - While a code shows: the balance is read every 5 s until a minute after the code expired, then the list once
 *    more; the list is also read when the page comes back into view. The sheet returns to the balance when a new
 *    balance differs from the one the code started from (the fresher of the member read and the list), or — for the
 *    birthday dessert, which moves no points — when the list says it was used. */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { BirthdayReply, MemberApi, MemberMe, MemberReward, MemberRewards, RedeemReason, RedeemStart } from './memberApi'
import type { Member } from './useMember'
import { codeSecondsLeft } from './rewards'

const REDEEM_TEXT: Record<RedeemReason, string> = {
  not_enough: 'You need more points for this one.',
  not_due: 'Your birthday dessert is not ready yet.',
  off: 'That reward is not available right now.',
  unknown_reward: 'That reward is not available right now.',
  network: 'No connection. Try again.',
}
/** while a code shows, the balance is read this often, until a minute after the code expired */
export const POLL_MS = 5000
export const POLL_AFTER_EXPIRY_MS = 60_000

export type RewardsView = 'balance' | 'list' | 'code'
/** a code on screen: `points` the balance it started from, `me` the member read it saw, `gotAt` this phone's time */
export type Redeem = { start: RedeemStart & { ok: true }; reward: MemberReward; points: number; me: MemberMe | null; gotAt: number }
type Loaded = { token: string; rewards: MemberRewards; at: number }
export type RewardsApi = Pick<MemberApi, 'memberRewards' | 'redeemStart' | 'redeemCancel' | 'setBirthday'>

export function useMemberRewards({ api, member, active, now }: {
  api: RewardsApi
  member: Member
  /** the sheet shows the signed-in view */
  active: boolean
  now: () => number
}) {
  const { token, me } = member
  const mePoints = me?.points
  const wants = active && me?.rewardsEnabled === true && token !== null
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const rewards = loaded && loaded.token === token ? loaded.rewards : null   // never another token's list
  const [reload, setReload] = useState(0)
  const [view, setViewState] = useState<RewardsView>('balance')
  const [redeem, setRedeem] = useState<Redeem | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [starting, setStarting] = useState(false)
  const startingRef = useRef(false)
  const memberRef = useRef(member)
  const loadedRef = useRef(loaded)
  const viewRef = useRef(view)
  const tokenRef = useRef(token)
  const mounted = useRef(true)
  const meAt = useRef(0)                                              // when this phone last got a member read
  useEffect(() => { memberRef.current = member; loadedRef.current = loaded })
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  useEffect(() => { meAt.current = now() }, [me, now])
  const setView = useCallback((v: RewardsView) => { viewRef.current = v; setViewState(v) }, [])
  const toBalance = useCallback(() => { setRedeem(null); setView('balance') }, [setView])

  // another token here (another tab signed in): no code or list of the one before
  useEffect(() => {
    if (tokenRef.current === token) return
    tokenRef.current = token
    setError(null); toBalance()
  }, [token, toBalance])

  // the list; a dead token signs out quietly; a failed read leaves the balance as before
  useEffect(() => {
    if (!wants || !token) return
    let live = true
    api.memberRewards(token).then((r) => {
      if (!live) return
      if (r === null) { memberRef.current.forget(token); return }
      setLoaded({ token, rewards: r, at: now() })
    }, () => { /* the next balance move or open reads it again */ })
    return () => { live = false }
  }, [api, wants, token, mePoints, reload, now])

  const pick = useCallback(async (reward: MemberReward) => {
    if (startingRef.current || !token) return                      // a double tap starts one code
    const fromView = viewRef.current
    startingRef.current = true; setStarting(true); setError(null)
    let r: RedeemStart | null
    try { r = await api.redeemStart(token, reward.id) } catch { r = { ok: false, reason: 'network' } } finally {
      startingRef.current = false
      if (mounted.current) setStarting(false)
    }
    if (!mounted.current || viewRef.current !== fromView || tokenRef.current !== token) {
      // the guest left before the reply: a code nobody sees must not stay live
      if (r?.ok) api.redeemCancel(token).catch(() => { /* it stops working by itself in 5 minutes */ })
      return
    }
    if (r === null) { memberRef.current.forget(token); return }
    if (!r.ok) {
      setRedeem(null); setError(REDEEM_TEXT[r.reason]); setView('list')
      setReload((n) => n + 1)                                       // the balance or the rewards may have changed
      return
    }
    const m = memberRef.current.me
    const l = loadedRef.current && loadedRef.current.token === token ? loadedRef.current : null
    // a tie (same millisecond) goes to the list: it is read after, and because of, that member read
    const points = l && (m === null || l.at >= meAt.current) ? l.rewards.points : (m?.points ?? 0)
    setRedeem({ start: r, reward, points, me: m, gotAt: now() })
    setView('code')
  }, [api, token, now, setView])

  const cancelCode = useCallback(() => {
    if (startingRef.current) return
    setRedeem(null); setView('list')
    if (token) api.redeemCancel(token).catch(() => { /* it stops working by itself in 5 minutes */ })
  }, [api, token, setView])

  const saveBirthday = useCallback(async (day: number, month: number): Promise<BirthdayReply | { ok: false; reason: 'network' }> => {
    if (!token) return { ok: false, reason: 'network' }
    let r: BirthdayReply | null
    try { r = await api.setBirthday(token, day, month) } catch { return { ok: false, reason: 'network' } }
    if (r === null) { memberRef.current.forget(token); return { ok: false, reason: 'network' } }
    if (r.ok || r.reason === 'already_set') setReload((n) => n + 1)
    return r
  }, [api, token])

  // while the code shows: the balance every 5 s; the list for the birthday dessert, at the end, and on coming back
  useEffect(() => {
    if (view !== 'code' || !redeem || !token) return
    let live = true
    const readList = () => {
      api.memberRewards(token).then((r) => {
        if (!live || !r) return
        const used = redeem.reward.kind === 'birthday' ? r.birthday.used : r.points !== redeem.points
        if (used) { setLoaded({ token, rewards: r, at: now() }); toBalance() }
      }, () => { /* the next read */ })
    }
    const stopAt = redeem.gotAt + codeSecondsLeft(redeem.start.expiresAt, redeem.gotAt, redeem.gotAt) * 1000 + POLL_AFTER_EXPIRY_MS
    const timer = setInterval(() => {
      if (now() > stopAt) { clearInterval(timer); readList(); return }
      void memberRef.current.refresh()
      if (redeem.reward.kind === 'birthday') readList()
    }, POLL_MS)
    const onVis = () => { if (document.visibilityState === 'visible') readList() }
    document.addEventListener('visibilitychange', onVis)
    return () => { live = false; clearInterval(timer); document.removeEventListener('visibilitychange', onVis) }
  }, [api, view, redeem, token, now, toBalance])

  // a new member read with a balance other than the one the code started from: the cashier applied it
  useEffect(() => {
    if (view === 'code' && redeem && me && me !== redeem.me && me.points !== redeem.points) toBalance()
  }, [view, redeem, me, toBalance])

  return {
    /** the rewards views are shown */
    on: wants && rewards?.enabled === true,
    rewards, view, redeem, error, starting,
    openList: useCallback(() => { setError(null); setView('list') }, [setView]),
    back: useCallback(() => { if (startingRef.current) return; setError(null); setView('balance') }, [setView]),
    pick, cancelCode, saveBirthday,
    newCode: useCallback(() => { if (redeem) void pick(redeem.reward) }, [redeem, pick]),
  }
}
