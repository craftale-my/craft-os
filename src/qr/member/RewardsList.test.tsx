// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import RewardsList from './RewardsList'
import type { MemberReward, MemberRewards } from './memberApi'

afterEach(cleanup)

const small: MemberReward = { id: 'r1', name: 'RM 3 off a drink', kind: 'points', pointsCost: 50, ready: true, missing: 0, slots: [{ slotNo: 1, label: 'Drink', capSen: 300 }] }
const drink: MemberReward = { id: 'r2', name: 'Any drink', kind: 'points', pointsCost: 150, ready: false, missing: 22, slots: [{ slotNo: 1, label: 'Drink', capSen: 1800 }] }
const cake: MemberReward = { id: 'r3', name: 'Drink + cake', kind: 'points', pointsCost: 300, ready: false, missing: 172,
  slots: [{ slotNo: 1, label: 'Drink', capSen: 1800 }, { slotNo: 2, label: 'Cake', capSen: 1800 }] }
const dessert: MemberReward = { id: 'r4', name: 'Birthday dessert', kind: 'birthday', pointsCost: 0, ready: true, missing: 0, slots: [{ slotNo: 1, label: 'Dessert', capSen: 1800 }] }
const list = (over: Partial<MemberRewards> = {}): MemberRewards => ({
  enabled: true, points: 128, rewards: [small, drink, cake],
  birthday: { set: false, day: null, month: null, due: false, used: false },
  next: { name: 'Any drink', missing: 22 }, ...over,
})
const noBirthday = vi.fn(async () => ({ ok: true as const }))

