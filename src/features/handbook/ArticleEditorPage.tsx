import { useEffect, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import { Button, Card, SegmentedTabs } from '../../shared/components/ui'
import { createArticle, deleteArticle, getArticle, listCategories, updateArticle } from './api'
import { sortCategories } from './group'
import { AUDIENCE_LABELS, TITLE_MAX } from './types'
import type { ArticleInput, HandbookAudience, HandbookCategory, HandbookStatus } from './types'
import { RichTextEditor } from './RichText'
import { LANGS, LANG_LABELS, useHandbookLang } from './lang'
import type { Lang } from './lang'

const FIELD = 'w-full h-10 px-3 rounded-xl border border-border-mid bg-white text-sm text-brown-dark focus:outline-none focus:ring-2 focus:ring-accent/40'
const LABEL = 'block text-xs font-semibold text-brown-muted mb-1.5'

type Form = Omit<ArticleInput, 'status'>

export default function ArticleEditorPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const [categories, setCategories] = useState<HandbookCategory[] | null>(null)
  const [form, setForm] = useState<Form | null>(null)
  const [savedStatus, setSavedStatus] = useState<HandbookStatus>('draft')
  const [missing, setMissing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Set on the first edit, cleared when a save lands; a ref so the unload listener reads the latest value.
  const dirty = useRef(false)
  // Opens on the language the writer reads in; both are edited on this page.
  const [readerLang] = useHandbookLang()
  const [tab, setTab] = useState<Lang>(readerLang)

  useEffect(() => {
    let live = true
    Promise.all([listCategories(), id ? getArticle(id) : Promise.resolve(null)]).then(
      ([cats, article]) => {
        if (!live) return
        const sorted = sortCategories(cats)
        setCategories(sorted)
        if (id && !article) { setMissing(true); return }
        setSavedStatus(article?.status ?? 'draft')
        setForm({
          category_id: article?.category_id ?? sorted[0]?.id ?? '',
          title_zh: article?.title_zh ?? '',
          body_zh: article?.body_zh ?? '',
          title_en: article?.title_en ?? '',
          body_en: article?.body_en ?? '',
          audience: article?.audience ?? 'all',
          sort_order: article?.sort_order ?? 0,
        })
      },
      (e: Error) => { if (live) setError(e.message) },
    )
    return () => { live = false }
  }, [id])

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (dirty.current) e.preventDefault() }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [])

  function change(patch: Partial<Form>) {
    dirty.current = true
    setForm(f => (f ? { ...f, ...patch } : f))
  }

  function leave() {
    if (dirty.current && !window.confirm('Leave without saving your changes?')) return
    navigate(id ? `/handbook/${id}` : '/handbook')
  }

  async function save(status: HandbookStatus) {
    if (!form) return
    const title_zh = form.title_zh.trim()
    const title_en = form.title_en.trim()
    if (!title_zh && !title_en) { setError('Give the article a title in at least one language.'); return }
    // A language exists once it has a title; content without one would be saved but never shown.
    for (const l of LANGS) {
      if (form[`body_${l}`] && !(l === 'zh' ? title_zh : title_en)) {
        setTab(l)
        setError(`Add a ${LANG_LABELS[l]} title, or clear the ${LANG_LABELS[l]} content.`)
        return
      }
    }
    if (!form.category_id) { setError('Choose a category.'); return }
    setBusy(true)
    setError(null)
    const input: ArticleInput = { ...form, title_zh, title_en, status }
    let savedId = id
    if (id) {
      const res = await updateArticle(id, input)
      if (!res.ok) { setBusy(false); setError(res.reason); return }
    } else {
      const res = await createArticle(input)
      if (!res.ok) { setBusy(false); setError(res.reason); return }
      savedId = res.id
    }
    setBusy(false)
    dirty.current = false
    navigate(`/handbook/${savedId}`)
  }

  async function remove() {
    if (!id || !window.confirm('Delete this article? This cannot be undone.')) return
    setBusy(true)
    setError(null)
    const res = await deleteArticle(id)
    setBusy(false)
    if (!res.ok) { setError(res.reason); return }
    dirty.current = false
    navigate('/handbook')
  }

  const published = savedStatus === 'published'

  return (
    <div className="max-w-3xl mx-auto px-4 py-6">
      <button onClick={leave} className="inline-flex items-center gap-1 text-sm text-brown-muted hover:text-brown-dark mb-4">
        <ArrowLeft size={16} /> Back
      </button>
      <h1 className="type-wordmark text-[28px] text-brown-dark mb-5">{id ? 'Edit article' : 'New article'}</h1>

      {missing && <Card className="text-sm text-brown-muted">This article isn't available.</Card>}
      {!missing && !form && !error && <p className="text-sm text-brown-muted">Loading…</p>}
      {!form && error && <Card className="text-sm text-bad">Couldn't load the editor. {error}</Card>}

      {form && categories && (
        <div className="space-y-4">
          {categories.length === 0 && (
            <Card tone="tint" className="text-sm text-brown-dark">Add a category first: Handbook → Manage categories.</Card>
          )}
          <div className="grid sm:grid-cols-[1fr_1fr_7rem] gap-4">
            <div>
              <label className={LABEL} htmlFor="hb-category">Category</label>
              <select id="hb-category" className={FIELD} value={form.category_id} onChange={e => change({ category_id: e.target.value })}>
                {categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
            <div>
              <label className={LABEL} htmlFor="hb-audience">Who can read it</label>
              <select id="hb-audience" className={FIELD} value={form.audience} onChange={e => change({ audience: e.target.value as HandbookAudience })}>
                <option value="all">{AUDIENCE_LABELS.all}</option>
                <option value="managers">{AUDIENCE_LABELS.managers}</option>
              </select>
            </div>
            <div>
              <label className={LABEL} htmlFor="hb-order" title="Lower numbers come first in the category.">Position</label>
              <input
                id="hb-order"
                type="number"
                inputMode="numeric"
                className={FIELD}
                value={form.sort_order}
                onChange={e => change({ sort_order: Number.isFinite(e.target.valueAsNumber) ? Math.trunc(e.target.valueAsNumber) : 0 })}
              />
            </div>
          </div>
          <div>
            <span className={LABEL}>Language</span>
            <div className="w-56">
              <SegmentedTabs
                label="Language being edited"
                value={tab}
                onChange={setTab}
                tabs={LANGS.map(l => ({ id: l, label: LANG_LABELS[l], dot: form[`title_${l}`].trim() !== '' }))}
              />
            </div>
            <p className="text-xs text-brown-muted mt-1.5">Write one language or both. Readers switch between them; an article with one language shows that one to everyone.</p>
          </div>
          {/* Both languages stay mounted so switching tabs keeps each editor's undo history. */}
          {LANGS.map(l => (
            <div key={l} className={l === tab ? 'space-y-4' : 'hidden'}>
              <div>
                <label className={LABEL} htmlFor={`hb-title-${l}`}>Title ({LANG_LABELS[l]})</label>
                <input
                  id={`hb-title-${l}`}
                  className={FIELD}
                  maxLength={TITLE_MAX}
                  value={form[`title_${l}`]}
                  onChange={e => change(l === 'zh' ? { title_zh: e.target.value } : { title_en: e.target.value })}
                />
              </div>
              <div>
                <span className={LABEL}>Content ({LANG_LABELS[l]})</span>
                <RichTextEditor
                  key={`${id ?? 'new'}-${l}`}
                  label={`Article body (${LANG_LABELS[l]})`}
                  initialHtml={form[`body_${l}`]}
                  onChange={html => change(l === 'zh' ? { body_zh: html } : { body_en: html })}
                />
              </div>
            </div>
          ))}

          {error && <p role="alert" className="text-sm text-bad">{error}</p>}

          <div className="flex flex-wrap items-center gap-2 pt-1">
            {published ? (
              <>
                <Button disabled={busy} onClick={() => void save('published')}>Save</Button>
                <Button variant="secondary" disabled={busy} onClick={() => void save('draft')}>Unpublish</Button>
              </>
            ) : (
              <>
                <Button disabled={busy} onClick={() => void save('published')}>Publish</Button>
                <Button variant="secondary" disabled={busy} onClick={() => void save('draft')}>Save draft</Button>
              </>
            )}
            <Button variant="ghost" disabled={busy} onClick={leave}>Cancel</Button>
            {id && <Button variant="ghost" className="ml-auto text-bad hover:text-bad" disabled={busy} onClick={() => void remove()}>Delete</Button>}
          </div>
          <p className="text-xs text-brown-muted">
            {published ? 'Published: staff who may read it see your changes as soon as you save.' : 'Drafts are visible only to people who can manage the Handbook.'}
          </p>
        </div>
      )}
    </div>
  )
}
