import { supabase } from '../../shared/lib/supabase'
import { writeOutcome } from '../../shared/lib/db-write'
import type { WriteOutcome } from '../../shared/lib/db-write'
import { filePath } from './logic'
import type {
  Category, Decision, FileOwnerKind, Idea, Launch, LaunchFile, LaunchTask, MyTask, Review, SalesPull, Settings,
  Slot, StaffLite, TaskComment, TaskTemplate, Team, TestRound,
} from './types'

export const LAUNCH_BUCKET = 'launch-files'

// Every read returns null when it failed, so a page can tell "none" from "couldn't load".

/** An RPC that returns nothing useful: only "did it work". */
function rpcOutcome(res: { error: { message: string } | null }): WriteOutcome {
  return res.error ? { ok: false, reason: res.error.message } : { ok: true }
}

const STAFF = 'id, name, avatar'
const LAUNCH_SELECT = `*,
  lead:staff!launches_lead_id_fkey(${STAFF}),
  concept_approver:staff!launches_concept_approver_id_fkey(${STAFF}),
  testing_approver:staff!launches_testing_approver_id_fkey(${STAFF}),
  concept_decider:staff!launches_concept_decided_by_fkey(${STAFF}),
  slot:launch_slots(id, launch_date, note),
  idea:launch_ideas(id, title, notes),
  menu_product:menu_products(id, name)`

// ── People and products ──────────────────────────────────────────────────────

export async function loadStaff(): Promise<StaffLite[] | null> {
  const { data, error } = await supabase
    .from('staff').select(STAFF).eq('is_active', true).eq('status', 'active').order('name')
  if (error) return null
  return (data as StaffLite[] | null) ?? []
}

export async function loadMenuProducts(): Promise<{ id: string; name: string }[] | null> {
  const { data, error } = await supabase
    .from('menu_products').select('id, name').eq('is_active', true).eq('is_addon', false).order('name').limit(2000)
  if (error) return null
  return (data as { id: string; name: string }[] | null) ?? []
}

// ── Pipeline ────────────────────────────────────────────────────────────────

export interface PipelineData {
  slots: Slot[]
  launches: Launch[]
  tasks: { launch_id: string; done: boolean; due_date: string | null }[]
}

export async function loadPipeline(): Promise<PipelineData | null> {
  const [slots, launches, tasks] = await Promise.all([
    supabase.from('launch_slots').select('id, launch_date, note').order('launch_date'),
    supabase.from('launches').select(LAUNCH_SELECT).order('created_at'),
    supabase.from('launch_tasks').select('launch_id, done, due_date'),
  ])
  if (slots.error || launches.error || tasks.error) return null
  return {
    slots: (slots.data as Slot[] | null) ?? [],
    launches: (launches.data as Launch[] | null) ?? [],
    tasks: (tasks.data as PipelineData['tasks'] | null) ?? [],
  }
}

export async function generateSlots(first: string, count: number): Promise<WriteOutcome> {
  return rpcOutcome(await supabase.rpc('launch_generate_slots', { p_first: first, p_count: count }))
}

export async function moveSlot(slotId: string, newDate: string, shiftTasks: boolean): Promise<WriteOutcome> {
  return rpcOutcome(await supabase.rpc('launch_move_slot', {
    p_slot: slotId, p_new_date: newDate, p_shift_tasks: shiftTasks,
  }))
}

export async function saveSlotNote(slotId: string, note: string | null): Promise<WriteOutcome> {
  return writeOutcome(await supabase.from('launch_slots').update({ note }).eq('id', slotId).select('id'))
}

export async function deleteSlot(slotId: string): Promise<WriteOutcome> {
  return writeOutcome(await supabase.from('launch_slots').delete().eq('id', slotId).select('id'))
}

// ── Ideas ───────────────────────────────────────────────────────────────────

export async function loadIdeas(): Promise<Idea[] | null> {
  const { data, error } = await supabase
    .from('launch_ideas')
    .select(`*, proposer:staff!launch_ideas_proposed_by_fkey(${STAFF})`)
    .order('created_at', { ascending: false })
  if (error) return null
  return (data as Idea[] | null) ?? []
}

export interface IdeaPayload { title: string; category: Category; notes: string | null }

