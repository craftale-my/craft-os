import { useState } from 'react'
import { Link } from 'react-router-dom'
import { buildCatalogsImport, readFeedmeExport, type CatalogsImport } from './feedmeExport'
import { buildSyncPlan, groupLines, newCatalogNames, withoutCatalogs, type MenuState, type SyncPlan } from './feedmeSync'
import { fetchFeedmeState, syncFeedme, type SyncReport } from './menuApi'
import { PageHeader, btnCls, errorText, linkBtnCls } from './editorUi'

type Stage =
  | { kind: 'pick' }
  | { kind: 'loading' }
  | { kind: 'preview'; fileName: string; feedme: CatalogsImport; state: MenuState; warnings: string[] }
  | { kind: 'applying' }
  | { kind: 'done'; report: SyncReport; left: number }

/** Feedme's export → only what changed (SOP §3: the weekly sync while Feedme is the live POS). */
function readExport(bytes: Uint8Array) {
  try {
    return readFeedmeExport(bytes)
  } catch (e) {
    const msg = errorText(e)
    throw new Error(/invalid zip|unexpected eof/i.test(msg) ? 'That file is not a Feedme export zip (books_….zip).' : msg)
  }
}

const REPORT_LABELS: [string, string][] = [
  ['productsAdded', 'products added'], ['productsChanged', 'products changed'], ['sizes', 'sizes added or repriced'],
  ['sizesOff', 'sizes switched off'], ['groups', 'add-on groups'], ['options', 'add-on options'],
  ['optionsHidden', 'add-on options hidden'], ['linksAdded', 'links added'], ['linksRemoved', 'links removed'],
  ['catalogs', 'catalogs created'], ['catalogProducts', 'catalog availabilities'], ['catalogPrices', 'catalog prices'],
  ['optionPrices', 'catalog add-on prices'], ['optionPricesRemoved', 'catalog add-on prices removed'],
]

