export * from './procurement'

export type Rank = 'trainee' | 'junior' | 'senior' | 'supervisor' | 'manager'
export type MissionCategory = 'espresso' | 'milk' | 'service' | 'ops' | 'knowledge' | 'leadership'
export type CompletionStatus = 'pending' | 'approved' | 'rejected'
export type VerificationType = 'photo' | 'supervisor' | 'both'

export type StaffStatus = 'active' | 'resigned'

// ─── System roles (access control — separate from rank/XP and job title) ──────

export type SystemRole = 'owner' | 'admin' | 'hr' | 'manager' | 'supervisor' | 'staff'

/** Customer Service (Craft Marketing inbox) access. null on Staff = no access. */
export type CsRole = 'agent' | 'supervisor' | 'admin'
export const CS_ROLES: CsRole[] = ['agent', 'supervisor', 'admin']
export const CS_ROLE_LABELS: Record<CsRole, string> = {
  agent: 'Agent — reply to conversations',
  supervisor: 'Supervisor — reassign + view team',
  admin: 'Admin — channels, automation, knowledge base',
}

export const SYSTEM_ROLES: SystemRole[] = ['owner', 'admin', 'hr', 'manager', 'supervisor', 'staff']

export const SYSTEM_ROLE_LABELS: Record<SystemRole, string> = {
  owner:      'Owner',
  admin:      'Admin',
  hr:         'HR',
  manager:    'Manager',
  supervisor: 'Supervisor',
  staff:      'Staff',
}

export const SYSTEM_ROLE_DESC: Record<SystemRole, string> = {
  owner:      'Full access, incl. system-role assignment',
  admin:      'Full access to all operations',
  hr:         'Attendance, salary, leave, claims & staff profiles',
  manager:    'All operations across every branch',
  supervisor: 'Own branch only',
  staff:      'Own profile only',
}

/** Capabilities that gate navigation, routes and queries. */
export type Capability =
  | 'view_team'        // team dashboard, staff list, approvals area
  | 'manage_staff'     // add staff, approve registrations, edit others
  | 'manage_schedule'  // scheduling
  | 'conduct_reviews'  // monthly / probation reviews
  | 'manage_missions'  // mission CRUD
  | 'view_salary'      // salary records
  | 'manage_hr'        // attendance / leave / claims management
  | 'all_branches'     // see data across every branch (false ⇒ own branch only)
  | 'access_settings'  // company settings
  | 'manage_system_roles' // owner-only; assign system roles + edit matrix
  | 'manage_projects'  // create/edit/delete Projects; edit the Tasks tag vocabulary
  | 'pos_supervise'    // approve POS voids & refunds with a PIN (SQL: has_menu_cap / staff_has_cap)
  | 'manage_menu'      // edit the company-wide menu and its catalogs (SQL: has_menu_cap / staff_has_cap)
  | 'pos_login'        // sign in to the POS with a PIN where one may work (SQL: has_menu_cap / staff_has_cap)
  | 'manage_procurement'  // supplier & item master data
  | 'use_procurement'     // raise POs, receive goods, view inventory
  | 'accounts_entry'      // enter and submit accounting drafts (SQL: has_accounts_cap)
  | 'accounts_approve'    // approve drafts for AutoCount, retry pushes, Accounts Settings (SQL: has_accounts_cap)
  | 'manage_handbook'     // write, publish and delete Handbook articles and categories (SQL: has_handbook_cap)
  | 'manage_calendar'     // add, edit and delete Calendar meetings and outlet events (SQL: has_calendar_cap)
  | 'manage_launches'     // Product Launch: slots, choosing ideas, approvers, templates, go live, close (SQL: has_launch_cap)

export const CAPABILITIES: { key: Capability; label: string }[] = [
  { key: 'view_team',           label: 'View Team' },
  { key: 'manage_staff',        label: 'Manage Staff' },
  { key: 'manage_schedule',     label: 'Manage Schedule' },
  { key: 'conduct_reviews',     label: 'Conduct Reviews' },
  { key: 'manage_projects',     label: 'Manage Projects' },
  { key: 'view_salary',         label: 'View Salary' },
  { key: 'manage_hr',           label: 'Manage HR' },
  { key: 'all_branches',        label: 'All Branches' },
  { key: 'access_settings',     label: 'Access Settings' },
  { key: 'manage_system_roles', label: 'Manage System Roles' },
  { key: 'pos_supervise',       label: 'Approve POS voids & refunds' },
  { key: 'manage_menu',         label: 'Edit menu' },
  { key: 'pos_login',           label: 'Sign in to the POS' },
  { key: 'manage_procurement',  label: 'Manage Procurement' },
  { key: 'use_procurement',     label: 'Use Procurement' },
  { key: 'accounts_entry',      label: 'Enter accounting documents' },
  { key: 'accounts_approve',    label: 'Approve accounting documents' },
  { key: 'manage_handbook',     label: 'Manage Handbook' },
  { key: 'manage_calendar',     label: 'Manage Calendar' },
  { key: 'manage_launches',     label: 'Manage Product Launches' },
]

type CapMap = Partial<Record<Capability, boolean>>

