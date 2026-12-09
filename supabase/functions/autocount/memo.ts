// Short-lived answers kept per function instance. The promise is kept, not the value, so callers that arrive
// while an answer is being computed share that one computation (and its AutoCount calls).

export function memo(now: () => number = Date.now) {
  const cache = new Map<string, { at: number; value: Promise<unknown> }>()
  return {
    remember<T>(key: string, ms: number, compute: () => Promise<T>): Promise<T> {
      const hit = cache.get(key)
      if (hit && now() - hit.at < ms) return hit.value as Promise<T>
      const value = compute()
      cache.set(key, { at: now(), value })
      // A failure is not kept: the next caller tries again.
      value.catch(() => { if (cache.get(key)?.value === value) cache.delete(key) })
      return value
    },
    /** Drop every answer whose key starts with this prefix and a bar. */
    forget(prefix: string) {
      for (const k of [...cache.keys()]) if (k.startsWith(`${prefix}|`)) cache.delete(k)
    },
  }
}
