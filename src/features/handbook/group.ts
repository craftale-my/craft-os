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