/** Built-in defaults. Owner can override per-role in Settings → System Roles. */
export const DEFAULT_SYSTEM_ROLE_CAPS: Record<SystemRole, CapMap> = {
  owner: {
    view_team: true, manage_staff: true, manage_schedule: true, conduct_reviews: true,
    manage_missions: true, view_salary: true, manage_hr: true, all_branches: true,
    access_settings: true, manage_system_roles: true, manage_projects: true,
    pos_supervise: true,
    manage_menu: true,
    pos_login: true,
    manage_procurement: true, use_procurement: true,
    accounts_entry: true, accounts_approve: true,
    manage_handbook: true,
    manage_calendar: true,
    manage_launches: true,
  },
  admin: {
    view_team: true, manage_staff: true, manage_schedule: true, conduct_reviews: true,
    manage_missions: true, view_salary: true, manage_hr: true, all_branches: true,
    access_settings: true, manage_system_roles: false, manage_projects: true,
    pos_supervise: true,
    manage_menu: true,
    pos_login: true,
    manage_procurement: true, use_procurement: true,
    accounts_entry: true, accounts_approve: false,
    manage_handbook: true,
    manage_calendar: true,
    manage_launches: true,
  },
  hr: {
    view_team: true, manage_staff: true, manage_schedule: false, conduct_reviews: false,
    manage_missions: false, view_salary: true, manage_hr: true, all_branches: true,
    access_settings: false, manage_system_roles: false, manage_projects: true,
    pos_supervise: false,
    manage_menu: false,
    pos_login: false,
    manage_procurement: false, use_procurement: false,
    accounts_entry: false, accounts_approve: false,
    manage_handbook: true,
    manage_calendar: true,
    manage_launches: false,
  },
  manager: {
    view_team: true, manage_staff: true, manage_schedule: true, conduct_reviews: true,
    manage_missions: true, view_salary: true, manage_hr: true, all_branches: true,
    access_settings: true, manage_system_roles: false, manage_projects: true,
    pos_supervise: true,
    manage_menu: false,
    pos_login: true,
    manage_procurement: true, use_procurement: true,
    accounts_entry: false, accounts_approve: false,
    manage_handbook: false,
    manage_calendar: true,
    manage_launches: true,
  },
  supervisor: {
    view_team: true, manage_staff: true, manage_schedule: true, conduct_reviews: true,
    manage_missions: false, view_salary: false, manage_hr: true, all_branches: false,
    access_settings: false, manage_system_roles: false, manage_projects: true,
    pos_supervise: true,
    manage_menu: false,
    pos_login: true,
    // Supervisors raise POs and receive goods, but don't own the master data.
    manage_procurement: false, use_procurement: true,
    accounts_entry: false, accounts_approve: false,
    manage_handbook: false,
    manage_calendar: false,
    manage_launches: false,
  },
  staff: {
    view_team: false, manage_staff: false, manage_schedule: false, conduct_reviews: false,
    manage_missions: false, view_salary: false, manage_hr: false, all_branches: false,
    access_settings: false, manage_system_roles: false, manage_projects: false,
    pos_supervise: false,
    manage_menu: false,
    pos_login: true,
    manage_procurement: false, use_procurement: false,
    accounts_entry: false, accounts_approve: false,
    manage_handbook: false,
    manage_calendar: false,
    manage_launches: false,
  },
}

export type SystemRolePermissions = Record<SystemRole, CapMap>

export interface SystemRolePermissionRow {
  system_role: SystemRole
  permissions: CapMap
  updated_at: string
}

export interface Staff {
  id: string
  name: string
  email: string | null
  avatar: string | null
  rank: Rank
  system_role: SystemRole
  /** Optional so older fixtures still type-check; null/undefined = no access. */
  cs_role?: CsRole | null
  job_title_id: string | null
  branch_id: string | null
  supervisor_id: string | null
  is_active: boolean
  status: StaffStatus
  /** Last day the person works (YYYY-MM-DD). While it is today or ahead the
   *  person is still active; a nightly job resigns them once it has passed.
   *  Optional so older fixtures still type-check. */
  last_working_date?: string | null
  level: number
  xp: number
  department: string | null
  joined_at: string | null
  confirmation_date: string | null
  created_at: string
  // onboarding fields
  onboarding_completed: boolean | null
  nickname: string | null
  gender: string | null
  branch: string | null
  employment_type: string | null
  /** False = not on the roster; never counted as a schedule gap. */
  needs_schedule?: boolean
  working_experience: string | null
  education: string | null
  // management fields
  last_level_up_at: string | null
}

/** staff_private row — IC, DOB, phone, address. RLS: self + hr/manager/admin/owner.
 *  A reader without permission gets no row at all (not nulls). */
export interface StaffPrivate {
  staff_id: string
  ic_number: string | null
  date_of_birth: string | null
  contact_number: string | null
  address: string | null
  updated_at: string
}

export interface Mission {
  id: string
  title: string
  description: string | null
  xp_reward: number
  category: MissionCategory | null
  min_rank: Rank
  requires_approval: boolean
  verification_type: VerificationType
  created_at: string
}

export interface MissionCompletion {
  id: string
  staff_id: string
  mission_id: string
  status: CompletionStatus
  approved_by: string | null
  photo_url: string | null
  supervisor_note: string | null
  completed_at: string
  mission?: Mission
  staff?: Staff
  approver?: Staff
}

export interface SkillRating {
  id: string
  staff_id: string
  category: string
  skill: string
  rating: number
  rated_by: string | null
  rated_at: string
}

export const RANK_ORDER: Rank[] = ['trainee', 'junior', 'senior', 'supervisor', 'manager']
export const XP_PER_LEVEL = 500
export const MAX_LEVEL: Record<Rank, number> = {
  trainee: 1,
  junior: 5,
  senior: 5,
  supervisor: 3,
  manager: 99,
}

