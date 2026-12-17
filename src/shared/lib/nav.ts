import type { Capability } from '../types'

/**
 * 侧栏的导航树。刻意不含 React 与图标,
 * 好让过滤与高亮规则能脱离渲染单测。图标映射在 Sidebar.tsx。
 */

type Cap = Capability | Capability[]

export interface NavLeaf {
  id: string
  label: string
  to: string
  /** 前缀匹配,命中即视为激活。省略时等价于 [to]。 */
  activePaths?: string[]
  /** 需要的 capability(数组 ⇒ 全部都要有);省略 ⇒ 所有人可见。 */
  cap?: Cap
  /** Shown only once the POS app has an address in this build (VITE_POS_APP_URL): before an outlet uses the
   *  POS, staff have nothing to do on that page, so the entry stays out of everyone's menu. */
  needsPos?: boolean
}

/** 一个模块:左上角切换器里的一格,选中后侧栏只列它的 children。 */
export interface NavGroup {
  id: string
  label: string
  /** 切换器里模块名下面那行说明。 */
  desc?: string
  children: NavLeaf[]
  cap?: Cap
}

export type NavEntry = NavLeaf | NavGroup

export function isGroup(entry: NavEntry): entry is NavGroup {
  return 'children' in entry
}

/**
 * 顺序即显示顺序。大类 = 模块(进切换器),顶层叶子 = 固定项(钉在侧栏底部,
 * 不属于任何模块)。
 *
 * Reviews / Tasks / Projects 以前靠 Team 组的 view_team 一并挡住;
 * 拆成 People 与 Work 之后组上没有 cap 了(Org Chart 人人可看),所以
 * view_team 要写在每个叶子上,可见范围才和拆分前一致。
 */
