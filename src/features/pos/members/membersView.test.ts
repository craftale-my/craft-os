import { describe, expect, it } from 'vitest'
import {
  billOrReason, birthdayProblem, birthdayText, capSen, checkAdjust, checkRewardSettings, checkSettings, dateMy, dateTimeMy, draftToReward, importSummary,
  firstColumn, kindLabel, listSummary, settingsConfirm, newRewardDraft, rewardProblem, rewardToDraft, rmInput, rmShort, searchDigits, signedPoints, splitPhones, type RewardDraft,
} from './membersView'

describe('membersView', () => {
  it('dates in Malaysia time', () => {
    expect(dateMy('2026-11-22T17:30:00Z')).toBe('23 Nov 2026')
    expect(dateMy(null)).toBe('—')
    expect(dateTimeMy('2026-11-23T06:05:00Z')).toBe('23 Nov 2026, 14:05')
  })
  it('signed points and the bill / reason cell', () => {
    expect(signedPoints(42)).toBe('+42')
    expect(signedPoints(-5)).toBe('−5')
    expect(billOrReason({ billNo: '261123-001', reason: null })).toBe('261123-001')
    expect(billOrReason({ billNo: null, reason: 'Missed at the counter' })).toBe('Missed at the counter')
    expect(billOrReason({ billNo: null, reason: null })).toBe('—')
  })
  it('search keeps digits only', () => {
    expect(searchDigits('+60 12-345')).toBe('6012345')
  })
  it('adjust: a whole number, not 0, within the limit, and a reason', () => {
    expect(checkAdjust('20', 'Birthday')).toEqual({ points: 20 })
    expect(checkAdjust('20', 'x'.repeat(200))).toEqual({ points: 20 })
    expect(checkAdjust('20', 'x'.repeat(201))).toEqual({ error: 'Keep the reason to 200 characters.' })
    expect(checkAdjust('+20', 'x')).toEqual({ points: 20 })
    expect(checkAdjust('-15', 'x')).toEqual({ points: -15 })
    expect(checkAdjust('−15', 'x')).toEqual({ points: -15 })
    expect(checkAdjust('', 'x')).toEqual({ error: 'Enter a whole number of points, like 20 or -20.' })
    expect(checkAdjust('1.5', 'x')).toEqual({ error: 'Enter a whole number of points, like 20 or -20.' })
    expect(checkAdjust('0', 'x')).toEqual({ error: 'Enter a number of points between -100000 and 100000, not 0.' })
    expect(checkAdjust('100001', 'x')).toEqual({ error: 'Enter a number of points between -100000 and 100000, not 0.' })
    expect(checkAdjust('5', '   ')).toEqual({ error: 'A reason is required.' })
  })
  it('settings: rate 0–100 with two decimals, a whole sign-in code cap 0–100000', () => {
    expect(checkSettings('1', '300')).toEqual({ rate: 1, smsDailyCap: 300 })
    expect(checkSettings('1.1', '0')).toEqual({ rate: 1.1, smsDailyCap: 0 })
    expect(checkSettings('100', '100000')).toEqual({ rate: 100, smsDailyCap: 100000 })
    for (const r of ['', '-1', '101', '1.234', 'x']) expect(checkSettings(r, '300')).toEqual({ error: 'Points per RM 1 must be a number from 0 to 100.' })
    for (const c of ['', '-1', '1.5', '100001']) expect(checkSettings('1', c)).toEqual({ error: 'Sign-in codes per day must be a whole number from 0 to 100000.' })
  })
})