export const RANK_COLORS: Record<Rank, string> = {
  trainee:    '#A0845C',
  junior:     '#C4813A',
  senior:     '#5B9E6A',
  supervisor: '#4A8FBF',
  manager:    '#C27BA0',
}

// Seniority levels, shared across every department — a Baker's rank is "Junior",
// not "Junior Barista". The department-specific wording lives in the job title.
export const RANK_LABELS: Record<Rank, string> = {
  trainee: 'Trainee',
  junior: 'Junior',
  senior: 'Senior',
  supervisor: 'Supervisor',
  manager: 'Manager',
}

export const SKILL_CATEGORIES: { key: string; label: string; skills: string[] }[] = [
  {
    key: 'espresso',
    label: '☕ Espresso',
    skills: ['Extraction', 'Grinder Calibration', 'Shot Timing', 'Tasting'],
  },
  {
    key: 'milk',
    label: '🥛 Milk & Latte Art',
    skills: ['Steaming', 'Heart Pour', 'Rosetta', 'Tulip'],
  },
  {
    key: 'service',
    label: '⭐ Service',
    skills: ['Greeting', 'Order Taking', 'Complaint Handling', 'Upselling'],
  },
  {
    key: 'ops',
    label: '🔑 Operations',
    skills: ['Opening', 'Closing', 'Cash Handling', 'Stock Count'],
  },
  {
    key: 'knowledge',
    label: '📚 Knowledge',
    skills: ['Coffee Origins', 'Menu', 'Food Safety', 'Allergen'],
  },
]

export const MISSION_CATEGORY_LABELS: Record<MissionCategory, string> = {
  espresso:   '☕ Espresso',
  milk:       '🥛 Milk & Latte Art',
  service:    '⭐ Service',
  ops:        '🔑 Operations',
  knowledge:  '📚 Knowledge',
  leadership: '👑 Leadership',
}

export const VERIFICATION_CONFIG: Record<VerificationType, { label: string; style: string }> = {
  photo:      { label: '📷 Photo',        style: 'bg-[#EBF3FB] text-[#2E6E9E]' },
  supervisor: { label: '✓ Supervisor',    style: 'bg-[#EBF5EE] text-[#3D7A50]' },
  both:       { label: '📷 + Supervisor', style: 'bg-[#FBF0E6] text-[#8B5E2E]' },
}

// ─── Monthly Reviews ──────────────────────────────────────────────────────────

export type ReviewStatus = 'pending' | 'self_done' | 'completed'

export interface MonthlyReview {
  id: string
  staff_id: string
  reviewer_id: string | null
  month: number
  year: number
  late_count: number | null
  attendance_score: number | null
  self_attitude: number | null
  self_efficiency: number | null
  self_coffee_skill: number | null
  self_service: number | null
  self_comments: string | null
  self_submitted_at: string | null
  sup_attitude: number | null
  sup_efficiency: number | null
  sup_coffee_skill: number | null
  sup_service: number | null
  sup_comments: string | null
  sup_submitted_at: string | null
  status: ReviewStatus
  created_at: string
  staff?: Staff
}

export const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']
export const MONTHS_FULL = ['January','February','March','April','May','June','July','August','September','October','November','December']

export const REVIEW_CATEGORIES = [
  { key: 'attitude',     selfKey: 'self_attitude',     supKey: 'sup_attitude',     label: 'Attitude & Teamwork', sub: '态度 / 合作', weight: 0.15 },
  { key: 'efficiency',   selfKey: 'self_efficiency',   supKey: 'sup_efficiency',   label: 'Work Efficiency',     sub: '工作效率',   weight: 0.20 },
  { key: 'coffee_skill', selfKey: 'self_coffee_skill', supKey: 'sup_coffee_skill', label: 'Coffee Skills',        sub: '咖啡技术',   weight: 0.20 },
  { key: 'service',      selfKey: 'self_service',      supKey: 'sup_service',      label: 'Service Quality',      sub: '服务品质',   weight: 0.15 },
] as const

export function calcFinalScore(r: MonthlyReview): number | null {
  if (r.sup_attitude == null || r.sup_efficiency == null || r.sup_coffee_skill == null || r.sup_service == null) return null
  const att = r.attendance_score ?? 0
  return Math.round(
    att                     * 0.30 +
    r.sup_attitude    * 20  * 0.15 +
    r.sup_efficiency  * 20  * 0.20 +
    r.sup_coffee_skill * 20 * 0.20 +
    r.sup_service     * 20  * 0.15
  )
}

export function getScoreConfig(score: number) {
  if (score >= 90) return { label: 'Excellent',         emoji: '🌟', color: '#3D7A50', bg: '#EBF5EE', border: '#5B9E6A40' }
  if (score >= 75) return { label: 'Good',              emoji: '👍', color: '#2E6E9E', bg: '#EBF3FB', border: '#4A8FBF40' }
  if (score >= 60) return { label: 'Needs Improvement', emoji: '⚠️', color: '#C4813A', bg: '#FEF3E2', border: '#C4813A40' }
  return               { label: 'Poor',             emoji: '❌', color: '#9E4A30', bg: '#FCF0EC', border: '#C0624240' }
}

// ─── Shared UI constants ──────────────────────────────────────────────────────

// Hardcoded fallbacks — used only when the dynamic tables are unavailable/empty
// (e.g. before the departments/employment_types migration has been run).
export const BRANCHES = [
  'Cheras (Taman Connaught)',
  'Puchong (Bandar Puteri)',
  'Kepong (Taman Usahawan)',
  'Other',
]
export const GENDERS = ['Man', 'Woman']
export const EMPLOYMENT_TYPES = ['Full Time / Contract', 'Part Time']
export const DEPARTMENTS = ['Barista (Full Time)', 'Service Crew', 'Bakery', 'Kitchen', 'Other']

