import { useState, useEffect } from 'react'
import { useParams, Link } from 'react-router-dom'
import { supabase } from '../../shared/lib/supabase'
import { PriceHistoryChart } from '../../shared/components/PriceHistoryChart'
import {
  money, qty, isBelowAlert, toPurchaseUnits, unitCostPerBase, formatUnitCost,
} from '../../shared/lib/procurement'
import type { Item, ItemPriceHistory, InventoryBalance, Branch } from '../../shared/types'
import { ITEM_CATEGORY_LABELS } from '../../shared/types'
import { useCan } from '../../shared/lib/permissions'
import ItemPhotoBox from './ItemPhotoBox'
import { removeItemPhoto, uploadItemPhoto, type ItemPhoto } from './itemPhoto'

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="bg-white rounded-xl border border-[#E8DDD0] p-5">
      <h2 className="text-sm font-bold text-brown-dark mb-3">{title}</h2>
      {children}
    </section>
  )
}

function Field({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <p className="text-xs text-brown-faint">{label}</p>
      <p className="text-sm text-brown-dark font-medium mt-0.5">{value}</p>
    </div>
  )
}

export default function ItemDetailPage() {
  const { id } = useParams<{ id: string }>()
  const [item, setItem] = useState<Item | null>(null)
  const [history, setHistory] = useState<ItemPriceHistory[]>([])
  const [balances, setBalances] = useState<InventoryBalance[]>([])
  const [branches, setBranches] = useState<Branch[]>([])
  /** unit_cost of the latest costed stock_in ledger row; null = no receipt yet. */
  const [lastReceiptCost, setLastReceiptCost] = useState<number | null>(null)
  const [loading, setLoading] = useState(true)
  const [notFound, setNotFound] = useState(false)
  const { can } = useCan()
  const canEdit = can('manage_procurement')
  const [photoBusy, setPhotoBusy] = useState(false)
  const [photoError, setPhotoError] = useState('')

  function setPhoto(next: ItemPhoto) {
    setPhotoError('')
    setItem(prev => (prev ? { ...prev, ...next } : prev))
  }

  async function changePhoto(work: () => Promise<ItemPhoto>) {
    setPhotoBusy(true)
    try {
      setPhoto(await work())
    } catch (e) {
      setPhotoError(e instanceof Error ? e.message : 'Could not save the photo')
    } finally {
      setPhotoBusy(false)
    }
  }

  useEffect(() => {
    if (!id) return
    let cancelled = false

    async function load() {
      const [itemRes, histRes, balRes, branchRes, costRes] = await Promise.all([
        supabase.from('items').select('*, supplier:suppliers(id,name,phone,whatsapp)').eq('id', id).maybeSingle(),
        supabase.from('item_price_history').select('*').eq('item_id', id).order('recorded_at'),
        supabase.from('inventory_balances').select('*').eq('item_id', id),
        supabase.from('branches').select('*').eq('is_active', true).order('name'),
        supabase
          .from('inventory_transactions')
          .select('unit_cost')
          .eq('item_id', id)
          .eq('transaction_type', 'stock_in')
          .not('unit_cost', 'is', null)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle(),
      ])
      if (cancelled) return
      if (!itemRes.data) { setNotFound(true); setLoading(false); return }
      setItem(itemRes.data as Item)
      setHistory((histRes.data as ItemPriceHistory[]) ?? [])
      setBalances((balRes.data as InventoryBalance[]) ?? [])
      setBranches((branchRes.data as Branch[]) ?? [])
      const cost = (costRes.data as { unit_cost: number | null } | null)?.unit_cost
      setLastReceiptCost(cost == null ? null : Number(cost))
      setLoading(false)
    }

    load()
    return () => { cancelled = true }
  }, [id])

  if (loading) {
    return <div className="min-h-screen bg-cream-light px-4 py-8 text-center text-sm text-brown-faint">Loading…</div>
  }

  if (notFound || !item) {
    return (
      <div className="min-h-screen bg-cream-light px-4 py-8">
        <div className="max-w-3xl mx-auto text-center py-16">
          <p className="text-sm text-brown-muted">Item not found.</p>
          <Link to="/procurement/items" className="text-sm text-[#C4813A] font-semibold hover:underline mt-2 inline-block">
            ← Back to Items
          </Link>
        </div>
      </div>
    )
  }

  const branchName = (bid: string) => branches.find(b => b.id === bid)?.name ?? 'Unknown branch'
  const total = balances.reduce((sum, b) => sum + Number(b.balance), 0)
  const lowOverall = isBelowAlert(total, item.min_stock_alert)

  return (
    <div className="min-h-screen bg-cream-light">
      <div className="max-w-3xl mx-auto px-4 py-8 lg:px-8 space-y-5">
        <div>
          <Link to="/procurement/items" className="text-xs text-brown-faint hover:text-[#C4813A] transition-colors">
            ← Items
          </Link>
          <div className="flex items-start justify-between gap-4 flex-wrap mt-1">
            <div>
              <h1 className="text-2xl font-bold text-brown-dark">{item.name}</h1>
            </div>
            <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${
              item.status === 'active' ? 'bg-[#EBF5EE] text-[#3D7A50]' : 'bg-[#F0E8DC] text-brown-faint'
            }`}>
              {item.status === 'active' ? 'Active' : 'Inactive'}
            </span>
          </div>
        </div>

        <Card title="Photo">
          <div className="flex items-start gap-4">
            <ItemPhotoBox
              item={item}
              canEdit={canEdit}
              onChange={setPhoto}
              onError={setPhotoError}
              className="w-32 h-32 rounded-xl shrink-0"
            />
            <div className="min-w-0 space-y-2">
              <p className="text-xs text-brown-faint">
                Shown on the order page so staff can recognise the item. A phone photo of the real product works best.
              </p>
              {canEdit && item.image_path && (
                <div className="flex flex-wrap gap-2">
                  <label className="px-3 py-1.5 text-xs rounded-lg border border-[#D4C5B0] text-brown-dark font-medium hover:bg-[#F5EDE0] cursor-pointer">
                    {photoBusy ? 'Saving…' : 'Change photo'}
                    <input
                      type="file" accept="image/*" className="sr-only" disabled={photoBusy}
                      onChange={e => {
                        const f = e.target.files?.[0]
                        e.target.value = ''
                        if (f) changePhoto(() => uploadItemPhoto(item.id, item.image_path, f))
                      }}
                    />
                  </label>
                  <button
                    type="button" disabled={photoBusy}
                    onClick={() => changePhoto(() => removeItemPhoto(item.id, item.image_path))}
                    className="px-3 py-1.5 text-xs rounded-lg border border-[#D4C5B0] text-brown-dark font-medium hover:bg-[#F5EDE0] disabled:opacity-50"
                  >
                    Remove
                  </button>
                </div>
              )}
              {photoError && <p className="text-xs text-red-700">{photoError}</p>}
            </div>
          </div>
        </Card>

        <Card title="Details">
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
            <Field label="Category" value={ITEM_CATEGORY_LABELS[item.category]} />
            <Field label="Supplier" value={item.supplier?.name ?? '—'} />
            <Field label="Latest Price" value={
              item.latest_price == null ? '—' : `${money(item.latest_price)} / ${item.purchase_unit}`
            } />
            <Field label="Conversion" value={`1 ${item.purchase_unit} = ${qty(item.conversion_rate)} ${item.base_unit}`} />
            <Field label="Low Stock Alert" value={
              item.min_stock_alert > 0 ? `${qty(item.min_stock_alert)} ${item.base_unit}` : 'Not set'
            } />
            {lastReceiptCost != null ? (
              <Field label="Unit cost (last receipt)" value={formatUnitCost(lastReceiptCost, item.base_unit)} />
            ) : (
              <Field label="Unit cost (catalogue price)" value={formatUnitCost(
                unitCostPerBase(
                  item.latest_price == null ? null : Number(item.latest_price),
                  Number(item.conversion_rate),
                ),
                item.base_unit,
              )} />
            )}
          </div>
        </Card>

        <Card title="Price History">
          {history.length === 0 ? (
            <p className="text-xs text-brown-faint text-center py-6">
              No prices recorded yet. Prices are captured automatically when goods are received.
            </p>
          ) : (
            <>
              <PriceHistoryChart history={history} unit={item.purchase_unit} />
              <div className="mt-4 divide-y divide-[#F0E8DC] border-t border-[#EDE5D8]">
                {[...history].reverse().slice(0, 8).map(h => (
                  <div key={h.id} className="flex items-center justify-between py-2 text-xs">
                    <span className="text-brown-muted">
                      {new Date(h.recorded_at).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}
                      <span className="text-brown-faint ml-2">
                        {h.source === 'receiving' ? 'from delivery' : 'manual'}
                      </span>
                    </span>
                    <span className="font-semibold text-brown-dark">{money(h.price)}</span>
                  </div>
                ))}
              </div>
            </>
          )}
        </Card>

        <Card title="Stock by Branch">
          <div className="flex items-baseline gap-2 mb-3">
            <span className={`text-2xl font-bold ${lowOverall ? 'text-[#9E4A30]' : 'text-brown-dark'}`}>
              {qty(total)}
            </span>
            <span className="text-sm text-brown-muted">{item.base_unit} total</span>
            {item.conversion_rate > 0 && (
              <span className="text-xs text-brown-faint">
                ≈ {qty(Number(toPurchaseUnits(total, item.conversion_rate).toFixed(2)))} {item.purchase_unit}
              </span>
            )}
          </div>
          {balances.length === 0 ? (
            <p className="text-xs text-brown-faint">No stock movements yet.</p>
          ) : (
            <div className="divide-y divide-[#F0E8DC] border-t border-[#EDE5D8]">
              {balances.map(b => {
                const low = isBelowAlert(Number(b.balance), item.min_stock_alert)
                return (
                  <div key={b.branch_id} className="flex items-center justify-between py-2.5">
                    <Link
                      to={`/procurement/inventory/${item.id}?branch=${b.branch_id}`}
                      className="text-sm text-brown-dark hover:text-[#C4813A] transition-colors"
                    >
                      {branchName(b.branch_id)}
                    </Link>
                    <span className={`text-sm font-semibold ${low ? 'text-[#9E4A30]' : 'text-brown-dark'}`}>
                      {qty(Number(b.balance))} {item.base_unit}
                      {low && <span className="text-[10px] ml-2">⚠ low</span>}
                    </span>
                  </div>
                )
              })}
            </div>
          )}
        </Card>
      </div>
    </div>
  )
}