/** Insert (id null) or update. Returns the idea's id so files can be attached straight away. */
export async function saveIdea(id: string | null, payload: IdeaPayload): Promise<{ ok: true; id: string } | { ok: false; reason: string }> {
  const res = id
    ? await supabase.from('launch_ideas').update(payload).eq('id', id).select('id')
    : await supabase.from('launch_ideas').insert(payload).select('id')
  const outcome = writeOutcome(res)
  if (!outcome.ok) return outcome
  return { ok: true, id: (res.data as { id: string }[])[0].id }
}

export async function setIdeaStatus(id: string, status: 'open' | 'dropped'): Promise<WriteOutcome> {
  const res = await supabase.from('launch_ideas').update({ status }).eq('id', id).select('id, status')
  const outcome = writeOutcome(res)
  if (!outcome.ok) return outcome
  // The database quietly keeps the old status when the caller may not change it.
  if ((res.data as { status: string }[])[0].status !== status) {
    return { ok: false, reason: 'only a launch manager can do that.' }
  }
  return { ok: true }
}

export async function deleteIdea(id: string): Promise<WriteOutcome> {
  return writeOutcome(await supabase.from('launch_ideas').delete().eq('id', id).select('id'))
}

export interface SelectIdeaInput {
  ideaId: string
  slotId: string
  name: string
  leadId: string | null
  conceptApproverId: string | null
  testingApproverId: string | null
  discussion: string
}

export async function selectIdea(input: SelectIdeaInput): Promise<{ ok: true; id: string } | { ok: false; reason: string }> {
  const { data, error } = await supabase.rpc('launch_select_idea', {
    p_idea: input.ideaId,
    p_slot: input.slotId,
    p_name: input.name,
    p_lead: input.leadId,
    p_concept_approver: input.conceptApproverId,
    p_testing_approver: input.testingApproverId,
    p_discussion: input.discussion,
  })
  if (error || !data) return { ok: false, reason: error?.message ?? 'it was not saved.' }
  return { ok: true, id: data as string }
}

// ── One launch ──────────────────────────────────────────────────────────────

export interface LaunchBundle {
  launch: Launch
  rounds: TestRound[]
  tasks: LaunchTask[]
  review: Review | null
  /** null when the caller may not see cost, or none is recorded. */
  costSen: number | null
}

export async function loadLaunch(id: string, withCost: boolean): Promise<LaunchBundle | null | 'missing'> {
  const [launch, rounds, tasks, review, cost] = await Promise.all([
    supabase.from('launches').select(LAUNCH_SELECT).eq('id', id).maybeSingle(),
    supabase.from('launch_test_rounds')
      .select(`*, author:staff!launch_test_rounds_created_by_fkey(${STAFF}), decider:staff!launch_test_rounds_decided_by_fkey(${STAFF})`)
      .eq('launch_id', id).order('round_no'),
    supabase.from('launch_tasks')
      .select(`*, assignee:staff!launch_tasks_assigned_to_fkey(${STAFF})`)
      .eq('launch_id', id).order('team').order('position').order('created_at'),
    supabase.from('launch_reviews')
      .select(`*, decider:staff!launch_reviews_decided_by_fkey(${STAFF})`).eq('launch_id', id).maybeSingle(),
    withCost
      ? supabase.from('launch_review_costs').select('cost_sen').eq('launch_id', id).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ])
  if (launch.error || rounds.error || tasks.error || review.error || cost.error) return null
  if (!launch.data) return 'missing'
  return {
    launch: launch.data as Launch,
    rounds: (rounds.data as TestRound[] | null) ?? [],
    tasks: (tasks.data as LaunchTask[] | null) ?? [],
    review: (review.data as Review | null) ?? null,
    costSen: (cost.data as { cost_sen: number | null } | null)?.cost_sen ?? null,
  }
}

export type LaunchEdit = Partial<Pick<Launch,
  'name' | 'category' | 'discussion_notes' | 'lead_id' | 'concept_approver_id' | 'testing_approver_id' | 'menu_product_id'>>

export async function updateLaunch(id: string, patch: LaunchEdit): Promise<WriteOutcome> {
  return writeOutcome(await supabase.from('launches').update(patch).eq('id', id).select('id'))
}