describe('membersView — rewards', () => {
  const valid: RewardDraft = {
    id: null, name: 'Any drink', kind: 'points', points: '150', sortOrder: 2, isActive: true,
    slots: [{ slotNo: 1, label: 'Drink', cap: '18', categoryIds: ['c1'] }],
  }
  it('ledger words for the new kinds', () => {
    expect(kindLabel('bonus')).toBe('Bonus')
    expect(kindLabel('redeem')).toBe('Reward')
    expect(kindLabel('redeem_return')).toBe('Reward returned')
    expect(kindLabel('expire')).toBe('Expired')
    expect(kindLabel('earn')).toBe('Earned')
    expect(kindLabel('something_new')).toBe('something_new')
  })
  it('rewardProblem: name, points, items, caps, categories', () => {
    expect(rewardProblem({ ...valid, name: '' })).toBe('Enter a name')
    expect(rewardProblem({ ...valid, name: '   ' })).toBe('Enter a name')
    expect(rewardProblem({ ...valid, name: 'x'.repeat(41) })).toBe('Keep the name to 40 characters.')
    for (const p of ['0', '', '1.5', '-3', 'x']) expect(rewardProblem({ ...valid, points: p })).toBe('Enter the points')
    expect(rewardProblem({ ...valid, points: '100001' })).toBe('Enter a smaller number.')
    expect(rewardProblem({ ...valid, points: '100000' })).toBeNull()
    expect(rewardProblem({ ...valid, slots: [{ ...valid.slots[0], categoryIds: [] }] })).toBe('Choose at least one category')
    for (const c of ['0', '', '0.00', 'x', '-1', '1.234']) {
      expect(rewardProblem({ ...valid, slots: [{ ...valid.slots[0], cap: c }] })).toBe('Enter an amount above RM 0.00')
    }
    expect(rewardProblem({ ...valid, slots: [{ ...valid.slots[0], cap: '1000.01' }] })).toBe('Enter a smaller number.')
    expect(rewardProblem({ ...valid, slots: [{ ...valid.slots[0], cap: '1000' }] })).toBeNull()
    expect(rewardProblem({ ...valid, slots: [{ ...valid.slots[0], label: ' ' }] })).toBe('Enter a label for each item')
    expect(rewardProblem({ ...valid, slots: [{ ...valid.slots[0], label: 'x'.repeat(31) }] })).toBe('Keep each label to 30 characters.')
    expect(rewardProblem(valid)).toBeNull()
  })
  it('rewardProblem: the birthday reward has no points and exactly one item', () => {
    const bday: RewardDraft = { ...valid, id: 'b', kind: 'birthday', name: 'Birthday dessert', points: '' }
    expect(rewardProblem(bday)).toBeNull()
    expect(rewardProblem({ ...bday, slots: [...bday.slots, { slotNo: 2, label: 'Cake', cap: '18', categoryIds: ['c2'] }] }))
      .toBe('The birthday dessert has one item.')
  })
  it('caps: RM typed, sen stored, no float error', () => {
    expect(capSen('18')).toBe(1800)
    expect(capSen('0.29')).toBe(29)
    expect(capSen('1.1')).toBe(110)
    expect(capSen('.5')).toBe(50)
    expect(capSen(' 18.50 ')).toBe(1850)
    expect(capSen('1,5')).toBeNull()
    expect(capSen('RM 3')).toBeNull()
    expect(rmInput(1800)).toBe('18')
    expect(rmInput(1850)).toBe('18.50')
    expect(rmInput(29)).toBe('0.29')
    expect(rmShort(1800)).toBe('RM 18')
    expect(rmShort(350)).toBe('RM 3.50')
    expect(capSen('00000001.50')).toBe(150)
    expect(capSen('0000000000')).toBe(0)
  })
  it('a draft round-trips to the server shape, trimmed, caps in sen', () => {
    const r = draftToReward({ ...valid, name: ' Any drink ', slots: [{ slotNo: 1, label: ' Drink ', cap: '18', categoryIds: ['c1', 'c1', 'c2'] }] })
    expect(r).toEqual({ id: null, name: 'Any drink', kind: 'points', pointsCost: 150, sortOrder: 2, isActive: true,
      slots: [{ slotNo: 1, label: 'Drink', capSen: 1800, categoryIds: ['c1', 'c2'] }] })
    expect(rewardToDraft(r)).toEqual({ ...valid, slots: [{ ...valid.slots[0], categoryIds: ['c1', 'c2'] }] })
    const b = draftToReward({ ...valid, kind: 'birthday', points: '' })
    expect(b.pointsCost).toBe(0)
  })
  it('a new reward: empty, one item, after the last', () => {
    expect(newRewardDraft([{ sortOrder: 0 }, { sortOrder: 3 }])).toEqual({
      id: null, name: '', kind: 'points', points: '', sortOrder: 4, isActive: true,
      slots: [{ slotNo: 1, label: '', cap: '', categoryIds: [] }],
    })
    expect(newRewardDraft([]).sortOrder).toBe(1)
  })
  it('splitPhones: one per line or comma, blanks dropped, nothing else changed', () => {
    expect(splitPhones('012-345 6789\n\n 0111 2345678 ,0198765432')).toEqual(['012-345 6789', '0111 2345678', '0198765432'])
    expect(splitPhones('a\r\nb;c\td')).toEqual(['a', 'b', 'c', 'd'])
    expect(splitPhones('  \n , ')).toEqual([])
  })
  it('import and list summaries', () => {
    expect(importSummary({ accepted: 1, refused: 1, total: 1, joined: 0 })).toBe('1 accepted, 1 not a valid number. 1 on the list, 0 have joined.')
    expect(importSummary({ accepted: 3, refused: 2, total: 40, joined: 1 })).toBe('3 accepted, 2 not valid numbers. 40 on the list, 1 has joined.')
    expect(listSummary({ total: 0, joined: 0 })).toBe('0 on the list, 0 have joined.')
  })
  it('reward settings: whole numbers in the server\'s ranges, with its sentences', () => {
    expect(checkRewardSettings('30', '50', '12')).toEqual({ welcomePoints: 30, returningPoints: 50, expiryMonths: 12 })
    expect(checkRewardSettings('0', '10000', '0')).toEqual({ welcomePoints: 0, returningPoints: 10000, expiryMonths: 0 })
    for (const w of ['', '-1', '10001', '1.5', 'x']) expect(checkRewardSettings(w, '50', '12')).toEqual({ error: 'Welcome points must be between 0 and 10000.' })
    for (const r of ['', '10001']) expect(checkRewardSettings('30', r, '12')).toEqual({ error: 'Returning member points must be between 0 and 10000.' })
    for (const m of ['', '121', '1.5']) expect(checkRewardSettings('30', '50', m)).toEqual({ error: 'Points expire after 0 to 120 months.' })
  })
  it('birthday words and the real-date check', () => {
    expect(birthdayText(14, 3)).toBe('14 March')
    expect(birthdayText(null, null)).toBeNull()
    expect(birthdayProblem(29, 2)).toBeNull()
    expect(birthdayProblem(31, 4)).toBe('That birthday is not a real date.')
    expect(birthdayProblem(0, 1)).toBe('That birthday is not a real date.')
  })
})