// ─── Dynamic lookups (departments, employment types) ──────────────────────────

export type LookupStatus = 'active' | 'inactive'

export interface Department {
  id: string
  name: string          // display label, e.g. "Barista (Full Time)"
  slug: string          // canonical value stored on staff.department, e.g. "barista"
  status: LookupStatus
  created_at: string
}

/** Fallback department options {slug,name} derived from the hardcoded lists. */
export const FALLBACK_DEPARTMENTS: { slug: string; name: string }[] = [
  { slug: 'barista',      name: 'Barista (Full Time)' },
  { slug: 'service crew', name: 'Service Crew' },
  { slug: 'bakery',       name: 'Bakery' },
  { slug: 'kitchen',      name: 'Kitchen' },
  { slug: 'other',        name: 'Other' },
]

export interface EmploymentType {
  id: string
  name: string          // the value stored on staff.employment_type
  status: LookupStatus
  created_at: string
}

export const DEPT_LABELS: Record<string, string> = {
  barista:        'Barista (Full Time)',
  'service crew': 'Service Crew',
  bakery:         'Bakery',
  kitchen:        'Kitchen',
  other:          'Other',
}

// ─── Probation Reviews ────────────────────────────────────────────────────────

export interface ProbationReview {
  id: string
  staff_id: string
  reviewer_id: string | null
  start_date: string
  day1_attitude: Record<string, boolean>
  day1_communication: Record<string, boolean>
  day1_elimination: Record<string, boolean>
  day1_result: 'continue' | 'eliminate' | null
  day1_completed_at: string | null
  day2_process: Record<string, boolean>
  day2_serving: Record<string, boolean>
  day2_elimination: Record<string, boolean>
  day2_result: 'continue' | 'eliminate' | null
  day2_completed_at: string | null
  day3_attitude: Record<string, boolean>
  day3_performance: Record<string, boolean>
  day3_result: 'hire' | 'eliminate' | null
  day3_completed_at: string | null
  overall_result: 'hired' | 'eliminated' | null
  supervisor_notes: string | null
  created_at: string
  staff?: Staff
}

export function getProbationDay(startDate: string): number {
  const start = new Date(startDate)
  start.setHours(0, 0, 0, 0)
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const diff = Math.floor((today.getTime() - start.getTime()) / (1000 * 60 * 60 * 24))
  return Math.min(Math.max(diff + 1, 1), 3)
}

export const PROBATION_CHECKLIST = {
  day1: {
    attitude: [
      { key: 'on_time',        label: '准时到达（9:30前）', sub: '是否有时间观念' },
      { key: 'neat_dress',     label: '穿着整齐',          sub: '干净、符合店标准' },
      { key: 'willing_learn',  label: '愿意学习',          sub: '没有抗拒、不敷衍' },
      { key: 'basic_courtesy', label: '有基本礼貌',        sub: '会打招呼、有回应' },
      { key: 'smile',          label: '有微笑',            sub: '表情自然，不冷脸' },
    ],
    communication: [
      { key: 'speaks_up',          label: '敢开口说话',        sub: '不沉默、不逃避' },
      { key: 'asks_questions',     label: '不懂会问',          sub: '主动提问，不硬撑' },
      { key: 'accepts_correction', label: '能接受指正',        sub: '被纠正不会不爽' },
      { key: 'responds',           label: '有回应（不会无视）', sub: '被叫会回应' },
      { key: 'not_zoning_out',     label: '不站着发呆',        sub: '会观察、会找事做' },
      { key: 'initiative',         label: '有基本主动性',      sub: '不一直等指示' },
      { key: 'keeps_pace',         label: '跟得上节奏',        sub: '不拖、不慢' },
    ],
    elimination: [
      { key: 'late_excuses',  label: '迟到 / 找借口' },
      { key: 'silent',        label: '完全不讲话 / 不回应' },
      { key: 'bad_attitude',  label: '黑脸 / 情绪不好' },
      { key: 'phone',         label: '一直发呆 / 滑手机' },
      { key: 'refuses_learn', label: '不愿意学（明显抗拒）' },
    ],
  },
  day2: {
    process: [
      { key: 'greet_independently', label: '能独立迎宾',  sub: '不需要提醒' },
      { key: 'seat_correctly',      label: '能正确带位',  sub: '不乱走、不指人' },
      { key: 'qr_clear',            label: 'QR话术清楚',  sub: '不讲错、不漏讲' },
      { key: 'knows_table',         label: '知道桌号',    sub: '不混乱' },
      { key: 'reads_order',         label: '看得懂订单',  sub: '不只看第一行' },
    ],
    serving: [
      { key: 'correct_table',    label: '不送错桌',         sub: '有确认桌号' },
      { key: 'checks_before',    label: '出餐前会检查',     sub: '有"看单再看桌"' },
      { key: 'no_missed_orders', label: '不漏单',           sub: '有留意系统' },
      { key: 'proactive',        label: '有主动性',         sub: '会帮忙，不等指示' },
      { key: 'follows_standard', label: '会照标准做',       sub: '不乱改流程' },
      { key: 'learning',         label: '重复错误是否减少', sub: '有学习能力' },
      { key: 'accountability',   label: '不推责任',         sub: '错会承认' },
    ],
    elimination: [
      { key: 'wrong_process',    label: '一直讲错流程' },
      { key: 'repeat_mistakes',  label: '同样错误重复3次以上' },
      { key: 'ignores_teaching', label: '教了不改 / 不听' },
      { key: 'no_initiative',    label: '完全没有主动性' },
      { key: 'affects_others',   label: '开始影响其他员工' },
    ],
  },
  day3: {
    attitude: [
      { key: 'proactive_help', label: '主动帮忙',   sub: '会自己找事情' },
      { key: 'no_reminders',   label: '不等人提醒', sub: '有责任感' },
      { key: 'stable_mood',    label: '情绪稳定',   sub: '不摆脸色' },
      { key: 'team_player',    label: '有团队感',   sub: '不自我中心' },
    ],
    performance: [
      { key: 'stable_process',   label: '流程稳定', sub: '不再乱' },
      { key: 'correct_delivery', label: '不送错桌', sub: '基本准确' },
      { key: 'no_missed_orders', label: '不漏单',   sub: '有责任心' },
      { key: 'smooth_overall',   label: '整体顺畅', sub: '不拖累团队' },
    ],
  },
} as const

