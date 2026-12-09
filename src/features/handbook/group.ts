import type { HandbookArticleSummary, HandbookCategory } from './types'
import { titleIn } from './lang'
import type { Lang } from './lang'

export interface CategoryGroup {
  category: HandbookCategory
  articles: HandbookArticleSummary[]
}

export function sortCategories(categories: HandbookCategory[]): HandbookCategory[] {
  return [...categories].sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name))
}

/**
 * Articles under their categories, in category order then by the title shown
 * in the reader's language. A search matches either language's title, ignoring case. Empty categories are kept only
 * when `keepEmpty` is set and nothing is being searched (an editor needs to see
 * a category they have just made; a reader does not).
 */
export function groupArticles(
  categories: HandbookCategory[],
  articles: HandbookArticleSummary[],
  query: string,
  keepEmpty: boolean,
  lang: Lang,
): CategoryGroup[] {
  const q = query.trim().toLowerCase()
  const matching = q ? articles.filter(a => a.title_zh.toLowerCase().includes(q) || a.title_en.toLowerCase().includes(q)) : articles
  return sortCategories(categories)
    .map(category => ({
      category,
      articles: matching
        .filter(a => a.category_id === category.id)
        .sort((a, b) => a.sort_order - b.sort_order || titleIn(a, lang).localeCompare(titleIn(b, lang))),
    }))
    .filter(g => g.articles.length > 0 || (keepEmpty && !q))
}

/** The category's neighbour in display order, or null at either end. */
export function neighbour(categories: HandbookCategory[], id: string, dir: -1 | 1): HandbookCategory | null {
  const sorted = sortCategories(categories)
  const i = sorted.findIndex(c => c.id === id)
  return i < 0 ? null : sorted[i + dir] ?? null
}

export interface CategoryNavItem {
  id: string
  name: string
  /** Articles in it that this person can see. */
  count: number
}

/**
 * The categories to offer as a menu, in display order. A category with nothing
 * this person can read is left out, unless `keepEmpty` (an editor needs to
 * reach a category they have just made).
 */
export function categoryNav(
  categories: HandbookCategory[],
  articles: HandbookArticleSummary[],
  keepEmpty: boolean,
): CategoryNavItem[] {
  return sortCategories(categories)
    .map(c => ({ id: c.id, name: c.name, count: articles.filter(a => a.category_id === c.id).length }))
    .filter(c => c.count > 0 || keepEmpty)
}

/**
 * Narrow the list to one category. A search always covers every category, so
 * someone looking in the wrong one still finds the article; an id that is not
 * on offer (deleted, or nothing in it this person may read) shows everything.
 */
export function inCategory(groups: CategoryGroup[], categoryId: string | null, searching: boolean): CategoryGroup[] {
  if (!categoryId || searching) return groups
  const only = groups.filter(g => g.category.id === categoryId)
  return only.length > 0 ? only : groups
}
