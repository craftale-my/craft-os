import { describe, it, expect } from 'vitest'
import { groupArticles, neighbour, sortCategories } from './group'
import type { HandbookArticleSummary, HandbookCategory } from './types'

const cat = (id: string, name: string, sort_order: number): HandbookCategory => ({ id, name, sort_order })
const art = (id: string, category_id: string, title_en: string, title_zh = '', sort_order = 0): HandbookArticleSummary => ({
  id, category_id, title_en, title_zh, sort_order, audience: 'all', status: 'published', updated_at: '2026-12-09T00:00:00Z',
})

const cats = [cat('hr', 'HR', 20), cat('oc', 'Outlet Compliance', 10), cat('k', 'Kitchen', 30)]
const arts = [art('1', 'hr', 'Leave rules', '请假规则'), art('2', 'oc', 'Licence checks'), art('3', 'hr', 'Annual review')]

describe('groupArticles', () => {
  it('orders categories by sort_order and articles by title', () => {
    const groups = groupArticles(cats, arts, '', false, 'en')
    expect(groups.map(g => g.category.id)).toEqual(['oc', 'hr'])
    expect(groups[1].articles.map(a => a.title_en)).toEqual(['Annual review', 'Leave rules'])
  })

  it('drops empty categories for readers and keeps them for editors', () => {
    expect(groupArticles(cats, arts, '', false, 'en').map(g => g.category.id)).not.toContain('k')
    expect(groupArticles(cats, arts, '', true, 'en').map(g => g.category.id)).toEqual(['oc', 'hr', 'k'])
  })

  it('searches titles without regard to case, and hides empty categories while searching', () => {
    const groups = groupArticles(cats, arts, '  LEAVE ', true, 'en')
    expect(groups.map(g => g.category.id)).toEqual(['hr'])
    expect(groups[0].articles.map(a => a.id)).toEqual(['1'])
  })

  it('puts an article with a lower position first, whatever its title', () => {
    const ordered = [...arts, art('4', 'hr', 'Zebra crossing rules', '', -1)]
    expect(groupArticles(cats, ordered, '', false, 'en')[1].articles.map(a => a.id)).toEqual(['4', '3', '1'])
  })

  it('finds an article by its title in the other language', () => {
    expect(groupArticles(cats, arts, '请假', false, 'en')[0].articles.map(a => a.id)).toEqual(['1'])
  })

  it('returns nothing when no title matches', () => {
    expect(groupArticles(cats, arts, 'payroll', true, 'en')).toEqual([])
  })
})

describe('category order', () => {
  it('breaks sort_order ties by name', () => {
    expect(sortCategories([cat('b', 'B', 0), cat('a', 'A', 0)]).map(c => c.id)).toEqual(['a', 'b'])
  })

  it('finds the neighbour in display order and stops at the ends', () => {
    expect(neighbour(cats, 'hr', -1)?.id).toBe('oc')
    expect(neighbour(cats, 'hr', 1)?.id).toBe('k')
    expect(neighbour(cats, 'oc', -1)).toBeNull()
    expect(neighbour(cats, 'k', 1)).toBeNull()
  })
})

import { categoryNav, inCategory } from './group'

describe('categoryNav', () => {
  const cats = [
    { id: 'b', name: 'Fire Safety', sort_order: 20 },
    { id: 'a', name: 'HR', sort_order: 10 },
    { id: 'c', name: 'Empty', sort_order: 30 },
  ]
  const arts = [
    { id: '1', category_id: 'a' }, { id: '2', category_id: 'a' }, { id: '3', category_id: 'b' },
  ] as never[]
  it('lists categories in display order with their article counts, hiding empty ones', () => {
    expect(categoryNav(cats, arts, false)).toEqual([
      { id: 'a', name: 'HR', count: 2 },
      { id: 'b', name: 'Fire Safety', count: 1 },
    ])
  })
  it('keeps empty categories for an editor', () => {
    expect(categoryNav(cats, arts, true).map(c => c.id)).toEqual(['a', 'b', 'c'])
  })
})

describe('inCategory', () => {
  const groups = [
    { category: { id: 'a', name: 'HR', sort_order: 10 }, articles: [] },
    { category: { id: 'b', name: 'Fire Safety', sort_order: 20 }, articles: [] },
  ]
  it('shows only the chosen category', () => {
    expect(inCategory(groups, 'b', false).map(g => g.category.id)).toEqual(['b'])
  })
  it('shows everything with no category, during a search, or for an unknown id', () => {
    expect(inCategory(groups, null, false)).toHaveLength(2)
    expect(inCategory(groups, 'b', true)).toHaveLength(2)
    expect(inCategory(groups, 'zzz', false)).toHaveLength(2)
  })
})
