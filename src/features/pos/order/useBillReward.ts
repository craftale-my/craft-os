// src/features/pos/order/useBillReward.ts
import { useEffect, useRef, useState } from 'react'
import { fetchBillRewards, type AppliedReward } from './billReward'
import { pointsWord } from './billMember'
import type { ConfirmRequest } from '../shell/ConfirmDialog'

/** What the bill actions need to know of a bill's rewards (loyalty spec §5 "Staff (POS)"). */
export interface BillRewardState {
  enabled: boolean            // the Rewards switch
  applied: AppliedReward[]    // the rewards the bill holds
  birthdayDue: boolean        // pos_bill_rewards lists the birthday dessert only while it is due and unused
}

/** The bill's rewards, read on every refresh (the key useBillMember uses). Per bill: another bill's read is never
 *  shown, and until this bill's first read lands (or when it fails) it is null and Reward is hidden, as when
 *  rewards are off (spec §9 "Front end before SQL"). A background re-read that fails keeps an earlier good read
 *  of the same bill; a read started before a newer one is ignored when it lands. */
export function useBillReward(billId: string | null, refreshKey: unknown) {
  const [state, setState] = useState<{ billId: string; rewards: BillRewardState } | null>(null)
  const seq = useRef(0)
  useEffect(() => {
    if (!billId) return
    const mine = ++seq.current
    fetchBillRewards(billId).then(
      (r) => {
        if (mine !== seq.current) return
        setState({ billId, rewards: { enabled: r.enabled, applied: r.applied, birthdayDue: r.rewards.some((w) => w.kind === 'birthday') } })
      },
      () => { if (mine === seq.current) setState((s) => (s?.billId === billId ? s : null)) },
    )
  }, [billId, refreshKey])
  const rewards = billId && state?.billId === billId ? state.rewards : null
  const applied = rewards?.applied ?? []
  return {
    rewards,
    applied,
    /** billActions' reward flags: Reward while rewards are on, Remove reward once the bill holds one, and Reward
     *  again next to it while the birthday dessert can still join (spec §5) */
    actionFlags: {
      rewardsOn: rewards?.enabled ?? false,
      hasReward: applied.length > 0,
      moreReward: (rewards?.enabled ?? false) && rewards?.birthdayDue === true && !applied.some((a) => a.kind === 'birthday'),
    },
  }
}

/** Remove reward's question (spec §5): "Remove this reward? 150 points go back to the member." */
export function removeRewardConfirm(r: AppliedReward, onConfirm: () => void): ConfirmRequest {
  return {
    title: r.pointsCost > 0 ? `Remove this reward? ${pointsWord(r.pointsCost)} go${r.pointsCost === 1 ? 'es' : ''} back to the member.` : 'Remove this reward?',
    confirmLabel: 'Remove reward',
    onConfirm,
  }
}
