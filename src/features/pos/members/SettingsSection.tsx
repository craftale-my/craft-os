// src/features/pos/members/SettingsSection.tsx
import { useEffect, useState, type FormEvent } from 'react'
import { readableError } from '../checkout/rpcResult'
import ConfirmDialog, { type ConfirmRequest } from '../shell/ConfirmDialog'
import { saveMemberSettings, saveRewardSettings, type MemberSettings } from './membersApi'
import { checkRewardSettings, checkSettings, settingsConfirm } from './membersView'

export const REWARDS_ON_CONFIRM = 'Members will see rewards on the QR page, and members already signed in get their welcome points the next time '
  + 'they open their points. Points given cannot be taken back in bulk.'
export const expiryConfirm = (months: number) =>
  `Members who have not received points for more than ${months} months lose their points at 4:00 am.`
/** Switching Rewards on: with expiry set, the dialog also says when points expire. */
export const rewardsOnConfirm = (months: number) =>
  months > 0 ? `${REWARDS_ON_CONFIRM} Points expire after ${months} months without new points.` : REWARDS_ON_CONFIRM

const input = 'h-10 rounded-lg border border-border-mid bg-card px-3 text-sm'
const btn = 'min-h-10 rounded-lg px-4 text-sm font-medium disabled:opacity-40'

/** The owner's settings: earning and sign-in (member_settings_set) and Craft Rewards (member_reward_settings_set). One
 *  Save sends only the group that changed; the reward fields stay hidden on a server without them. Switching Rewards on,
 *  or starting expiry while Rewards is on, asks first; Cancel saves nothing and keeps the form as edited. The page
 *  reads the settings (member_settings_get) and passes them in: `initial` once loaded, or `loadError`. */