export async function decideConcept(launchId: string, approve: boolean, note: string): Promise<WriteOutcome> {
  return rpcOutcome(await supabase.rpc('launch_decide_concept', { p_launch: launchId, p_approve: approve, p_note: note }))
}

export async function addTestRound(launchId: string, notes: string): Promise<{ ok: true; id: string } | { ok: false; reason: string }> {
  const { data, error } = await supabase.rpc('launch_add_test_round', { p_launch: launchId, p_notes: notes })
  if (error || !data) return { ok: false, reason: error?.message ?? 'it was not saved.' }
  return { ok: true, id: data as string }
}

export async function decideTest(roundId: string, pass: boolean, feedback: string): Promise<WriteOutcome> {
  return rpcOutcome(await supabase.rpc('launch_decide_test', { p_round: roundId, p_pass: pass, p_feedback: feedback }))
}

export async function goLive(launchId: string, date: string): Promise<WriteOutcome> {
  return rpcOutcome(await supabase.rpc('launch_go_live', { p_launch: launchId, p_date: date }))
}

export async function closeLaunch(launchId: string, decision: Decision, extendDays = 14): Promise<WriteOutcome> {
  return rpcOutcome(await supabase.rpc('launch_close', {
    p_launch: launchId, p_decision: decision, p_extend_days: extendDays,
  }))
}

// ── Tasks ───────────────────────────────────────────────────────────────────

export interface TaskPayload {
  team: Team
  title: string
  notes: string | null
  assigned_to: string | null
  due_date: string | null
}

export async function addTask(launchId: string, payload: TaskPayload, position: number): Promise<WriteOutcome> {
  return writeOutcome(await supabase.from('launch_tasks')
    .insert({ launch_id: launchId, position, ...payload }).select('id'))
}

export async function updateTask(id: string, payload: Partial<TaskPayload>): Promise<WriteOutcome> {
  return writeOutcome(await supabase.from('launch_tasks').update(payload).eq('id', id).select('id'))
}

export async function deleteTask(id: string): Promise<WriteOutcome> {
  return writeOutcome(await supabase.from('launch_tasks').delete().eq('id', id).select('id'))
}

/** Works for management and for the assignee alike. */
export async function setTaskDone(id: string, done: boolean): Promise<WriteOutcome> {
  return rpcOutcome(await supabase.rpc('launch_task_set_done', { p_task: id, p_done: done }))
}

export async function loadMyTasks(): Promise<MyTask[] | null> {
  const { data, error } = await supabase.rpc('my_launch_tasks')
  if (error) return null
  return (data as MyTask[] | null) ?? []
}

export async function loadComments(taskId: string): Promise<TaskComment[] | null> {
  const { data, error } = await supabase
    .from('launch_task_comments')
    .select(`*, staff:staff!launch_task_comments_staff_id_fkey(${STAFF})`)
    .eq('task_id', taskId).order('created_at')
  if (error) return null
  return (data as TaskComment[] | null) ?? []
}

export async function addComment(taskId: string, comment: string): Promise<WriteOutcome> {
  return writeOutcome(await supabase.from('launch_task_comments')
    .insert({ task_id: taskId, comment }).select('id'))
}

// ── Files ───────────────────────────────────────────────────────────────────

export async function loadFiles(kind: FileOwnerKind, ownerIds: string[]): Promise<LaunchFile[] | null> {
  if (ownerIds.length === 0) return []
  const { data, error } = await supabase
    .from('launch_files').select('*').eq('owner_kind', kind).in('owner_id', ownerIds).order('created_at')
  if (error) return null
  return (data as LaunchFile[] | null) ?? []
}

/** Upload, then record. If the record cannot be written the upload is removed
 *  again, so no file is left that nothing points to. */