export const DEPT_STORE: Record<string, string> = {
  'Barista (Full Time)': 'barista',
  'Service Crew':        'service crew',
  'Bakery':              'bakery',
  'Kitchen':             'kitchen',
  'Other':               'other',
}

// ─── Settings module ──────────────────────────────────────────────────────────

export interface CompanySettings {
  id: string
  company_name: string | null
  cafe_name: string | null
  logo_url: string | null
  company_culture: string | null
  contact_email: string | null
  contact_phone: string | null
  address: string | null
  updated_at: string | null
}

export interface Branch {
  id: string
  name: string
  address: string | null
  pic_staff_id: string | null
  operating_hours: string | null
  is_active: boolean
  created_at: string
  latitude: number | null
  longitude: number | null
  radius_meters: number | null
  pic?: Staff | null
}

export type PermissionKey =
  | 'view_own_profile'
  | 'complete_missions'
  | 'view_team_dashboard'
  | 'approve_missions'
  | 'rate_skills'
  | 'manage_staff'
  | 'manage_tasks'
  | 'view_all_reviews'
  | 'conduct_reviews'
  | 'access_settings'

export const PERMISSION_LABELS: Record<PermissionKey, string> = {
  view_own_profile:    'View Own Profile',
  complete_missions:   'Complete Missions',
  view_team_dashboard: 'View Team Dashboard',
  approve_missions:    'Approve Missions',
  rate_skills:         'Rate Skills',
  manage_staff:        'Manage Staff',
  manage_tasks:        'Manage Tasks',
  view_all_reviews:    'View All Reviews',
  conduct_reviews:     'Conduct Reviews',
  access_settings:     'Access Settings',
}

export const PERMISSION_KEYS = Object.keys(PERMISSION_LABELS) as PermissionKey[]

export interface Role {
  id: string
  name: string
  rank: Rank
  department: string | null
  description: string | null
  permissions: Partial<Record<PermissionKey, boolean>>
  is_active: boolean
  created_at: string
}

export interface SystemRule {
  id: string
  key: string
  value: string
  label: string | null
  description: string | null
  updated_at: string | null
}

export interface NotificationSetting {
  id: string
  event_type: string
  label: string | null
  enabled: boolean
  notify_staff: boolean
  notify_supervisor: boolean
  notify_manager: boolean
}

// ─── HR module ──────────────────────────────────────────────────────────────────

export type AttendanceStatus = 'present' | 'absent' | 'late' | 'half_day' | 'public_holiday' | 'on_leave'

export const ATTENDANCE_STATUS_LABELS: Record<AttendanceStatus, string> = {
  present: 'Present',
  absent: 'Absent',
  late: 'Late',
  half_day: 'Half Day',
  public_holiday: 'Public Holiday',
  on_leave: 'On Leave',
}

export const ATTENDANCE_STATUS_COLORS: Record<AttendanceStatus, string> = {
  present: '#3D7A50',
  absent: '#9E4A30',
  late: '#C4813A',
  half_day: '#2E6E9E',
  public_holiday: '#7B5EA8',
  on_leave: '#8B7355',
}

export interface Attendance {
  id: string
  staff_id: string
  date: string
  clock_in: string | null
  clock_out: string | null
  status: AttendanceStatus
  late_minutes: number
  late_reason_code: string | null
  late_reason: string | null
  late_excused: boolean
  late_excused_by: string | null
  late_excused_at: string | null
  /** Set by the hourly flag_missed_clock_outs() job: clocked in, never clocked out. */
  missed_clock_out?: boolean
  notes: string | null
  recorded_by: string | null
  created_at: string
  clock_in_photo_url: string | null
  clock_out_photo_url: string | null
  clock_in_lat: number | null
  clock_in_lng: number | null
  clock_in_distance_m: number | null
  clock_out_lat: number | null
  clock_out_lng: number | null
  clock_out_distance_m: number | null
  // break tracking
  break_start: string | null          // when staff clocked OUT for break
  break_end: string | null            // when staff clocked back IN from break
  break_minutes: number | null        // actual break duration taken
  break_late: boolean                 // true if break exceeded the allowed duration
  break_overrun_minutes: number       // minutes over the allowed break duration
  // auto-absent tracing
  scheduled_shift_id: string | null   // the missed shift, when auto-marked absent
  marked_by: string | null            // 'system' for auto-marks, acting staff id for manual marks
  staff?: Staff
}