export default function SettingsSection({ initial, loadError }: { initial: MemberSettings | null; loadError: string | null }) {
  const [rate, setRate] = useState('')
  const [qrEnabled, setQrEnabled] = useState(true)
  const [cap, setCap] = useState('')
  const [sentToday, setSentToday] = useState<number | null>(null)
  const [rewardsOn, setRewardsOn] = useState(false)
  const [welcome, setWelcome] = useState('')
  const [returning, setReturning] = useState('')
  const [months, setMonths] = useState('')
  const [saved, setSaved] = useState<MemberSettings | null>(null)   // the last values the server gave
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null)
  const loaded = saved !== null
  const hasRewards = saved !== null && typeof saved.rewardsEnabled === 'boolean'
  const apply = (s: MemberSettings) => {
    setRate(String(s.rate)); setQrEnabled(s.qrEnabled); setCap(String(s.smsDailyCap)); setSentToday(s.smsSentToday)
    setRewardsOn(!!s.rewardsEnabled); setWelcome(String(s.welcomePoints ?? '')); setReturning(String(s.returningPoints ?? ''))
    setMonths(String(s.expiryMonths ?? ''))
    setSaved(s)
  }
  useEffect(() => { if (initial) apply(initial) }, [initial])
  useEffect(() => { if (loadError) setStatus({ ok: false, text: `Could not load the settings: ${loadError}` }) }, [loadError])
  const edit = <T,>(set: (v: T) => void) => (v: T) => { set(v); setStatus(null) }
  const save = async (e: FormEvent) => {
    e.preventDefault()
    if (!saved || busy) return
    const c = checkSettings(rate, cap)
    if ('error' in c) { setStatus({ ok: false, text: c.error }); return }
    const r = hasRewards ? checkRewardSettings(welcome, returning, months) : null
    if (r && 'error' in r) { setStatus({ ok: false, text: r.error }); return }
    const base = { rate: c.rate, qrEnabled, smsDailyCap: c.smsDailyCap }
    const baseChanged = base.rate !== Number(saved.rate) || base.qrEnabled !== saved.qrEnabled || base.smsDailyCap !== Number(saved.smsDailyCap)
    const rewards = r ? { rewardsEnabled: rewardsOn, ...r } : null
    const rewardsChanged = !!rewards && (rewards.rewardsEnabled !== saved.rewardsEnabled || rewards.welcomePoints !== saved.welcomePoints
      || rewards.returningPoints !== saved.returningPoints || rewards.expiryMonths !== saved.expiryMonths)
    const write = async () => {
      setBusy(true); setStatus(null)
      try {
        if (baseChanged) {
          const s = await saveMemberSettings(base)
          // keep the reward fields as typed: they are sent next
          setSaved(s); setRate(String(s.rate)); setQrEnabled(s.qrEnabled); setCap(String(s.smsDailyCap)); setSentToday(s.smsSentToday)
        }
        if (rewards && rewardsChanged) apply(await saveRewardSettings(rewards))
        setStatus({ ok: true, text: 'Saved' })
      } catch (err) { setStatus({ ok: false, text: readableError(err) }) } finally { setBusy(false) }
    }
    const ask = rewards && rewardsChanged ? settingsConfirm(saved, rewards) : null
    if (!ask) { await write(); return }
    setConfirm(ask.kind === 'rewards_on'
      ? { title: 'Switch Rewards on?', message: rewardsOnConfirm(rewards?.expiryMonths ?? 0), confirmLabel: 'Switch on', onConfirm: () => void write() }
      : { title: 'Start points expiry?', message: expiryConfirm(ask.months), confirmLabel: 'Start expiry', onConfirm: () => void write() })
  }
  return (
    <section className="rounded-xl border border-border bg-card p-4" aria-label="Member settings">
      <h2 className="font-semibold">Settings</h2>
      <form noValidate onSubmit={(e) => void save(e)} className="mt-3 flex flex-wrap items-end gap-4">
        <label className="text-sm">
          <span className="block text-xs text-brown-muted">Points per RM 1</span>
          <input type="number" min={0} max={100} step="0.01" value={rate} disabled={!loaded}
            onChange={(e) => edit(setRate)(e.target.value)} className={`${input} w-28`} />
        </label>
        <label className="flex h-10 items-center gap-2 text-sm">
          <input type="checkbox" role="switch" checked={qrEnabled} disabled={!loaded}
            onChange={(e) => edit(setQrEnabled)(e.target.checked)} />
          Members on QR page
        </label>
        <label className="text-sm">
          <span className="block text-xs text-brown-muted">Sign-in codes per day</span>
          <input type="number" min={0} max={100000} step="1" value={cap} disabled={!loaded}
            onChange={(e) => edit(setCap)(e.target.value)} className={`${input} w-28`} />
        </label>
        {hasRewards && (
          <>
            <label className="flex h-10 items-center gap-2 text-sm">
              <input type="checkbox" role="switch" checked={rewardsOn} disabled={busy}
                onChange={(e) => edit(setRewardsOn)(e.target.checked)} />
              Rewards
            </label>
            <label className="text-sm">
              <span className="block text-xs text-brown-muted">Welcome points</span>
              <input type="number" min={0} max={10000} step="1" value={welcome} disabled={busy}
                onChange={(e) => edit(setWelcome)(e.target.value)} className={`${input} w-28`} />
            </label>
            <label className="text-sm">
              <span className="block text-xs text-brown-muted">Returning member points</span>
              <input type="number" min={0} max={10000} step="1" value={returning} disabled={busy}
                onChange={(e) => edit(setReturning)(e.target.value)} className={`${input} w-28`} />
            </label>
            <div className="text-sm">
              <label>
                <span className="block text-xs text-brown-muted">Points expire after (months)</span>
                <input type="number" min={0} max={120} step="1" value={months} disabled={busy} aria-describedby="member-expiry-note"
                  onChange={(e) => edit(setMonths)(e.target.value)} className={`${input} w-28`} />
              </label>
              <span id="member-expiry-note" className="ml-2 text-xs text-brown-muted">0 = never</span>
            </div>
          </>
        )}
        <button type="submit" disabled={!loaded || busy} className={`${btn} bg-brown-btn text-white hover:bg-brown-btn-hover`}>{busy ? 'Saving…' : 'Save'}</button>
      </form>
      {sentToday !== null && <p className="mt-2 text-xs text-brown-muted">Codes sent today: {sentToday}</p>}
      {status && <p role={status.ok ? 'status' : 'alert'} className={`mt-2 text-sm ${status.ok ? 'text-green-800' : 'text-red-700'}`}>{status.text}</p>}
      {confirm && (
        <ConfirmDialog {...confirm} busy={busy} onCancel={() => setConfirm(null)}
          onConfirm={() => { const c = confirm; setConfirm(null); c.onConfirm() }} />
      )}
    </section>
  )
}
