import { describe, expect, it } from 'vitest'
import { CODE_SECONDS, MONTHS, clock, codeSecondsLeft, earnEstimate, entryWords, progress, rewardDetail, secondsLeft } from './rewards'
import type { MemberEntry, MemberReward } from './memberApi'

const r: MemberReward = { id: 'r1', name: 'Any drink', kind: 'points', pointsCost: 150, ready: true, missing: 0, slots: [] }

describe('rewards', () => {
  it('shows how far the next reward is', () => {
    expect(progress(128, { name: 'Any drink', missing: 22 })).toEqual({ fraction: 128 / 150, text: '22 pts to Any drink' })
    expect(progress(400, null)).toEqual({ fraction: 1, text: 'You can use any reward.' })
    expect(progress(0, { name: 'RM 3 off a drink', missing: 50 }).fraction).toBe(0)
  })
  it('describes a reward by its caps', () => {
    expect(rewardDetail({ ...r, slots: [{ slotNo: 1, label: 'Drink', capSen: 1800 }] })).toBe('Up to RM 18')
    expect(rewardDetail({ ...r, slots: [{ slotNo: 1, label: 'Drink', capSen: 300 }] })).toBe('Up to RM 3')
    expect(rewardDetail({ ...r, slots: [{ slotNo: 1, label: 'Drink', capSen: 1850 }] })).toBe('Up to RM 18.50')
    expect(rewardDetail({ ...r, slots: [{ slotNo: 1, label: 'Drink', capSen: 1800 }, { slotNo: 2, label: 'Cake', capSen: 1800 }] }))
      .toBe('Drink and cake, up to RM 18 each')
    expect(rewardDetail({ ...r, kind: 'birthday' })).toBe('With any purchase')
  })
  it('two slots with different caps name each cap', () => {
    expect(rewardDetail({ ...r, slots: [{ slotNo: 1, label: 'Drink', capSen: 1800 }, { slotNo: 2, label: 'Cake', capSen: 1600 }] }))
      .toBe('Up to RM 18 + Up to RM 16')
  })
  it('names the new ledger kinds', () => {
    const e: MemberEntry = { at: '2026-12-06T04:00:00Z', branchName: 'Craft Cafe Cheras', points: 30, kind: 'bonus', reason: 'welcome' }
    expect(entryWords(e)).toBe('Welcome bonus')
    expect(entryWords({ ...e, reason: 'returning' })).toBe('Welcome back bonus')
    expect(entryWords({ ...e, kind: 'redeem', reason: 'Any drink', points: -150 })).toBe('Any drink')
    expect(entryWords({ ...e, kind: 'redeem', reason: null, points: -150 })).toBe('Reward')
    expect(entryWords({ ...e, kind: 'redeem_return', reason: 'Any drink', points: 150 })).toBe('Reward returned')
    expect(entryWords({ ...e, kind: 'expire', reason: null, points: -64 })).toBe('Points expired')
  })
  it('earn, refund and adjust keep the words the sheet shows today: the outlet, or nothing', () => {
    const e: MemberEntry = { at: '2026-12-06T04:00:00Z', branchName: 'Craft Cafe Cheras', points: 42, kind: 'earn', reason: null }
    expect(entryWords(e)).toBe('Craft Cafe Cheras')
    expect(entryWords({ ...e, kind: 'refund', points: -5 })).toBe('Craft Cafe Cheras')
    expect(entryWords({ ...e, kind: 'refund', branchName: null, points: -5 })).toBe('')
    expect(entryWords({ ...e, kind: 'adjust', branchName: null, points: 10 })).toBe('')
  })
  it('estimates what an order earns', () => {
    expect(earnEstimate(3000, 1)).toBe(30); expect(earnEstimate(1499, 1)).toBe(14); expect(earnEstimate(3000, 0)).toBe(0)
  })
  it('counts a code down', () => {
    expect(secondsLeft('2026-12-09T10:05:00Z', Date.parse('2026-12-09T10:00:01Z'))).toBe(299)
    expect(secondsLeft('2026-12-09T10:05:00Z', Date.parse('2026-12-09T10:06:00Z'))).toBe(0)
    expect(clock(299)).toBe('4:59'); expect(clock(5)).toBe('0:05')
  })
  it('a phone clock that is off still counts down from at most 5:00', () => {
    const got = Date.parse('2026-12-09T10:00:00Z')
    // the phone's clock is right: the server's expiry counts
    expect(codeSecondsLeft('2026-12-09T10:05:00Z', got, got + 1000)).toBe(299)
    // the phone is 3 minutes behind: never more than 5:00 from when the code arrived
    expect(codeSecondsLeft('2026-12-09T10:05:00Z', got - 180_000, got - 180_000)).toBe(CODE_SECONDS)
    // the phone is 10 minutes ahead: the code was just made, so it counts 5:00 from its arrival
    expect(codeSecondsLeft('2026-12-09T10:05:00Z', got + 600_000, got + 600_000 + 2000)).toBe(298)
    expect(codeSecondsLeft('2026-12-09T10:05:00Z', got + 600_000, got + 600_000 + 400_000)).toBe(0)
  })
  it('names the months', () => {
    expect(MONTHS.length).toBe(12); expect(MONTHS[0]).toBe('January'); expect(MONTHS[2]).toBe('March'); expect(MONTHS[11]).toBe('December')
  })
})
