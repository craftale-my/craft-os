export type Category = 'dessert' | 'drink' | 'food'
export type Stage = 'approval' | 'development' | 'preparation' | 'live' | 'review' | 'closed' | 'cancelled'
export type Team = 'operation' | 'marketing'
export type IdeaStatus = 'open' | 'selected' | 'dropped'
export type TestResult = 'pending' | 'passed' | 'failed'
export type Decision = 'permanent' | 'retire' | 'extend'
export type FileOwnerKind = 'idea' | 'test_round' | 'task' | 'review'

export interface StaffLite { id: string; name: string; avatar: string | null }

export interface Slot {
  id: string
  launch_date: string
  note: string | null
}

export interface Idea {
  id: string
  title: string
  category: Category
  notes: string | null
  status: IdeaStatus
  proposed_by: string | null
  created_at: string
  proposer?: StaffLite | null
}

export interface Launch {
  id: string
  slot_id: string
  idea_id: string | null
  name: string
  category: Category
  stage: Stage
  discussion_notes: string | null
  lead_id: string | null
  concept_approver_id: string | null
  testing_approver_id: string | null
  concept_decided_by: string | null
  concept_decided_at: string | null
  concept_note: string | null
  testing_approved_at: string | null
  launched_on: string | null
  review_due_on: string | null
  closed_at: string | null
  menu_product_id: string | null
  created_at: string
  updated_at: string
  lead?: StaffLite | null
  concept_approver?: StaffLite | null
  testing_approver?: StaffLite | null
  concept_decider?: StaffLite | null
  slot?: Slot | null
  idea?: Pick<Idea, 'id' | 'title' | 'notes'> | null
  menu_product?: { id: string; name: string } | null
}

export interface TestRound {
  id: string
  launch_id: string
  round_no: number
  notes: string | null
  result: TestResult
  feedback: string | null
  decided_by: string | null
  decided_at: string | null
  created_by: string | null
  created_at: string
  author?: StaffLite | null
  decider?: StaffLite | null
}

export interface TaskTemplate {
  id: string
  team: Team
  title: string
  days_before: number
  default_assignee_id: string | null
  position: number
  is_active: boolean
}

export interface LaunchTask {
  id: string
  launch_id: string
  team: Team
  title: string
  notes: string | null
  assigned_to: string | null
  due_date: string | null
  done: boolean
  done_at: string | null
  done_by: string | null
  position: number
  assignee?: StaffLite | null
}

/** A row of my_launch_tasks(): what an assignee sees without access to the launch. */
export interface MyTask {
  id: string
  launch_id: string
  launch_name: string
  launch_date: string | null
  launch_stage: Stage
  team: Team
  title: string
  notes: string | null
  due_date: string | null
  done: boolean
  done_at: string | null
}

export interface TaskComment {
  id: string
  task_id: string
  staff_id: string | null
  comment: string
  created_at: string
  staff?: StaffLite | null
}

export interface LaunchFile {
  id: string
  owner_kind: FileOwnerKind
  owner_id: string
  storage_path: string
  file_name: string | null
  mime_type: string | null
  size_bytes: number | null
  uploaded_by: string | null
  created_at: string
}

export interface Review {
  launch_id: string
  qty_sold: number | null
  revenue_sen: number | null
  sales_source: 'manual' | 'pos'
  sales_from: string | null
  sales_to: string | null
  pulled_at: string | null
  customer_feedback: string | null
  issues: string | null
  conclusion: string | null
  decision: Decision | null
  decided_by: string | null
  decided_at: string | null
  decider?: StaffLite | null
}

export interface SalesPull {
  productName: string | null
  from: string
  to: string
  qty: number
  revenueSen: number
  costSen: number | null
  costKnown: boolean
}

export interface Settings {
  concept_approver_id: string | null
  testing_approver_id: string | null
}

export const CATEGORY_LABELS: Record<Category, string> = {
  dessert: 'Dessert',
  drink: 'Drink',
  food: 'Food',
}

export const CATEGORY_STYLES: Record<Category, string> = {
  dessert: 'bg-[#F6E3E8] text-[#8A3B55]',
  drink:   'bg-[#E0EEF2] text-[#2F6477]',
  food:    'bg-[#F5E9D2] text-[#8A6220]',
}

export const STAGE_LABELS: Record<Stage, string> = {
  approval:    'Approval',
  development: 'Development',
  preparation: 'Preparation',
  live:        'Live',
  review:      'Review',
  closed:      'Closed',
  cancelled:   'Not approved',
}

export const TEAM_LABELS: Record<Team, string> = {
  operation: 'Operation',
  marketing: 'Marketing',
}

export const DECISION_LABELS: Record<Decision, string> = {
  permanent: 'Keep on the menu',
  retire:    'Take off the menu',
  extend:    'Extend and review again',
}
