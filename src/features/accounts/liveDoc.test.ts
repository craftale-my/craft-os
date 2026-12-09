import { describe, expect, it } from 'vitest'
import { asRows, centsOf, dayOf, numberOf, pick, textOf } from './liveDoc'

describe('live document readers', () => {
  it('reads a field whatever its case and skips blanks', () => {
    expect(pick({ DocNo: 'A' }, 'docNo')).toBe('A')
    expect(pick({ docNo: '' }, 'docNo')).toBeUndefined()
    expect(pick({ b: 1 }, 'a', 'B')).toBe(1)
  })

  it('turns values into text, numbers and cents without throwing', () => {
    expect(textOf({ a: '  x ' }, 'a')).toBe('x')
    expect(textOf({ a: 12 }, 'a')).toBe('12')
    expect(textOf({ a: { b: 1 } }, 'a')).toBe('')
    expect(numberOf({ a: '12.5' }, 'a')).toBe(12.5)
    expect(numberOf({ a: 'x' }, 'a')).toBeNull()
    expect(numberOf({}, 'a')).toBeNull()
    expect(centsOf({ a: 19.99 }, 'a')).toBe(1999)
    expect(centsOf({ a: 0.1 + 0.2 }, 'a')).toBe(30)
  })

  it('keeps only object rows and the date part of a timestamp', () => {
    expect(asRows([{ a: 1 }, 'x', null, [1]])).toEqual([{ a: 1 }])
    expect(asRows(undefined)).toEqual([])
    expect(dayOf('2026-12-09T00:00:00')).toBe('2026-12-09')
    expect(dayOf('09/12/2026')).toBe('')
  })
})
