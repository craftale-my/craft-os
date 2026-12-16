import { describe, expect, it } from 'vitest'
import type { CatalogsImport } from './feedmeExport'
import { buildSyncPlan, groupLines, newCatalogNames, withoutCatalogs, type MenuState } from './feedmeSync'

function feedme(): CatalogsImport {
  return {
    categories: [{ name: 'Cakes', sortOrder: 0 }, { name: 'Seasonal', sortOrder: 1 }],
    products: [
      { feedmeId: 'p-cake', name: 'Yam Cake', internalName: null, description: null, category: 'Cakes', availability: 'all',
        isAddon: false, takeawayFeeSen: 0, sortOrder: 0, variants: [{ key: '', name: 'Regular', priceSen: 1500, sortOrder: 0 }] },
      { feedmeId: 'p-crisp', name: 'Choco Almond Cookies', internalName: null, description: null, category: 'Seasonal',
        availability: 'all', isAddon: false, takeawayFeeSen: 0, sortOrder: 1, variants: [{ key: '', name: 'Regular', priceSen: 3500, sortOrder: 0 }] },
      { feedmeId: 'p-new', name: 'Gift Box', internalName: null, description: null, category: 'Seasonal', availability: 'all',
        isAddon: false, takeawayFeeSen: 100, sortOrder: 2, variants: [{ key: '', name: 'Regular', priceSen: 4500, sortOrder: 0 }] },
      { feedmeId: 'p-egg', name: 'EGG', internalName: null, description: null, category: 'Cakes', availability: 'all',
        isAddon: true, takeawayFeeSen: 0, sortOrder: 3, variants: [{ key: '', name: 'Regular', priceSen: 300, sortOrder: 0 }] },
    ],
    groups: [{
      feedmeId: 'g-add', name: 'Add-on', min: 0, max: 3, stackable: false, sortOrder: 0,
      options: [{ productFeedmeId: 'p-egg', variantKey: '', name: 'EGG', priceSen: 350, isDefault: false, availability: 'all', sortOrder: 0 }],
    }],
    links: [{ productFeedmeId: 'p-cake', groupFeedmeId: 'g-add', sortOrder: 0 }],
    catalogs: [{
      name: 'Craft Cafe', sortOrder: 0,
      products: [
        { feedmeId: 'p-crisp', availability: 'all', sortOrder: 0, prices: [{ key: '', priceSen: 3500 }] },
        { feedmeId: 'p-new', availability: 'all', sortOrder: 1, prices: [{ key: '', priceSen: 4500 }] },
      ],
      optionPrices: [],
    }, { name: 'Grab Mart KEPONG', sortOrder: 1, products: [], optionPrices: [] }],
  }
}

function state(): MenuState {
  return {
    categories: ['Cakes', 'Craft Cookies'],
    products: [
      { feedmeId: 'p-cake', name: 'Yam Cake', internalName: null, description: null, category: 'Cakes', availability: 'all', isAddon: false },
      { feedmeId: 'p-crisp', name: 'Earl Grey Crisp', internalName: null, description: null, category: 'Craft Cookies', availability: 'hidden', isAddon: false },
      { feedmeId: 'p-egg', name: 'EGG', internalName: null, description: null, category: 'Cakes', availability: 'all', isAddon: true },
      { feedmeId: 'p-old', name: 'Old Tart', internalName: null, description: null, category: 'Cakes', availability: 'all', isAddon: false },
    ],
    variants: [
      { productFeedmeId: 'p-cake', key: '', name: 'Regular', priceSen: 1500, isActive: true },
      { productFeedmeId: 'p-cake', key: 'k-big', name: 'Big', priceSen: 4000, isActive: true },
      { productFeedmeId: 'p-cake', key: 'cos-abc', name: 'Made here', priceSen: 900, isActive: true },
      { productFeedmeId: 'p-crisp', key: '', name: 'Regular', priceSen: 3000, isActive: true },
      { productFeedmeId: 'p-egg', key: '', name: 'Regular', priceSen: 300, isActive: true },
    ],
    groups: [{ feedmeId: 'g-add', name: 'Add-on', min: 0, max: 3, stackable: false }],
    options: [
      { groupFeedmeId: 'g-add', productFeedmeId: 'p-egg', variantKey: '', name: 'EGG', priceSen: 300, isDefault: false, availability: 'all' },
      { groupFeedmeId: 'g-add', productFeedmeId: 'p-old', variantKey: '', name: 'Old Tart', priceSen: 500, isDefault: false, availability: 'all' },
    ],
    links: [{ productFeedmeId: 'p-cake', groupFeedmeId: 'g-add' }, { productFeedmeId: 'p-crisp', groupFeedmeId: 'g-add' }],
    catalogs: ['Craft Cafe'],
    catalogProducts: [
      { catalog: 'Craft Cafe', productFeedmeId: 'p-cake', availability: 'all' },
      { catalog: 'Craft Cafe', productFeedmeId: 'p-crisp', availability: 'counter_only' },
    ],
    catalogPrices: [{ catalog: 'Craft Cafe', productFeedmeId: 'p-crisp', variantKey: '', priceSen: 3000 }],
    optionPrices: [{ catalog: 'Craft Cafe', groupFeedmeId: 'g-add', productFeedmeId: 'p-egg', variantKey: '', priceSen: 250 }],
  }
}

