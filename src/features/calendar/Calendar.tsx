import { useState } from 'react'
import { PageHeader } from '../../shared/components/ui'
import { useCan } from '../../shared/lib/permissions'
import { AgendaList, ItemRow } from './AgendaList'
import { EventFormModal } from './EventFormModal'
import { ItemDetailModal } from './ItemDetailModal'
import { MonthGrid } from './MonthGrid'
import { fmtDay, monthRange, monthTitle, todayMY, ymd } from './dates'
import { LAYERS } from './layers'
import { useCalendarMonth } from './useCalendarMonth'
import type { CalendarEvent, CalendarItem, Layer } from './types'

const HIDDEN_KEY = 'craftos.calendar.hiddenLayers'

function readHidden(): Layer[] {
  try {
    const raw = JSON.parse(localStorage.getItem(HIDDEN_KEY) ?? '[]')
    return Array.isArray(raw) ? raw.filter((k): k is Layer => LAYERS.some(l => l.key === k)) : []
  } catch {
    return []
  }
}

const navBtn = 'px-2.5 py-1.5 rounded-lg border border-[#D4C5B0] text-sm text-brown-btn hover:bg-[#F5EDE0]'

export default function CalendarPage() {
  const { can } = useCan()
  const canManage = can('manage_calendar')
  const canViewTeam = can('view_team')

  const today = todayMY()
  const [ym, setYm] = useState({ y: Number(today.slice(0, 4)), m: Number(today.slice(5, 7)) })
  const [hidden, setHidden] = useState<Layer[]>(readHidden)
  const [reloadKey, setReloadKey] = useState(0)
  const [selectedDay, setSelectedDay] = useState<string | null>(null)
  // Filled in by the detail modal (Task 8) and the form modal (Task 7).
  const [openItem, setOpenItem] = useState<CalendarItem | null>(null)
  const [form, setForm] = useState<{ event: CalendarEvent | null; date: string } | null>(null)

  const data = useCalendarMonth(ym.y, ym.m, canViewTeam, reloadKey)
  const reload = () => setReloadKey(k => k + 1)

  const layers = LAYERS.filter(l => canViewTeam || (l.key !== 'task_due' && l.key !== 'project_due'))
  const items = data.items.filter(i => !hidden.includes(i.layer))
  const dayItems = selectedDay ? items.filter(i => i.date === selectedDay) : []

  function step(delta: number) {
    setSelectedDay(null)
    setYm(({ y, m }) => {
      const n = m + delta
      return n < 1 ? { y: y - 1, m: 12 } : n > 12 ? { y: y + 1, m: 1 } : { y, m: n }
    })
  }
  /** The selected day; else today if it is in the month on screen; else that month's 1st. */
  function addDefaultDate(): string {
    if (selectedDay) return selectedDay
    const { from, to } = monthRange(ym.y, ym.m)
    return today >= from && today <= to ? today : ymd(ym.y, ym.m, 1)
  }
  function goToday() {
    setSelectedDay(null)
    setYm({ y: Number(today.slice(0, 4)), m: Number(today.slice(5, 7)) })
  }
  function toggleLayer(key: Layer) {
    setHidden(prev => {
      const next = prev.includes(key) ? prev.filter(k => k !== key) : [...prev, key]
      try { localStorage.setItem(HIDDEN_KEY, JSON.stringify(next)) } catch { /* private mode: not remembered */ }
      return next
    })
  }

  return (
    <div className="p-4 sm:p-8 max-w-6xl mx-auto">
      <PageHeader
        title="Calendar"
        subtitle="Meetings, outlet events and the dates that matter"
        actions={canManage && (
          <button
            onClick={() => setForm({ event: null, date: addDefaultDate() })}
            className="px-3 py-2 rounded-xl bg-[#C4813A] text-white text-sm font-semibold hover:bg-[#A86C2C] whitespace-nowrap"
          >
            Add event
          </button>
        )}
      />

      <div className="flex items-center justify-between gap-3 flex-wrap mb-3">
        <div className="flex items-center gap-2">
          <button onClick={() => step(-1)} aria-label="Previous month" className={navBtn}>‹</button>
          <h2 className="font-bold text-brown-dark text-lg w-40 text-center">{monthTitle(ym.y, ym.m)}</h2>
          <button onClick={() => step(1)} aria-label="Next month" className={navBtn}>›</button>
          <button onClick={goToday} className={navBtn}>Today</button>
        </div>
        {data.loading && <span className="text-xs text-brown-faint">Loading…</span>}
      </div>

      <div className="flex flex-wrap gap-1.5 mb-4">
        {layers.map(l => {
          const on = !hidden.includes(l.key)
          return (
            <button
              key={l.key}
              type="button"
              onClick={() => toggleLayer(l.key)}
              aria-pressed={on}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-xs font-semibold ${on ? 'border-[#D4C5B0] bg-white text-brown-dark' : 'border-[#E8DDD0] bg-transparent text-brown-faint line-through'}`}
            >
              <span className="w-2 h-2 rounded-full" style={{ backgroundColor: on ? l.color : '#C9BBA6' }} />
              {l.label}
            </button>
          )
        })}
      </div>

      {data.failed.length > 0 && (
        <p role="alert" className="text-xs text-red-600 bg-red-50 rounded-lg px-3 py-2 mb-3">
          Couldn't load: {data.failed.join(', ')}.
        </p>
      )}

      <div className="hidden md:block">
        <MonthGrid
          year={ym.y} month={ym.m} items={items} today={today}
          selectedDay={selectedDay} onSelectDay={setSelectedDay} onOpenItem={setOpenItem}
        />
        {selectedDay && (
          <div data-testid="day-panel" className="mt-4 bg-white rounded-xl border border-[#E8DDD0] divide-y divide-[#F0E8DC] overflow-hidden">
            <p className="px-4 py-2 text-xs font-semibold text-brown-muted bg-[#FAF6EF]">{fmtDay(selectedDay)}</p>
            {dayItems.length === 0 && <p className="px-4 py-3 text-sm text-brown-faint">Nothing on this day.</p>}
            {dayItems.map(i => <ItemRow key={i.key} item={i} onOpen={setOpenItem} />)}
          </div>
        )}
      </div>

      <div className="md:hidden">
        <AgendaList year={ym.y} month={ym.m} items={items} today={today} onOpenItem={setOpenItem} />
      </div>

      {openItem && !form && (
        <ItemDetailModal
          key={openItem.key}
          item={openItem}
          canManage={canManage}
          onClose={() => setOpenItem(null)}
          onEdit={event => { setOpenItem(null); setForm({ event, date: event.starts_on }) }}
          onChanged={() => { setOpenItem(null); reload() }}
        />
      )}

      {form && (
        <EventFormModal
          event={form.event}
          defaultDate={form.date}
          branches={data.branches}
          exceptions={data.exceptions}
          onClose={() => setForm(null)}
          onSaved={() => { setForm(null); reload() }}
        />
      )}
    </div>
  )
}
