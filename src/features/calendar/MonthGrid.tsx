import { eachDay, fmtDay, fmtTime, gridRange, monthRange } from './dates'
import { layerColor } from './layers'
import type { CalendarItem } from './types'

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const MAX_PER_DAY = 3

/** Desktop rendering: one cell per day, whole Monday-to-Sunday weeks. */
export function MonthGrid({ year, month, items, today, selectedDay, onSelectDay, onOpenItem }: {
  year: number
  month: number
  items: CalendarItem[]
  today: string
  selectedDay: string | null
  onSelectDay: (date: string) => void
  onOpenItem: (item: CalendarItem) => void
}) {
  const grid = gridRange(year, month)
  const inMonth = monthRange(year, month)
  const byDay = new Map<string, CalendarItem[]>()
  for (const it of items) byDay.set(it.date, [...(byDay.get(it.date) ?? []), it])

  return (
    <div data-testid="month-grid" className="bg-white rounded-xl border border-[#E8DDD0] overflow-hidden">
      <div className="grid grid-cols-7 border-b border-[#E8DDD0] bg-[#FAF6EF]">
        {WEEKDAYS.map(d => (
          <div key={d} className="px-2 py-1.5 text-[11px] font-semibold text-brown-muted text-center">{d}</div>
        ))}
      </div>
      <div className="grid grid-cols-7">
        {eachDay(grid.from, grid.to).map(date => {
          const dayItems = byDay.get(date) ?? []
          const outside = date < inMonth.from || date > inMonth.to
          const more = dayItems.length - MAX_PER_DAY
          return (
            <div
              key={date}
              className={`min-h-[104px] border-b border-r border-[#F0E8DC] p-1 flex flex-col gap-0.5 ${outside ? 'bg-[#FAF6EF]' : ''} ${selectedDay === date ? 'ring-2 ring-inset ring-[#C4813A]' : ''}`}
            >
              <button
                type="button"
                onClick={() => onSelectDay(date)}
                aria-label={fmtDay(date)}
                aria-current={date === today ? 'date' : undefined}
                aria-pressed={selectedDay === date}
                className={`self-start w-6 h-6 rounded-full text-xs font-semibold flex items-center justify-center hover:bg-[#F5EDE0] ${date === today ? 'bg-[#C4813A] text-white hover:bg-[#A86C2C]' : outside ? 'text-brown-faint' : 'text-brown-dark'}`}
              >
                {Number(date.slice(8))}
              </button>
              {dayItems.slice(0, MAX_PER_DAY).map(it => {
                const outlet = (it.layer === 'meeting' || it.layer === 'outlet_event') && it.detail ? it.detail : null
                return (
                <button
                  key={it.key}
                  type="button"
                  onClick={() => onOpenItem(it)}
                  title={outlet ? `${it.title} · ${outlet}` : it.title}
                  className="w-full text-left text-[11px] leading-tight rounded px-1 py-0.5 truncate text-brown-dark hover:brightness-95"
                  style={{ backgroundColor: `${layerColor(it.layer)}22`, borderLeft: `3px solid ${layerColor(it.layer)}` }}
                >
                  {it.time && <span className="text-brown-muted mr-1">{fmtTime(it.time)}</span>}
                  <span>{it.title}</span>
                  {outlet && <span className="text-brown-muted"> · {outlet}</span>}
                </button>
                )
              })}
              {more > 0 && (
                <button type="button" onClick={() => onSelectDay(date)} className="text-left text-[11px] font-semibold text-[#C4813A] px-1 hover:underline">
                  +{more} more
                </button>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
