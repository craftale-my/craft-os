export type EventKind = 'meeting' | 'outlet_event'
export type Repeat = 'none' | 'weekly' | 'biweekly' | 'monthly'

/** calendar_events row. Times come back from Postgres as 'HH:MM:SS'. */
export interface CalendarEvent {
  id: string
  kind: EventKind
  title: string
  /** null = all outlets */
  branch_id: string | null
  starts_on: string
  ends_on: string | null
  all_day: boolean
  start_time: string | null
  end_time: string | null
  location: string | null
  notes: string | null
  repeat_rule: Repeat
  repeat_until: string | null
  created_by: string | null
  created_at: string
  updated_at: string
}

/** What the browser sends on insert / update. The server stamps the rest. */
export type EventPayload = Omit<CalendarEvent, 'id' | 'created_by' | 'created_at' | 'updated_at'>

/** calendar_event_exceptions row: one occurrence cancelled or moved. */
export interface EventException {
  event_id: string
  occurrence_date: string
  is_cancelled: boolean
  moved_to: string | null
  start_time: string | null
  end_time: string | null
}

/** calendar_staff_dates() row. No year of birth, by design. */
export interface StaffDate {
  staff_id: string
  name: string
  nickname: string | null
  birth_month: number | null
  birth_day: number | null
  joined_at: string | null
}

export type Layer =
  | 'meeting' | 'outlet_event' | 'public_holiday'
  | 'task_due' | 'project_due' | 'birthday' | 'anniversary'

/** The one shape every layer is turned into before it is drawn. */
export interface CalendarItem {
  /** Unique within a month's items. */
  key: string
  layer: Layer
  /** YYYY-MM-DD the item is drawn on. */
  date: string
  title: string
  /** 'HH:MM' start; null = all day. */
  time: string | null
  endTime: string | null
  /** Outlet name(s), "3 years", … */
  detail: string | null
  /** In-app link for task / project items. */
  link: string | null
  /** Set for meeting / outlet_event items. */
  event?: CalendarEvent
  /** The date the repeat rule produced (differs from `date` when moved). */
  occurrenceDate?: string
  moved?: boolean
  /** A moved occurrence that has its own times. */
  ownTimes?: boolean
}
