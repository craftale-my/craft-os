import { useEffect } from 'react'
import type { ReactNode } from 'react'
import type { WriteOutcome } from '../../shared/lib/db-write'
import { CATEGORY_LABELS, CATEGORY_STYLES, STAGE_LABELS } from './types'
import type { Category, Stage, StaffLite } from './types'

export const inputCls =
  'w-full border border-[#D4C5B0] rounded-lg px-3 py-2 text-sm text-brown-dark bg-white focus:outline-none focus:border-[#C4813A] disabled:bg-[#F5EDE0] disabled:text-brown-muted'
export const labelCls = 'block text-xs font-semibold text-brown-btn mb-1'
export const primaryBtn =
  'px-4 py-2.5 rounded-xl bg-[#C4813A] text-white text-sm font-semibold hover:bg-[#A86C2C] disabled:opacity-60 whitespace-nowrap'
export const secondaryBtn =
  'px-4 py-2.5 rounded-xl border border-[#D4C5B0] bg-white text-sm text-brown-btn font-medium hover:bg-[#F5EDE0] disabled:opacity-60 whitespace-nowrap'
export const smallBtn =
  'px-2.5 py-1.5 rounded-lg border border-[#D4C5B0] bg-white text-xs font-semibold text-brown-btn hover:bg-[#F5EDE0] disabled:opacity-60 whitespace-nowrap'
export const linkBtn = 'text-xs font-semibold text-[#A86C2C] hover:underline disabled:opacity-60'

/** Run a write and never let a thrown network error escape as "nothing happened". */
export async function attempt<T extends WriteOutcome | { ok: true } | { ok: false; reason: string }>(
  run: () => Promise<T>,
): Promise<T | { ok: false; reason: string }> {
  try {
    return await run()
  } catch {
    return { ok: false, reason: 'please check your connection and try again.' }
  }
}

export function Modal({ title, onClose, children, wide = false, labelId = 'launch-modal-heading' }: {
  title: ReactNode
  onClose: () => void
  children: ReactNode
  wide?: boolean
  labelId?: string
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div
        role="dialog" aria-modal="true" aria-labelledby={labelId}
        className={`bg-canvas rounded-2xl shadow-xl w-full ${wide ? 'max-w-2xl' : 'max-w-md'} max-h-[90vh] overflow-y-auto`}
      >
        <div className="flex items-center justify-between gap-3 px-6 pt-5 pb-4 border-b border-[#E8DDD0]">
          <h2 id={labelId} className="font-bold text-brown-dark text-lg min-w-0 break-words">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="text-brown-faint hover:text-brown-dark text-xl leading-none shrink-0">✕</button>
        </div>
        <div className="px-6 py-5 space-y-4">{children}</div>
      </div>
    </div>
  )
}

export function ErrorNote({ children }: { children: ReactNode }) {
  if (!children) return null
  return <p role="alert" className="text-xs text-red-600 bg-red-50 rounded-lg px-3 py-2">{children}</p>
}

export function StaffSelect({ id, value, onChange, staff, empty = 'Nobody yet', disabled = false }: {
  id?: string
  value: string | null
  onChange: (id: string | null) => void
  staff: StaffLite[]
  empty?: string
  disabled?: boolean
}) {
  return (
    <select id={id} className={inputCls} value={value ?? ''} disabled={disabled} onChange={e => onChange(e.target.value || null)}>
      <option value="">{empty}</option>
      {staff.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
      {/* Someone who has since left still shows as the saved choice. */}
      {value && !staff.some(s => s.id === value) && <option value={value}>Former staff</option>}
    </select>
  )
}

export function CategoryBadge({ category }: { category: Category }) {
  return (
    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${CATEGORY_STYLES[category]}`}>
      {CATEGORY_LABELS[category]}
    </span>
  )
}

const STAGE_STYLES: Record<Stage, string> = {
  approval:    'bg-[#FEF3E2] text-[#A86C2C]',
  development: 'bg-[#EDE5F5] text-[#5E4590]',
  preparation: 'bg-[#E0EEF2] text-[#2F6477]',
  live:        'bg-[#E3F0DC] text-[#4F6B43]',
  review:      'bg-[#FBE9D0] text-[#9A5B12]',
  closed:      'bg-[#EDE5D8] text-[#8B7355]',
  cancelled:   'bg-[#F5EDE0] text-[#A09080]',
}

export function StageBadge({ stage }: { stage: Stage }) {
  return (
    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${STAGE_STYLES[stage]}`}>
      {STAGE_LABELS[stage]}
    </span>
  )
}

export function Section({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="bg-white rounded-2xl shadow-card p-5">
      <div className="flex items-center justify-between gap-3 flex-wrap mb-3">
        <h2 className="font-bold text-brown-dark">{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  )
}

/** Free text exactly as it was typed, line breaks kept. */
export function Prose({ text, empty = '—' }: { text: string | null | undefined; empty?: string }) {
  if (!text?.trim()) return <p className="text-sm text-brown-faint">{empty}</p>
  return <p className="text-sm text-brown-dark whitespace-pre-wrap break-words">{text}</p>
}

export function fmtWhen(iso: string | null | undefined): string {
  if (!iso) return ''
  return new Date(iso).toLocaleString('en-MY', {
    timeZone: 'Asia/Kuala_Lumpur', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit',
  })
}
