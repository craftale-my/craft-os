import { useEffect, useSyncExternalStore } from 'react'
import { listArticles, listCategories } from './api'
import type { HandbookArticleSummary, HandbookCategory } from './types'

/**
 * The Handbook's categories and article list, shared between the list page and
 * the sidebar's category menu so the two always show the same thing and the
 * list is fetched once, not once each.
 */
export interface HandbookNavData {
  categories: HandbookCategory[]
  articles: HandbookArticleSummary[]
}

let data: HandbookNavData | null = null
let loading: Promise<void> | null = null
const listeners = new Set<() => void>()

function emit() { listeners.forEach(l => l()) }

/** The list page calls this after every load, so an edit shows in the menu at once. */
export function publishHandbookNav(next: HandbookNavData) {
  data = next
  emit()
}

/** Forget what was loaded (sign-out: the next person may see different articles). */
export function clearHandbookNav() {
  data = null
  loading = null
  emit()
}

function ensureLoaded() {
  if (data || loading) return
  loading = Promise.all([listCategories(), listArticles()])
    .then(([categories, articles]) => { publishHandbookNav({ categories, articles }) })
    .catch(() => { /* the menu simply stays empty; the page reports the error */ })
    .finally(() => { loading = null })
}

/** null until loaded. Loads on first use when `enabled`. */
export function useHandbookNav(enabled: boolean): HandbookNavData | null {
  const snapshot = useSyncExternalStore(
    cb => { listeners.add(cb); return () => { listeners.delete(cb) } },
    () => data,
  )
  useEffect(() => { if (enabled) ensureLoaded() }, [enabled])
  return snapshot
}
