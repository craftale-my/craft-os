import type { Availability, CatalogsImport } from './feedmeExport'

/**
 * Feedme → Craft OS sync by difference (docs/inventory/menu-management/1-菜单变更流程-SOP.md §3).
 *
 * The full import (menu_import_catalogs) resets everything that came from Feedme. Once
 * Craft OS holds its own settings — takeaway packaging fees, switched-off products,
 * recipes on add-on options — that reset loses them. This sync compares the export with
 * the menu as it is and sends only what Feedme changed, field by field:
 *
 * - Feedme decides: product name, internal name, description, category, availability,
 *   add-on flag; size names and default prices; add-on groups and their options;
 *   which groups a product offers; which catalogs exist, what each sells and at what price.
 * - Craft OS keeps: takeaway fee, SST, print route, photo, the on/off switch of products
 *   and sizes, sort order, recipes, and everything made only in Craft OS (rows with no
 *   Feedme id, sizes with a `cos-` key, groups with no Feedme id, catalogs Feedme does not list).
 * - Nothing is deleted except a link to an add-on group Feedme no longer offers on that
 *   product, and a catalog's own add-on price Feedme no longer lists (the default applies
 *   again). A product or size Feedme dropped is hidden / switched off; an option Feedme
 *   dropped is hidden, so its recipe and its place in past orders stay.
 */

// ── The menu as it is: only the rows that came from Feedme ──────────────────────────
export interface StateProduct {
  feedmeId: string
  name: string
  internalName: string | null
  description: string | null
  category: string | null
  availability: Availability
  isAddon: boolean
  /** switched off in Craft OS (the state reader sends it; a product made off is not reported as gone) */
  isActive?: boolean
}
export interface StateVariant { productFeedmeId: string; key: string; name: string; priceSen: number; isActive: boolean }
export interface StateGroup { feedmeId: string; name: string; min: number; max: number; stackable: boolean }
export interface OptionRef { groupFeedmeId: string; productFeedmeId: string; variantKey: string }
export interface StateOption extends OptionRef {
  name: string
  priceSen: number
  isDefault: boolean
  availability: Availability
}
export interface StateLink { productFeedmeId: string; groupFeedmeId: string }
export interface StateCatalogProduct { catalog: string; productFeedmeId: string; availability: Availability }
export interface StateCatalogPrice { catalog: string; productFeedmeId: string; variantKey: string; priceSen: number }
export interface StateOptionPrice extends OptionRef { catalog: string; priceSen: number }

export interface MenuState {
  categories: string[]
  products: StateProduct[]
  variants: StateVariant[]
  groups: StateGroup[]
  options: StateOption[]
  links: StateLink[]
  /** Feedme names of the catalogs Craft OS has (menu_catalogs.feedme_catalog_name) */
  catalogs: string[]
  catalogProducts: StateCatalogProduct[]
  catalogPrices: StateCatalogPrice[]
  optionPrices: StateOptionPrice[]
}

// ── What menu_sync_feedme takes; every reference is by Feedme id ────────────────────
export interface SyncProduct extends Omit<StateProduct, 'isActive'> { isNew: boolean; takeawayFeeSen: number; sortOrder: number }
export interface SyncChanges {
  categories: { name: string; sortOrder: number }[]
  products: SyncProduct[]
  variants: { productFeedmeId: string; key: string; name: string; priceSen: number; sortOrder: number }[]
  variantsOff: { productFeedmeId: string; key: string }[]
  groups: { feedmeId: string; name: string; min: number; max: number; stackable: boolean; sortOrder: number }[]
  options: (OptionRef & { name: string; priceSen: number; isDefault: boolean; availability: Availability; sortOrder: number })[]
  optionsHidden: OptionRef[]
  linksAdd: { productFeedmeId: string; groupFeedmeId: string; sortOrder: number }[]
  linksRemove: StateLink[]
  catalogs: { name: string; sortOrder: number }[]
  catalogProducts: { catalog: string; productFeedmeId: string; availability: Availability; sortOrder: number }[]
  catalogPrices: StateCatalogPrice[]
  optionPrices: StateOptionPrice[]
  optionPricesRemove: (OptionRef & { catalog: string })[]
}

export type SyncSection =
  | 'New products' | 'Product changes' | 'Gone from Feedme' | 'Sizes and default prices'
  | 'Add-on groups' | 'Add-on options' | 'Add-on links' | 'New catalogs' | 'Catalog availability'
  | 'Catalog prices' | 'Catalog add-on prices'
export const SECTION_ORDER: readonly SyncSection[] = [
  'New products', 'Product changes', 'Gone from Feedme', 'Sizes and default prices', 'Add-on groups',
  'Add-on options', 'Add-on links', 'New catalogs', 'Catalog availability', 'Catalog prices', 'Catalog add-on prices',
]
export interface SyncLine { section: SyncSection; text: string }
export interface SyncPlan { changes: SyncChanges; lines: SyncLine[]; count: number }