export const NAV: NavEntry[] = [
  {
    id: 'people',
    label: 'People',
    desc: 'Staff records, reviews and growth',
    children: [
      { id: 'directory',    label: 'Directory', to: '/team',          activePaths: ['/team', '/staff/'], cap: 'view_team' },
      { id: 'org-chart',    label: 'Org Chart', to: '/org-chart' },
      { id: 'confirmation', label: 'Confirmation', to: '/team/confirmation', cap: ['view_team', 'conduct_reviews'] },
      { id: 'team-reviews', label: 'Reviews',   to: '/team/reviews',  activePaths: ['/team/reviews', '/probation/'], cap: ['view_team', 'conduct_reviews'] },
    ],
  },
  {
    id: 'time-pay',
    label: 'Time & Pay',
    desc: 'Schedule, attendance, leave and pay',
    children: [
      { id: 'schedule',   label: 'Schedule',   to: '/schedule' },
      { id: 'attendance', label: 'Attendance', to: '/hr/attendance' },
      { id: 'leave',      label: 'Leave',      to: '/hr/leave' },
      { id: 'claims',     label: 'Claims',     to: '/hr/claims' },
      { id: 'salary',     label: 'Salary',     to: '/hr/salary' },
    ],
  },
  {
    id: 'work',
    label: 'Work',
    desc: 'Calendar, tasks, projects and product launches',
    children: [
      // No cap: every staff member reads the Calendar. Writing is manage_calendar + RLS.
      { id: 'calendar',     label: 'Calendar', to: '/calendar' },
      { id: 'team-tasks',   label: 'Tasks',    to: '/team/tasks',    cap: 'view_team' },
      { id: 'team-projects',label: 'Projects', to: '/team/projects', cap: 'view_team' },
      // Frontline staff with a launch task reach /launches/my-tasks from the bell and their Profile:
      // a tenth page in their menu would put the module switcher in front of everything else.
      { id: 'launches',     label: 'Product Launch', to: '/launches', activePaths: ['/launches'], cap: 'view_team' },
    ],
  },
  {
    id: 'inventory',
    label: 'Inventory',
    desc: 'Purchasing, stock and recipes',
    children: [
      { id: 'proc-orders',    label: 'Purchase Orders', to: '/procurement/orders', cap: 'use_procurement' },
      { id: 'proc-receiving', label: 'Receiving', to: '/procurement/receiving', cap: 'use_procurement' },
      { id: 'proc-transfers', label: 'Transfers', to: '/procurement/transfers', cap: 'use_procurement' },
      { id: 'proc-wastage',   label: 'Wastage',   to: '/procurement/wastage',   cap: 'use_procurement' },
      { id: 'proc-stockcount', label: 'Stock Count', to: '/procurement/stock-counts', cap: 'use_procurement' },
      { id: 'proc-inventory', label: 'Stock on Hand', to: '/procurement/inventory', cap: 'use_procurement' },
      { id: 'proc-recipes',   label: 'Recipes',   to: '/procurement/recipes',   cap: 'use_procurement' },
      { id: 'proc-menu-costing', label: 'Menu Costing', to: '/procurement/menu-costing', cap: 'manage_procurement' },
      { id: 'proc-items',     label: 'Items',     to: '/procurement/items',     cap: 'manage_procurement' },
      { id: 'proc-suppliers', label: 'Suppliers', to: '/procurement/suppliers', cap: 'manage_procurement' },
    ],
  },
  {
    id: 'pos',
    label: 'POS',
    desc: 'Register, menu, sales reports and devices',
    children: [
      { id: 'pos-register', label: 'Register',          to: '/pos', activePaths: ['/pos'], needsPos: true },
      { id: 'pos-reports',  label: 'Reports',           to: '/pos/reports', cap: 'access_settings' },
      { id: 'pos-members',  label: 'Members',           to: '/pos/members', cap: 'access_settings' },
      { id: 'menu',         label: 'Menu',              to: '/menu', activePaths: ['/menu'], cap: 'manage_menu' },
      { id: 'pos-settings', label: 'POS Settings',      to: '/pos/settings', cap: 'access_settings' },
      { id: 'pos-devices',  label: 'Devices',           to: '/pos/devices', cap: 'access_settings' },
      { id: 'pos-einvoice', label: 'E-invoice',         to: '/pos/einvoice', cap: 'access_settings' },
    ],
  },
  {
    id: 'accounts',
    label: 'Accounts',
    desc: 'Accounting documents on AutoCount',
    children: [
      { id: 'acc-overview',  label: 'Overview',  to: '/accounts',           cap: 'accounts_entry' },
      { id: 'acc-customers', label: 'Customers', to: '/accounts/customers', cap: 'accounts_entry' },
      { id: 'acc-invoices',  label: 'Invoices',  to: '/accounts/invoices',  cap: 'accounts_entry' },
      { id: 'acc-quotations', label: 'Quotations', to: '/accounts/quotations', cap: 'accounts_entry' },
      { id: 'acc-credit-notes', label: 'Credit Notes', to: '/accounts/credit-notes', cap: 'accounts_entry' },
      { id: 'acc-suppliers', label: 'Suppliers', to: '/accounts/suppliers', cap: 'accounts_entry' },
      { id: 'acc-purchase-orders', label: 'Purchase Orders', to: '/accounts/purchase-orders', cap: 'accounts_entry' },
      { id: 'acc-bills',     label: 'Purchase Invoices', to: '/accounts/bills', cap: 'accounts_entry' },
      { id: 'acc-purchase-returns', label: 'Purchase Returns', to: '/accounts/purchase-returns', cap: 'accounts_entry' },
      { id: 'acc-receipts',  label: 'Receipts',  to: '/accounts/receipts',  cap: 'accounts_entry' },
      { id: 'acc-payments',  label: 'Payments',  to: '/accounts/payments',  cap: 'accounts_entry' },
      { id: 'acc-journal',   label: 'Journal',   to: '/accounts/journal',   cap: 'accounts_entry' },
      { id: 'acc-knockoffs', label: 'Open Items', to: '/accounts/knockoffs', cap: 'accounts_entry' },
      { id: 'acc-aging',     label: 'Aging',     to: '/accounts/aging',     cap: 'accounts_entry' },
      { id: 'acc-changes',   label: 'Changes',   to: '/accounts/changes',   cap: 'accounts_entry' },
      { id: 'acc-voids',     label: 'Voids',     to: '/accounts/voids',     cap: 'accounts_entry' },
      { id: 'acc-approvals', label: 'Approvals', to: '/accounts/approvals', cap: 'accounts_approve' },
      { id: 'acc-settings',  label: 'Accounts Settings', to: '/accounts/settings', cap: 'accounts_approve' },
    ],
  },
  {
    id: 'handbook',
    label: 'Handbook',
    desc: 'SOPs and company policies',
    children: [
      // No cap: every staff member reads the Handbook. What each may read or write is RLS's call.
      { id: 'handbook-articles', label: 'Handbook', to: '/handbook', activePaths: ['/handbook'] },
    ],
  },
  { id: 'profile', label: 'Profile', to: '/profile' },
  { id: 'settings', label: 'Settings', to: '/settings', cap: 'access_settings' },
  { id: 'feedback', label: 'Feedback', to: '/feedback' },
]

