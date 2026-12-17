import { useState, useEffect } from 'react'
import { supabase } from '../../shared/lib/supabase'
import { useAuth } from '../auth/AuthContext'
import { useCan } from '../../shared/lib/permissions'
import type { Staff, ShiftType, ScheduledShift, ScheduleLeaveType, Attendance, RestDayMove, RestDayStatus, PhReplacement, PublicHoliday } from '../../shared/types'
import { BRANCHES, DEPT_LABELS, SCHEDULE_LEAVE_OPTIONS, SCHEDULE_LEAVE_LABELS, REST_DAY_LABEL, phDayLabel, otherRestDaysInWeek, needsSchedule, scheduleGaps, restDayStatus, shouldClearLeaveAttendance, PH_OFF_LABEL, holidayFor, leaveAttendanceStatus } from '../../shared/types'
import { fmtExitDate, isAfterLastDay } from '../../shared/lib/staffExit'
import { calcAlBalance, alDaysApproved, alDaysPending } from '../../shared/lib/leave'
import { ChevronLeft, ChevronRight, X } from 'lucide-react'
import { Avatar } from '../../shared/components/Avatar'
import { localDateStr, shiftDurationHours } from '../../shared/lib/attendance'
import { loadPublicHolidays, headerHoliday } from '../../shared/lib/public-holidays'

const REST_DAY_COLOR = '#3D7A50'
const GAP_COLOR = '#B4442C'
const OWED_COLOR = '#B7791F'
// Shifts are coloured by time of day, so red stays reserved for "Not set".
const MORNING_COLOR = '#C99A1E'
const NIGHT_COLOR = '#4C5FA8'

type AssignChoice = { shiftTypeId: string | null; leaveType: ScheduleLeaveType | null; phReplacementId?: string | null }

/** PH credits used by the given schedule rows, by id. */
function usePhCredits(shifts: ScheduledShift[]): Record<string, PhReplacement> {
  const [credits, setCredits] = useState<Record<string, PhReplacement>>({})
  const ids = [...new Set(shifts.map(s => s.ph_replacement_id).filter((x): x is string => !!x))].sort()
  const key = ids.join(',')
  useEffect(() => {
    if (ids.length === 0) { setCredits({}); return }
    supabase.from('ph_replacements').select('*').in('id', ids).then(({ data }) => {
      setCredits(Object.fromEntries(((data as PhReplacement[]) ?? []).map(c => [c.id, c])))
    })
  }, [key])
  return credits
}

/** Label for a leave day on the schedule. */
function leaveLabel(shift: ScheduledShift, credits: Record<string, PhReplacement>): string {
  if (shift.leave_type === 'public_holiday') {
    return phDayLabel(shift.ph_replacement_id ? credits[shift.ph_replacement_id] : null)
  }
  return SCHEDULE_LEAVE_LABELS[shift.leave_type as ScheduleLeaveType] ?? ''
}

/** Morning for shifts starting before noon, night for the rest. */
function shiftColor(st: Pick<ShiftType, 'start_time'>): string {
  return parseInt(st.start_time.split(':')[0], 10) < 12 ? MORNING_COLOR : NIGHT_COLOR
}

// ─── Date utilities ───────────────────────────────────────────────────────────

function getWeekStart(d: Date): Date {
  const date = new Date(d)
  const day = date.getDay()
  date.setDate(date.getDate() - (day === 0 ? 6 : day - 1))
  date.setHours(0, 0, 0, 0)
  return date
}

function getWeekDays(start: Date): Date[] {
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(start)
    d.setDate(d.getDate() + i)
    return d
  })
}

function toDateStr(d: Date): string {
  return localDateStr(d)
}

function fmtShortDate(ds: string): string {
  return new Date(ds + 'T00:00:00').toLocaleDateString('en-MY', { weekday: 'short', day: 'numeric', month: 'short' })
}

function isToday(d: Date): boolean {
  return toDateStr(d) === toDateStr(new Date())
}

function fmtTime(t: string): string {
  const [h, m] = t.split(':')
  const hour = parseInt(h)
  return `${hour % 12 || 12}:${m}${hour >= 12 ? 'pm' : 'am'}`
}

// shiftDurationHours lives with isOvernightShift so both layers agree on what a
// night shift is; the copy that used to live here read 17:00–01:00 as -16.75h.
const shiftHours = shiftDurationHours

const DAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

// ─── Shift badge ──────────────────────────────────────────────────────────────

function ShiftBadge({ shiftType, size = 'sm' }: { shiftType: ShiftType; size?: 'sm' | 'md' }) {
  const color = shiftColor(shiftType)
  return (
    <div
      className={`rounded-lg leading-tight ${size === 'md' ? 'px-3 py-1.5' : 'px-2 py-1'}`}
      style={{ background: `${color}18`, border: `1px solid ${color}50`, color }}
    >
      <p className={`font-semibold ${size === 'md' ? 'text-xs' : 'text-[10px]'}`}>{shiftType.name}</p>
      <p className={`opacity-80 ${size === 'md' ? 'text-xs' : 'text-[10px]'}`}>
        {fmtTime(shiftType.start_time)}–{fmtTime(shiftType.end_time)}
      </p>
    </div>
  )
}

/** "1 day", "2.5 days". */
function fmtDays(n: number): string {
  return `${n} day${n === 1 ? '' : 's'}`
}

// ─── Assign shift modal ───────────────────────────────────────────────────────

