import { useEffect, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import { Button, Card } from '../../shared/components/ui'
import { createArticle, deleteArticle, getArticle, listCategories, updateArticle } from './api'
import { sortCategories } from './group'
import { AUDIENCE_LABELS, TITLE_MAX } from './types'
import type { ArticleInput, HandbookAudience, HandbookCategory, HandbookStatus } from './types'
import { RichTextEditor } from './RichText'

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
          title: article?.title ?? '',
          body_html: article?.body_html ?? '',
          audience: article?.audience ?? 'all',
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
    const title = form.title.trim()
    if (!title) { setError('Give the article a title.'); return }
    if (!form.category_id) { setError('Choose a category.'); return }
    setBusy(true)
    setError(null)
    const input: ArticleInput = { ...form, title, status }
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
          <div>
            <label className={LABEL} htmlFor="hb-title">Title</label>
            <input id="hb-title" className={FIELD} maxLength={TITLE_MAX} value={form.title} onChange={e => change({ title: e.target.value })} />
          </div>
          <div className="grid sm:grid-cols-2 gap-4">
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
          </div>
          <div>
            <span className={LABEL}>Content</span>
            <RichTextEditor key={id ?? 'new'} initialHtml={form.body_html} onChange={html => change({ body_html: html })} />
          </div>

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