describe('RewardsList', () => {
  it('a ready reward is a button with Ready, its points and its detail; picking it hands it over', () => {
    const onPick = vi.fn()
    render(<RewardsList rewards={list()} onPick={onPick} onBirthday={noBirthday} />)
    const b = screen.getByRole('button', { name: /RM 3 off a drink/ })
    expect(b.textContent).toContain('Ready')
    expect(b.textContent).toContain('50 pts')
    expect(b.textContent).toContain('Up to RM 3')
    fireEvent.click(b)
    expect(onPick).toHaveBeenCalledWith(small)
  })
  it('a reward the balance does not cover is not a button and shows how many more', () => {
    render(<RewardsList rewards={list()} onPick={() => {}} onBirthday={noBirthday} />)
    expect(screen.queryByRole('button', { name: /Any drink/ })).toBeNull()
    expect(screen.getByText('22 more')).toBeTruthy()
    expect(screen.getByText('Drink and cake, up to RM 18 each')).toBeTruthy()
    expect(screen.getByText('172 more')).toBeTruthy()
  })
  it('busy: the ready rewards wait', () => {
    render(<RewardsList rewards={list()} busy onPick={() => {}} onBirthday={noBirthday} />)
    expect((screen.getByRole('button', { name: /RM 3 off a drink/ }) as HTMLButtonElement).disabled).toBe(true)
  })
  it('no rewards at all', () => {
    render(<RewardsList rewards={list({ rewards: [], next: null })} onPick={() => {}} onBirthday={noBirthday} />)
    expect(screen.getByText('No rewards right now.')).toBeTruthy()
  })

  describe('under BIRTHDAY', () => {
    it('the label', () => {
      render(<RewardsList rewards={list()} onPick={() => {}} onBirthday={noBirthday} />)
      const label = screen.getByRole('heading', { name: 'Birthday' })
      expect(label.className).toContain('uppercase')
    })
    it('not set: Add your birthday opens the field; a save closes it', async () => {
      const onBirthday = vi.fn(async () => ({ ok: true as const }))
      render(<RewardsList rewards={list()} onPick={() => {}} onBirthday={onBirthday} />)
      expect(screen.queryByLabelText('Day')).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: 'Add your birthday' }))
      fireEvent.change(screen.getByLabelText('Day'), { target: { value: '14' } })
      fireEvent.change(screen.getByLabelText('Month'), { target: { value: '3' } })
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })) })
      expect(onBirthday).toHaveBeenCalledWith(14, 3)
      expect(screen.queryByLabelText('Day')).toBeNull()
    })
    it('not set: Cancel closes the field', () => {
      render(<RewardsList rewards={list()} onPick={() => {}} onBirthday={noBirthday} />)
      fireEvent.click(screen.getByRole('button', { name: 'Add your birthday' }))
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
      expect(screen.queryByLabelText('Day')).toBeNull()
      expect(screen.getByRole('button', { name: 'Add your birthday' })).toBeTruthy()
    })
    it('set and due: the birthday dessert is a ready row', () => {
      const onPick = vi.fn()
      render(<RewardsList rewards={list({ rewards: [small, drink, cake, dessert], birthday: { set: true, day: 9, month: 12, due: true, used: false } })}
        onPick={onPick} onBirthday={noBirthday} />)
      const b = screen.getByRole('button', { name: /Birthday dessert/ })
      expect(b.textContent).toContain('With any purchase')
      expect(b.textContent).toContain('Ready')
      fireEvent.click(b)
      expect(onPick).toHaveBeenCalledWith(dessert)
      expect(screen.queryByRole('button', { name: 'Add your birthday' })).toBeNull()
    })
    const december = () => Date.parse('2026-12-09T04:00:00Z')
    it('set, not due: Free dessert in March, with any purchase', () => {
      render(<RewardsList rewards={list({ birthday: { set: true, day: 14, month: 3, due: false, used: false } })} now={december} onPick={() => {}} onBirthday={noBirthday} />)
      expect(screen.getByText('Free dessert in March')).toBeTruthy()
      expect(screen.getByText('With any purchase')).toBeTruthy()
      expect(screen.queryByRole('button', { name: /dessert/ })).toBeNull()
      expect(screen.queryByRole('button', { name: 'Add your birthday' })).toBeNull()
    })
    it('set during its own month (not due, not used, this month): next year', () => {
      render(<RewardsList rewards={list({ birthday: { set: true, day: 20, month: 12, due: false, used: false } })} now={december} onPick={() => {}} onBirthday={noBirthday} />)
      expect(screen.getByText('Free dessert in December next year')).toBeTruthy()
    })
    it("the month is Malaysia's: 30 Nov 17:00 UTC is already December", () => {
      render(<RewardsList rewards={list({ birthday: { set: true, day: 20, month: 12, due: false, used: false } })}
        now={() => Date.parse('2026-11-30T17:00:00Z')} onPick={() => {}} onBirthday={noBirthday} />)
      expect(screen.getByText('Free dessert in December next year')).toBeTruthy()
    })
    it('already_set keeps its message on the row once the list says set', async () => {
      const onBirthday = vi.fn(async () => ({ ok: false as const, reason: 'already_set' }))
      const { rerender } = render(<RewardsList rewards={list()} now={december} onPick={() => {}} onBirthday={onBirthday} />)
      fireEvent.click(screen.getByRole('button', { name: 'Add your birthday' }))
      fireEvent.change(screen.getByLabelText('Day'), { target: { value: '14' } })
      fireEvent.change(screen.getByLabelText('Month'), { target: { value: '3' } })
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })) })
      expect(screen.getAllByRole('alert').length).toBe(1)                  // the field's own, not twice
      rerender(<RewardsList rewards={list({ birthday: { set: true, day: 14, month: 3, due: false, used: false } })} now={december} onPick={() => {}} onBirthday={onBirthday} />)
      expect(screen.getByRole('alert').textContent).toBe('Your birthday is already set. Ask our staff to change it.')
      expect(screen.getByText('Free dessert in March')).toBeTruthy()
    })
    it('used: Enjoyed this year', () => {
      render(<RewardsList rewards={list({ birthday: { set: true, day: 9, month: 12, due: true, used: true } })} onPick={() => {}} onBirthday={noBirthday} />)
      expect(screen.getByText('Enjoyed this year')).toBeTruthy()
      expect(screen.queryByText(/Free dessert/)).toBeNull()
    })
  })
})