function allowed(cap: Cap | undefined, can: (cap: Capability) => boolean): boolean {
  if (!cap) return true
  return Array.isArray(cap) ? cap.every(can) : can(cap)
}

/** 按 capability 过滤。子项全被滤掉的大类整体消失。 */
export function visibleNav(can: (cap: Capability) => boolean, posLive = true): NavEntry[] {
  const out: NavEntry[] = []
  for (const entry of NAV) {
    if (!allowed(entry.cap, can)) continue
    if (!isGroup(entry)) { out.push(entry); continue }
    const children = entry.children.filter(c => allowed(c.cap, can) && (posLive || !c.needsPos))
    if (children.length > 0) out.push({ ...entry, children })
  }
  return out
}

/** 模块页面总数不超过这个数,就不值得多一层切换器。店员:Org Chart + Time & Pay 五项 +
 *  Calendar + Register + Handbook = 9。 */
export const FLAT_NAV_MAX = 9

export interface NavShell {
  /** 切换器里的模块,已按 capability 过滤。 */
  modules: NavGroup[]
  /** 钉在侧栏底部的固定项。 */
  pinned: NavLeaf[]
  /**
   * true ⇒ 不出切换器,所有模块的页面平铺成一张清单。一般店员只有
   * Org Chart + Time & Pay 五项 + Calendar、Register、Handbook 共九页,多一层只会让他们多点一下。看页面数而不是
   * 看角色:Owner 在 Settings 里给某个角色加了权限,侧栏会自己跟着变。
   */
  flat: boolean
}

export function navShell(nav: NavEntry[]): NavShell {
  const modules = nav.filter(isGroup)
  const pinned = nav.filter((e): e is NavLeaf => !isGroup(e))
  const pages = modules.reduce((n, m) => n + m.children.length, 0)
  return { modules, pinned, flat: modules.length <= 1 || pages <= FLAT_NAV_MAX }
}

/**
 * 当前路径命中的叶子项与其所属大类。前缀最长者优先,
 * 否则 /team 会把 /team/reviews 也一并点亮。
 */
export function activeEntry(
  nav: NavEntry[],
  pathname: string,
): { leafId: string; groupId: string | null } | null {
  const pairs: Array<{ leaf: NavLeaf; groupId: string | null }> = []
  for (const entry of nav) {
    if (isGroup(entry)) entry.children.forEach(c => pairs.push({ leaf: c, groupId: entry.id }))
    else pairs.push({ leaf: entry, groupId: null })
  }

  let best: { leafId: string; groupId: string | null; len: number } | null = null
  for (const { leaf, groupId } of pairs) {
    for (const p of leaf.activePaths ?? [leaf.to]) {
      if (pathname !== p && !pathname.startsWith(p)) continue
      if (!best || p.length > best.len) best = { leafId: leaf.id, groupId, len: p.length }
    }
  }

  return best ? { leafId: best.leafId, groupId: best.groupId } : null
}
