export type HandbookAudience = 'all' | 'managers'
export type HandbookStatus = 'draft' | 'published'

export const AUDIENCE_LABELS: Record<HandbookAudience, string> = {
  all: 'All staff',
  managers: 'Managers only',
}

export interface HandbookCategory {
  id: string
  name: string
  sort_order: number
}

/** A row in the list: everything but the body. */
export interface HandbookArticleSummary {
  id: string
  category_id: string
  /** '' when the article has no Chinese / English version. At least one is set. */
  title_zh: string
  title_en: string
  audience: HandbookAudience
  status: HandbookStatus
  /** Position inside its category; lower comes first, ties go by title. */
  sort_order: number
  updated_at: string
}

export interface HandbookArticle extends HandbookArticleSummary {
  body_zh: string
  body_en: string
  updater: { name: string } | null
}

export interface ArticleInput {
  category_id: string
  title_zh: string
  body_zh: string
  title_en: string
  body_en: string
  audience: HandbookAudience
  status: HandbookStatus
  sort_order: number
}

export const TITLE_MAX = 120
export const CATEGORY_NAME_MAX = 60
