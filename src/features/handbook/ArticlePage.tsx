import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft, Pencil } from 'lucide-react'
import { useCan } from '../../shared/lib/permissions'
import { Badge, ButtonLink, Card } from '../../shared/components/ui'
import { getArticle, listCategories } from './api'
import { AUDIENCE_LABELS } from './types'
import type { HandbookArticle } from './types'
import { RichTextView } from './RichText'
import { formatDay } from './format'

type Loaded = { article: HandbookArticle | null; categoryName: string }

export default function ArticlePage() {
  const { id = '' } = useParams()
  const { can } = useCan()
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    setLoaded(null)
    setError(null)
    Promise.all([getArticle(id), listCategories()]).then(
      ([article, categories]) => {
        if (!live) return
        setLoaded({ article, categoryName: categories.find(c => c.id === article?.category_id)?.name ?? '' })
      },
      (e: Error) => { if (live) setError(e.message) },
    )
    return () => { live = false }
  }, [id])

  const article = loaded?.article

  return (
    <div className="max-w-3xl mx-auto px-4 py-6">
      <Link to="/handbook" className="inline-flex items-center gap-1 text-sm text-brown-muted hover:text-brown-dark mb-4">
        <ArrowLeft size={16} /> Handbook
      </Link>

      {error && <Card className="text-sm text-bad">Couldn't load this article. {error}</Card>}
      {!error && !loaded && <p className="text-sm text-brown-muted">Loading…</p>}
      {loaded && !article && <Card className="text-sm text-brown-muted">This article isn't available.</Card>}

      {article && (
        <>
          <div className="flex items-start justify-between gap-4 mb-5">
            <div className="min-w-0">
              {loaded.categoryName && <p className="type-eyebrow text-[11px] text-brown-brand mb-2">{loaded.categoryName}</p>}
              <h1 className="type-wordmark text-[28px] text-brown-dark break-words">{article.title}</h1>
              <div className="flex flex-wrap items-center gap-2 mt-2">
                <p className="text-xs text-brown-muted">
                  Updated {formatDay(article.updated_at)}{article.updater?.name ? ` by ${article.updater.name}` : ''}
                </p>
                {article.status === 'draft' && <Badge>Draft</Badge>}
                {article.audience === 'managers' && <Badge tone="brand">{AUDIENCE_LABELS.managers}</Badge>}
              </div>
            </div>
            {can('manage_handbook') && (
              <ButtonLink to={`/handbook/${article.id}/edit`} variant="secondary" icon={<Pencil size={15} />} className="flex-shrink-0">Edit</ButtonLink>
            )}
          </div>
          <Card>
            {article.body_html
              ? <RichTextView key={article.id} html={article.body_html} />
              : <p className="text-sm text-brown-muted">This article has no content yet.</p>}
          </Card>
        </>
      )}
    </div>
  )
}
