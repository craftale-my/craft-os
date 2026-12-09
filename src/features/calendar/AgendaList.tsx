import { fmtDay, monthRange } from './dates'
import { layerColor, timeLabel } from './layers'
import type { CalendarItem } from './types'

/** One row for an item; also used by the page's day panel. */
export function ItemRow({ item, onOpen }: { item: CalendarItem; onOpen: (item: CalendarItem) => void }) {
  return (
    <button
      type="button"
      onClick={() => onOpen(item)}
      className="w-full text-left px-4 py-2.5 flex items-start gap-3 hover:bg-[#FAF6EF]"
    >
      <span className="mt-1.5 w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: layerColor(item.layer) }} />
      <span className="min-w-0">
        <span className="block text-sm font-semibold text-brown-dark break-words">{item.title}</span>
        <span className="block text-xs text-brown-muted">
          {timeLabel(item)}{item.moved ? ' · moved' : ''}
        </span>
        {item.detail && <span className="block text-xs text-brown-faint">{item.detail}</span>}
      </span>
    </button>
  )
}

/** Mobile rendering: the month as a list grouped by date; empty days left out. */
export function AgendaList({ year, month, items, today, onOpenItem }: {
  year: number
  month: number
  items: CalendarItem[]
  today: string
  onOpenItem: (item: CalendarItem) => void
}) {
  const { from, to } = monthRange(year, month)
  const inMonth = items.filter(i => i.date >= from && i.date <= to)
  const days = [...new Set(inMonth.map(i => i.date))]

  return (
    <div data-testid="agenda-list" className="space-y-3">
      {days.length === 0 && (
        <p className="bg-white rounded-xl border border-[#E8DDD0] px-4 py-3 text-sm text-brown-faint">Nothing on the calendar this month.</p>
      )}
      {days.map(date => (
        <div key={date} className="bg-white rounded-xl border border-[#E8DDD0] divide-y divide-[#F0E8DC] overflow-hidden">
          <p className={`px-4 py-2 text-xs font-semibold ${date === today ? 'text-[#C4813A]' : 'text-brown-muted'} bg-[#FAF6EF]`}>
            {fmtDay(date)}{date === today ? ' · Today' : ''}
          </p>
          {inMonth.filter(i => i.date === date).map(i => <ItemRow key={i.key} item={i} onOpen={onOpenItem} />)}
        </div>
      ))}
    </div>
  )
}