export interface AppNotification {
  id: string
  recipient_id: string
  event_type: string
  title: string
  body: string | null
  link: string | null
  subject_staff_id: string | null
  subject_date: string | null
  read_at: string | null
  created_at: string
}

export interface SalaryRecord {
  id: string
  staff_id: string
  month: number
  year: number
  basic_salary: number
  allowances: number
  overtime: number
  deductions: number
  bonus: number
  gross_salary: number
  epf_employee: number
  socso_employee: number
  eis_employee: number
  pcb: number
  net_salary: number
  payment_date: string | null
  payment_method: 'bank_transfer' | 'cash' | 'cheque'
  notes: string | null
  created_by: string | null
  created_at: string
  staff?: Staff
}

export type LeaveType = 'annual' | 'medical' | 'emergency' | 'unpaid' | 'maternity' | 'paternity' | 'public_holiday'

export const LEAVE_TYPE_LABELS: Record<LeaveType, string> = {
  annual: 'Annual Leave',
  medical: 'Medical Leave',
  emergency: 'Emergency Leave',
  unpaid: 'Unpaid Leave',
  maternity: 'Maternity Leave',
  paternity: 'Paternity Leave',
  public_holiday: 'Public Holiday',
}

export interface LeaveEntitlement {
  id: string
  staff_id: string
  year: number
  annual_entitled: number
  annual_used: number
  medical_entitled: number
  medical_used: number
  emergency_entitled: number
  emergency_used: number
  unpaid_used: number
}

export interface LeaveRequest {
  id: string
  staff_id: string
  leave_type: LeaveType
  start_date: string
  end_date: string
  total_days: number
  /** 'am' / 'pm' for half a day; null for full days. */
  half_day?: 'am' | 'pm' | null
  /** Emergency Leave only: days taken out of annual leave at approval. */
  al_days?: number
  reason: string | null
  /** Path inside the private leave-attachments bucket (old rows: a full URL). */
  attachment_url: string | null
  status: 'pending' | 'approved' | 'rejected' | 'cancelled'
  reviewed_by: string | null
  reviewed_at: string | null
  rejection_reason: string | null
  created_at: string
  staff?: Staff
}

export interface AccrualEntry {
  id: string
  staff_id: string
  entry_type: 'accrual' | 'forfeit' | 'adjustment'
  amount: number
  period_month: string | null
  accrued_at: string
  note: string | null
}

export interface PhReplacement {
  id: string
  staff_id: string
  granted_by: string | null
  granted_at: string
  expires_at: string
  reason: string | null
  /** 'removed' = taken back by a manager; the row is kept so the nightly
   *  grant does not hand the same credit out again. */
  status: 'available' | 'used' | 'expired' | 'removed'
  used_in_leave_request_id: string | null
  /** Schedule day that used this credit (Public Holiday Replacement). */
  used_in_scheduled_shift_id?: string | null
  used_on?: string | null
  /** Holiday this credit was granted for; null on manual grants. */
  public_holiday_id?: string | null
  /** Who granted it: a manager by hand, or the daily job (worked the holiday,
   *  or the holiday fell on the Rest Day). Optional for older fixtures. */
  grant_source?: 'manual' | 'worked' | 'rest_day'
  removed_by?: string | null
  removed_at?: string | null
  removed_reason?: string | null
  created_at: string
}

/** What a schedule's Public Holiday Replacement day shows: which holiday its
 *  credit was for. Days saved before credits were linked have none. */
export function phDayLabel(credit: Pick<PhReplacement, 'reason' | 'granted_at'> | null | undefined): string {
  if (!credit) return 'PH Replacement · no credit linked'
  const reason = credit.reason?.trim()
  if (reason) return `PH · ${reason}`
  const granted = new Date(credit.granted_at).toLocaleDateString('en-MY', { day: 'numeric', month: 'short' })
  return `PH · credit granted ${granted}`
}

/** True when the daily job granted this credit, not a manager. */
export function isAutoPhCredit(c: Pick<PhReplacement, 'grant_source'>): boolean {
  return c.grant_source === 'worked' || c.grant_source === 'rest_day'
}

/** A public holiday and the outlets it applies to. */
export interface PublicHoliday {
  id: string
  date: string            // YYYY-MM-DD
  name: string
  branch_ids: string[]
}

/** The holiday on `date`, whatever outlets it applies to. */
export function holidayOn(holidays: PublicHoliday[], date: string): PublicHoliday | null {
  return holidays.find(h => h.date === date) ?? null
}

/** The holiday on `date` for a staff member of outlet `branchId`. */
export function holidayFor(
  holidays: PublicHoliday[],
  date: string,
  branchId: string | null | undefined,
): PublicHoliday | null {
  if (!branchId) return null
  return holidays.find(h => h.date === date && h.branch_ids.includes(branchId)) ?? null
}

export type ClaimType = 'transport' | 'parking' | 'meal' | 'medical' | 'phone' | 'uniform' | 'other'

export const CLAIM_TYPE_LABELS: Record<ClaimType, string> = {
  transport: 'Transport',
  parking: 'Parking',
  meal: 'Meal',
  medical: 'Medical',
  phone: 'Phone',
  uniform: 'Uniform',
  other: 'Other',
}

export interface Claim {
  id: string
  staff_id: string
  claim_type: ClaimType
  amount: number
  description: string
  receipt_url: string | null
  claim_date: string
  status: 'pending' | 'approved' | 'rejected'
  reviewed_by: string | null
  reviewed_at: string | null
  rejection_reason: string | null
  paid_at: string | null
  created_at: string
  staff?: Staff
}

// ─── Shift Scheduling ─────────────────────────────────────────────────────────