function AssignModal({
  staff,
  date,
  shiftTypes,
  current,
  restDaysTaken,
  restDaysAllowed,
  holiday,
  onAssign,
  onClose,
}: {
  staff: Staff
  date: Date
  shiftTypes: ShiftType[]
  current: ScheduledShift | null
  /** Rest days already scheduled elsewhere this week. */
  restDaysTaken: string[]
  /** 1, or 2 when last week's Rest Day was moved to this week. */
  restDaysAllowed: number
  /** The public holiday on this date for this staff member's outlet, if any. */
  holiday: PublicHoliday | null
  onAssign: (a: AssignChoice) => void
  onClose: () => void
}) {
  const [phCredits, setPhCredits] = useState<PhReplacement[] | null>(null)
  const [phOpen, setPhOpen] = useState(current?.leave_type === 'public_holiday')
  /** Annual leave days still free to take; null while loading. */
  const [alAvailable, setAlAvailable] = useState<number | null>(null)
  const dateStr = toDateStr(date)
  useEffect(() => {
    let live = true
    Promise.all([
      supabase.from('leave_accrual_log').select('amount').eq('staff_id', staff.id),
      supabase.from('leave_requests').select('leave_type, status, total_days, al_days').eq('staff_id', staff.id),
    ]).then(([logs, reqs]) => {
      if (!live) return
      const requests = (reqs.data as { leave_type: string; status: string; total_days: number; al_days: number | null }[]) ?? []
      setAlAvailable(calcAlBalance((logs.data as { amount: number }[]) ?? [], alDaysApproved(requests), alDaysPending(requests)).available)
    })
    return () => { live = false }
  }, [staff.id])
  useEffect(() => {
    // Available credits, plus the one this day already uses.
    supabase.from('ph_replacements').select('*').eq('staff_id', staff.id)
      .order('expires_at')
      .then(({ data }) => {
        const all = (data as PhReplacement[]) ?? []
        setPhCredits(all.filter(c => c.status === 'available' || c.id === current?.ph_replacement_id))
      })
  }, [staff.id, current?.ph_replacement_id])
  const active = shiftTypes.filter(st => st.is_active)
  const isRestDay = current?.leave_type === 'rest_day'
  const limit = restDaysAllowed
  const restDayFull = !isRestDay && restDaysTaken.length >= limit

  // Group by department
  const grouped: Record<string, ShiftType[]> = {}
  active.forEach(st => {
    if (!grouped[st.department]) grouped[st.department] = []
    grouped[st.department].push(st)
  })

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50">
      <div className="w-full sm:max-w-sm bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#F0E8DC]">
          <div>
            <p className="font-bold text-brown-dark text-sm">{staff.name}</p>
            <p className="text-xs text-brown-faint">
              {date.toLocaleDateString('en-MY', { weekday: 'long', day: 'numeric', month: 'short' })}
            </p>
          </div>
          <button onClick={onClose} className="p-1 text-brown-faint hover:text-brown-dark">
            <X size={20} />
          </button>
        </div>

        <div className="px-4 py-4 max-h-[60vh] overflow-y-auto space-y-4">
          <div>
            <button
              onClick={() => onAssign({ shiftTypeId: null, leaveType: 'rest_day' })}
              disabled={restDayFull}
              className="w-full text-left px-3 py-2 rounded-xl transition-colors flex items-center justify-between disabled:cursor-not-allowed disabled:opacity-60"
              style={isRestDay
                ? { background: `${REST_DAY_COLOR}18`, border: `1px solid ${REST_DAY_COLOR}60` }
                : { background: '#F9F4EE', border: `1px dashed ${REST_DAY_COLOR}80` }
              }
            >
              <div>
                <p className="text-sm font-semibold" style={{ color: isRestDay ? REST_DAY_COLOR : '#3D2410' }}>
                  {REST_DAY_LABEL}
                </p>
                <p className="text-xs text-brown-faint">
                  {restDayFull
                    ? `Already has ${restDaysTaken.length} this week (${restDaysTaken.map(fmtShortDate).join(' · ')})`
                    : `${restDaysTaken.length + (isRestDay ? 1 : 0)} of ${limit} used this week${limit > 1 ? ' (1 moved from last week)' : ''}`}
                </p>
              </div>
              {isRestDay && <span className="text-xs font-bold" style={{ color: REST_DAY_COLOR }}>✓</span>}
            </button>
          </div>

          {Object.entries(grouped).map(([dept, shifts]) => (
            <div key={dept}>
              <p className="text-[10px] font-bold text-brown-faint uppercase tracking-widest px-1 mb-1.5">
                {DEPT_LABELS[dept] ?? dept}
              </p>
              <div className="space-y-1">
                {shifts.map(st => {
                  const isSelected = current?.shift_type_id === st.id
                  const color = shiftColor(st)
                  return (
                    <button
                      key={st.id}
                      onClick={() => onAssign({ shiftTypeId: st.id, leaveType: null })}
                      className="w-full text-left px-3 py-2 rounded-xl transition-colors flex items-center justify-between"
                      style={isSelected
                        ? { background: `${color}18`, border: `1px solid ${color}60` }
                        : { background: '#F9F4EE', border: '1px solid transparent' }
                      }
                    >
                      <div>
                        <p className="text-sm font-semibold" style={{ color: isSelected ? color : '#3D2410' }}>
                          {st.name}
                        </p>
                        <p className="text-xs text-brown-faint">
                          {fmtTime(st.start_time)} – {fmtTime(st.end_time)}
                          {st.break1_duration_minutes > 0 && ` · B1 ${st.break1_duration_minutes}min`}
                          {st.break2_duration_minutes > 0 && ` · B2 ${st.break2_duration_minutes}min`}
                        </p>
                      </div>
                      {isSelected && <span className="text-xs font-bold" style={{ color }}>✓</span>}
                    </button>
                  )
                })}
              </div>
            </div>
          ))}

          <div>
            <p className="text-[10px] font-bold text-brown-faint uppercase tracking-widest px-1 mb-1.5">
              Leave
            </p>
            <div className="space-y-1">
              {holiday && (
                <button
                  onClick={() => onAssign({ shiftTypeId: null, leaveType: 'ph_off' })}
                  className="w-full text-left px-3 py-2 rounded-xl transition-colors flex items-center justify-between"
                  style={current?.leave_type === 'ph_off'
                    ? { background: '#7B5EA818', border: '1px solid #7B5EA860' }
                    : { background: '#F9F4EE', border: '1px dashed #D4C5B0' }
                  }
                >
                  <div>
                    <p className="text-sm font-semibold" style={{ color: current?.leave_type === 'ph_off' ? '#7B5EA8' : '#3D2410' }}>
                      {PH_OFF_LABEL}
                    </p>
                    <p className="text-xs text-brown-faint">{holiday.name} · day off, no PH credit used</p>
                  </div>
                  {current?.leave_type === 'ph_off' && <span className="text-xs font-bold" style={{ color: '#7B5EA8' }}>✓</span>}
                </button>
              )}
              {SCHEDULE_LEAVE_OPTIONS.map(opt => {
                const isSelected = current?.leave_type === opt.type
                if (opt.type === 'public_holiday') {
                  return (
                    <div key={opt.type} className="rounded-xl" style={isSelected
                      ? { background: '#8B735518', border: '1px solid #8B735560' }
                      : { background: '#F9F4EE', border: '1px dashed #D4C5B0' }}>
                      <button
                        onClick={() => setPhOpen(v => !v)}
                        className="w-full text-left px-3 py-2 flex items-center justify-between"
                      >
                        <div>
                          <p className="text-sm font-semibold" style={{ color: isSelected ? '#8B7355' : '#3D2410' }}>{opt.label}</p>
                          <p className="text-xs text-brown-faint">
                            {phCredits === null ? 'Loading credits…'
                              : phCredits.length === 0 ? 'No PH credits. Grant one in HR → Leave first.'
                              : `Pick which holiday it replaces (${phCredits.length} credit${phCredits.length === 1 ? '' : 's'})`}
                          </p>
                        </div>
                        {isSelected && <span className="text-xs font-bold" style={{ color: '#8B7355' }}>✓</span>}
                      </button>
                      {phOpen && phCredits && phCredits.length > 0 && (
                        <div className="px-2 pb-2 space-y-1">
                          {phCredits.map(c => {
                            const chosen = current?.ph_replacement_id === c.id
                            const expired = c.expires_at < dateStr
                            return (
                              <button
                                key={c.id}
                                disabled={expired}
                                onClick={() => onAssign({ shiftTypeId: null, leaveType: 'public_holiday', phReplacementId: c.id })}
                                className="w-full text-left px-3 py-1.5 rounded-lg bg-white border flex items-center justify-between disabled:opacity-50 disabled:cursor-not-allowed"
                                style={{ borderColor: chosen ? '#8B735580' : '#E8DDD0' }}
                              >
                                <span>
                                  <span className="block text-xs font-semibold text-brown-dark">{phDayLabel(c).replace(/^PH · /, '')}</span>
                                  <span className="block text-[11px] text-brown-faint">
                                    {expired ? `Expired ${fmtShortDate(c.expires_at)} — before this day` : `Use by ${fmtShortDate(c.expires_at)}`}
                                  </span>
                                </span>
                                {chosen && <span className="text-xs font-bold" style={{ color: '#8B7355' }}>✓</span>}
                              </button>
                            )
                          })}
                        </div>
                      )}
                    </div>
                  )
                }
                if (opt.type === 'annual') {
                  // The day this cell already holds is paid for; any other needs a full day free.
                  const short = !isSelected && alAvailable !== null && alAvailable < 1
                  return (
                    <button
                      key={opt.type}
                      disabled={short}
                      onClick={() => onAssign({ shiftTypeId: null, leaveType: 'annual' })}
                      className="w-full text-left px-3 py-2 rounded-xl transition-colors flex items-center justify-between disabled:cursor-not-allowed"
                      style={isSelected
                        ? { background: '#8B735518', border: '1px solid #8B735560' }
                        : { background: '#F9F4EE', border: '1px dashed #D4C5B0' }}
                    >
                      <div style={short ? { opacity: 0.55 } : undefined}>
                        <p className="text-sm font-semibold" style={{ color: isSelected ? '#8B7355' : '#3D2410' }}>{opt.label}</p>
                        <p className="text-xs text-brown-faint">
                          {alAvailable === null ? 'Loading balance…'
                            : isSelected ? `1 day taken from annual leave · ${fmtDays(alAvailable)} left`
                            : short ? `${alAvailable <= 0 ? 'No annual leave left' : `Only ${fmtDays(alAvailable)} left`}. A full day is needed.`
                            : `Takes 1 day from annual leave · ${fmtDays(alAvailable)} left`}
                        </p>
                      </div>
                      {isSelected && <span className="text-xs font-bold" style={{ color: '#8B7355' }}>✓</span>}
                    </button>
                  )
                }
                return (
                  <button
                    key={opt.type}
                    onClick={() => onAssign({ shiftTypeId: null, leaveType: opt.type })}
                    className="w-full text-left px-3 py-2 rounded-xl transition-colors flex items-center justify-between"
                    style={isSelected
                      ? { background: '#8B735518', border: '1px solid #8B735560' }
                      : { background: '#F9F4EE', border: '1px dashed #D4C5B0' }
                    }
                  >
                    <p className="text-sm font-semibold" style={{ color: isSelected ? '#8B7355' : '#3D2410' }}>
                      {opt.label}
                    </p>
                    {isSelected && <span className="text-xs font-bold" style={{ color: '#8B7355' }}>✓</span>}
                  </button>
                )
              })}
            </div>
          </div>

          {current && (
            <button
              onClick={() => onAssign({ shiftTypeId: null, leaveType: null })}
              className="w-full py-2.5 text-sm text-[#9E4A30] font-medium border border-[#F0C5B8] bg-[#FDF3F0] rounded-xl hover:bg-[#FCE8E3] transition-colors"
            >
              Clear this day (back to Not set)
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

// ─── Staff modal: roster switch + rest-day move ───────────────────────────────

function fmtWeek(weekStart: string): string {
  const d = new Date(weekStart + 'T00:00:00')
  return d.toLocaleDateString('en-MY', { day: 'numeric', month: 'short' })
}

function StaffModal({
  staff,
  weekStart,
  status,
  onSaveRoster,
  onRequestMove,
  onCancelMove,
  onClose,
}: {
  staff: Staff
  weekStart: string
  status: RestDayStatus
  onSaveRoster: (onRoster: boolean) => Promise<string | null>
  onRequestMove: (reason: string) => Promise<string | null>
  onCancelMove: (id: string) => Promise<string | null>
  onClose: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [reason, setReason] = useState('')
  const onRoster = needsSchedule(staff)
  const move = status.moveOut
  const weekOver = (() => {
    const end = new Date(weekStart + 'T00:00:00')
    end.setDate(end.getDate() + 6)
    return toDateStr(end) < toDateStr(new Date())
  })()

  async function run(fn: () => Promise<string | null>) {
    setBusy(true)
    setError('')
    const err = await fn()
    setBusy(false)
    if (err) setError(err)
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50">
      <div className="w-full sm:max-w-sm bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#F0E8DC]">
          <div>
            <p className="font-bold text-brown-dark text-sm">{staff.name}</p>
            <p className="text-xs text-brown-faint">Week of {fmtWeek(weekStart)}</p>
          </div>
          <button onClick={onClose} className="p-1 text-brown-faint hover:text-brown-dark">
            <X size={20} />
          </button>
        </div>
        <div className="px-5 py-4 space-y-5 max-h-[70vh] overflow-y-auto">
          {onRoster && (
            <section className="space-y-2">
              <p className="text-sm font-semibold text-brown-dark">Rest day</p>
              <p className="text-xs text-brown-faint">
                Everyone on the schedule has one Rest Day each week.
                {status.movedIn && ' Last week\'s Rest Day was moved here, so this week has two.'}
              </p>
              <p className="text-xs font-semibold" style={{ color: status.missing || status.owed ? GAP_COLOR : REST_DAY_COLOR }}>
                {status.used} of {status.allowed} scheduled this week
              </p>

              {move ? (
                <div className="rounded-xl border px-3 py-2.5 space-y-1.5"
                  style={{ borderColor: move.status === 'approved' ? `${REST_DAY_COLOR}60` : `${OWED_COLOR}60`,
                           background: move.status === 'approved' ? `${REST_DAY_COLOR}0D` : `${OWED_COLOR}0D` }}>
                  <p className="text-xs font-semibold" style={{ color: move.status === 'approved' ? REST_DAY_COLOR : OWED_COLOR }}>
                    {move.status === 'approved' ? 'Moved to next week (approved)' : 'Move to next week: waiting for a manager'}
                  </p>
                  <p className="text-xs text-brown-medium">Reason: {move.reason}</p>
                  {move.status === 'approved' && status.used > 0 && (
                    <p className="text-xs" style={{ color: GAP_COLOR }}>
                      This week still has a Rest Day. Remove it, or next week can only have one.
                    </p>
                  )}
                  {!weekOver && (
                    <button
                      onClick={() => run(() => onCancelMove(move.id))}
                      disabled={busy}
                      className="text-xs text-[#9E4A30] font-medium hover:underline disabled:opacity-60"
                    >
                      Withdraw
                    </button>
                  )}
                </div>
              ) : weekOver ? (
                <p className="text-xs text-brown-faint">This week is over, so its Rest Day can no longer be moved.</p>
              ) : (
                <div className="space-y-2">
                  <p className="text-xs text-brown-faint">
                    Special case? Ask a manager to move this week&apos;s Rest Day to next week.
                  </p>
                  <textarea
                    value={reason}
                    onChange={e => setReason(e.target.value)}
                    rows={2}
                    placeholder="Reason, e.g. short-staffed for an event"
                    className="w-full px-3 py-2 rounded-lg border border-[#D4C5B0] bg-white text-sm text-brown-dark focus:outline-none"
                  />
                  <button
                    onClick={() => run(async () => {
                      const err = await onRequestMove(reason)
                      if (!err) setReason('')
                      return err
                    })}
                    disabled={busy || !reason.trim()}
                    className="w-full py-2 text-sm font-semibold rounded-xl border disabled:opacity-50"
                    style={{ color: OWED_COLOR, borderColor: `${OWED_COLOR}80`, background: `${OWED_COLOR}0D` }}
                  >
                    Ask to move to next week
                  </button>
                </div>
              )}
            </section>
          )}

          <section className="pt-1 border-t border-[#F0E8DC]">
            <label className="flex items-start gap-3 cursor-pointer pt-3">
              <input
                type="checkbox"
                checked={onRoster}
                disabled={busy}
                onChange={e => run(() => onSaveRoster(e.target.checked))}
                className="mt-0.5 accent-[#C4813A]"
              />
              <span>
                <span className="block text-sm font-semibold text-brown-dark">On the schedule</span>
                <span className="block text-xs text-brown-faint">
                  Every day must hold a shift, a Rest Day or a leave. Turn off for people who are not on the roster.
                </span>
              </span>
            </label>
          </section>

          {error && <p className="text-xs text-red-600 bg-red-50 rounded-lg px-3 py-2">{error}</p>}
        </div>
      </div>
    </div>
  )
}

// ─── Pending rest-day moves (managers) ────────────────────────────────────────

function PendingMovesModal({
  moves,
  staffById,
  onDecide,
  onClose,
}: {
  moves: RestDayMove[]
  staffById: Record<string, Staff>
  onDecide: (id: string, approve: boolean) => Promise<string | null>
  onClose: () => void
}) {
  const [busyId, setBusyId] = useState<string | null>(null)
  const [error, setError] = useState('')

  async function decide(id: string, approve: boolean) {
    setBusyId(id)
    setError('')
    const err = await onDecide(id, approve)
    setBusyId(null)
    if (err) setError(err)
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50">
      <div className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#F0E8DC]">
          <p className="font-bold text-brown-dark text-sm">Rest day moves to approve</p>
          <button onClick={onClose} className="p-1 text-brown-faint hover:text-brown-dark">
            <X size={20} />
          </button>
        </div>
        <div className="px-5 py-4 space-y-3 max-h-[70vh] overflow-y-auto">
          {moves.length === 0 && <p className="text-sm text-brown-faint">Nothing waiting.</p>}
          {moves.map(m => (
            <div key={m.id} className="rounded-xl border border-[#E8DDD0] px-3 py-2.5 space-y-1.5">
              <p className="text-sm font-semibold text-brown-dark">{staffById[m.staff_id]?.name ?? 'Staff member'}</p>
              <p className="text-xs text-brown-medium">
                Week of {fmtWeek(m.from_week)} → next week
                {m.requested_by && staffById[m.requested_by] ? ` · asked by ${staffById[m.requested_by].name}` : ''}
              </p>
              <p className="text-xs text-brown-faint">Reason: {m.reason}</p>
              <div className="flex gap-2 pt-1">
                <button
                  onClick={() => decide(m.id, true)}
                  disabled={busyId === m.id}
                  className="flex-1 py-1.5 text-xs font-semibold text-white rounded-lg disabled:opacity-60"
                  style={{ background: REST_DAY_COLOR }}
                >
                  Approve
                </button>
                <button
                  onClick={() => decide(m.id, false)}
                  disabled={busyId === m.id}
                  className="flex-1 py-1.5 text-xs font-semibold text-[#9E4A30] border border-[#F0C5B8] bg-[#FDF3F0] rounded-lg disabled:opacity-60"
                >
                  Reject
                </button>
              </div>
            </div>
          ))}
          {error && <p className="text-xs text-red-600 bg-red-50 rounded-lg px-3 py-2">{error}</p>}
        </div>
      </div>
    </div>
  )
}

// ─── Week view ────────────────────────────────────────────────────────────────

function WeekView({
  allStaff,
  shiftTypes,
  weekDays,
  shiftMap,
  filterBranch,
  filterDept,
  setFilterBranch,
  setFilterDept,
  onCellClick,
  onStaffClick,
  restStatus,
  pendingCount,
  onOpenPending,
  phCredits,
  saving,
  holidays,
}: {
  allStaff: Staff[]
  shiftTypes: ShiftType[]
  weekDays: Date[]
  shiftMap: Record<string, Record<string, ScheduledShift>>
  filterBranch: string
  filterDept: string
  setFilterBranch: (v: string) => void
  setFilterDept: (v: string) => void
  onCellClick: (staff: Staff, date: Date) => void
  onStaffClick: (staff: Staff) => void
  restStatus: (staffId: string) => RestDayStatus
  /** Pending move requests a manager can decide; null when the viewer cannot approve. */
  pendingCount: number | null
  onOpenPending: () => void
  phCredits: Record<string, PhReplacement>
  saving: boolean
  holidays: PublicHoliday[]
}) {
  const [gapsOnly, setGapsOnly] = useState(false)
  const [showOffRoster, setShowOffRoster] = useState(false)

  // Gap detection: count scheduled per shiftType per day
  const gapMap: Record<string, Record<string, number>> = {}
  Object.values(shiftMap).forEach(byDate => {
    Object.entries(byDate).forEach(([date, shift]) => {
      if (!shift.shift_type_id) return
      if (!gapMap[date]) gapMap[date] = {}
      gapMap[date][shift.shift_type_id] = (gapMap[date][shift.shift_type_id] ?? 0) + 1
    })
  })

  const dateStrs = weekDays.map(toDateStr)
  const filteredStaff = allStaff.filter(s => {
    if (filterBranch && s.branch !== filterBranch) return false
    if (filterDept && s.department !== filterDept) return false
    return true
  })
  const gaps = scheduleGaps(filteredStaff, shiftMap, dateStrs)
  const noRest = filteredStaff.filter(s => needsSchedule(s) && restStatus(s.id).missing && !restStatus(s.id).owed)
  const owed = filteredStaff.filter(s => needsSchedule(s) && restStatus(s.id).owed)
  const gapStaff = new Set([...gaps.map(g => g.staffId), ...noRest.map(s => s.id), ...owed.map(s => s.id)])
  const offRoster = filteredStaff.filter(s => !needsSchedule(s))
  const visibleStaff = filteredStaff.filter(s => {
    // Last working day before this week: nothing here can be scheduled.
    if (isAfterLastDay(s, dateStrs[0])) return false
    if (!needsSchedule(s)) return showOffRoster && !gapsOnly
    if (gapsOnly) return gapStaff.has(s.id)
    return true
  })

  const selectCls = 'px-3 py-1.5 rounded-lg border border-[#D4C5B0] bg-white text-xs text-brown-dark focus:outline-none'

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <select className={selectCls} value={filterBranch} onChange={e => setFilterBranch(e.target.value)}>
          <option value="">All branches</option>
          {BRANCHES.map(b => <option key={b} value={b}>{b}</option>)}
        </select>
        <select className={selectCls} value={filterDept} onChange={e => setFilterDept(e.target.value)}>
          <option value="">All departments</option>
          {Object.entries(DEPT_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        {saving && <span className="text-xs text-brown-faint self-center">Saving…</span>}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {gaps.length > 0 || noRest.length > 0 || owed.length > 0 ? (
          <button
            onClick={() => setGapsOnly(v => !v)}
            className="px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors"
            style={gapsOnly
              ? { background: GAP_COLOR, color: '#fff', border: `1px solid ${GAP_COLOR}` }
              : { background: `${GAP_COLOR}12`, color: GAP_COLOR, border: `1px solid ${GAP_COLOR}50` }}
          >
            {[
              gaps.length > 0 && `${gaps.length} ${gaps.length === 1 ? 'day' : 'days'} not set`,
              noRest.length > 0 && `${noRest.length} without a rest day`,
              owed.length > 0 && `${owed.length} owed a rest day`,
            ].filter(Boolean).join(' · ')}
            {gapsOnly ? ' · Show all' : ' · Show only these'}
          </button>
        ) : (
          <span
            className="px-3 py-1.5 rounded-lg text-xs font-semibold"
            style={{ background: `${REST_DAY_COLOR}12`, color: REST_DAY_COLOR, border: `1px solid ${REST_DAY_COLOR}50` }}
          >
            Week fully scheduled
          </span>
        )}
        {pendingCount !== null && pendingCount > 0 && (
          <button
            onClick={onOpenPending}
            className="px-3 py-1.5 rounded-lg text-xs font-semibold"
            style={{ background: `${OWED_COLOR}12`, color: OWED_COLOR, border: `1px solid ${OWED_COLOR}60` }}
          >
            {pendingCount} rest day {pendingCount === 1 ? 'move' : 'moves'} to approve
          </button>
        )}
        {offRoster.length > 0 && !gapsOnly && (
          <button
            onClick={() => setShowOffRoster(v => !v)}
            className="px-3 py-1.5 rounded-lg text-xs text-brown-faint hover:text-brown-dark border border-[#E0D4C0] bg-white"
          >
            {showOffRoster ? 'Hide' : 'Show'} {offRoster.length} not on the schedule
          </button>
        )}
      </div>

      <div className="bg-white rounded-xl border border-[#E8DDD0] overflow-x-auto">
        <table className="min-w-max w-full text-xs">
          <thead>
            <tr className="border-b border-[#EDE5D8]">
              <th className="text-left px-3 py-2.5 font-semibold text-brown-faint sticky left-0 bg-white min-w-[140px]">
                Staff
              </th>
              {weekDays.map((d, i) => {
                const hol = headerHoliday(holidays, toDateStr(d), filterBranch, allStaff)
                return (
                  <th
                    key={i}
                    className={`px-2 py-2.5 text-center font-semibold min-w-[110px] ${
                      isToday(d) ? 'text-[#C4813A]' : 'text-brown-faint'
                    }`}
                  >
                    <div>{DAY_LABELS[i]}</div>
                    <div className={`text-[11px] font-normal ${isToday(d) ? 'text-[#C4813A]' : 'text-brown-faint'}`}>
                      {d.toLocaleDateString('en-MY', { day: 'numeric', month: 'short' })}
                      {isToday(d) && ' •'}
                    </div>
                    {hol && (
                      <div className="text-[10px] font-semibold text-[#7B5EA8] max-w-[110px] truncate mx-auto" title={hol.name}>
                        {hol.name}
                      </div>
                    )}
                  </th>
                )
              })}
            </tr>
          </thead>
          <tbody>
            {visibleStaff.length === 0 && (
              <tr>
                <td colSpan={8} className="text-center py-8 text-brown-faint">No staff found.</td>
              </tr>
            )}
            {visibleStaff.map((s, i) => {
              const rs = needsSchedule(s) ? restStatus(s.id) : null
              const note = !needsSchedule(s) ? { text: 'Not on schedule', color: undefined }
                : rs?.moveOut?.status === 'approved' ? { text: 'Rest day → next week', color: REST_DAY_COLOR }
                : rs?.owed ? { text: rs.used === 0 ? 'No rest day · 2 due' : 'Owed 1 rest day', color: OWED_COLOR }
                : rs?.missing && rs.moveOut ? { text: 'No rest day · move pending', color: OWED_COLOR }
                : rs?.missing ? { text: 'No rest day', color: GAP_COLOR }
                : null
              return (
              <tr key={s.id} className={i > 0 ? 'border-t border-[#F0E8DC]' : ''}>
                <td className="px-3 py-2 sticky left-0 bg-white">
                  <button
                    onClick={() => onStaffClick(s)}
                    title="Rest day and schedule settings"
                    className="flex items-center gap-2 text-left rounded-lg hover:bg-[#F5EDE0] -mx-1 px-1 py-0.5"
                  >
                    <Avatar name={s.name} avatar={s.avatar} size="sm" />
                    <div className="min-w-0">
                      <p className="font-medium text-brown-dark truncate max-w-[90px]">{s.name}</p>
                      <p className="text-[10px] text-brown-faint truncate">{s.branch?.split(' ')[0] ?? '—'}</p>
                      {s.last_working_date && (
                        <p className="text-[10px] font-semibold truncate max-w-[120px]" style={{ color: OWED_COLOR }}>
                          Last day {fmtExitDate(s.last_working_date, true)}
                        </p>
                      )}
                      {note && (
                        <p className="text-[10px] font-semibold truncate max-w-[120px]" style={{ color: note.color }}>{note.text}</p>
                      )}
                    </div>
                  </button>
                </td>
                {weekDays.map((d, di) => {
                  const ds = toDateStr(d)
                  const shift = shiftMap[s.id]?.[ds]
                  const st = shift?.shift_type_id ? shiftTypes.find(x => x.id === shift.shift_type_id) : null
                  const leave = shift?.leave_type ?? null
                  const rostered = needsSchedule(s)
                  // After the last working day nothing can be assigned (the
                  // database refuses it too). A row still there is shown as is.
                  if (!shift && isAfterLastDay(s, ds)) {
                    return (
                      <td key={di} className="px-1.5 py-1.5 align-top">
                        <div className="w-full min-h-[52px] rounded-lg bg-[#F5F0E8]" title={`Last working day ${fmtExitDate(s.last_working_date!)}`}>
                          <span className="text-[10px] text-brown-faint p-2 block">Left</span>
                        </div>
                      </td>
                    )
                  }
                  return (
                    <td key={di} className="px-1.5 py-1.5 align-top">
                      <button
                        onClick={() => onCellClick(s, d)}
                        className={`w-full min-h-[52px] rounded-lg transition-colors text-left ${
                          st || leave ? 'hover:opacity-80'
                            : rostered ? 'hover:opacity-80 border border-dashed'
                            : 'hover:bg-[#F5EDE0] border border-dashed border-[#E0D4C0]'
                        }`}
                        style={!st && !leave && rostered ? { background: `${GAP_COLOR}0D`, borderColor: `${GAP_COLOR}80` } : undefined}
                      >
                        {st ? (
                          <ShiftBadge shiftType={st} />
                        ) : leave === 'rest_day' ? (
                          <div
                            className="rounded-lg leading-tight px-2 py-1"
                            style={{ background: `${REST_DAY_COLOR}15`, border: `1px solid ${REST_DAY_COLOR}50`, color: REST_DAY_COLOR }}
                          >
                            <p className="font-semibold text-[10px]">{REST_DAY_LABEL}</p>
                          </div>
                        ) : leave ? (
                          <div
                            className="rounded-lg leading-tight px-2 py-1"
                            style={{ background: '#8B735515', border: '1px dashed #8B735560', color: '#8B7355' }}
                          >
                            <p className="font-semibold text-[10px] max-w-[140px] truncate" title={leaveLabel(shift!, phCredits)}
                              style={leave === 'public_holiday' && !shift?.ph_replacement_id ? { color: OWED_COLOR } : undefined}>
                              🌴 {leaveLabel(shift!, phCredits)}
                            </p>
                          </div>
                        ) : (
                          rostered ? (
                            <span className="text-[10px] font-semibold p-2 block" style={{ color: GAP_COLOR }}>Not set</span>
                          ) : (
                            <span className="text-[10px] text-brown-faint p-2 block">—</span>
                          )
                        )}
                      </button>
                    </td>
                  )
                })}
              </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      {/* Staffing summary per day */}
      <div className="grid grid-cols-7 gap-1">
        {weekDays.map((d, i) => {
          const ds = toDateStr(d)
          const dayCount = Object.values(gapMap[ds] ?? {}).reduce((a, b) => a + b, 0)
          const dayGaps = gaps.filter(g => g.date === ds).length
          return (
            <div
              key={i}
              className={`text-center p-2 rounded-lg text-[10px] ${
                isToday(d) ? 'bg-[#FBF0E6] border border-[#C4813A40]' : 'bg-white border border-[#E8DDD0]'
              }`}
            >
              <p className="font-bold text-brown-dark">{dayCount}</p>
              <p className="text-brown-faint">staff</p>
              {dayGaps > 0 && <p className="font-semibold mt-0.5" style={{ color: GAP_COLOR }}>{dayGaps} not set</p>}
            </div>
          )
        })}
      </div>
    </div>
  )
}

// ─── Day view ─────────────────────────────────────────────────────────────────

function DayView({
  phCredits,
  allStaff,
  shiftTypes,
  selectedDay,
  setSelectedDay,
  weekDays,
  shiftMap,
  onCellClick,
}: {
  allStaff: Staff[]
  shiftTypes: ShiftType[]
  selectedDay: Date
  setSelectedDay: (d: Date) => void
  weekDays: Date[]
  shiftMap: Record<string, Record<string, ScheduledShift>>
  onCellClick: (staff: Staff, date: Date) => void
  phCredits: Record<string, PhReplacement>
}) {
  const ds = toDateStr(selectedDay)
  const dayShifts = shiftMap

  // Group staff by shift type for this day
  const grouped: Record<string, Staff[]> = {}
  const unassigned: Staff[] = []
  const onLeave: { staff: Staff; shift: ScheduledShift }[] = []
  const resting: Staff[] = []

  allStaff.forEach(s => {
    const shift = dayShifts[s.id]?.[ds]
    if (shift?.leave_type === 'rest_day') {
      resting.push(s)
    } else if (shift?.leave_type) {
      onLeave.push({ staff: s, shift })
    } else if (shift?.shift_type_id) {
      const key = shift.shift_type_id
      if (!grouped[key]) grouped[key] = []
      grouped[key].push(s)
    } else if (needsSchedule(s) && !isAfterLastDay(s, ds)) {
      unassigned.push(s)
    }
  })

  return (
    <div className="space-y-4">
      {/* Day picker */}
      <div className="flex gap-1.5 overflow-x-auto pb-1">
        {weekDays.map((d, i) => (
          <button
            key={i}
            onClick={() => setSelectedDay(d)}
            className={`flex-shrink-0 px-3 py-2 rounded-xl text-xs font-semibold transition-colors ${
              toDateStr(d) === ds
                ? 'bg-[#C4813A] text-white'
                : isToday(d)
                ? 'bg-[#FBF0E6] text-[#C4813A] border border-[#C4813A40]'
                : 'bg-white border border-[#E8DDD0] text-brown-medium hover:bg-[#F5EDE0]'
            }`}
          >
            <div>{DAY_LABELS[i]}</div>
            <div className="font-normal">{d.getDate()}</div>
          </button>
        ))}
      </div>

      <h3 className="text-sm font-bold text-brown-dark">
        {selectedDay.toLocaleDateString('en-MY', { weekday: 'long', day: 'numeric', month: 'long' })}
      </h3>

      {/* Shifts */}
      {shiftTypes.filter(st => st.is_active).map(st => {
        const staffOnShift = grouped[st.id] ?? []
        const color = shiftColor(st)
        return (
          <div key={st.id} className="bg-white rounded-xl border border-[#E8DDD0] overflow-hidden">
            <div className="flex items-center justify-between px-4 py-3" style={{ background: `${color}10` }}>
              <div>
                <p className="text-sm font-bold" style={{ color }}>
                  {DEPT_LABELS[st.department] ?? st.department} — {st.name}
                </p>
                <p className="text-xs text-brown-faint mt-0.5">
                  {fmtTime(st.start_time)} – {fmtTime(st.end_time)}
                  {st.break1_duration_minutes > 0 && ` · B1 ${st.break1_duration_minutes}min`}
                  {st.break2_duration_minutes > 0 && ` · B2 ${st.break2_duration_minutes}min`}
                  {' · '}{shiftHours(st).toFixed(1)}h
                </p>
              </div>
              <span className="text-sm font-bold" style={{ color }}>
                {staffOnShift.length} staff
              </span>
            </div>
            <div className="divide-y divide-[#F0E8DC]">
              {staffOnShift.length === 0 ? (
                <p className="px-4 py-3 text-xs text-brown-faint italic">No staff assigned</p>
              ) : (
                staffOnShift.map(s => (
                  <div key={s.id} className="flex items-center gap-3 px-4 py-2.5">
                    <Avatar name={s.name} avatar={s.avatar} size="sm" />
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium text-brown-dark">{s.name}</p>
                      <p className="text-xs text-brown-faint">{s.branch?.split(' ')[0]}</p>
                    </div>
                    <button
                      onClick={() => onCellClick(s, selectedDay)}
                      className="text-xs text-brown-faint hover:text-brown-dark transition-colors px-2 py-1 rounded"
                    >
                      Change
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        )
      })}

      {/* Rest day */}
      {resting.length > 0 && (
        <div className="bg-white rounded-xl border border-[#E8DDD0] overflow-hidden">
          <div className="px-4 py-3" style={{ background: `${REST_DAY_COLOR}12` }}>
            <p className="text-sm font-bold" style={{ color: REST_DAY_COLOR }}>{REST_DAY_LABEL} ({resting.length})</p>
          </div>
          <div className="divide-y divide-[#F0E8DC]">
            {resting.map(s => (
              <div key={s.id} className="flex items-center gap-3 px-4 py-2.5">
                <Avatar name={s.name} avatar={s.avatar} size="sm" />
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-brown-dark">{s.name}</p>
                  <p className="text-xs text-brown-faint">{s.branch?.split(' ')[0]}</p>
                </div>
                <button
                  onClick={() => onCellClick(s, selectedDay)}
                  className="text-xs text-brown-faint hover:text-brown-dark transition-colors px-2 py-1 rounded"
                >
                  Change
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* On leave */}
      {onLeave.length > 0 && (
        <div className="bg-white rounded-xl border border-[#E8DDD0] overflow-hidden">
          <div className="px-4 py-3" style={{ background: '#8B735512' }}>
            <p className="text-sm font-bold" style={{ color: '#8B7355' }}>On Leave ({onLeave.length})</p>
          </div>
          <div className="divide-y divide-[#F0E8DC]">
            {onLeave.map(({ staff: s, shift }) => (
              <div key={s.id} className="flex items-center gap-3 px-4 py-2.5">
                <Avatar name={s.name} avatar={s.avatar} size="sm" />
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-brown-dark">{s.name}</p>
                  <p className="text-xs" style={{ color: '#8B7355' }}>🌴 {leaveLabel(shift, phCredits)}</p>
                </div>
                <button
                  onClick={() => onCellClick(s, selectedDay)}
                  className="text-xs text-brown-faint hover:text-brown-dark transition-colors px-2 py-1 rounded"
                >
                  Change
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Unassigned */}
      {unassigned.length > 0 && (
        <div className="bg-white rounded-xl border border-[#E8DDD0] overflow-hidden">
          <div className="px-4 py-3" style={{ background: `${GAP_COLOR}10` }}>
            <p className="text-sm font-bold" style={{ color: GAP_COLOR }}>Not set ({unassigned.length})</p>
          </div>
          <div className="divide-y divide-[#F0E8DC]">
            {unassigned.map(s => (
              <div key={s.id} className="flex items-center gap-3 px-4 py-2.5">
                <Avatar name={s.name} avatar={s.avatar} size="sm" />
                <p className="text-sm text-brown-medium flex-1">{s.name}</p>
                <button
                  onClick={() => onCellClick(s, selectedDay)}
                  className="text-xs text-[#C4813A] font-medium hover:underline"
                >
                  Assign
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

// ─── My schedule view (staff) ─────────────────────────────────────────────────

function MyScheduleView({
  staffId,
  shiftTypes,
}: {
  staffId: string
  shiftTypes: ShiftType[]
}) {
  const [myShifts, setMyShifts] = useState<ScheduledShift[]>([])
  const myPhCredits = usePhCredits(myShifts)

  useEffect(() => {
    const today = toDateStr(new Date())
    const future = new Date()
    future.setDate(future.getDate() + 28)
    supabase
      .from('scheduled_shifts')
      .select('*')
      .eq('staff_id', staffId)
      .gte('date', today)
      .lte('date', toDateStr(future))
      .order('date')
      .then(({ data }) => setMyShifts((data as ScheduledShift[]) ?? []))
  }, [staffId])

  const totalHours = myShifts.reduce((sum, s) => {
    const st = shiftTypes.find(x => x.id === s.shift_type_id)
    return sum + (st ? shiftHours(st) : 0)
  }, 0)

  // Group by week
  const weeks: Record<string, ScheduledShift[]> = {}
  myShifts.forEach(s => {
    const d = new Date(s.date)
    const ws = getWeekStart(d)
    const key = toDateStr(ws)
    if (!weeks[key]) weeks[key] = []
    weeks[key].push(s)
  })

  if (myShifts.length === 0) {
    return (
      <div className="bg-white rounded-xl border border-[#E8DDD0] p-8 text-center">
        <p className="text-3xl mb-2">📅</p>
        <p className="text-sm font-semibold text-brown-dark">No upcoming shifts scheduled</p>
        <p className="text-xs text-brown-faint mt-1">Check back later or contact your supervisor.</p>
      </div>
    )
  }

  return (
    <div className="space-y-5">
      {/* Summary */}
      <div className="grid grid-cols-2 gap-3">
        <div className="bg-white rounded-xl border border-[#E8DDD0] p-4 text-center">
          <p className="text-2xl font-bold text-[#C4813A]">{myShifts.filter(s => s.shift_type_id).length}</p>
          <p className="text-xs text-brown-faint mt-0.5">Upcoming shifts</p>
        </div>
        <div className="bg-white rounded-xl border border-[#E8DDD0] p-4 text-center">
          <p className="text-2xl font-bold text-[#3D7A50]">{totalHours.toFixed(0)}h</p>
          <p className="text-xs text-brown-faint mt-0.5">Total hours</p>
        </div>
      </div>

      {/* Shifts by week */}
      {Object.entries(weeks).map(([weekKey, shifts]) => {
        const ws = new Date(weekKey)
        const we = new Date(weekKey)
        we.setDate(we.getDate() + 6)
        return (
          <div key={weekKey}>
            <p className="text-xs font-bold text-brown-faint uppercase tracking-widest mb-2">
              {ws.toLocaleDateString('en-MY', { day: 'numeric', month: 'short' })} –{' '}
              {we.toLocaleDateString('en-MY', { day: 'numeric', month: 'short' })}
            </p>
            <div className="bg-white rounded-xl border border-[#E8DDD0] divide-y divide-[#F0E8DC]">
              {shifts.map(s => {
                const st = s.shift_type_id ? shiftTypes.find(x => x.id === s.shift_type_id) : null
                const d = new Date(s.date + 'T00:00:00')
                const color = st ? shiftColor(st) : '#8B7355'
                const today = toDateStr(new Date()) === s.date
                return (
                  <div key={s.id} className="flex items-center gap-3 px-4 py-3">
                    <div className={`w-1 self-stretch rounded-full flex-shrink-0`} style={{ background: color }} />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <p className="text-sm font-semibold text-brown-dark">
                          {d.toLocaleDateString('en-MY', { weekday: 'short', day: 'numeric', month: 'short' })}
                        </p>
                        {today && (
                          <span className="text-[10px] font-bold text-white bg-[#C4813A] px-1.5 py-0.5 rounded-full">TODAY</span>
                        )}
                      </div>
                      {st ? (
                        <p className="text-xs mt-0.5" style={{ color }}>
                          {st.name} · {fmtTime(st.start_time)} – {fmtTime(st.end_time)}
                          {' · '}{shiftHours(st).toFixed(1)}h
                        </p>
                      ) : s.leave_type ? (
                        <p className="text-xs mt-0.5" style={{ color: '#8B7355' }}>
                          🌴 {leaveLabel(s, myPhCredits)}
                        </p>
                      ) : (
                        <p className="text-xs text-brown-faint mt-0.5">Unknown shift</p>
                      )}
                    </div>
                    <span
                      className="text-[10px] font-semibold px-2 py-0.5 rounded-full flex-shrink-0"
                      style={{ background: `${color}15`, color }}
                    >
                      {s.status}
                    </span>
                  </div>
                )
              })}
            </div>
          </div>
        )
      })}
    </div>
  )
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export default function SchedulePage() {
  const { staff } = useAuth()
  const { can, ownBranchOnly } = useCan()
  const [allStaff, setAllStaff] = useState<Staff[]>([])
  const [shiftTypes, setShiftTypes] = useState<ShiftType[]>([])
  const [weekShifts, setWeekShifts] = useState<ScheduledShift[]>([])
  const [weekStart, setWeekStart] = useState(() => getWeekStart(new Date()))
  const [view, setView] = useState<'week' | 'day'>('week')
  const [selectedDay, setSelectedDay] = useState(new Date())
  const [filterBranch, setFilterBranch] = useState('')
  const [filterDept, setFilterDept] = useState('')
  const [assignTarget, setAssignTarget] = useState<{ staff: Staff; date: Date } | null>(null)
  const [rulesTargetId, setRulesTargetId] = useState<string | null>(null)
  const [moves, setMoves] = useState<RestDayMove[]>([])
  const [pendingMoves, setPendingMoves] = useState<RestDayMove[]>([])
  const [showPending, setShowPending] = useState(false)
  const [saving, setSaving] = useState(false)
  const [scheduleError, setScheduleError] = useState('')
  const [holidays, setHolidays] = useState<PublicHoliday[]>([])

  const weekDays = getWeekDays(weekStart)
  const weekEnd = new Date(weekStart)
  weekEnd.setDate(weekEnd.getDate() + 6)

  const isManager = can('manage_schedule')
  // Approving a rest-day move is manager tier (decide_rest_day_move checks the same).
  const canApprove = !!staff && (staff.rank === 'manager' || ['manager', 'admin', 'owner'].includes(staff.system_role))

  // Supervisors (no all_branches capability) only schedule their own branch.
  const scopedStaff = ownBranchOnly && staff?.branch_id
    ? allStaff.filter(s => s.branch_id === staff.branch_id)
    : allStaff

  useEffect(() => {
    supabase.from('staff').select('*').order('name').then(({ data }) => {
      // Resigned staff are excluded from scheduling (their historical data is retained elsewhere)
      if (data) setAllStaff((data as Staff[]).filter(s => s.status !== 'resigned'))
    })
    supabase.from('shift_types').select('*').eq('is_active', true).order('department').order('start_time').then(({ data }) => {
      if (data) setShiftTypes(data as ShiftType[])
    })
  }, [])

  useEffect(() => {
    loadShifts()
    loadMoves()
  }, [weekStart])

  useEffect(() => {
    let live = true
    loadPublicHolidays(toDateStr(weekStart), toDateStr(weekEnd)).then(list => {
      if (live) setHolidays(list ?? [])
    })
    return () => { live = false }
  }, [weekStart])

  useEffect(() => {
    if (canApprove) loadPendingMoves()
  }, [canApprove])

  // Last week is loaded too: whether last week had a Rest Day decides how
  // many this week may have.
  async function loadShifts() {
    const prev = new Date(weekStart)
    prev.setDate(prev.getDate() - 7)
    const { data } = await supabase
      .from('scheduled_shifts')
      .select('*')
      .gte('date', toDateStr(prev))
      .lte('date', toDateStr(weekEnd))
    setWeekShifts((data as ScheduledShift[]) ?? [])
  }

  async function loadMoves() {
    const prev = new Date(weekStart)
    prev.setDate(prev.getDate() - 7)
    const { data } = await supabase
      .from('rest_day_moves')
      .select('*')
      .in('from_week', [toDateStr(prev), toDateStr(weekStart)])
      .in('status', ['pending', 'approved'])
    setMoves((data as RestDayMove[]) ?? [])
  }

  async function loadPendingMoves() {
    const { data } = await supabase
      .from('rest_day_moves')
      .select('*')
      .eq('status', 'pending')
      .order('requested_at')
    setPendingMoves((data as RestDayMove[]) ?? [])
  }

  function refreshMoves() {
    loadMoves()
    if (canApprove) loadPendingMoves()
  }

  // Build map: staffId → dateStr → ScheduledShift
  const shiftMap: Record<string, Record<string, ScheduledShift>> = {}
  weekShifts.forEach(s => {
    if (!shiftMap[s.staff_id]) shiftMap[s.staff_id] = {}
    shiftMap[s.staff_id][s.date] = s
  })

  function restDaysTakenFor(staffId: string, ds: string): string[] {
    return otherRestDaysInWeek(Object.values(shiftMap[staffId] ?? {}), ds)
  }

  const phCredits = usePhCredits(weekShifts)
  const weekStartStr = toDateStr(weekStart)
  function restStatusFor(staffId: string): RestDayStatus {
    return restDayStatus(staffId, weekStartStr, weekShifts, moves)
  }
  function restStatusOn(staffId: string, ds: string): RestDayStatus {
    return restDayStatus(staffId, toDateStr(getWeekStart(new Date(ds + 'T00:00:00'))), weekShifts, moves)
  }

  async function saveRoster(targetId: string, onRoster: boolean): Promise<string | null> {
    const { error } = await supabase.from('staff').update({ needs_schedule: onRoster }).eq('id', targetId)
    if (error) return `Couldn't save: ${error.message}`
    setAllStaff(prev => prev.map(s => (s.id === targetId ? { ...s, needs_schedule: onRoster } : s)))
    return null
  }

  async function requestMove(targetId: string, reason: string): Promise<string | null> {
    const { error } = await supabase.rpc('request_rest_day_move', {
      p_staff_id: targetId, p_from_week: weekStartStr, p_reason: reason,
    })
    if (error) return error.message
    refreshMoves()
    return null
  }

  async function cancelMove(id: string): Promise<string | null> {
    const { error } = await supabase.rpc('cancel_rest_day_move', { p_id: id })
    if (error) return error.message
    refreshMoves()
    return null
  }

  async function decideMove(id: string, approve: boolean): Promise<string | null> {
    const { error } = await supabase.rpc('decide_rest_day_move', { p_id: id, p_approve: approve })
    if (error) return error.message
    refreshMoves()
    return null
  }

  const staffById: Record<string, Staff> = Object.fromEntries(allStaff.map(s => [s.id, s]))
  const rulesTarget = rulesTargetId ? staffById[rulesTargetId] ?? null : null

  async function assignShift({ shiftTypeId, leaveType, phReplacementId }: AssignChoice) {
    if (!assignTarget || !staff) return
    const staffId = assignTarget.staff.id
    const ds = toDateStr(assignTarget.date)
    const limit = restStatusOn(staffId, ds).allowed
    if (leaveType === 'rest_day' && restDaysTakenFor(staffId, ds).length >= limit) {
      setScheduleError(`${assignTarget.staff.name} already has ${limit} rest day${limit === 1 ? '' : 's'} this week.`)
      return
    }
    setSaving(true)
    setScheduleError('')
    const existing = shiftMap[staffId]?.[ds]
    // A rest day is not leave: it never wrote an on_leave attendance row.
    const wasLeave = !!existing?.leave_type && existing.leave_type !== 'rest_day'
    const isLeave = leaveType !== null && leaveType !== 'rest_day'

    let error: { message: string } | null = null
    if (shiftTypeId === null && leaveType === null) {
      if (existing) ({ error } = await supabase.from('scheduled_shifts').delete().eq('id', existing.id))
    } else {
      ;({ error } = await supabase.from('scheduled_shifts').upsert({
        staff_id: staffId,
        shift_type_id: shiftTypeId,
        leave_type: leaveType,
        ph_replacement_id: leaveType === 'public_holiday' ? phReplacementId ?? null : null,
        date: ds,
        status: 'scheduled',
        created_by: staff.id,
      }, { onConflict: 'staff_id,date' }))
    }

    if (error) {
      setScheduleError((leaveType === 'rest_day' || leaveType === 'ph_off' || leaveType === 'annual') && (error as { code?: string }).code === '23514'
        ? error.message
        : `Couldn't update the schedule: ${error.message}`)
      setSaving(false)
      return
    }

    if (isLeave) {
      // Mirror HrLeave approve(): the day's attendance becomes on_leave.
      const { error: attErr } = await supabase.from('attendance').upsert(
        { staff_id: staffId, date: ds, status: leaveAttendanceStatus(leaveType), recorded_by: staff.id },
        { onConflict: 'staff_id,date' },
      )
      if (attErr) setScheduleError(`Schedule saved, but attendance sync failed: ${attErr.message}`)
    } else if (wasLeave) {
      // The leave marker was replaced — remove its auto-created attendance
      // row, but only while it is still pristine (on_leave, never clocked in).
      const { data: att } = await supabase
        .from('attendance')
        .select('id, status, clock_in')
        .eq('staff_id', staffId)
        .eq('date', ds)
        .maybeSingle()
      if (shouldClearLeaveAttendance(att as Pick<Attendance, 'status' | 'clock_in'> | null)) {
        const { error: delErr } = await supabase.from('attendance').delete().eq('id', (att as { id: string }).id)
        if (delErr) setScheduleError(`Schedule saved, but couldn't clear the leave attendance: ${delErr.message}`)
      }
    }

    setSaving(false)
    setAssignTarget(null)
    loadShifts()
  }

  function prevWeek() {
    const d = new Date(weekStart)
    d.setDate(d.getDate() - 7)
    setWeekStart(d)
  }

  function nextWeek() {
    const d = new Date(weekStart)
    d.setDate(d.getDate() + 7)
    setWeekStart(d)
  }

  function goToday() {
    setWeekStart(getWeekStart(new Date()))
    setSelectedDay(new Date())
  }

  if (!staff) return null

  return (
    <div className="min-h-screen bg-cream-light">
      <div className="max-w-6xl mx-auto px-4 py-8 lg:px-8 space-y-6">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-brown-dark">Schedule</h1>
            <p className="text-sm text-brown-faint mt-0.5">Manage staff shifts for the week.</p>
          </div>

          {isManager && (
            <div className="flex gap-1 bg-white rounded-xl border border-[#E8DDD0] p-0.5">
              {(['week', 'day'] as const).map(v => (
                <button
                  key={v}
                  onClick={() => setView(v)}
                  className={`px-4 py-1.5 text-xs font-semibold rounded-lg transition-colors capitalize ${
                    view === v ? 'bg-[#C4813A] text-white' : 'text-brown-muted hover:bg-[#F5EDE0]'
                  }`}
                >
                  {v === 'week' ? 'Week' : 'Day'}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* My schedule (all staff see this) */}
        {!isManager && (
          <section>
            <h2 className="text-base font-bold text-brown-dark mb-3">My Upcoming Schedule</h2>
            <MyScheduleView staffId={staff.id} shiftTypes={shiftTypes} />
          </section>
        )}

        {/* Manager views */}
        {isManager && (
          <>
            {/* My own schedule card */}
            <div className="bg-white rounded-xl border border-[#E8DDD0] px-4 py-3">
              <p className="text-xs font-bold text-brown-faint uppercase tracking-widest mb-2">My Upcoming Shifts</p>
              <MyScheduleView staffId={staff.id} shiftTypes={shiftTypes} />
            </div>

            {scheduleError && (
              <p className="text-xs text-red-600 bg-red-50 rounded-lg px-3 py-2">{scheduleError}</p>
            )}

            {/* Week navigation */}
            <div className="flex items-center gap-3">
              <button
                onClick={prevWeek}
                className="p-2 rounded-lg border border-[#E8DDD0] bg-white hover:bg-[#F5EDE0] transition-colors"
              >
                <ChevronLeft size={16} className="text-brown-medium" />
              </button>
              <div className="flex-1 text-center">
                <p className="text-sm font-bold text-brown-dark">
                  {weekStart.toLocaleDateString('en-MY', { day: 'numeric', month: 'short' })} –{' '}
                  {weekEnd.toLocaleDateString('en-MY', { day: 'numeric', month: 'short', year: 'numeric' })}
                </p>
              </div>
              <button
                onClick={nextWeek}
                className="p-2 rounded-lg border border-[#E8DDD0] bg-white hover:bg-[#F5EDE0] transition-colors"
              >
                <ChevronRight size={16} className="text-brown-medium" />
              </button>
              <button
                onClick={goToday}
                className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-[#D4C5B0] bg-white text-brown-medium hover:bg-[#F5EDE0] transition-colors"
              >
                Today
              </button>
            </div>

            {view === 'week' ? (
              <WeekView
                allStaff={scopedStaff}
                shiftTypes={shiftTypes}
                weekDays={weekDays}
                shiftMap={shiftMap}
                filterBranch={filterBranch}
                filterDept={filterDept}
                setFilterBranch={setFilterBranch}
                setFilterDept={setFilterDept}
                onCellClick={(s, d) => setAssignTarget({ staff: s, date: d })}
                onStaffClick={s => setRulesTargetId(s.id)}
                restStatus={restStatusFor}
                pendingCount={canApprove ? pendingMoves.length : null}
                onOpenPending={() => setShowPending(true)}
                phCredits={phCredits}
                saving={saving}
                holidays={holidays}
              />
            ) : (
              <DayView
                phCredits={phCredits}
                allStaff={scopedStaff}
                shiftTypes={shiftTypes}
                selectedDay={selectedDay}
                setSelectedDay={setSelectedDay}
                weekDays={weekDays}
                shiftMap={shiftMap}
                onCellClick={(s, d) => setAssignTarget({ staff: s, date: d })}
              />
            )}
          </>
        )}
      </div>

      {/* Assign modal */}
      {assignTarget && (
        <AssignModal
          staff={assignTarget.staff}
          date={assignTarget.date}
          shiftTypes={shiftTypes}
          current={shiftMap[assignTarget.staff.id]?.[toDateStr(assignTarget.date)] ?? null}
          restDaysTaken={restDaysTakenFor(assignTarget.staff.id, toDateStr(assignTarget.date))}
          restDaysAllowed={restStatusOn(assignTarget.staff.id, toDateStr(assignTarget.date)).allowed}
          holiday={holidayFor(holidays, toDateStr(assignTarget.date), assignTarget.staff.branch_id)}
          onAssign={assignShift}
          onClose={() => setAssignTarget(null)}
        />
      )}

      {rulesTarget && (
        <StaffModal
          staff={rulesTarget}
          weekStart={weekStartStr}
          status={restStatusFor(rulesTarget.id)}
          onSaveRoster={on => saveRoster(rulesTarget.id, on)}
          onRequestMove={reason => requestMove(rulesTarget.id, reason)}
          onCancelMove={cancelMove}
          onClose={() => setRulesTargetId(null)}
        />
      )}

      {showPending && (
        <PendingMovesModal
          moves={pendingMoves}
          staffById={staffById}
          onDecide={decideMove}
          onClose={() => setShowPending(false)}
        />
      )}
    </div>
  )
}
