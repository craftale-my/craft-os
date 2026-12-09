// Readers for a document as AutoCount answers it. The function passes the record through, so field names
// and types are read tolerantly: a missing field is '' or null, never an error.

export type Obj = Record<string, unknown>

export const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v)
export const asObj = (v: unknown): Obj => (isObj(v) ? v : {})
export const asRows = (v: unknown): Obj[] => (Array.isArray(v) ? v.filter(isObj) : [])

/** The first of the named fields that is present, matched without regard to case. */
export function pick(o: Obj, ...names: string[]): unknown {
  const keys = new Map(Object.keys(o).map(k => [k.toLowerCase(), k]))
  for (const n of names) {
    const k = keys.get(n.toLowerCase())
    if (k !== undefined && o[k] !== null && o[k] !== undefined && o[k] !== '') return o[k]
  }
  return undefined
}

export function textOf(o: Obj, ...names: string[]): string {
  const v = pick(o, ...names)
  return typeof v === 'string' ? v.trim() : typeof v === 'number' && Number.isFinite(v) ? String(v) : ''
}

export function numberOf(o: Obj, ...names: string[]): number | null {
  const v = pick(o, ...names)
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN
  return Number.isFinite(n) ? n : null
}

/** A ringgit amount as whole cents. */
export const toCents = (n: number | null): number | null => (n === null ? null : Math.round(n * 100))

export function centsOf(o: Obj, ...names: string[]): number | null {
  return toCents(numberOf(o, ...names))
}

/** YYYY-MM-DD from an ISO date or timestamp; '' for anything else. */
export function dayOf(v: string): string {
  return /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : ''
}