export default function FeedmeSyncPage() {
  const [stage, setStage] = useState<Stage>({ kind: 'pick' })
  const [error, setError] = useState<string | null>(null)
  const [createCatalogs, setCreateCatalogs] = useState<Set<string>>(new Set())

  const onFile = async (file: File | undefined) => {
    if (!file) return
    setError(null)
    setStage({ kind: 'loading' })
    try {
      const { payload, warnings } = buildCatalogsImport(readExport(new Uint8Array(await file.arrayBuffer())))
      const state = await fetchFeedmeState()
      setCreateCatalogs(new Set())
      setStage({ kind: 'preview', fileName: file.name, feedme: payload, state, warnings })
    } catch (e) {
      setError(errorText(e))
      setStage({ kind: 'pick' })
    }
  }

  const planFor = (feedme: CatalogsImport, state: MenuState): SyncPlan => {
    const skip = newCatalogNames(feedme, state).filter((n) => !createCatalogs.has(n))
    return buildSyncPlan(withoutCatalogs(feedme, skip), state)
  }

  const apply = async (feedme: CatalogsImport, plan: SyncPlan) => {
    setStage({ kind: 'applying' })
    try {
      const report = await syncFeedme(plan.changes)
      // read the menu again and compare: what is left is what this sync could not change
      const after = await fetchFeedmeState()
      const skip = newCatalogNames(feedme, after).filter((n) => !createCatalogs.has(n))
      const left = buildSyncPlan(withoutCatalogs(feedme, skip), after).count
      setStage({ kind: 'done', report, left })
    } catch (e) {
      setError(errorText(e))
      setStage({ kind: 'pick' })
    }
  }

  return (
    <div className="space-y-4 p-6">
      <PageHeader title="Sync from Feedme"
        hint="While Feedme is the live POS, sync after every menu change there, and at least once a week.">
        <Link to="/menu/import" className={linkBtnCls}>Full import</Link>
      </PageHeader>
      <p className="max-w-3xl text-sm text-gray-500">
        In the Feedme portal go to Menu → Products → Export and choose the downloaded <code>books_….zip</code>. Craft OS
        compares it with the menu and changes only what differs: names, categories, availability, sizes and prices,
        add-on groups and options, and what each Feedme catalog sells at what price. Takeaway fees, SST, print routes,
        photos, products and sizes switched off here, recipes, and anything made only in Craft OS are kept. Nothing is
        deleted: a product Feedme dropped is hidden, a size switched off, an add-on option hidden.
      </p>

      {error && <p className="rounded bg-red-50 p-3 text-sm text-red-700">{error}</p>}

      {stage.kind === 'pick' && <input type="file" accept=".zip" onChange={(e) => void onFile(e.target.files?.[0])} />}
      {stage.kind === 'loading' && <p className="text-sm">Reading the export and the menu…</p>}
      {stage.kind === 'applying' && <p className="text-sm">Syncing…</p>}

      {stage.kind === 'preview' && (() => {
        const plan = planFor(stage.feedme, stage.state)
        const groups = groupLines(plan.lines)
        const newCatalogs = newCatalogNames(stage.feedme, stage.state)
        return (
          <div className="space-y-3 rounded border border-border p-4 text-sm">
            <p>
              <b>{stage.fileName}</b>: {stage.feedme.products.length} products, {stage.feedme.catalogs.length} catalogs.{' '}
              {plan.count === 0 ? 'The menu already matches Feedme.' : `${plan.lines.length} changes to make.`}
            </p>
            {newCatalogs.length > 0 && (
              <div className="space-y-1 rounded bg-amber-50 p-3 text-amber-900">
                <p>Feedme has catalogs Craft OS does not. Tick the ones to create (a catalog sells only at the branches you assign it to in POS settings):</p>
                {newCatalogs.map((name) => (
                  <label key={name} className="block">
                    <input type="checkbox" className="mr-2" checked={createCatalogs.has(name)}
                      onChange={(e) => setCreateCatalogs((cur) => {
                        const next = new Set(cur)
                        if (e.target.checked) next.add(name)
                        else next.delete(name)
                        return next
                      })} />
                    {name}
                  </label>
                ))}
              </div>
            )}
            {groups.map((g) => (
              <details key={g.section} open={g.lines.length <= 15}>
                <summary className="cursor-pointer font-medium">{g.section} ({g.lines.length})</summary>
                <ul className="mt-1 list-disc pl-5">
                  {g.lines.slice(0, 300).map((line, i) => <li key={i}>{line}</li>)}
                  {g.lines.length > 300 && <li>…and {g.lines.length - 300} more</li>}
                </ul>
              </details>
            ))}
            {stage.warnings.length > 0 && (
              <details>
                <summary className="cursor-pointer">{stage.warnings.length} warnings from the export</summary>
                <ul className="mt-1 list-disc pl-5">
                  {stage.warnings.slice(0, 100).map((w, i) => <li key={i}>{w}</li>)}
                </ul>
              </details>
            )}
            {groups.some((g) => g.section === 'New products') && (
              <p className="text-gray-500">
                New products have no recipe yet: add one in <Link to="/procurement/menu-costing" className="underline">Menu Costing</Link> so their cost and stock use are counted.
              </p>
            )}
            <div className="flex gap-2">
              <button className={btnCls} disabled={plan.count === 0} onClick={() => void apply(stage.feedme, plan)}>
                Apply {plan.lines.length} changes
              </button>
              <button className={linkBtnCls} onClick={() => setStage({ kind: 'pick' })}>Choose another file</button>
            </div>
          </div>
        )
      })()}

      {stage.kind === 'done' && (
        <div className="space-y-2 rounded border border-border p-4 text-sm">
          <p>
            Synced:{' '}
            {REPORT_LABELS.filter(([k]) => (stage.report[k] ?? 0) > 0).map(([k, label]) => `${stage.report[k]} ${label}`).join(', ') || 'nothing to change'}.
          </p>
          {(stage.report.pricesMissingInCraftCatalogs ?? 0) > 0 && (
            <p className="text-amber-800">
              {stage.report.pricesMissingInCraftCatalogs} sizes have no price in a catalog made in Craft OS. Open that catalog and enter them.
            </p>
          )}
          <p>{stage.left === 0 ? 'Checked: the menu now matches Feedme.' : `${stage.left} differences remain — choose the file again to see them.`}</p>
          <div className="flex gap-3">
            <Link to="/menu" className="underline">Open the menu</Link>
            <button className="underline" onClick={() => setStage({ kind: 'pick' })}>Sync another file</button>
          </div>
        </div>
      )}
    </div>
  )
}