const rm = (sen: number) => `RM ${(sen / 100).toFixed(2)}`
const AVAIL: Record<Availability, string> = { all: 'on sale', counter_only: 'counter only', hidden: 'hidden' }
const vKey = (productFeedmeId: string, key: string) => `${productFeedmeId}\u0000${key}`
const oKey = (o: OptionRef) => `${o.groupFeedmeId}\u0000${o.productFeedmeId}\u0000${o.variantKey}`
const sizeLabel = (name: string) => (name && name !== 'Regular' ? ` / ${name}` : '')

export function buildSyncPlan(feedme: CatalogsImport, state: MenuState): SyncPlan {
  const lines: SyncLine[] = []
  const add = (section: SyncSection, text: string) => lines.push({ section, text })
  const c: SyncChanges = {
    categories: [], products: [], variants: [], variantsOff: [], groups: [], options: [], optionsHidden: [],
    linksAdd: [], linksRemove: [], catalogs: [], catalogProducts: [], catalogPrices: [], optionPrices: [], optionPricesRemove: [],
  }
  const productName = new Map<string, string>()
  for (const p of state.products) productName.set(p.feedmeId, p.name)
  for (const p of feedme.products) productName.set(p.feedmeId, p.name)
  const pName = (id: string) => productName.get(id) ?? id

  // categories: only new names (order and on/off of existing ones are Craft OS's)
  const haveCat = new Set(state.categories)
  for (const cat of feedme.categories) if (!haveCat.has(cat.name)) c.categories.push(cat)

  // products
  const stateProduct = new Map(state.products.map((p) => [p.feedmeId, p]))
  const feedmeIds = new Set(feedme.products.map((p) => p.feedmeId))
  for (const p of feedme.products) {
    const cur = stateProduct.get(p.feedmeId)
    const next: SyncProduct = {
      feedmeId: p.feedmeId, name: p.name, internalName: p.internalName, description: p.description, category: p.category,
      availability: p.availability, isAddon: p.isAddon, isNew: !cur, takeawayFeeSen: p.takeawayFeeSen, sortOrder: p.sortOrder,
    }
    if (!cur) {
      c.products.push(next)
      add('New products', `${p.category} · ${p.name} · ${p.variants.map((v) => `${v.name} ${rm(v.priceSen)}`).join(', ')}`)
      continue
    }
    const diffs: string[] = []
    if (cur.name !== p.name) diffs.push(`renamed from "${cur.name}"`)
    if ((cur.category ?? '') !== p.category) diffs.push(`category ${cur.category ?? '—'} → ${p.category}`)
    if (cur.availability !== p.availability) diffs.push(`${AVAIL[cur.availability]} → ${AVAIL[p.availability]}`)
    if (cur.isAddon !== p.isAddon) diffs.push(p.isAddon ? 'now an add-on item' : 'no longer an add-on item')
    if ((cur.internalName ?? null) !== (p.internalName ?? null)) diffs.push('internal name')
    if ((cur.description ?? null) !== (p.description ?? null)) diffs.push('description')
    if (diffs.length) {
      c.products.push(next)
      add('Product changes', `${p.name}: ${diffs.join('; ')}`)
    }
  }
  for (const cur of state.products) {
    if (feedmeIds.has(cur.feedmeId) || cur.availability === 'hidden' || cur.isActive === false) continue
    const { isActive: _off, ...rest } = cur
    c.products.push({ ...rest, availability: 'hidden', isNew: false, takeawayFeeSen: 0, sortOrder: 0 })
    add('Gone from Feedme', `${cur.name}: hidden`)
  }

  // sizes: Feedme's keys are added / renamed / repriced; a Feedme key it no longer lists is
  // switched off. Sizes made in Craft OS (cos- keys) and the on/off switch are left alone.
  const stateVariant = new Map(state.variants.map((v) => [vKey(v.productFeedmeId, v.key), v]))
  for (const p of feedme.products) {
    const listed = new Set(p.variants.map((v) => v.key))
    for (const v of p.variants) {
      const cur = stateVariant.get(vKey(p.feedmeId, v.key))
      if (cur && cur.name === v.name && cur.priceSen === v.priceSen) continue
      c.variants.push({ productFeedmeId: p.feedmeId, key: v.key, name: v.name, priceSen: v.priceSen, sortOrder: v.sortOrder })
      if (!stateProduct.has(p.feedmeId)) continue // shown under New products
      if (!cur) add('Sizes and default prices', `${p.name}${sizeLabel(v.name)}: new size ${rm(v.priceSen)}`)
      else {
        const d: string[] = []
        if (cur.name !== v.name) d.push(`renamed from "${cur.name}"`)
        if (cur.priceSen !== v.priceSen) d.push(`${rm(cur.priceSen)} → ${rm(v.priceSen)}`)
        add('Sizes and default prices', `${p.name}${sizeLabel(v.name)}: ${d.join('; ')}`)
      }
    }
    for (const cur of state.variants) {
      if (cur.productFeedmeId !== p.feedmeId || !cur.isActive || cur.key.startsWith('cos-') || listed.has(cur.key)) continue
      c.variantsOff.push({ productFeedmeId: p.feedmeId, key: cur.key })
      add('Sizes and default prices', `${p.name}${sizeLabel(cur.name)}: switched off (gone from Feedme)`)
    }
  }

  // add-on groups and options
  const stateGroup = new Map(state.groups.map((g) => [g.feedmeId, g]))
  const stateOption = new Map(state.options.map((o) => [oKey(o), o]))
  for (const g of feedme.groups) {
    const cur = stateGroup.get(g.feedmeId)
    const changed = !cur || cur.name !== g.name || cur.min !== g.min || cur.max !== g.max || cur.stackable !== g.stackable
    if (changed) {
      c.groups.push({ feedmeId: g.feedmeId, name: g.name, min: g.min, max: g.max, stackable: g.stackable, sortOrder: g.sortOrder })
      add('Add-on groups', cur ? `${g.name}: ${cur.name !== g.name ? `renamed from "${cur.name}"; ` : ''}choose ${g.min}–${g.max}${g.stackable ? ', stackable' : ''}`
        : `${g.name}: new group with ${g.options.length} options`)
    }
    const listed = new Set<string>()
    for (const o of g.options) {
      const ref: OptionRef = { groupFeedmeId: g.feedmeId, productFeedmeId: o.productFeedmeId, variantKey: o.variantKey }
      listed.add(oKey(ref))
      const was = stateOption.get(oKey(ref))
      if (was && was.name === o.name && was.priceSen === o.priceSen && was.isDefault === o.isDefault && was.availability === o.availability) continue
      c.options.push({ ...ref, name: o.name, priceSen: o.priceSen, isDefault: o.isDefault, availability: o.availability, sortOrder: o.sortOrder })
      if (!cur) continue // shown with the new group
      if (!was) add('Add-on options', `${g.name}: new option ${o.name}${o.priceSen ? ` +${rm(o.priceSen)}` : ''}`)
      else {
        const d: string[] = []
        if (was.name !== o.name) d.push(`renamed from "${was.name}"`)
        if (was.priceSen !== o.priceSen) d.push(`+${rm(was.priceSen)} → +${rm(o.priceSen)}`)
        if (was.isDefault !== o.isDefault) d.push(o.isDefault ? 'now the default' : 'no longer the default')
        if (was.availability !== o.availability) d.push(`${AVAIL[was.availability]} → ${AVAIL[o.availability]}`)
        add('Add-on options', `${g.name} · ${o.name}: ${d.join('; ')}`)
      }
    }
    for (const was of state.options) {
      if (was.groupFeedmeId !== g.feedmeId || was.availability === 'hidden' || listed.has(oKey(was))) continue
      c.optionsHidden.push({ groupFeedmeId: was.groupFeedmeId, productFeedmeId: was.productFeedmeId, variantKey: was.variantKey })
      add('Add-on options', `${g.name} · ${was.name}: hidden (gone from Feedme)`)
    }
  }

  // which Feedme groups each Feedme product offers (links to Craft OS groups are kept)
  const groupName = new Map<string, string>()
  for (const g of state.groups) groupName.set(g.feedmeId, g.name)
  for (const g of feedme.groups) groupName.set(g.feedmeId, g.name)
  const linkKey = (l: StateLink) => `${l.productFeedmeId}\u0000${l.groupFeedmeId}`
  const haveLink = new Set(state.links.map(linkKey))
  const wantLink = new Set(feedme.links.map(linkKey))
  for (const l of feedme.links) {
    if (haveLink.has(linkKey(l))) continue
    c.linksAdd.push(l)
    if (stateProduct.has(l.productFeedmeId)) add('Add-on links', `${pName(l.productFeedmeId)}: now offers ${groupName.get(l.groupFeedmeId) ?? l.groupFeedmeId}`)
  }
  for (const l of state.links) {
    if (!feedmeIds.has(l.productFeedmeId) || wantLink.has(linkKey(l))) continue
    c.linksRemove.push(l)
    add('Add-on links', `${pName(l.productFeedmeId)}: no longer offers ${groupName.get(l.groupFeedmeId) ?? l.groupFeedmeId}`)
  }

  // catalogs
  const haveCatalog = new Set(state.catalogs)
  const cpState = new Map(state.catalogProducts.map((r) => [`${r.catalog}\u0000${r.productFeedmeId}`, r.availability]))
  const priceState = new Map(state.catalogPrices.map((r) => [`${r.catalog}\u0000${vKey(r.productFeedmeId, r.variantKey)}`, r.priceSen]))
  const optPriceState = new Map(state.optionPrices.map((r) => [`${r.catalog}\u0000${oKey(r)}`, r]))
  const variantName = new Map<string, string>()
  for (const v of state.variants) variantName.set(vKey(v.productFeedmeId, v.key), v.name)
  for (const p of feedme.products) for (const v of p.variants) variantName.set(vKey(p.feedmeId, v.key), v.name)
  for (const cat of feedme.catalogs) {
    const isNew = !haveCatalog.has(cat.name)
    if (isNew) {
      c.catalogs.push({ name: cat.name, sortOrder: cat.sortOrder })
      add('New catalogs', `${cat.name}: ${cat.products.length} products. Choose which branches use it in POS settings.`)
    }
    const listed = new Map(cat.products.map((p) => [p.feedmeId, p]))
    for (const p of feedme.products) {
      const row = listed.get(p.feedmeId)
      const want: Availability = row ? row.availability : 'hidden'
      const cur = cpState.get(`${cat.name}\u0000${p.feedmeId}`)
      if (cur === want || (cur === undefined && want === 'hidden')) continue
      c.catalogProducts.push({ catalog: cat.name, productFeedmeId: p.feedmeId, availability: want, sortOrder: row?.sortOrder ?? 0 })
      if (!isNew) add('Catalog availability', `${cat.name} · ${p.name}: ${cur ? AVAIL[cur] : 'not in catalog'} → ${AVAIL[want]}`)
    }
    for (const row of cat.products) {
      for (const pr of row.prices) {
        const k = vKey(row.feedmeId, pr.key)
        const cur = priceState.get(`${cat.name}\u0000${k}`)
        if (cur === pr.priceSen) continue
        c.catalogPrices.push({ catalog: cat.name, productFeedmeId: row.feedmeId, variantKey: pr.key, priceSen: pr.priceSen })
        if (!isNew && cur !== undefined) {
          add('Catalog prices', `${cat.name} · ${pName(row.feedmeId)}${sizeLabel(variantName.get(k) ?? '')}: ${rm(cur)} → ${rm(pr.priceSen)}`)
        }
      }
    }
    const wantOpt = new Set<string>()
    for (const op of cat.optionPrices) {
      const k = `${cat.name}\u0000${oKey(op)}`
      wantOpt.add(k)
      const cur = optPriceState.get(k)
      if (cur && cur.priceSen === op.priceSen) continue
      c.optionPrices.push({ catalog: cat.name, groupFeedmeId: op.groupFeedmeId, productFeedmeId: op.productFeedmeId, variantKey: op.variantKey, priceSen: op.priceSen })
      if (!isNew) add('Catalog add-on prices', `${cat.name} · ${groupName.get(op.groupFeedmeId) ?? op.groupFeedmeId} · ${pName(op.productFeedmeId)}: ${cur ? `+${rm(cur.priceSen)} → ` : ''}+${rm(op.priceSen)}`)
    }
    for (const cur of state.optionPrices) {
      if (cur.catalog !== cat.name || wantOpt.has(`${cat.name}\u0000${oKey(cur)}`)) continue
      c.optionPricesRemove.push({ catalog: cur.catalog, groupFeedmeId: cur.groupFeedmeId, productFeedmeId: cur.productFeedmeId, variantKey: cur.variantKey })
      add('Catalog add-on prices', `${cat.name} · ${groupName.get(cur.groupFeedmeId) ?? cur.groupFeedmeId} · ${pName(cur.productFeedmeId)}: own price removed, default applies`)
    }
  }

  const count = Object.values(c).reduce((n, list) => n + list.length, 0)
  return { changes: c, lines, count }
}

/** Lines grouped in SECTION_ORDER, empty sections left out. */
export function groupLines(lines: SyncLine[]): { section: SyncSection; lines: string[] }[] {
  return SECTION_ORDER.map((section) => ({ section, lines: lines.filter((l) => l.section === section).map((l) => l.text) }))
    .filter((g) => g.lines.length > 0)
}

/** Feedme catalogs Craft OS does not have yet: the sync page asks before creating each. */
export function newCatalogNames(feedme: CatalogsImport, state: MenuState): string[] {
  const have = new Set(state.catalogs)
  return feedme.catalogs.filter((c) => !have.has(c.name)).map((c) => c.name)
}

/** The export without the catalogs left out (new catalogs the user did not tick). */
export function withoutCatalogs(feedme: CatalogsImport, names: readonly string[]): CatalogsImport {
  const skip = new Set(names)
  return { ...feedme, catalogs: feedme.catalogs.filter((c) => !skip.has(c.name)) }
}
