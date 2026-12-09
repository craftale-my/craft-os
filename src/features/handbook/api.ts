import { supabase } from '../../shared/lib/supabase'
import { signImages, stripImageUrls } from './images'
import type { ArticleInput, HandbookArticle, HandbookArticleSummary, HandbookCategory } from './types'

type Result = { ok: true } | { ok: false; reason: string }

/** Postgres says "duplicate key…" and "violates foreign key…"; say it the way the page would. */
function reason(message: string, code?: string): string {
  if (code === '23505') return 'That name is already in use.'
  if (code === '23503') return 'Move or delete its articles first.'
  if (code === '42501') return "You don't have permission to do that."
  return message
}

export async function listCategories(): Promise<HandbookCategory[]> {
  const { data, error } = await supabase.from('handbook_categories').select('id, name, sort_order')
  if (error) throw new Error(error.message)
  return (data ?? []) as HandbookCategory[]
}

/** RLS decides which rows come back: readers get published articles for their audience, editors get all. */
export async function listArticles(): Promise<HandbookArticleSummary[]> {
  const { data, error } = await supabase
    .from('handbook_articles')
    .select('id, category_id, title_zh, title_en, audience, status, sort_order, updated_at')
  if (error) throw new Error(error.message)
  return (data ?? []) as HandbookArticleSummary[]
}

/** null = no such article, or not one this person may read. */
export async function getArticle(id: string): Promise<HandbookArticle | null> {
  const { data, error } = await supabase
    .from('handbook_articles')
    .select('id, category_id, title_zh, title_en, audience, status, sort_order, updated_at, body_zh, body_en, updater:staff!handbook_articles_updated_by_fkey(name)')
    .eq('id', id)
    .maybeSingle()
  if (error) throw new Error(error.message)
  if (!data) return null
  const article = data as unknown as HandbookArticle
  // Pictures are stored as paths; give the page URLs it can show (taken off again on save).
  const [body_zh, body_en] = await signImages([article.body_zh, article.body_en])
  return { ...article, body_zh, body_en }
}

/** What goes to the database: picture paths only, never a signed URL. */
function stored(input: ArticleInput): ArticleInput {
  return { ...input, body_zh: stripImageUrls(input.body_zh), body_en: stripImageUrls(input.body_en) }
}

export async function createArticle(input: ArticleInput): Promise<{ ok: true; id: string } | { ok: false; reason: string }> {
  const { data, error } = await supabase.from('handbook_articles').insert(stored(input)).select('id').single()
  if (error) return { ok: false, reason: reason(error.message, error.code) }
  return { ok: true, id: (data as { id: string }).id }
}

export async function updateArticle(id: string, input: ArticleInput): Promise<Result> {
  // .select() so an update RLS filtered out (0 rows) is reported, not swallowed.
  const { data, error } = await supabase.from('handbook_articles').update(stored(input)).eq('id', id).select('id')
  if (error) return { ok: false, reason: reason(error.message, error.code) }
  if (!data || data.length === 0) return { ok: false, reason: "You don't have permission to do that." }
  return { ok: true }
}

export async function deleteArticle(id: string): Promise<Result> {
  const { data, error } = await supabase.from('handbook_articles').delete().eq('id', id).select('id')
  if (error) return { ok: false, reason: reason(error.message, error.code) }
  if (!data || data.length === 0) return { ok: false, reason: "You don't have permission to do that." }
  return { ok: true }
}

export async function createCategory(name: string, sortOrder: number): Promise<Result> {
  const { error } = await supabase.from('handbook_categories').insert({ name: name.trim(), sort_order: sortOrder })
  return error ? { ok: false, reason: reason(error.message, error.code) } : { ok: true }
}

export async function renameCategory(id: string, name: string): Promise<Result> {
  const { error } = await supabase.from('handbook_categories').update({ name: name.trim() }).eq('id', id)
  return error ? { ok: false, reason: reason(error.message, error.code) } : { ok: true }
}

export async function deleteCategory(id: string): Promise<Result> {
  const { error } = await supabase.from('handbook_categories').delete().eq('id', id)
  return error ? { ok: false, reason: reason(error.message, error.code) } : { ok: true }
}

/** Writes a whole display order as 10, 20, 30… so two categories never share a position. */
export async function saveCategoryOrder(idsInOrder: string[]): Promise<Result> {
  for (const [i, id] of idsInOrder.entries()) {
    const { error } = await supabase.from('handbook_categories').update({ sort_order: (i + 1) * 10 }).eq('id', id)
    if (error) return { ok: false, reason: reason(error.message, error.code) }
  }
  return { ok: true }
}
