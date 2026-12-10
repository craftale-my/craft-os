import { describe, expect, it } from 'vitest'
import {
  addDays, behindReason, countTasks, daysBetween, filePath, fmtDate, fmtDay, fmtRM, marginPct, marginSen,
  nextSlotStart, parseRM, slotDates, stageIndex, taskDueDate, todayMY,
} from './logic'

describe('dates', () => {
  it('adds days across a month and a year end', () => {
    expect(addDays('2026-12-21', 42)).toBe('2027-02-01')
    expect(addDays('2027-03-01', -1)).toBe('2027-02-28')
  })
  it('counts days between two dates', () => {
    expect(daysBetween('2027-01-01', '2027-02-12')).toBe(42)
    expect(daysBetween('2027-02-12', '2027-01-01')).toBe(-42)
  })
  it('takes today from Malaysia time, not the device zone', () => {
    expect(todayMY(new Date('2026-12-10T17:30:00Z'))).toBe('2026-12-11')
    expect(todayMY(new Date('2026-12-10T15:59:00Z'))).toBe('2026-12-10')
  })
  it('formats dates for reading', () => {
    expect(fmtDate('2027-01-04')).toBe('4 Jan 2027')
    expect(fmtDay('2027-01-04')).toBe('Mon 4 Jan')
    expect(fmtDate(null)).toBe('—')
  })
})

describe('slots', () => {
  it('makes one slot every six weeks', () => {
    expect(slotDates('2027-01-04', 3)).toEqual(['2027-01-04', '2027-02-15', '2027-03-29'])
    expect(slotDates('2027-01-04', 0)).toEqual([])
  })
  it('starts the next batch six weeks after the last slot', () => {
    expect(nextSlotStart(['2027-01-04', '2027-03-29', '2027-02-15'], '2026-12-11')).toBe('2027-05-10')
  })
  it('starts six weeks from today when there are no slots', () => {
    expect(nextSlotStart([], '2026-12-11')).toBe('2027-01-22')
  })
})

describe('tasks', () => {
  it('counts a due date back from the launch date', () => {
    expect(taskDueDate('2027-01-04', 7)).toBe('2026-12-28')
    expect(taskDueDate('2027-01-04', 0)).toBe('2027-01-04')
  })
  it('counts done and overdue; a task due today is not overdue', () => {
    const tasks = [
      { done: true, due_date: '2026-12-01' },
      { done: false, due_date: '2026-12-10' },
      { done: false, due_date: '2026-12-11' },
      { done: false, due_date: null },
    ]
    expect(countTasks(tasks, '2026-12-11')).toEqual({ total: 4, done: 1, overdue: 1 })
  })
})

describe('behindReason', () => {
  const today = '2026-12-11'
  it('flags an empty slot less than six weeks away, and leaves a past one alone', () => {
    expect(behindReason({ stage: null, launchDate: '2027-01-04', today })).toBe('No product chosen yet')
    expect(behindReason({ stage: null, launchDate: '2027-01-22', today })).toBeNull()
    expect(behindReason({ stage: null, launchDate: '2026-11-01', today })).toBeNull()
  })
  it('flags approval inside five weeks', () => {
    expect(behindReason({ stage: 'approval', launchDate: '2027-01-14', today })).toBe('Still waiting for approval')
    expect(behindReason({ stage: 'approval', launchDate: '2027-01-15', today })).toBeNull()
  })
  it('flags development inside three weeks', () => {
    expect(behindReason({ stage: 'development', launchDate: '2026-12-31', today })).toBe('Testing is not passed yet')
    expect(behindReason({ stage: 'development', launchDate: '2027-01-01', today })).toBeNull()
  })
  it('flags preparation with overdue tasks or a missed launch date', () => {
    expect(behindReason({ stage: 'preparation', launchDate: '2027-01-04', today, overdueTasks: 2 })).toBe('2 tasks overdue')
    expect(behindReason({ stage: 'preparation', launchDate: '2027-01-04', today, overdueTasks: 1 })).toBe('1 task overdue')
    expect(behindReason({ stage: 'preparation', launchDate: '2027-01-04', today })).toBeNull()
    expect(behindReason({ stage: 'preparation', launchDate: '2026-12-10', today })).toBe('Launch date has passed')
  })
  it('flags a review left open for more than two weeks', () => {
    expect(behindReason({ stage: 'review', launchDate: '2026-10-01', today, reviewDueOn: '2026-11-26' })).toBe('Review is not closed yet')
    expect(behindReason({ stage: 'review', launchDate: '2026-10-01', today, reviewDueOn: '2026-11-27' })).toBeNull()
  })
  it('never flags a live, closed or cancelled launch', () => {
    for (const stage of ['live', 'closed', 'cancelled'] as const) {
      expect(behindReason({ stage, launchDate: '2026-01-01', today, overdueTasks: 5 })).toBeNull()
    }
  })
})

describe('stages', () => {
  it('orders the path and keeps cancelled off it', () => {
    expect(stageIndex('approval')).toBe(0)
    expect(stageIndex('closed')).toBe(5)
    expect(stageIndex('cancelled')).toBe(-1)
  })
})

describe('money', () => {
  it('works out margin only when both numbers are known', () => {
    expect(marginSen(180000, 54000)).toBe(126000)
    expect(marginPct(180000, 54000)).toBe(70)
    expect(marginSen(180000, null)).toBeNull()
    expect(marginPct(0, 0)).toBeNull()
    expect(marginPct(null, 100)).toBeNull()
  })
  it('formats and parses ringgit', () => {
    expect(fmtRM(123450)).toBe('RM 1,234.50')
    expect(fmtRM(null)).toBe('—')
    expect(parseRM('RM 1,234.50')).toBe(123450)
    expect(parseRM('12')).toBe(1200)
    expect(parseRM('')).toBeNull()
    expect(parseRM('1.2.3')).toBeNull()
  })
})

describe('filePath', () => {
  it('keeps kind and owner in the path and only a safe extension', () => {
    expect(filePath('task', 'abc', 'Poster Final.PNG', 'u1')).toBe('task/abc/u1.png')
    expect(filePath('idea', 'abc', 'notes', 'u2')).toBe('idea/abc/u2')
    expect(filePath('idea', 'abc', 'x.j/../pg', 'u3')).toBe('idea/abc/u3.pg')
  })
})
