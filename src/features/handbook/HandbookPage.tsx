import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { ChevronRight, Plus, Search } from 'lucide-react'
import { useCan } from '../../shared/lib/permissions'
import { Badge, Button, ButtonLink, Card, PageHeader, SegmentedTabs } from '../../shared/components/ui'
import { listArticles, listCategories } from './api'
import { categoryNav, groupArticles, inCategory } from './group'
import { publishHandbookNav } from './navStore'
import { AUDIENCE_LABELS } from './types'
import type { HandbookArticleSummary, HandbookCategory } from './types'
import { CategorySheet } from './CategorySheet'
import { formatDay } from './format'
import { LANGS, LANG_LABELS, titleIn, useHandbookLang } from './lang'

export default function HandbookPage() {
  const { can } = useCan()
  const canEdit = can('manage_handbook')
  const [data, setData] = useState<{ categories: HandbookCategory[]; articles: HandbookArticleSummary[] } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [reloadKey, setReloadKey] = useState(0)
  const [managing, setManaging] = useState(false)
  const [lang, setLang] = useHandbookLang()
  // The category picked in the sidebar (or the chips on a phone).
  const [params] = useSearchParams()
  const categoryId = params.get('cat')

  useEffect(() => {
    let live = true
    Promise.all([listCategories(), listArticles()]).then(
      ([categories, articles]) => {
        if (!live) return
        setData({ categories, articles })
        setError(null)
        publishHandbookNav({ categories, articles })   // the sidebar's category menu reads the same list
      },
      (e: Error) => { if (live) setError(e.message) },
    )
    return () => { live = false }
  }, [reloadKey])

  const searching = query.trim() !== ''
  const groups = data
    ? inCategory(groupArticles(data.categories, data.articles, query, canEdit, lang), categoryId, searching)
    : []
  const chips = data ? categoryNav(data.categories, data.articles, canEdit) : []
  const currentChip = !searching && chips.some(c => c.id === categoryId) ? categoryId : null
  const chipCls = (active: boolean) =>
    `flex-shrink-0 h-8 px-3 rounded-full border text-xs font-semibold whitespace-nowrap flex items-center transition-colors ${
      active ? 'bg-[#4A2E1A] border-[#4A2E1A] text-white' : 'bg-white border-border-mid text-brown-dark'
    }`

  return (
    <div className="max-w-3xl mx-auto px-4 py-6">
      <PageHeader
        title="Handbook"
        subtitle="SOPs and company policies"
        actions={canEdit && (
          <>
            <Button variant="secondary" onClick={() => setManaging(true)}>Manage categories</Button>
            <ButtonLink to="/handbook/new" icon={<Plus size={16} />}>New article</ButtonLink>
          </>
        )}
      />

      <div className="flex flex-wrap items-center gap-3 mb-5">
        <label className="relative block flex-1 min-w-[12rem]">
          <span className="sr-only">Search articles</span>
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-brown-muted" />
          <input
            type="search"
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="Search articles"
            className="w-full h-10 pl-9 pr-3 rounded-xl border border-border-mid bg-white text-sm text-brown-dark placeholder:text-brown-muted focus:outline-none focus:ring-2 focus:ring-accent/40"
          />
        </label>
        <div className="w-44 flex-shrink-0">
          <SegmentedTabs label="Language" value={lang} onChange={setLang} tabs={LANGS.map(l => ({ id: l, label: LANG_LABELS[l] }))} />
        </div>
      </div>

      {/* Phones have no sidebar on screen, so the categories sit here instead. */}
      {chips.length > 1 && (
        <nav aria-label="Categories" className="sm:hidden -mx-4 px-4 mb-5 flex gap-2 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <Link to="/handbook" className={chipCls(!currentChip)}>All</Link>
          {chips.map(c => (
            <Link key={c.id} to={`/handbook?cat=${c.id}`} className={chipCls(currentChip === c.id)}>{c.name}</Link>
          ))}
        </nav>
      )}

      {error && (
        <Card className="text-sm text-bad">
          Couldn't load the Handbook. {error}{' '}
          <button className="underline" onClick={() => setReloadKey(k => k + 1)}>Try again</button>
        </Card>
      )}
      {!error && !data && <p className="text-sm text-brown-muted">Loading…</p>}
      {!error && data && groups.length === 0 && (
        <p className="text-sm text-brown-muted py-8 text-center">
          {searching ? 'No articles match your search.' : 'No articles yet.'}
        </p>
      )}

      <div className="space-y-6">
        {groups.map(({ category, articles }) => (
          <section key={category.id}>
            <h2 className="type-eyebrow text-[11px] text-brown-brand mb-2">{category.name}</h2>
            <Card padded={false} className="divide-y divide-border-mid/60 overflow-hidden">
              {articles.length === 0 && <p className="px-4 py-3 text-sm text-brown-muted">No articles in this category yet.</p>}
              {articles.map(a => (
                <Link key={a.id} to={`/handbook/${a.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-cream transition-colors">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-brown-dark break-words">{titleIn(a, lang)}</p>
                    <p className="text-xs text-brown-muted mt-0.5">Updated {formatDay(a.updated_at)}</p>
                  </div>
                  {a.status === 'draft' && <Badge>Draft</Badge>}
                  {a.audience === 'managers' && <Badge tone="brand">{AUDIENCE_LABELS.managers}</Badge>}
                  <ChevronRight size={16} className="text-brown-muted flex-shrink-0" />
                </Link>
              ))}
            </Card>
          </section>
        ))}
      </div>

      {managing && data && (
        <CategorySheet
          categories={data.categories}
          articleCounts={countByCategory(data.articles)}
          onChanged={() => setReloadKey(k => k + 1)}
          onClose={() => setManaging(false)}
        />
      )}
    </div>
  )
}

function countByCategory(articles: HandbookArticleSummary[]): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const a of articles) counts[a.category_id] = (counts[a.category_id] ?? 0) + 1
  return counts
}