export interface ShiftType {
  id: string
  department: string
  name: string
  start_time: string
  end_time: string
  break_start: string | null   // legacy — no longer used, kept for back-compat
  break_end: string | null     // legacy — no longer used, kept for back-compat
  break_minutes: number        // legacy single-break duration — superseded by break1/break2
  break1_duration_minutes: number // allowed duration of break 1 (0 = no break 1)
  break2_duration_minutes: number // allowed duration of break 2 (0 = no break 2)
  color: string
  is_active: boolean
  created_at: string
}

export interface AttendanceBreak {
  id: string
  attendance_id: string
  break_number: 1 | 2
  clock_out_time: string | null
  clock_in_time: string | null
  duration_minutes: number | null
  overtime_minutes: number
  is_overtime: boolean
  created_at: string
}

/** Fallback break duration (minutes) when a staff has no scheduled shift for the day. */
export const DEFAULT_BREAK_MINUTES = 60

export interface ScheduledShift {
  id: string
  staff_id: string
  shift_type_id: string | null
  leave_type: ScheduleLeaveType | null
  /** PH credit used by a public_holiday day; null on other days and on PH
   *  days saved before credits were linked. Optional for older fixtures. */
  ph_replacement_id?: string | null
  branch_id: string | null
  date: string
  status: 'scheduled' | 'confirmed' | 'swapped' | 'cancelled'
  notes: string | null
  created_by: string | null
  created_at: string
}

/** Leave types a manager may assign straight from the schedule (paternity
 *  goes through the request flow). An Annual Leave day takes one day off the
 *  annual leave balance, a Public Holiday Replacement uses a PH credit; the
 *  database does both when the day is saved. */
export const SCHEDULE_LEAVE_OPTIONS: { type: LeaveType; label: string }[] = [
  { type: 'annual',         label: 'Annual Leave' },
  { type: 'medical',        label: 'Medical Leave (MC)' },
  { type: 'emergency',      label: 'Emergency Leave' },
  { type: 'unpaid',         label: 'Unpaid Leave' },
  { type: 'maternity',      label: 'Maternity Leave' },
  { type: 'public_holiday', label: 'Public Holiday Replacement' },
]

/** What a non-shift schedule row can hold: a manager-assigned leave, the
 *  staff member's weekly rest day, or the public holiday itself as a day off
 *  ('ph_off'). A rest day is not leave — it writes no attendance row and
 *  touches no leave balance. 'ph_off' uses no PH credit; 'public_holiday' is
 *  the replacement day and does. */
export type ScheduleLeaveType = LeaveType | 'rest_day' | 'ph_off'

export const REST_DAY_LABEL = 'Rest Day'
export const PH_OFF_LABEL = 'Public Holiday'

export const SCHEDULE_LEAVE_LABELS: Partial<Record<ScheduleLeaveType, string>> = {
  ...Object.fromEntries(SCHEDULE_LEAVE_OPTIONS.map(o => [o.type, o.label])),
  rest_day: REST_DAY_LABEL,
  ph_off: PH_OFF_LABEL,
}

/** Attendance status the schedule writes for a leave day. */
export function leaveAttendanceStatus(leaveType: ScheduleLeaveType): 'public_holiday' | 'on_leave' {
  return leaveType === 'ph_off' ? 'public_holiday' : 'on_leave'
}

/** Monday of the Mon–Sun week containing `date` (YYYY-MM-DD), as YYYY-MM-DD.
 *  Matches Postgres `date_trunc('week', …)`, which the rest-day limit
 *  trigger uses. */
export function weekStartOf(date: string): string {
  const d = new Date(`${date}T00:00:00Z`)
  const dow = d.getUTCDay()
  d.setUTCDate(d.getUTCDate() - (dow === 0 ? 6 : dow - 1))
  return d.toISOString().slice(0, 10)
}

/** Rest days already scheduled in `date`'s Mon–Sun week, other than on
 *  `date` itself, sorted. */
export function otherRestDaysInWeek(
  shifts: Pick<ScheduledShift, 'date' | 'leave_type'>[],
  date: string,
): string[] {
  const week = weekStartOf(date)
  return shifts
    .filter(s => s.leave_type === 'rest_day' && s.date !== date && weekStartOf(s.date) === week)
    .map(s => s.date)
    .sort()
}

/** False for people kept off the roster (owner, office, bot accounts). */
export function needsSchedule(staff: Pick<Staff, 'needs_schedule'>): boolean {
  return staff.needs_schedule !== false
}

/** A request to move one week's Rest Day to the next week. A manager approves
 *  it; while approved and the week really has no Rest Day, the next week may
 *  have two. */
export interface RestDayMove {
  id: string
  staff_id: string
  from_week: string          // Monday, YYYY-MM-DD
  reason: string
  status: 'pending' | 'approved' | 'rejected' | 'cancelled'
  requested_by: string | null
  requested_at: string
  decided_by: string | null
  decided_at: string | null
  decision_note: string | null
}

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

export interface RestDayStatus {
  /** Rest Days scheduled this week. */
  used: number
  /** Rest Days allowed this week: 1, or 2 when last week's was moved here. */
  allowed: number
  /** This week's move request, if pending or approved. */
  moveOut: RestDayMove | null
  /** Last week's Rest Day was moved here (approved, and last week has none). */
  movedIn: boolean
  /** No Rest Day this week and none moved away by an approved request. */
  missing: boolean
  /** A moved-in Rest Day is still to be scheduled this week. */
  owed: boolean
}