describe('membersView — review fixes', () => {
  it('bonus rows say Welcome / Returning member; other reasons stay as they are', () => {
    expect(billOrReason({ kind: 'bonus', billNo: null, reason: 'welcome' })).toBe('Welcome')
    expect(billOrReason({ kind: 'bonus', billNo: null, reason: 'returning' })).toBe('Returning member')
    expect(billOrReason({ kind: 'adjust', billNo: null, reason: 'welcome' })).toBe('welcome')
    expect(billOrReason({ kind: 'redeem', billNo: '261209-001', reason: 'Any drink' })).toBe('261209-001 · Any drink')
  })
  it('settingsConfirm: Rewards off → on first; then expiry 0 → N while Rewards stays on', () => {
    const saved = { rewardsEnabled: false, expiryMonths: 0 }
    expect(settingsConfirm(saved, { rewardsEnabled: true, expiryMonths: 12 })).toEqual({ kind: 'rewards_on' })
    expect(settingsConfirm(saved, { rewardsEnabled: false, expiryMonths: 12 })).toBeNull()
    expect(settingsConfirm({ rewardsEnabled: true, expiryMonths: 0 }, { rewardsEnabled: true, expiryMonths: 6 })).toEqual({ kind: 'expiry_on', months: 6 })
    expect(settingsConfirm({ rewardsEnabled: true, expiryMonths: 12 }, { rewardsEnabled: true, expiryMonths: 6 })).toBeNull()
    expect(settingsConfirm({ rewardsEnabled: true, expiryMonths: 0 }, { rewardsEnabled: true, expiryMonths: 0 })).toBeNull()
    expect(settingsConfirm({ rewardsEnabled: true, expiryMonths: 0 }, { rewardsEnabled: false, expiryMonths: 6 })).toBeNull()
  })
  it('firstColumn: an uploaded file with several columns keeps the first; one column is left alone', () => {
    expect(firstColumn('"0123456789",Ali,5\n0198765432;Mei\n\n0111\t2345678')).toBe('0123456789\n0198765432\n\n0111')
    expect(firstColumn('0123456789\n0198765432\n')).toBe('0123456789\n0198765432\n')
  })
})
