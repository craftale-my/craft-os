import { Link, useLocation } from 'react-router-dom'
import { useCan } from '../../shared/lib/permissions'
import { categoryNav } from './group'
import { useHandbookNav } from './navStore'

/**
 * The Handbook's categories, listed under its sidebar entry. Picking one
 * narrows the list page to it (/handbook?cat=…). On an article page the
 * article's own category is the one marked.
 */
export function HandbookSidebarNav({ onNavigate }: { onNavigate: () => void }) {
  const { pathname, search } = useLocation()
  const { can } = useCan()
  const data = useHandbookNav(true)
  if (!data) return null

  const items = categoryNav(data.categories, data.articles, can('manage_handbook'))
  if (items.length === 0) return null

  const articleId = pathname.startsWith('/handbook/') ? pathname.split('/')[2] : null
  const fromArticle = articleId ? data.articles.find(a => a.id === articleId)?.category_id ?? null : null
  const picked = pathname === '/handbook' ? new URLSearchParams(search).get('cat') : fromArticle
  const current = items.some(i => i.id === picked) ? picked : null
  const onList = pathname === '/handbook'

  const rowCls = (active: boolean) =>
    `flex items-center gap-2 pl-3 pr-2 py-1.5 rounded-md text-[13px] transition-colors ${
      active ? 'bg-[#5A3A22] text-[#F5F0E8] font-semibold' : 'text-[#D4C4B0] hover:bg-[#5A3A22] hover:text-[#F5F0E8]'
    }`
  const countCls = 'ml-auto text-[11px] tabular-nums text-[#B8A48C]'

  return (
    <ul aria-label="Handbook categories" className="ml-[1.35rem] pl-2 border-l border-[#6B4A30] space-y-0.5">
      <li>
        <Link to="/handbook" onClick={onNavigate} aria-current={onList && !current ? 'page' : undefined} className={rowCls(onList && !current)}>
          <span className="truncate">All articles</span>
          <span className={countCls}>{data.articles.length}</span>
        </Link>
      </li>
      {items.map(c => (
        <li key={c.id}>
          <Link
            to={`/handbook?cat=${c.id}`}
            onClick={onNavigate}
            aria-current={current === c.id ? 'page' : undefined}
            className={rowCls(current === c.id)}
            title={c.name}
          >
            <span className="truncate">{c.name}</span>
            <span className={countCls}>{c.count}</span>
          </Link>
        </li>
      ))}
    </ul>
  )
}
