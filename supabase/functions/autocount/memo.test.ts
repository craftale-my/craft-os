import { describe, expect, it, vi } from 'vitest'
import { memo } from './memo.ts'

describe('memo', () => {
  it('shares one computation between callers of the same key while it runs and while it is fresh', async () => {
    let now = 0
    const m = memo(() => now)
    let release!: (v: string) => void
    const compute = vi.fn(() => new Promise<string>(r => { release = r }))
    const a = m.remember('aging|supplier', 1000, compute)
    const b = m.remember('aging|supplier', 1000, compute)
    expect(compute).toHaveBeenCalledTimes(1)
    release('x')
    expect(await a).toBe('x')
    expect(await b).toBe('x')
    now = 999
    expect(await m.remember('aging|supplier', 1000, async () => 'y')).toBe('x')
    now = 1000
    expect(await m.remember('aging|supplier', 1000, async () => 'y')).toBe('y')
  })

  it('drops a computation that failed, so the next caller tries again', async () => {
    const m = memo(() => 0)
    const first = m.remember('k|', 1000, async () => { throw new Error('busy') })
    const second = m.remember('k|', 1000, async () => 'never')
    await expect(first).rejects.toThrow('busy')
    await expect(second).rejects.toThrow('busy')
    expect(await m.remember('k|', 1000, async () => 'again')).toBe('again')
  })

  it('forgets every key with a prefix', async () => {
    const m = memo(() => 0)
    await m.remember('invoice|a', 1000, async () => 1)
    await m.remember('invoice_x|a', 1000, async () => 2)
    m.forget('invoice')
    expect(await m.remember('invoice|a', 1000, async () => 3)).toBe(3)
    expect(await m.remember('invoice_x|a', 1000, async () => 4)).toBe(2)
  })
})
