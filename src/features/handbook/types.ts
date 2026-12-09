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
  title: string
  audience: HandbookAudience
  status: HandbookStatus
  updated_at: string
}

export interface HandbookArticle extends HandbookArticleSummary {
  body_html: string
  updater: { name: string } | null
}

export interface ArticleInput {
  category_id: string
  title: string
  body_html: string
  audience: HandbookAudience
  status: HandbookStatus
}

export const TITLE_MAX = 120
export const CATEGORY_NAME_MAX = 60
