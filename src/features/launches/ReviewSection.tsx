import { useState } from 'react'
import { closeLaunch, pullSales, saveReview, saveReviewCost } from './api'
import { fmtDate, fmtRM, marginPct, marginSen, parseRM } from './logic'
import { LaunchFiles } from './LaunchFiles'
import { ErrorNote, Prose, Section, attempt, fmtWhen, inputCls, labelCls, primaryBtn, secondaryBtn, smallBtn } from './ui'
import { DECISION_LABELS } from './types'
import type { Decision, Launch, Review } from './types'

const rmText = (sen: number | null) => (sen == null ? '' : (sen / 100).toFixed(2))

/** The report written when the campaign period ends: how it sold, what was
 *  learnt, and whether the product stays on the menu. */
export function ReviewSection({ launch, review, costSen, canWrite, canManage, onChanged }: {
  launch: Launch
  review: Review | null
  costSen: number | null
  /** Launch manager or the lead. */
  canWrite: boolean
  canManage: boolean
  onChanged: () => void
}) {
  const closed = launch.stage === 'closed'
  const editable = canWrite && !closed

  const [qty, setQty] = useState(review?.qty_sold == null ? '' : String(review.qty_sold))
  const [revenue, setRevenue] = useState(rmText(review?.revenue_sen ?? null))
  const [cost, setCost] = useState(rmText(costSen))
  const [source, setSource] = useState<'manual' | 'pos'>(review?.sales_source ?? 'manual')
  const [range, setRange] = useState<{ from: string | null; to: string | null; pulledAt: string | null }>({
    from: review?.sales_from ?? null, to: review?.sales_to ?? null, pulledAt: review?.pulled_at ?? null,
  })
  const [feedback, setFeedback] = useState(review?.customer_feedback ?? '')
  const [issues, setIssues] = useState(review?.issues ?? '')
  const [conclusion, setConclusion] = useState(review?.conclusion ?? '')
  const [extendDays, setExtendDays] = useState(14)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [note, setNote] = useState('')

  const revenueSen = revenue.trim() === '' ? null : parseRM(revenue)
  const typedCost = cost.trim() === '' ? null : parseRM(cost)
  const shownCost = canManage ? typedCost : null
  const margin = marginSen(revenueSen, shownCost)
  const pct = marginPct(revenueSen, shownCost)

  /** A hand-typed number is no longer "from POS". */
  const manual = () => { setSource('manual'); setRange({ from: null, to: null, pulledAt: null }) }

  async function pull() {
    if (busy) return
    setBusy(true)
    setError('')
    setNote('')
    const outcome = await attempt(() => pullSales(launch.id))
    setBusy(false)
    if (!outcome.ok) { setError(`Couldn't get the POS figures: ${outcome.reason}`); return }
    if (!('sales' in outcome)) return
    const s = outcome.sales
    setQty(String(s.qty))
    setRevenue(rmText(s.revenueSen))
    if (canManage) setCost(s.costKnown ? rmText(s.costSen) : '')
    setSource('pos')
    setRange({ from: s.from, to: s.to, pulledAt: new Date().toISOString() })
    setNote(
      `${s.qty} sold from ${fmtDate(s.from)} to ${fmtDate(s.to)} across all outlets.` +
      (canManage && !s.costKnown ? ' Cost is unknown: a size that was sold has no complete recipe in Menu Costing.' : '') +
      ' Press Save report to keep these figures.',
    )
  }

  async function save(): Promise<boolean> {
    const qtyNum = qty.trim() === '' ? null : Number(qty)
    if (qtyNum != null && (!Number.isInteger(qtyNum) || qtyNum < 0)) { setError('Units sold must be a whole number.'); return false }
    if (revenue.trim() !== '' && revenueSen == null) { setError('Revenue must be an amount in RM.'); return false }
    if (canManage && cost.trim() !== '' && typedCost == null) { setError('Cost must be an amount in RM.'); return false }
    setBusy(true)
    setError('')
    const outcome = await attempt(() => saveReview(launch.id, {
      qty_sold: qtyNum,
      revenue_sen: revenueSen,
      sales_source: source,
      sales_from: range.from,
      sales_to: range.to,
      pulled_at: range.pulledAt,
      customer_feedback: feedback.trim() || null,
      issues: issues.trim() || null,
      conclusion: conclusion.trim() || null,
    }))
    if (!outcome.ok) { setBusy(false); setError(`Couldn't save: ${outcome.reason}`); return false }
    if (canManage) {
      const costOutcome = await attempt(() => saveReviewCost(launch.id, typedCost))
      if (!costOutcome.ok) { setBusy(false); setError(`The report was saved, but not the cost: ${costOutcome.reason}`); return false }
    }
    setBusy(false)
    return true
  }

  async function saveOnly() {
    if (busy) return
    if (await save()) { setNote('Report saved.'); onChanged() }
  }

  async function decide(decision: Decision) {
    if (busy) return
    const ask = decision === 'extend'
      ? `Keep ${launch.name} live for ${extendDays} more days and review again?`
      : `${DECISION_LABELS[decision]} and close this launch? The report can no longer be changed.`
    if (!window.confirm(ask)) return
    if (!(await save())) return
    setBusy(true)
    const outcome = await attempt(() => closeLaunch(launch.id, decision, extendDays))
    setBusy(false)
    if (!outcome.ok) { setError(`Couldn't save the decision: ${outcome.reason}`); return }
    onChanged()
  }

  const sourceLine = source === 'pos'
    ? `From POS${range.from && range.to ? ` · ${fmtDate(range.from)} to ${fmtDate(range.to)}` : ''}${range.pulledAt ? ` · pulled ${fmtWhen(range.pulledAt)}` : ''}`
    : 'Entered by hand'

  return (
    <Section
      title="Review"
      aside={launch.stage === 'live' && launch.review_due_on
        ? <span className="text-xs text-brown-muted">Review due {fmtDate(launch.review_due_on)}</span>
        : undefined}
    >
      <ErrorNote>{error}</ErrorNote>
      {note && <p className="text-xs text-[#4F6B43] bg-[#E3F0DC] rounded-lg px-3 py-2 mb-3">{note}</p>}

      {review?.decision && (
        <p className="text-sm text-brown-dark bg-[#FAF6EF] border border-[#E8DDD0] rounded-lg px-3 py-2 mb-3">
          <span className="font-semibold">{DECISION_LABELS[review.decision]}</span>
          <span className="text-brown-muted"> · {review.decider?.name ?? 'Former staff'}, {fmtWhen(review.decided_at)}</span>
        </p>
      )}

      {editable ? (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <p className="text-xs text-brown-muted">{sourceLine}</p>
            <button
              type="button" className={smallBtn} disabled={busy || !launch.menu_product_id}
              title={launch.menu_product_id ? undefined : 'Link a POS menu item in Edit details first'}
              onClick={pull}
            >
              Pull from POS
            </button>
          </div>
          {!launch.menu_product_id && (
            <p className="text-xs text-brown-muted -mt-2">
              To pull sales from the POS, link this launch to its POS menu item (Edit details). Until then, type the figures in.
            </p>
          )}
          <div className={`grid gap-3 ${canManage ? 'sm:grid-cols-3' : 'sm:grid-cols-2'}`}>
            <div>
              <label htmlFor="rv-qty" className={labelCls}>Units sold</label>
              <input id="rv-qty" type="text" inputMode="numeric" className={inputCls} value={qty} onChange={e => { setQty(e.target.value); manual() }} />
            </div>
            <div>
              <label htmlFor="rv-rev" className={labelCls}>Revenue (RM)</label>
              <input id="rv-rev" type="text" inputMode="decimal" className={inputCls} value={revenue} onChange={e => { setRevenue(e.target.value); manual() }} />
            </div>
            {canManage && (
              <div>
                <label htmlFor="rv-cost" className={labelCls}>Ingredient cost (RM)</label>
                <input id="rv-cost" type="text" inputMode="decimal" className={inputCls} value={cost} onChange={e => setCost(e.target.value)} />
              </div>
            )}
          </div>
          {canManage && (
            <p className="text-sm text-brown-dark">
              Gross margin: <span className="font-semibold">{margin == null ? 'unknown' : `${fmtRM(margin)}${pct == null ? '' : ` (${pct}%)`}`}</span>
            </p>
          )}
          <div>
            <label htmlFor="rv-feedback" className={labelCls}>Customer feedback</label>
            <textarea id="rv-feedback" rows={3} className={inputCls} value={feedback} onChange={e => setFeedback(e.target.value)} />
          </div>
          <div>
            <label htmlFor="rv-issues" className={labelCls}>What went wrong or was hard</label>
            <textarea id="rv-issues" rows={3} className={inputCls} value={issues} onChange={e => setIssues(e.target.value)} />
          </div>
          <div>
            <label htmlFor="rv-conclusion" className={labelCls}>Conclusion</label>
            <textarea id="rv-conclusion" rows={3} className={inputCls} value={conclusion} onChange={e => setConclusion(e.target.value)} />
          </div>
          <div>
            <p className={labelCls}>Report files</p>
            <LaunchFiles kind="review" ownerId={launch.id} canAdd canDeleteAny={canManage} addLabel="Add file" />
          </div>
          <div className="flex gap-3 flex-wrap">
            <button type="button" className={primaryBtn} disabled={busy} onClick={saveOnly}>{busy ? 'Saving...' : 'Save report'}</button>
          </div>

          {canManage && (
            <div className="border-t border-[#F0E8DC] pt-4">
              <p className={labelCls}>Decision</p>
              <p className="text-xs text-brown-muted mb-2">Saves the report, then records what happens to the product.</p>
              <div className="flex gap-2 flex-wrap items-center">
                <button type="button" className={secondaryBtn} disabled={busy} onClick={() => decide('permanent')}>Keep on the menu</button>
                <button type="button" className={secondaryBtn} disabled={busy} onClick={() => decide('retire')}>Take off the menu</button>
                <span className="flex items-center gap-1.5">
                  <button type="button" className={secondaryBtn} disabled={busy} onClick={() => decide('extend')}>Extend</button>
                  <select aria-label="Extend by" className="border border-[#D4C5B0] rounded-lg px-2 py-2 text-sm bg-white" value={extendDays} onChange={e => setExtendDays(Number(e.target.value))}>
                    <option value={14}>2 weeks</option>
                    <option value={28}>4 weeks</option>
                    <option value={42}>6 weeks</option>
                  </select>
                </span>
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {!review && <p className="text-sm text-brown-faint">No report yet.</p>}
          {review && (
            <>
              <p className="text-xs text-brown-muted">{sourceLine}</p>
              <dl className={`grid gap-3 ${canManage ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-2'}`}>
                <div><dt className={labelCls}>Units sold</dt><dd className="text-sm text-brown-dark">{review.qty_sold ?? '—'}</dd></div>
                <div><dt className={labelCls}>Revenue</dt><dd className="text-sm text-brown-dark">{fmtRM(review.revenue_sen)}</dd></div>
                {canManage && <div><dt className={labelCls}>Ingredient cost</dt><dd className="text-sm text-brown-dark">{fmtRM(costSen)}</dd></div>}
                {canManage && (
                  <div>
                    <dt className={labelCls}>Gross margin</dt>
                    <dd className="text-sm text-brown-dark">
                      {marginSen(review.revenue_sen, costSen) == null
                        ? 'unknown'
                        : `${fmtRM(marginSen(review.revenue_sen, costSen))} (${marginPct(review.revenue_sen, costSen) ?? '—'}%)`}
                    </dd>
                  </div>
                )}
              </dl>
              <div><p className={labelCls}>Customer feedback</p><Prose text={review.customer_feedback} /></div>
              <div><p className={labelCls}>What went wrong or was hard</p><Prose text={review.issues} /></div>
              <div><p className={labelCls}>Conclusion</p><Prose text={review.conclusion} /></div>
            </>
          )}
          <div>
            <p className={labelCls}>Report files</p>
            <LaunchFiles kind="review" ownerId={launch.id} canAdd={false} />
          </div>
        </div>
      )}
    </Section>
  )
}