export async function uploadFile(kind: FileOwnerKind, ownerId: string, file: File): Promise<WriteOutcome> {
  const path = filePath(kind, ownerId, file.name, crypto.randomUUID())
  const up = await supabase.storage.from(LAUNCH_BUCKET).upload(path, file, { contentType: file.type || undefined })
  if (up.error) return { ok: false, reason: up.error.message }
  const outcome = writeOutcome(await supabase.from('launch_files').insert({
    owner_kind: kind, owner_id: ownerId, storage_path: path,
    file_name: file.name, mime_type: file.type || null, size_bytes: file.size,
  }).select('id'))
  if (!outcome.ok) {
    const rm = await supabase.storage.from(LAUNCH_BUCKET).remove([path])
    if (rm.error) console.error(`[launches] orphaned file not removed: ${path}`, rm.error.message)
  }
  return outcome
}

export async function deleteFile(file: LaunchFile): Promise<WriteOutcome> {
  const outcome = writeOutcome(await supabase.from('launch_files').delete().eq('id', file.id).select('id'))
  if (outcome.ok) {
    const rm = await supabase.storage.from(LAUNCH_BUCKET).remove([file.storage_path])
    if (rm.error) console.error(`[launches] orphaned file not removed: ${file.storage_path}`, rm.error.message)
  }
  return outcome
}

/** Short-lived links for a set of files, by storage path. Missing ones are left out. */
export async function signFiles(paths: string[]): Promise<Record<string, string>> {
  if (paths.length === 0) return {}
  const { data, error } = await supabase.storage.from(LAUNCH_BUCKET).createSignedUrls(paths, 3600)
  if (error || !data) return {}
  const out: Record<string, string> = {}
  for (const row of data) if (row.path && row.signedUrl) out[row.path] = row.signedUrl
  return out
}

// ── Review ──────────────────────────────────────────────────────────────────

export async function pullSales(launchId: string): Promise<{ ok: true; sales: SalesPull } | { ok: false; reason: string }> {
  const { data, error } = await supabase.rpc('launch_sales', { p_launch: launchId })
  if (error || !data) return { ok: false, reason: error?.message ?? 'no figures came back.' }
  return { ok: true, sales: data as SalesPull }
}

export interface ReviewPayload {
  qty_sold: number | null
  revenue_sen: number | null
  sales_source: 'manual' | 'pos'
  sales_from: string | null
  sales_to: string | null
  pulled_at: string | null
  customer_feedback: string | null
  issues: string | null
  conclusion: string | null
}

export async function saveReview(launchId: string, payload: ReviewPayload): Promise<WriteOutcome> {
  return writeOutcome(await supabase.from('launch_reviews')
    .upsert({ launch_id: launchId, ...payload }, { onConflict: 'launch_id' }).select('launch_id'))
}

/** Launch managers only (RLS). */
export async function saveReviewCost(launchId: string, costSen: number | null): Promise<WriteOutcome> {
  return writeOutcome(await supabase.from('launch_review_costs')
    .upsert({ launch_id: launchId, cost_sen: costSen, updated_at: new Date().toISOString() }, { onConflict: 'launch_id' })
    .select('launch_id'))
}

// ── Templates and settings ──────────────────────────────────────────────────

export async function loadTemplates(): Promise<TaskTemplate[] | null> {
  const { data, error } = await supabase
    .from('launch_task_templates').select('*').order('team', { ascending: false }).order('position')
  if (error) return null
  return (data as TaskTemplate[] | null) ?? []
}

export type TemplatePayload = Pick<TaskTemplate, 'team' | 'title' | 'days_before' | 'default_assignee_id' | 'position' | 'is_active'>

export async function saveTemplate(id: string | null, payload: Partial<TemplatePayload>): Promise<WriteOutcome> {
  return writeOutcome(id
    ? await supabase.from('launch_task_templates').update(payload).eq('id', id).select('id')
    : await supabase.from('launch_task_templates').insert(payload).select('id'))
}

export async function deleteTemplate(id: string): Promise<WriteOutcome> {
  return writeOutcome(await supabase.from('launch_task_templates').delete().eq('id', id).select('id'))
}

export async function loadSettings(): Promise<Settings | null> {
  const { data, error } = await supabase
    .from('launch_settings').select('concept_approver_id, testing_approver_id').maybeSingle()
  if (error) return null
  return (data as Settings | null) ?? { concept_approver_id: null, testing_approver_id: null }
}

export async function saveSettings(patch: Partial<Settings>): Promise<WriteOutcome> {
  return writeOutcome(await supabase.from('launch_settings').update(patch).eq('id', true).select('id'))
}
