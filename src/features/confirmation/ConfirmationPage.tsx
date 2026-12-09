import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../../shared/lib/supabase'
import { useAuth } from '../auth/AuthContext'
import { canReviewStaff, isManagerTier } from '../../shared/lib/permissions'
import { shortenBranch } from '../../shared/lib/branches'
import { Avatar } from '../../shared/components/Avatar'
import { Badge, Button, Card, PageHeader } from '../../shared/components/ui'
import { RANK_LABELS } from '../../shared/types'
import type { Staff } from '../../shared/types'
import { buildConfirmationQueue, CONFIRMATION_DUE_DAYS, formatTenure } from './confirmationQueue'

type Row = Pick<Staff,
  'id' | 'name' | 'avatar' | 'rank' | 'status' | 'is_active' | 'branch' | 'branch_id' | 'department'
  | 'joined_at' | 'confirmation_date'>

function todayIso(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function fmtDate(iso: string | null): string {
  if (!iso) return '—'
  return new Date(iso.length === 10 ? `${iso}T00:00:00` : iso)
    .toLocaleDateString('en-MY', { day: 'numeric', month: 'short', year: 'numeric' })
}

export default function ConfirmationPage() {
  const { staff: me } = useAuth()
  const canConfirm = isManagerTier(me)

  const [rows, setRows] = useState<Row[] | null>(null)
  const [loadError, setLoadError] = useState('')
  const [dates, setDates] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState<string | null>(null)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [justConfirmed, setJustConfirmed] = useState<string[]>([])

  const load = useCallback(async () => {
    const { data, error } = await supabase
      .from('staff')
      .select('id,name,avatar,rank,status,is_active,branch,branch_id,department,joined_at,confirmation_date')
      .eq('status', 'active')
      .eq('is_active', true)
      .is('confirmation_date', null)
      .order('joined_at', { ascending: true })
    if (error) { setLoadError(error.message); return }
    setRows((data ?? []) as Row[])
    setLoadError('')
  }, [])
  useEffect(() => { void load() }, [load])

  const queue = useMemo(
    () => buildConfirmationQueue((rows ?? []).filter(r => canReviewStaff(me, r))),
    [rows, me],
  )

  async function confirm(s: Row) {
    const date = dates[s.id] || todayIso()
    setSaving(s.id)
    setErrors(e => ({ ...e, [s.id]: '' }))
    const { error } = await supabase.from('staff').update({ confirmation_date: date }).eq('id', s.id)
    setSaving(null)
    if (error) { setErrors(e => ({ ...e, [s.id]: error.message })); return }
    setRows(prev => (prev ?? []).filter(r => r.id !== s.id))
    setJustConfirmed(prev => [s.name, ...prev])
  }

  function renderRow({ staff: s, days }: { staff: Row; days: number }, due: boolean) {
    return (
      <div key={s.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
        <Link to={`/staff/${s.id}`} className="flex items-center gap-3 flex-1 min-w-[200px] group">
          <Avatar name={s.name} avatar={s.avatar} size="sm" />
          <div className="min-w-0">
            <p className="text-sm font-semibold text-brown-dark truncate group-hover:underline">{s.name}</p>
            <p className="text-xs text-brown-faint truncate">
              {RANK_LABELS[s.rank]} · {shortenBranch(s.branch)} · Joined {fmtDate(s.joined_at)}
            </p>
          </div>
        </Link>
        <Badge tone={due ? 'brand' : 'neutral'}>{formatTenure(days)}</Badge>
        {canConfirm && (
          <div className="flex items-center gap-2">
            <input
              type="date"
              aria-label={`Confirmation date for ${s.name}`}
              className="h-8 px-2 rounded-lg border border-border-mid bg-white text-xs text-brown-dark focus:outline-none focus:ring-2 focus:ring-accent/40"
              value={dates[s.id] ?? todayIso()}
              onChange={e => setDates(d => ({ ...d, [s.id]: e.target.value }))}
            />
            <Button size="sm" variant={due ? 'primary' : 'secondary'} disabled={saving === s.id} onClick={() => void confirm(s)}>
              {saving === s.id ? 'Saving…' : 'Confirm'}
            </Button>
          </div>
        )}
        {errors[s.id] && <p className="basis-full text-xs text-bad">{errors[s.id]}</p>}
      </div>
    )
  }

  return (
    <div className="max-w-4xl mx-auto px-4 py-6">
      <PageHeader
        title="Confirmation"
        subtitle={`Active staff without a confirmation date. After ${CONFIRMATION_DUE_DAYS} days they move to Due.`}
      />

      {loadError && <p className="text-sm text-bad mb-4">Couldn't load staff: {loadError}</p>}

      {justConfirmed.length > 0 && (
        <p className="text-sm text-ok mb-4">Confirmed: {justConfirmed.join(', ')}</p>
      )}

      {rows === null && !loadError ? (
        <p className="text-sm text-brown-faint">Loading…</p>
      ) : (
        <div className="space-y-6">
          <section>
            <div className="flex items-baseline gap-2 mb-2">
              <h2 className="text-base font-bold text-brown-dark">Due for confirmation</h2>
              <span className="text-sm text-brown-faint">{queue.due.length}</span>
            </div>
            <p className="text-xs text-brown-faint mb-3">
              Worked {CONFIRMATION_DUE_DAYS} days or more and still not confirmed. Confirming sets the date annual leave starts accruing from.
            </p>
            <Card padded={false} className="divide-y divide-border">
              {queue.due.length === 0
                ? <p className="px-4 py-6 text-center text-xs text-brown-faint">No one is waiting for confirmation.</p>
                : queue.due.map(r => renderRow(r, true))}
            </Card>
          </section>

          <section>
            <div className="flex items-baseline gap-2 mb-2">
              <h2 className="text-base font-bold text-brown-dark">In probation</h2>
              <span className="text-sm text-brown-faint">{queue.probation.length}</span>
            </div>
            <Card padded={false} className="divide-y divide-border">
              {queue.probation.length === 0
                ? <p className="px-4 py-6 text-center text-xs text-brown-faint">No one is in probation right now.</p>
                : queue.probation.map(r => renderRow(r, false))}
            </Card>
          </section>

          {!canConfirm && (
            <p className="text-xs text-brown-faint">Only a manager can set a confirmation date.</p>
          )}
        </div>
      )}
    </div>
  )
}