/** Rest-day state of one staff member for the Mon–Sun week starting
 *  `weekStart`. `shifts` must cover last week and this week. Mirrors the
 *  database's rest_day_allowance(). */
export function restDayStatus(
  staffId: string,
  weekStart: string,
  shifts: Pick<ScheduledShift, 'staff_id' | 'date' | 'leave_type'>[],
  moves: Pick<RestDayMove, 'staff_id' | 'from_week' | 'status'>[],
): RestDayStatus {
  const prevWeek = addDays(weekStart, -7)
  const restIn = (week: string) => shifts.filter(s =>
    s.staff_id === staffId && s.leave_type === 'rest_day' && weekStartOf(s.date) === week).length
  const live = (week: string) => moves.find(m =>
    m.staff_id === staffId && m.from_week === week && (m.status === 'pending' || m.status === 'approved')) ?? null
  const used = restIn(weekStart)
  const prevMove = live(prevWeek)
  const movedIn = prevMove?.status === 'approved' && restIn(prevWeek) === 0
  const allowed = movedIn ? 2 : 1
  const moveOut = live(weekStart) as RestDayMove | null
  return {
    used,
    allowed,
    moveOut,
    movedIn,
    missing: used === 0 && moveOut?.status !== 'approved',
    owed: movedIn && used < 2,
  }
}

/** Days with nothing scheduled for a rostered staff member. Every day must
 *  hold a shift, a Rest Day or a leave — an empty day is a gap, not "Off". */
export function scheduleGaps(
  staff: Pick<Staff, 'id' | 'needs_schedule' | 'last_working_date'>[],
  shiftMap: Record<string, Record<string, unknown>>,
  dates: string[],
): { staffId: string; date: string }[] {
  const gaps: { staffId: string; date: string }[] = []
  for (const s of staff) {
    if (!needsSchedule(s)) continue
    for (const d of dates) {
      // Days after the last working day cannot be scheduled, so are no gap.
      if (s.last_working_date && d > s.last_working_date) continue
      if (!shiftMap[s.id]?.[d]) gaps.push({ staffId: s.id, date: d })
    }
  }
  return gaps
}

/** A schedule-assigned leave writes an attendance row (status on_leave, or
 *  public_holiday for a holiday day off). When the leave marker is replaced,
 *  that row may be deleted — but only while it is still pristine (no clock
 *  data). */
export function shouldClearLeaveAttendance(
  att: Pick<Attendance, 'status' | 'clock_in'> | null | undefined,
): boolean {
  return !!att && (att.status === 'on_leave' || att.status === 'public_holiday') && att.clock_in == null
}

export const DEPT_SHIFT_COLORS: Record<string, string> = {
  barista:        '#C4813A',
  bakery:         '#8B6344',
  kitchen:        '#C0624B',
  office:         '#4A8FBF',
  'service crew': '#6B8F5E',
  other:          '#8B7355',
}

export interface BreakOvertimeResult {
  durationMinutes: number
  overtimeMinutes: number
  isOvertime: boolean
}

/** Compute a break's actual length and overtime against the allowed minutes. */
export function computeBreakOvertime(
  clockOutIso: string,
  clockInIso: string,
  allowedMinutes: number,
): BreakOvertimeResult {
  const durationMinutes = Math.round(
    (new Date(clockInIso).getTime() - new Date(clockOutIso).getTime()) / 60000,
  )
  const overtimeMinutes = Math.max(0, durationMinutes - allowedMinutes)
  return { durationMinutes, overtimeMinutes, isOvertime: overtimeMinutes > 0 }
}

// ─── Skill Matrix / Career system ─────────────────────────────────────────────

export interface CareerPath {
  id: string
  department_id: string | null
  from_job_title_id: string
  to_job_title_id: string
  status: LookupStatus
  created_at: string
  from?: Role
  to?: Role
  skills?: Skill[]
}

export interface Skill {
  id: string
  career_path_id: string
  name: string
  name_zh: string | null
  description: string | null
  xp_reward: number
  sort_order: number
  status: LookupStatus
  created_at: string
}

export type SkillAssessmentStatus = 'not_started' | 'learning' | 'pending_review' | 'passed' | 'failed'

export interface SkillAssessment {
  id: string
  staff_id: string
  skill_id: string
  status: SkillAssessmentStatus
  assessed_by: string | null
  assessed_at: string | null
  remarks: string | null
  created_at: string
  updated_at: string
  skill?: Skill
  staff?: Staff
  assessor?: Staff
}

export interface PromotionRequest {
  id: string
  staff_id: string
  career_path_id: string
  status: 'pending' | 'approved' | 'deferred'
  decided_by: string | null
  decided_at: string | null
  defer_reason: string | null
  created_at: string
  staff?: Staff
  career_path?: CareerPath
}

export const SKILL_STATUS_LABELS: Record<SkillAssessmentStatus, string> = {
  not_started:    'Not Started',
  learning:       'Learning',
  pending_review: 'Pending Review',
  passed:         'Passed',
  failed:         'Failed',
}

export const SKILL_STATUS_COLORS: Record<SkillAssessmentStatus, string> = {
  not_started:    '#8B7355',
  learning:       '#2E6E9E',
  pending_review: '#C4813A',
  passed:         '#3D7A50',
  failed:         '#9E4A30',
}

export const SKILL_STATUS_ICONS: Record<SkillAssessmentStatus, string> = {
  not_started:    '⬜',
  learning:       '📖',
  pending_review: '🔶',
  passed:         '✅',
  failed:         '❌',
}
export * from './menuCosting'