describe('buildSyncPlan', () => {
  const plan = buildSyncPlan(feedme(), state())
  const c = plan.changes

  it('adds only new categories', () => {
    expect(c.categories).toEqual([{ name: 'Seasonal', sortOrder: 1 }])
  })

  it('adds new products with Feedme’s fee, updates changed ones, leaves unchanged ones out', () => {
    const byId = Object.fromEntries(c.products.map((p) => [p.feedmeId, p]))
    expect(byId['p-new']).toMatchObject({ isNew: true, takeawayFeeSen: 100, category: 'Seasonal' })
    expect(byId['p-crisp']).toMatchObject({ isNew: false, name: 'Choco Almond Cookies', category: 'Seasonal', availability: 'all' })
    expect(byId['p-cake']).toBeUndefined()
    expect(byId['p-egg']).toBeUndefined()
  })

  it('hides a product Feedme no longer has', () => {
    expect(c.products.find((p) => p.feedmeId === 'p-old')).toMatchObject({ availability: 'hidden', name: 'Old Tart', isNew: false })
  })

  it('reprices sizes, switches off a dropped Feedme size, never touches a cos- size', () => {
    expect(c.variants).toEqual(expect.arrayContaining([
      { productFeedmeId: 'p-crisp', key: '', name: 'Regular', priceSen: 3500, sortOrder: 0 },
      { productFeedmeId: 'p-new', key: '', name: 'Regular', priceSen: 4500, sortOrder: 0 },
    ]))
    expect(c.variants.some((v) => v.productFeedmeId === 'p-cake')).toBe(false)
    expect(c.variantsOff).toEqual([{ productFeedmeId: 'p-cake', key: 'k-big' }])
  })

  it('updates a changed option and hides one Feedme dropped', () => {
    expect(c.options).toEqual([expect.objectContaining({ productFeedmeId: 'p-egg', priceSen: 350 })])
    expect(c.optionsHidden).toEqual([{ groupFeedmeId: 'g-add', productFeedmeId: 'p-old', variantKey: '' }])
    expect(c.groups).toEqual([])
  })

  it('removes a link Feedme no longer has, keeps the rest', () => {
    expect(c.linksAdd).toEqual([])
    expect(c.linksRemove).toEqual([{ productFeedmeId: 'p-crisp', groupFeedmeId: 'g-add' }])
  })

  it('creates a catalog Craft OS lacks and mirrors availability and prices', () => {
    expect(c.catalogs).toEqual([{ name: 'Grab Mart KEPONG', sortOrder: 1 }])
    expect(c.catalogProducts).toEqual(expect.arrayContaining([
      { catalog: 'Craft Cafe', productFeedmeId: 'p-cake', availability: 'hidden', sortOrder: 0 },
      { catalog: 'Craft Cafe', productFeedmeId: 'p-crisp', availability: 'all', sortOrder: 0 },
      { catalog: 'Craft Cafe', productFeedmeId: 'p-new', availability: 'all', sortOrder: 1 },
    ]))
    // a product never in a catalog that should stay out of it is not written
    expect(c.catalogProducts.some((r) => r.productFeedmeId === 'p-egg')).toBe(false)
    expect(c.catalogPrices).toEqual(expect.arrayContaining([
      { catalog: 'Craft Cafe', productFeedmeId: 'p-crisp', variantKey: '', priceSen: 3500 },
      { catalog: 'Craft Cafe', productFeedmeId: 'p-new', variantKey: '', priceSen: 4500 },
    ]))
  })

  it('drops a catalog add-on price Feedme no longer lists', () => {
    expect(c.optionPrices).toEqual([])
    expect(c.optionPricesRemove).toEqual([{ catalog: 'Craft Cafe', groupFeedmeId: 'g-add', productFeedmeId: 'p-egg', variantKey: '' }])
  })

  it('says each change in words, grouped in a fixed order', () => {
    const groups = groupLines(plan.lines)
    expect(groups.map((g) => g.section)).toEqual([
      'New products', 'Product changes', 'Gone from Feedme', 'Sizes and default prices', 'Add-on options',
      'Add-on links', 'New catalogs', 'Catalog availability', 'Catalog prices', 'Catalog add-on prices',
    ])
    expect(groups.find((g) => g.section === 'Product changes')?.lines[0])
      .toBe('Choco Almond Cookies: renamed from "Earl Grey Crisp"; category Craft Cookies → Seasonal; hidden → on sale')
    expect(plan.count).toBe(Object.values(c).reduce((n, l) => n + l.length, 0))
  })

  it('finds nothing to do when the menu already matches', () => {
    const same = buildSyncPlan(feedme(), state())
    const applied: MenuState = {
      categories: ['Cakes', 'Seasonal'],
      products: feedme().products.map(({ feedmeId, name, internalName, description, category, availability, isAddon }) =>
        ({ feedmeId, name, internalName, description, category, availability, isAddon })),
      variants: feedme().products.flatMap((p) => p.variants.map((v) => ({ productFeedmeId: p.feedmeId, key: v.key, name: v.name, priceSen: v.priceSen, isActive: true }))),
      groups: [{ feedmeId: 'g-add', name: 'Add-on', min: 0, max: 3, stackable: false }],
      options: [{ groupFeedmeId: 'g-add', productFeedmeId: 'p-egg', variantKey: '', name: 'EGG', priceSen: 350, isDefault: false, availability: 'all' }],
      links: [{ productFeedmeId: 'p-cake', groupFeedmeId: 'g-add' }],
      catalogs: ['Craft Cafe', 'Grab Mart KEPONG'],
      catalogProducts: same.changes.catalogProducts.map(({ catalog, productFeedmeId, availability }) => ({ catalog, productFeedmeId, availability })),
      catalogPrices: same.changes.catalogPrices,
      optionPrices: [],
    }
    expect(buildSyncPlan(feedme(), applied).count).toBe(0)
  })
})

describe('switched-off products and new catalogs', () => {
  it('does not report a switched-off product as gone', () => {
    const s = state()
    s.products = s.products.map((p) => (p.feedmeId === 'p-old' ? { ...p, isActive: false } : p))
    expect(buildSyncPlan(feedme(), s).changes.products.some((p) => p.feedmeId === 'p-old')).toBe(false)
  })

  it('lists new catalogs and can leave them out', () => {
    expect(newCatalogNames(feedme(), state())).toEqual(['Grab Mart KEPONG'])
    const plan = buildSyncPlan(withoutCatalogs(feedme(), ['Grab Mart KEPONG']), state())
    expect(plan.changes.catalogs).toEqual([])
    expect(plan.changes.catalogProducts.some((r) => r.catalog === 'Grab Mart KEPONG')).toBe(false)
  })
})
