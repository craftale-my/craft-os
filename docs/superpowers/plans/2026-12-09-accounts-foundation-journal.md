# Accounts Foundation + Journal Entry Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The accountant enters a journal entry in Craft OS, someone else approves it, and it lands in AutoCount Cloud Accounting exactly once, with no one logging in to AutoCount.

**Architecture:** Drafts, approvals and an audit trail live in Supabase (`ac_drafts`, `ac_events`). Master data is copied from AutoCount into one table (`ac_master`). A single Edge Function, `autocount`, is the only code that talks to AutoCount: it syncs master data, serves live document lists, and pushes approved drafts one at a time, looking a document up by its reference before any retry.

**Tech Stack:** React 19 + TypeScript + Tailwind (Vite), Supabase Postgres with RLS and SQL functions, Supabase Edge Functions (Deno), pg_cron + pg_net, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-04-accounts-frontend-design.md`

## Scope of this plan

The spec covers four document families. This plan is **Plan 1 of 3** and delivers working software on its own:

| Plan | Delivers |
| --- | --- |
| **1 (this one)** | Capabilities, database, the `autocount` function (sync, live reads, push, cron), and the Overview, Journal, Approvals and Accounts Settings pages. Journal entries go end to end |
| 2 | Cash Book (OR / PV), Open Items and Knock Off, including "this receipt settles these invoices" as a linked knock-off draft |
| 3 | Purchase Invoice with attachments (`ac_attachments`), Sales (Quotation, Invoice, Credit Note) |

Deferred from the spec, on purpose: the in-app notification to approvers when the API key is refused goes to Plan 2 (this plan shows a banner on Overview and the failed card on Approvals); `ac_attachments` goes to Plan 3 with Purchase Invoice.

Plans 2 and 3 add forms and payload builders on top of what this plan builds. They are written after this plan is live on dev, because Task 9 here confirms how AutoCount behaves on a real test account book.

## What the Swagger spec settled (2026-12-09)

Checked against `https://accounting-api.autocountcloud.com/swagger/v1/swagger.json` and the documentation pages. These refine the design spec:

1. **Reference field.** Journal and Cash Book masters have `docNo2` (max 25 chars); sales and purchase masters have `ref` (max 40). A UUID does not fit `docNo2`, so every draft gets a 23-character `push_ref`: `CO-` + the first 20 hex digits of its id. Knock Off masters have no reference field at all (Plan 2 matches them by account and lines).
2. **Finding a document again.** Listings cannot filter by `docNo2` or `ref`. The lookup lists documents created since the draft was approved (`filter.createdDate.from`) and matches `push_ref` in the rows.
3. **No listing endpoints** exist for tax codes, journal types, credit terms or currencies. Those three lists are kept by hand in Accounts Settings (same table, `source = 'manual'`). Currency is fixed to `MYR`.
4. **One master table, not eight.** `ac_master(kind, code, …)` replaces the spec's eight `ac_*` copies. Same data, one sync routine.
5. **Listing rows may come back in PascalCase** (`AccNo`, `CompanyName`) while single-record reads are camelCase. Field reads are case-insensitive.
6. **Pages start at 1**, 100 records per page.
7. **`saveApprove`** exists on every input model (AutoCount's own Approval Workflow). We send `null`. Task 9 checks that a pushed journal is posted, not held, on the test book.

## Global Constraints

- UI strings are English. Code comments are English.
- **Prod Supabase (`yfsoesxzurzjdwstszru`) and the real account book (34225) are never touched** by any task: no SQL, no secrets, no deploy, no API call. Dev is `egznnbjmicebbhwasloy` (craft-os-dev) and uses only the `Craftale TEST` account book.
- The AutoCount Key ID and API Key exist only as Edge Function secrets. They never appear in the repo, the browser, a log line or a test.
- The function never sends `PUT`, `DELETE`, or any `/void` or `/updatestatus` call. `client.ts` refuses them before a request is made.
- At most one write request per second to AutoCount; rate limit is 100 requests per minute per account book.
- AutoCount base URL: `https://accounting-api.autocountcloud.com`. Currency: `MYR`, rate `1`.
- Capability names: `accounts_entry`, `accounts_approve` (verbatim, in TypeScript and SQL).
- Draft statuses (verbatim): `draft`, `submitted`, `approved`, `pushing`, `posted`, `failed`, `unknown`, `rejected`.
- The person who entered a draft cannot approve it. The database enforces it; the UI only hides the button.
- Commands: tests `npx vitest run <paths>`; type check `npx tsc -b --noEmit`; Edge Function bundle check `npx esbuild supabase/functions/autocount/index.ts --bundle --format=esm --platform=neutral --external:'jsr:*' --log-level=warning --outfile=/dev/null`; full suite `npx vitest run`.
- Commit after every task. Commit messages end with the session's `Co-Authored-By` line.
- Work in a worktree cut from the latest `origin/main`, branch `feature/accounts`.

## File structure

| File | Responsibility |
| --- | --- |
| `src/shared/types/index.ts` (modify) | The two capabilities and their role defaults |
| `src/shared/types/accounts-caps.test.ts` (create) | Role defaults for the two capabilities |
| `src/shared/lib/nav.ts`, `nav.test.ts` (modify) | The Accounts module in the navigation |
| `src/shared/components/Sidebar.tsx` (modify) | Icons for the new entries |
| `supabase/migration-2026-12-09-accounts.sql` (create) | Tables, RLS, status functions |
| `supabase/migration-2026-12-09-accounts-verify.sql` (create) | Self-check, runs in a transaction and rolls back |
| `supabase/migration-2026-12-09-accounts-cron.sql` (create) | pg_cron jobs: push queue every 5 min, master sync nightly |
| `supabase/functions/autocount/client.ts` (+ test) | HTTP to AutoCount: headers, allow-list, reply classification |
| `supabase/functions/autocount/documents.ts` (+ test) | Per-document-type facts: path, reference field, checks, find-by-reference |
| `supabase/functions/autocount/push.ts` (+ test) | Push one draft; push the queue |
| `supabase/functions/autocount/sync.ts` (+ test) | Copy master data into `ac_master` |
| `supabase/functions/autocount/index.ts` | Entry: auth, actions, wiring |
| `src/features/accounts/types.ts` | Shared front-end types |
| `src/features/accounts/journal.ts` (+ test) | Journal form model, totals, checks, payload |
| `src/features/accounts/accountsApi.ts` | Supabase and function calls |
| `src/features/accounts/draftStatus.ts` (+ test) | Status label, badge tone, who may do what |
| `src/features/accounts/DraftStatusBadge.tsx` | One badge |
| `src/features/accounts/JournalForm.tsx` (+ test) | Create or edit a journal draft |
| `src/features/accounts/JournalList.tsx` | Drafts + live AutoCount journals |
| `src/features/accounts/Approvals.tsx` (+ test) | Approve, reject, retry |
| `src/features/accounts/AccountsOverview.tsx` | Four counters |
| `src/features/accounts/AccountsSettings.tsx` | Connection test, sync, manual lists |
| `src/App.tsx` (modify) | Routes |

---

### Task 1: Capabilities and navigation

**Files:**
- Modify: `src/shared/types/index.ts` (the `Capability` union, `CAPABILITIES`, `DEFAULT_SYSTEM_ROLE_CAPS`)
- Create: `src/shared/types/accounts-caps.test.ts`
- Modify: `src/shared/lib/nav.ts`, `src/shared/lib/nav.test.ts`
- Modify: `src/shared/components/Sidebar.tsx` (the `ICONS` map and its lucide import)

**Interfaces:**
- Produces: `Capability` values `'accounts_entry'` and `'accounts_approve'`; nav leaf ids `acc-overview`, `acc-journal`, `acc-approvals`, `acc-settings` under group id `accounts`; routes `/accounts`, `/accounts/journal`, `/accounts/approvals`, `/accounts/settings`.

- [ ] **Step 1: Write the failing tests**

Create `src/shared/types/accounts-caps.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { CAPABILITIES, DEFAULT_SYSTEM_ROLE_CAPS } from './index'

describe('accounts capabilities', () => {
  it('are listed for the System Roles screen', () => {
    const keys = CAPABILITIES.map(c => c.key)
    expect(keys).toContain('accounts_entry')
    expect(keys).toContain('accounts_approve')
  })

  it('default to owner (both) and admin (entry only)', () => {
    expect(DEFAULT_SYSTEM_ROLE_CAPS.owner.accounts_entry).toBe(true)
    expect(DEFAULT_SYSTEM_ROLE_CAPS.owner.accounts_approve).toBe(true)
    expect(DEFAULT_SYSTEM_ROLE_CAPS.admin.accounts_entry).toBe(true)
    expect(DEFAULT_SYSTEM_ROLE_CAPS.admin.accounts_approve).toBe(false)
    for (const role of ['hr', 'manager', 'supervisor', 'staff'] as const) {
      expect(DEFAULT_SYSTEM_ROLE_CAPS[role].accounts_entry).toBe(false)
      expect(DEFAULT_SYSTEM_ROLE_CAPS[role].accounts_approve).toBe(false)
    }
  })
})
```

Append to `src/shared/lib/nav.test.ts`, inside the existing `describe('visibleNav', …)` block:

```ts
  it('hides Accounts from anyone without an accounts capability', () => {
    expect(ids(visibleNav(canWith()))).not.toContain('accounts')
    expect(ids(visibleNav(canWith('access_settings', 'view_team')))).not.toContain('accounts')
  })

  it('shows entry pages to accounts_entry and approval pages to accounts_approve', () => {
    const pages = (can: (c: Capability) => boolean) => {
      const g = visibleNav(can).find(e => e.id === 'accounts')
      return g && isGroup(g) ? g.children.map(c => c.id) : []
    }
    expect(pages(canWith('accounts_entry'))).toEqual(['acc-overview', 'acc-journal'])
    expect(pages(canWith('accounts_approve'))).toEqual(['acc-approvals', 'acc-settings'])
    expect(pages(canWith('accounts_entry', 'accounts_approve'))).toEqual(['acc-overview', 'acc-journal', 'acc-approvals', 'acc-settings'])
  })

  it('highlights the deepest Accounts page', () => {
    const nav = visibleNav(canWith('accounts_entry', 'accounts_approve'))
    expect(activeEntry(nav, '/accounts')).toEqual({ leafId: 'acc-overview', groupId: 'accounts' })
    expect(activeEntry(nav, '/accounts/journal/new')).toEqual({ leafId: 'acc-journal', groupId: 'accounts' })
    expect(activeEntry(nav, '/accounts/approvals')).toEqual({ leafId: 'acc-approvals', groupId: 'accounts' })
  })
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run src/shared/types/accounts-caps.test.ts src/shared/lib/nav.test.ts`
Expected: FAIL. TypeScript rejects `'accounts_entry'` as a `Capability`, and the caps test finds no such keys.

- [ ] **Step 3: Add the capabilities**

In `src/shared/types/index.ts`:

Add to the end of the `Capability` union:

```ts
  | 'accounts_entry'      // enter and submit accounting drafts (SQL: has_accounts_cap)
  | 'accounts_approve'    // approve drafts for AutoCount, retry pushes, Accounts Settings (SQL: has_accounts_cap)
```

Add to the end of `CAPABILITIES`:

```ts
  { key: 'accounts_entry',      label: 'Enter accounting documents' },
  { key: 'accounts_approve',    label: 'Approve accounting documents' },
```

In `DEFAULT_SYSTEM_ROLE_CAPS`, add one line to each role's object, after its `manage_procurement` line:

```ts
  // owner
    accounts_entry: true, accounts_approve: true,
  // admin
    accounts_entry: true, accounts_approve: false,
  // hr, manager, supervisor, staff (each)
    accounts_entry: false, accounts_approve: false,
```

- [ ] **Step 4: Add the navigation module**

In `src/shared/lib/nav.ts`, insert this group into `NAV` directly after the `pos` group and before the `profile` leaf:

```ts
  {
    id: 'accounts',
    label: 'Accounts',
    desc: 'Accounting documents on AutoCount',
    children: [
      { id: 'acc-overview',  label: 'Overview',  to: '/accounts',           cap: 'accounts_entry' },
      { id: 'acc-journal',   label: 'Journal',   to: '/accounts/journal',   cap: 'accounts_entry' },
      { id: 'acc-approvals', label: 'Approvals', to: '/accounts/approvals', cap: 'accounts_approve' },
      { id: 'acc-settings',  label: 'Accounts Settings', to: '/accounts/settings', cap: 'accounts_approve' },
    ],
  },
```

In `src/shared/components/Sidebar.tsx`, add `Landmark, LayoutDashboard, BookOpen, Stamp, Plug` to the existing `lucide-react` import and these entries to `ICONS`:

```ts
  accounts: Landmark,
  'acc-overview': LayoutDashboard,
  'acc-journal': BookOpen,
  'acc-approvals': Stamp,
  'acc-settings': Plug,
```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `npx vitest run src/shared/types src/shared/lib/nav.test.ts src/shared/components && npx tsc -b --noEmit`
Expected: one older test now fails, the rest pass, no type errors. The failing one is in `src/shared/lib/nav.test.ts`, the `navShell` test for a user with every capability (`'全权限时五个模块进切换器,固定项单独列出'`): it lists the modules. Update it to six modules:

```ts
  it('全权限时六个模块进切换器,固定项单独列出', () => {
    const shell = navShell(visibleNav(() => true))
    expect(shell.flat).toBe(false)
    expect(shell.modules.map(m => m.id)).toEqual(['people', 'time-pay', 'work', 'inventory', 'pos', 'accounts'])
    expect(shell.pinned.map(p => p.id)).toEqual(['profile', 'settings', 'feedback'])
  })
```

Run the same command again. Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/shared/types/index.ts src/shared/types/accounts-caps.test.ts src/shared/lib/nav.ts src/shared/lib/nav.test.ts src/shared/components/Sidebar.tsx
git commit -m "feat(accounts): accounts_entry and accounts_approve capabilities, Accounts nav module"
```

---

### Task 2: Database — tables, RLS, status functions, verify

**Files:**
- Create: `supabase/migration-2026-12-09-accounts.sql`
- Create: `supabase/migration-2026-12-09-accounts-verify.sql`

**Interfaces:**
- Produces (callable by `authenticated`):
  - `has_accounts_cap(p_cap text) returns boolean`
  - `ac_save_draft(p_id uuid, p_doc_type text, p_payload jsonb, p_doc_date date, p_party_code text, p_total numeric, p_description text) returns uuid`
  - `ac_submit(p_id uuid) returns void`
  - `ac_approve(p_id uuid) returns void`
  - `ac_reject(p_id uuid, p_reason text) returns void`
  - `ac_retry(p_id uuid) returns void`
- Produces (service role only):
  - `ac_claim(p_id uuid default null) returns setof ac_drafts`
  - `ac_finish(p_id uuid, p_outcome text, p_doc_no text, p_location text, p_error text, p_retry_at timestamptz) returns void` with `p_outcome` in `posted`, `failed_validation`, `failed_auth`, `rate_limited`, `unknown`
- Produces tables: `ac_master(kind, code, name, is_active, source, raw, synced_at)`, `ac_drafts` (columns below), `ac_events(id, draft_id, actor, action, detail, created_at)`.

- [ ] **Step 1: Write the verify file first (it is the test)**

Create `supabase/migration-2026-12-09-accounts-verify.sql`:

```sql
-- ============================================================================
-- VERIFY accounts (2026-12-09). Runs in one transaction and rolls back: leaves no data.
-- Any failed check raises 'VERIFY FAIL: …'. Needs 1 active owner and 1 active staff (dev has both).
-- ============================================================================
begin;

create temp table _v on commit drop as
select
  (select id from staff where system_role = 'owner' and is_active and status = 'active' order by created_at limit 1) as owner_id,
  (select id from staff where system_role = 'staff' and is_active and status = 'active' order by created_at limit 1) as staff_id;
grant select on _v to authenticated;

do $$ begin
  if (select owner_id is null or staff_id is null from _v) then
    raise exception 'VERIFY SETUP: need 1 active owner and 1 active staff';
  end if;
end $$;

-- Inside this transaction only: the staff role may enter, and nothing overrides the owner's defaults.
insert into system_role_permissions (system_role, permissions) values ('staff', '{"accounts_entry": true}')
on conflict (system_role) do update set permissions = system_role_permissions.permissions || '{"accounts_entry": true, "accounts_approve": false}';
update system_role_permissions set permissions = permissions - 'accounts_entry' - 'accounts_approve' where system_role = 'owner';

create or replace function pg_temp.expect_error(p_sql text, p_message text, p_check text) returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if sqlerrm = p_message then return; end if;
    raise exception 'VERIFY FAIL: % got unexpected error: %', p_check, sqlerrm;
  end;
  raise exception 'VERIFY FAIL: % was accepted', p_check;
end $$;

create or replace function pg_temp.act_as(p_staff uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_staff, 'role', 'authenticated')::text, true);
$$;

-- ---- 1. staff enters and submits ------------------------------------------------
select pg_temp.act_as(staff_id) from _v;
set local role authenticated;
select ac_save_draft('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'journal', '{"master":{},"details":[]}', '2026-12-09', null, 100, 'verify one');
do $$ begin
  if (select push_ref from ac_drafts where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1') <> 'CO-aaaaaaaaaaaa4aaa8aaa' then
    raise exception 'VERIFY FAIL: 1 push_ref is %', (select push_ref from ac_drafts where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1');
  end if;
end $$;
select ac_submit('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1');

-- ---- 2. a submitted draft cannot be edited; staff cannot approve -----------------
select pg_temp.expect_error($q$select ac_save_draft('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'journal', '{}', '2026-12-09', null, 1, 'x')$q$,
  'This document can no longer be edited.', '2 edit after submit');
select pg_temp.expect_error($q$select ac_approve('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1')$q$,
  'You need Approve accounting documents to do this.', '2 staff approves');
select pg_temp.expect_error($q$select * from ac_claim()$q$,
  'permission denied for function ac_claim', '2 staff claims');

-- ---- 3. the owner cannot approve their own draft, but approves the staff's -------
reset role;
select pg_temp.act_as(owner_id) from _v;
set local role authenticated;
select ac_save_draft('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2', 'journal', '{"master":{},"details":[]}', '2026-12-09', null, 50, 'verify two');
select ac_submit('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2');
select pg_temp.expect_error($q$select ac_approve('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2')$q$,
  'You cannot approve a document you entered.', '3 self approval');
select pg_temp.expect_error($q$select ac_reject('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', '  ')$q$,
  'Give a reason for rejecting.', '3 reject without reason');
select ac_approve('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1');

-- ---- 4. service: claim, unknown, claim again with needs_lookup, posted -----------
reset role;
do $$ declare v ac_drafts; begin
  select * into v from ac_claim('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1');
  if v.id is null or v.status <> 'pushing' or v.needs_lookup then raise exception 'VERIFY FAIL: 4 first claim'; end if;
  if (select count(*) from ac_claim('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1')) <> 0 then raise exception 'VERIFY FAIL: 4 claimed twice'; end if;
  perform ac_finish(v.id, 'unknown', null, null, 'timeout', null);
  if (select count(*) from ac_claim(v.id)) <> 0 then raise exception 'VERIFY FAIL: 4 unknown claimed before its wait'; end if;
  update ac_drafts set next_attempt_at = now() - interval '1 second' where id = v.id;
  select * into v from ac_claim('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1');
  if v.id is null or not v.needs_lookup or v.push_attempts <> 2 then raise exception 'VERIFY FAIL: 4 second claim'; end if;
  perform ac_finish(v.id, 'posted', 'JV-000999', 'https://x/journalentry?docNo=JV-000999', null, null);
  select * into v from ac_drafts where id = v.id;
  if v.status <> 'posted' or v.autocount_doc_no <> 'JV-000999' or v.needs_lookup then raise exception 'VERIFY FAIL: 4 posted'; end if;
  if (select count(*) from ac_events where draft_id = v.id) < 5 then raise exception 'VERIFY FAIL: 4 events'; end if;
end $$;

-- ---- 5. reject sends it back to the creator, who edits it into a draft again ------
select pg_temp.act_as(staff_id) from _v;
set local role authenticated;
select ac_save_draft('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3', 'journal', '{"master":{},"details":[]}', '2026-12-09', null, 10, 'verify three');
select ac_submit('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3');
reset role;
select pg_temp.act_as(owner_id) from _v;
set local role authenticated;
select ac_reject('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3', 'Wrong account');
reset role;
select pg_temp.act_as(staff_id) from _v;
set local role authenticated;
select ac_save_draft('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3', 'journal', '{"master":{},"details":[]}', '2026-12-09', null, 11, 'verify three b');
do $$ begin
  if (select status || ':' || coalesce(reject_reason, '-') from ac_drafts where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3') <> 'draft:-' then
    raise exception 'VERIFY FAIL: 5 edit after reject';
  end if;
end $$;

-- ---- 6. auth failure can be retried by an approver; validation failure cannot -----
select ac_submit('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3');
reset role;
select pg_temp.act_as(owner_id) from _v;
set local role authenticated;
select ac_approve('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3');
reset role;
do $$ declare v ac_drafts; begin
  select * into v from ac_claim('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3');
  perform ac_finish(v.id, 'failed_auth', null, null, '401 Unauthorized.', null);
end $$;
select pg_temp.act_as(owner_id) from _v;
set local role authenticated;
select ac_retry('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3');
reset role;
do $$ declare v ac_drafts; begin
  select * into v from ac_claim('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3');
  if v.id is null then raise exception 'VERIFY FAIL: 6 retry did not requeue'; end if;
  perform ac_finish(v.id, 'failed_validation', null, null, 'Account not found', null);
end $$;
select pg_temp.act_as(owner_id) from _v;
set local role authenticated;
select pg_temp.expect_error($q$select ac_retry('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3')$q$,
  'Only a push that failed on the API key can be retried. Edit and resubmit this one.', '6 retry a validation failure');

-- ---- 7. master data: manual rows by approvers only, synced rows by no user --------
insert into ac_master (kind, code, name, source) values ('journal_type', 'VERIFY', 'Verify', 'manual');
select pg_temp.expect_error($q$insert into ac_master (kind, code, name, source) values ('account', '999-VERIFY', 'x', 'autocount')$q$,
  'new row violates row-level security policy for table "ac_master"', '7 user writes a synced row');
reset role;
select pg_temp.act_as(staff_id) from _v;
set local role authenticated;
select pg_temp.expect_error($q$insert into ac_master (kind, code, name, source) values ('journal_type', 'VERIFY2', 'x', 'manual')$q$,
  'new row violates row-level security policy for table "ac_master"', '7 entry user writes a manual row');
do $$ begin
  if (select count(*) from ac_master where kind = 'journal_type' and code = 'VERIFY') <> 1 then
    raise exception 'VERIFY FAIL: 7 entry user cannot read master data';
  end if;
end $$;

reset role;
rollback;
select 'VERIFY accounts OK' as result;
```

- [ ] **Step 2: Run the verify to see it fail**

Run it on craft-os-dev (SQL editor, project `egznnbjmicebbhwasloy`).
Expected: an error such as `function ac_save_draft(...) does not exist`. Nothing is left behind (the transaction aborts).

- [ ] **Step 3: Write the migration**

Create `supabase/migration-2026-12-09-accounts.sql`:

```sql
-- ============================================================================
-- Craft OS — Accounts on AutoCount Cloud (2026-12-09). Run on craft-os-dev. Idempotent: safe to re-run.
-- Plan: docs/superpowers/plans/2026-12-09-accounts-foundation-journal.md
-- Design: docs/superpowers/specs/2026-12-04-accounts-frontend-design.md
--
-- A1  has_accounts_cap: accounts_entry / accounts_approve, the Owner's System Roles setting wins over the default.
--     Mirrors DEFAULT_SYSTEM_ROLE_CAPS in src/shared/types/index.ts — change the two together.
-- A2  ac_master: master data copied from AutoCount (source 'autocount', written by the Edge Function only) and
--     three lists AutoCount's API does not expose (tax_code, journal_type, credit_term; source 'manual').
-- A3  ac_drafts + ac_events: a document's life in Craft OS before and after it reaches AutoCount.
-- A4  Status functions. Users: ac_save_draft, ac_submit, ac_approve, ac_reject, ac_retry.
--     Service role (the Edge Function): ac_claim, ac_finish.
-- ============================================================================

do $$ begin
  if to_regclass('public.system_role_permissions') is null or to_regclass('public.staff') is null then
    raise exception 'STOP: this database has no staff / system_role_permissions tables';
  end if;
end $$;

-- ── A1 ──────────────────────────────────────────────────────────────────────
create or replace function has_accounts_cap(p_cap text) returns boolean
language sql security definer stable set search_path = public, pg_temp as $$
  select coalesce((
    select coalesce(
      (select (srp.permissions ->> p_cap)::boolean
         from system_role_permissions srp
        where srp.system_role = s.system_role),
      case p_cap
        when 'accounts_entry'   then s.system_role in ('owner', 'admin')
        when 'accounts_approve' then s.system_role in ('owner')
        else false
      end)
    from staff s
    where s.id = auth.uid() and s.is_active and s.status = 'active'
  ), false)
$$;
revoke all on function has_accounts_cap(text) from public, anon;
grant execute on function has_accounts_cap(text) to authenticated, service_role;

-- ── A2 ──────────────────────────────────────────────────────────────────────
create table if not exists ac_master (
  kind      text not null check (kind in ('account', 'debtor', 'creditor', 'product', 'payment_method',
                                          'department', 'location', 'tax_code', 'journal_type', 'credit_term')),
  code      text not null check (length(trim(code)) > 0),
  name      text not null default '',
  is_active boolean not null default true,
  source    text not null check (source in ('autocount', 'manual')),
  raw       jsonb not null default '{}'::jsonb,
  synced_at timestamptz not null default now(),
  primary key (kind, code),
  constraint ac_master_source_by_kind check ((kind in ('tax_code', 'journal_type', 'credit_term')) = (source = 'manual'))
);
alter table ac_master enable row level security;
revoke all on table ac_master from anon;
grant select, insert, update, delete on table ac_master to authenticated;

drop policy if exists ac_master_select on ac_master;
create policy ac_master_select on ac_master for select to authenticated
  using (has_accounts_cap('accounts_entry') or has_accounts_cap('accounts_approve'));
drop policy if exists ac_master_manual_insert on ac_master;
create policy ac_master_manual_insert on ac_master for insert to authenticated
  with check (source = 'manual' and has_accounts_cap('accounts_approve'));
drop policy if exists ac_master_manual_update on ac_master;
create policy ac_master_manual_update on ac_master for update to authenticated
  using (source = 'manual' and has_accounts_cap('accounts_approve'))
  with check (source = 'manual' and has_accounts_cap('accounts_approve'));
drop policy if exists ac_master_manual_delete on ac_master;
create policy ac_master_manual_delete on ac_master for delete to authenticated
  using (source = 'manual' and has_accounts_cap('accounts_approve'));

-- ── A3 ──────────────────────────────────────────────────────────────────────
create table if not exists ac_drafts (
  id                 uuid primary key,
  push_ref           text not null unique,
  doc_type           text not null check (doc_type in ('receipt', 'payment', 'journal', 'purchase_invoice',
                                                       'quotation', 'invoice', 'credit_note', 'knock_off')),
  status             text not null default 'draft'
                     check (status in ('draft', 'submitted', 'approved', 'pushing', 'posted', 'failed', 'unknown', 'rejected')),
  payload            jsonb not null,
  doc_date           date not null,
  party_code         text,
  total              numeric(14, 2) not null default 0,
  description        text not null default '',
  created_by         uuid not null references staff (id),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  submitted_at       timestamptz,
  approved_by        uuid references staff (id),
  approved_at        timestamptz,
  reject_reason      text,
  fail_kind          text check (fail_kind in ('validation', 'auth')),
  autocount_doc_no   text,
  autocount_location text,
  push_attempts      integer not null default 0,
  push_started_at    timestamptz,
  last_attempt_at    timestamptz,
  next_attempt_at    timestamptz,
  needs_lookup       boolean not null default false,
  last_error         text
);
create index if not exists ac_drafts_status_idx on ac_drafts (status, approved_at);
create index if not exists ac_drafts_type_date_idx on ac_drafts (doc_type, doc_date desc);
alter table ac_drafts enable row level security;
revoke all on table ac_drafts from anon;
revoke all on table ac_drafts from authenticated;
grant select on table ac_drafts to authenticated;
drop policy if exists ac_drafts_select on ac_drafts;
create policy ac_drafts_select on ac_drafts for select to authenticated
  using (has_accounts_cap('accounts_entry') or has_accounts_cap('accounts_approve'));

create table if not exists ac_events (
  id         bigint generated always as identity primary key,
  draft_id   uuid not null references ac_drafts (id) on delete cascade,
  actor      uuid,
  action     text not null,
  detail     jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists ac_events_draft_idx on ac_events (draft_id, id);
alter table ac_events enable row level security;
revoke all on table ac_events from anon;
revoke all on table ac_events from authenticated;
grant select on table ac_events to authenticated;
drop policy if exists ac_events_select on ac_events;
create policy ac_events_select on ac_events for select to authenticated
  using (has_accounts_cap('accounts_entry') or has_accounts_cap('accounts_approve'));

-- ── A4 ──────────────────────────────────────────────────────────────────────
create or replace function ac_log(p_draft uuid, p_action text, p_detail jsonb default '{}'::jsonb) returns void
language sql security definer set search_path = public, pg_temp as $$
  insert into ac_events (draft_id, actor, action, detail) values (p_draft, auth.uid(), p_action, coalesce(p_detail, '{}'::jsonb));
$$;
revoke all on function ac_log(uuid, text, jsonb) from public, anon, authenticated;

create or replace function ac_save_draft(p_id uuid, p_doc_type text, p_payload jsonb, p_doc_date date,
                                         p_party_code text, p_total numeric, p_description text) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v ac_drafts;
begin
  if not has_accounts_cap('accounts_entry') then
    raise exception 'You need Enter accounting documents to do this.';
  end if;
  if p_id is null or p_doc_date is null or p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'A draft needs an id, a date and a document.';
  end if;
  select * into v from ac_drafts where id = p_id for update;
  if not found then
    insert into ac_drafts (id, push_ref, doc_type, payload, doc_date, party_code, total, description, created_by)
    values (p_id, 'CO-' || substr(replace(p_id::text, '-', ''), 1, 20), p_doc_type, p_payload, p_doc_date,
            nullif(trim(coalesce(p_party_code, '')), ''), coalesce(p_total, 0), left(coalesce(p_description, ''), 200), auth.uid());
    perform ac_log(p_id, 'created');
    return p_id;
  end if;
  if v.created_by <> auth.uid() then
    raise exception 'Only the person who entered this document can edit it.';
  end if;
  if v.status not in ('draft', 'rejected', 'failed') then
    raise exception 'This document can no longer be edited.';
  end if;
  if v.doc_type <> p_doc_type then
    raise exception 'A draft cannot change its document type.';
  end if;
  update ac_drafts set
    payload = p_payload, doc_date = p_doc_date, party_code = nullif(trim(coalesce(p_party_code, '')), ''),
    total = coalesce(p_total, 0), description = left(coalesce(p_description, ''), 200),
    status = 'draft', submitted_at = null, approved_by = null, approved_at = null, reject_reason = null,
    fail_kind = null, last_error = null, next_attempt_at = null, updated_at = now()
  where id = p_id;
  perform ac_log(p_id, 'edited', jsonb_build_object('from', v.status));
  return p_id;
end $$;

create or replace function ac_submit(p_id uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v ac_drafts;
begin
  if not has_accounts_cap('accounts_entry') then
    raise exception 'You need Enter accounting documents to do this.';
  end if;
  select * into v from ac_drafts where id = p_id for update;
  if not found then raise exception 'Document not found.'; end if;
  if v.created_by <> auth.uid() then raise exception 'Only the person who entered this document can submit it.'; end if;
  if v.status <> 'draft' then raise exception 'Only a draft can be submitted.'; end if;
  update ac_drafts set status = 'submitted', submitted_at = now(), updated_at = now() where id = p_id;
  perform ac_log(p_id, 'submitted');
end $$;

create or replace function ac_approve(p_id uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v ac_drafts;
begin
  if not has_accounts_cap('accounts_approve') then
    raise exception 'You need Approve accounting documents to do this.';
  end if;
  select * into v from ac_drafts where id = p_id for update;
  if not found then raise exception 'Document not found.'; end if;
  if v.status <> 'submitted' then raise exception 'Only a submitted document can be approved.'; end if;
  if v.created_by = auth.uid() then raise exception 'You cannot approve a document you entered.'; end if;
  update ac_drafts set status = 'approved', approved_by = auth.uid(), approved_at = now(),
                       next_attempt_at = now(), updated_at = now() where id = p_id;
  perform ac_log(p_id, 'approved');
end $$;

create or replace function ac_reject(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v ac_drafts;
begin
  if not has_accounts_cap('accounts_approve') then
    raise exception 'You need Approve accounting documents to do this.';
  end if;
  if length(trim(coalesce(p_reason, ''))) = 0 then raise exception 'Give a reason for rejecting.'; end if;
  select * into v from ac_drafts where id = p_id for update;
  if not found then raise exception 'Document not found.'; end if;
  if v.status <> 'submitted' then raise exception 'Only a submitted document can be rejected.'; end if;
  update ac_drafts set status = 'rejected', reject_reason = left(trim(p_reason), 500), updated_at = now() where id = p_id;
  perform ac_log(p_id, 'rejected', jsonb_build_object('reason', left(trim(p_reason), 500)));
end $$;

create or replace function ac_retry(p_id uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v ac_drafts;
begin
  if not has_accounts_cap('accounts_approve') then
    raise exception 'You need Approve accounting documents to do this.';
  end if;
  select * into v from ac_drafts where id = p_id for update;
  if not found then raise exception 'Document not found.'; end if;
  if v.status <> 'failed' or v.fail_kind is distinct from 'auth' then
    raise exception 'Only a push that failed on the API key can be retried. Edit and resubmit this one.';
  end if;
  update ac_drafts set status = 'approved', fail_kind = null, last_error = null, next_attempt_at = now(), updated_at = now()
  where id = p_id;
  perform ac_log(p_id, 'retry');
end $$;

-- Claim one draft for pushing. needs_lookup turns true whenever the previous attempt's answer is not known
-- (status unknown, or a push that started over 5 minutes ago and never finished).
create or replace function ac_claim(p_id uuid default null) returns setof ac_drafts
language sql security definer set search_path = public, pg_temp as $$
  update ac_drafts d set
    status = 'pushing', push_started_at = now(), last_attempt_at = now(), push_attempts = d.push_attempts + 1,
    needs_lookup = d.needs_lookup or d.status in ('unknown', 'pushing'), updated_at = now()
  where d.id = (
    select c.id from ac_drafts c
    where (p_id is null or c.id = p_id)
      and ((c.status in ('approved', 'unknown') and coalesce(c.next_attempt_at, now()) <= now())
           or (c.status = 'pushing' and c.push_started_at < now() - interval '5 minutes'))
    order by c.approved_at
    for update skip locked
    limit 1)
  returning d.*;
$$;

create or replace function ac_finish(p_id uuid, p_outcome text, p_doc_no text, p_location text,
                                     p_error text, p_retry_at timestamptz) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v ac_drafts;
begin
  select * into v from ac_drafts where id = p_id for update;
  if not found or v.status <> 'pushing' then
    raise exception 'ac_finish: document % is not being pushed', p_id;
  end if;
  if p_outcome = 'posted' then
    update ac_drafts set status = 'posted', autocount_doc_no = p_doc_no, autocount_location = p_location,
                         needs_lookup = false, fail_kind = null, last_error = null, next_attempt_at = null, updated_at = now()
    where id = p_id;
  elsif p_outcome = 'failed_validation' then
    update ac_drafts set status = 'failed', fail_kind = 'validation', last_error = left(p_error, 1000),
                         needs_lookup = false, next_attempt_at = null, updated_at = now() where id = p_id;
  elsif p_outcome = 'failed_auth' then
    update ac_drafts set status = 'failed', fail_kind = 'auth', last_error = left(p_error, 1000),
                         needs_lookup = false, next_attempt_at = null, updated_at = now() where id = p_id;
  elsif p_outcome = 'rate_limited' then
    update ac_drafts set status = 'approved', next_attempt_at = coalesce(p_retry_at, now() + interval '1 minute'),
                         updated_at = now() where id = p_id;
  elsif p_outcome = 'unknown' then
    update ac_drafts set status = 'unknown', needs_lookup = true, last_error = left(p_error, 1000),
                         next_attempt_at = now() + interval '5 minutes', updated_at = now() where id = p_id;
  else
    raise exception 'ac_finish: unknown outcome %', p_outcome;
  end if;
  perform ac_log(p_id, 'push_' || p_outcome, jsonb_strip_nulls(jsonb_build_object('doc_no', p_doc_no, 'error', left(p_error, 1000))));
end $$;

revoke all on function ac_save_draft(uuid, text, jsonb, date, text, numeric, text) from public, anon;
revoke all on function ac_submit(uuid) from public, anon;
revoke all on function ac_approve(uuid) from public, anon;
revoke all on function ac_reject(uuid, text) from public, anon;
revoke all on function ac_retry(uuid) from public, anon;
grant execute on function ac_save_draft(uuid, text, jsonb, date, text, numeric, text) to authenticated;
grant execute on function ac_submit(uuid) to authenticated;
grant execute on function ac_approve(uuid) to authenticated;
grant execute on function ac_reject(uuid, text) to authenticated;
grant execute on function ac_retry(uuid) to authenticated;
revoke all on function ac_claim(uuid) from public, anon, authenticated;
revoke all on function ac_finish(uuid, text, text, text, text, timestamptz) from public, anon, authenticated;
grant execute on function ac_claim(uuid) to service_role;
grant execute on function ac_finish(uuid, text, text, text, text, timestamptz) to service_role;

notify pgrst, 'reload schema';
select 'accounts applied' as result;
```

- [ ] **Step 4: Apply the migration on craft-os-dev, then run the verify**

SQL editor (project `egznnbjmicebbhwasloy`): load `supabase/migration-2026-12-09-accounts.sql`, Run. Expected: one row `accounts applied`.
Then load `supabase/migration-2026-12-09-accounts-verify.sql`, Run. Expected: one row `VERIFY accounts OK`.
A `VERIFY FAIL: <n> …` names the check; fix the migration, re-run both files.
Run the verify a second time to confirm it left nothing behind: still `VERIFY accounts OK`.

- [ ] **Step 5: Commit**

```bash
git add supabase/migration-2026-12-09-accounts.sql supabase/migration-2026-12-09-accounts-verify.sql
git commit -m "feat(accounts): ac_master, ac_drafts, ac_events and the draft status functions"
```

---

### Task 3: AutoCount HTTP client

**Files:**
- Create: `supabase/functions/autocount/client.ts`
- Test: `supabase/functions/autocount/client.test.ts`

**Interfaces:**
- Produces:
  - `interface AcConfig { baseUrl: string; accountBookId: string; keyId: string; apiKey: string; timeoutMs?: number }`
  - `type AcReply = { kind: 'ok'; status: number; body: unknown; location: string | null } | { kind: 'not_found' } | { kind: 'validation'; message: string } | { kind: 'auth'; message: string } | { kind: 'rate_limited'; retryAt: string | null } | { kind: 'unknown'; message: string }`
  - `type FetchLike = (url: string, init: RequestInit) => Promise<Response>`
  - `const CREATE_PATHS: readonly string[]`
  - `isAllowed(method: string, path: string): boolean`
  - `acRequest(cfg: AcConfig, fetchImpl: FetchLike, method: 'GET' | 'POST', path: string, opts?: { query?: Record<string, string | number | boolean>; body?: unknown }): Promise<AcReply>`
  - `field(row: unknown, name: string): unknown` (case-insensitive property read)

- [ ] **Step 1: Write the failing test**

Create `supabase/functions/autocount/client.test.ts`:

```ts
import { describe, expect, it, vi } from 'vitest'
import { acRequest, field, isAllowed, type AcConfig } from './client.ts'

const cfg: AcConfig = { baseUrl: 'https://ac.test', accountBookId: '77', keyId: 'kid', apiKey: 'secret' }

const reply = (status: number, body: unknown = null, headers: Record<string, string> = {}) =>
  new Response(body === null ? null : JSON.stringify(body), { status, headers })

describe('isAllowed', () => {
  it('allows reads, listing searches and the eight create calls', () => {
    expect(isAllowed('GET', '/journalentry')).toBe(true)
    expect(isAllowed('GET', '/knockoffentry/outstandingtransactions')).toBe(true)
    expect(isAllowed('POST', '/journalentry/listing')).toBe(true)
    expect(isAllowed('POST', '/account/listing')).toBe(true)
    expect(isAllowed('POST', '/journalentry')).toBe(true)
    expect(isAllowed('POST', '/payment')).toBe(true)
  })

  it('refuses every call that changes or removes a posted document', () => {
    expect(isAllowed('PUT', '/journalentry')).toBe(false)
    expect(isAllowed('DELETE', '/journalentry')).toBe(false)
    expect(isAllowed('POST', '/journalentry/void')).toBe(false)
    expect(isAllowed('PUT', '/quotation/updatestatus')).toBe(false)
    expect(isAllowed('POST', '/debtor')).toBe(false)
    expect(isAllowed('POST', '/product')).toBe(false)
  })
})

describe('acRequest', () => {
  it('sends the two key headers and the account book in the path', async () => {
    const f = vi.fn(async () => reply(200, { companyName: 'X' }))
    const r = await acRequest(cfg, f, 'GET', '/companyprofile')
    expect(r).toEqual({ kind: 'ok', status: 200, body: { companyName: 'X' }, location: null })
    const [url, init] = f.mock.calls[0]
    expect(url).toBe('https://ac.test/77/companyprofile')
    expect((init.headers as Record<string, string>)['Key-ID']).toBe('kid')
    expect((init.headers as Record<string, string>)['API-Key']).toBe('secret')
  })

  it('adds query parameters and a JSON body', async () => {
    const f = vi.fn(async () => reply(200, { data: [], totalCount: 0 }))
    await acRequest(cfg, f, 'POST', '/account/listing', { query: { leafOnly: true, page: 2 }, body: {} })
    const [url, init] = f.mock.calls[0]
    expect(url).toBe('https://ac.test/77/account/listing?leafOnly=true&page=2')
    expect(init.body).toBe('{}')
    expect((init.headers as Record<string, string>)['Content-Type']).toBe('application/json')
  })

  it('returns the location header of a created document', async () => {
    const f = vi.fn(async () => reply(201, null, { location: 'https://ac.test/77/journalentry?docNo=JV-000140' }))
    expect(await acRequest(cfg, f, 'POST', '/journalentry', { body: { master: {} } }))
      .toEqual({ kind: 'ok', status: 201, body: null, location: 'https://ac.test/77/journalentry?docNo=JV-000140' })
  })

  it('classifies 400, 401, 403, 404, 429 and 500', async () => {
    const one = async (status: number, body: unknown = null, headers = {}) =>
      acRequest(cfg, async () => reply(status, body, headers), 'GET', '/journalentry', { query: { docNo: 'x' } })
    expect(await one(400, { statusCode: 400, message: 'Account 999 not found' })).toEqual({ kind: 'validation', message: 'Account 999 not found' })
    expect(await one(401, { statusCode: 401, message: '401 Unauthorized.' })).toEqual({ kind: 'auth', message: '401 Unauthorized.' })
    expect(await one(403)).toEqual({ kind: 'auth', message: 'HTTP 403' })
    expect(await one(404)).toEqual({ kind: 'not_found' })
    expect(await one(429, null, { 'x-rate-limit-reset': '2026-12-09T08:23:53.1281773Z' }))
      .toEqual({ kind: 'rate_limited', retryAt: '2026-12-09T08:23:53.1281773Z' })
    expect(await one(500, 'boom')).toEqual({ kind: 'unknown', message: 'HTTP 500' })
  })

  it('reports a network failure as unknown', async () => {
    const r = await acRequest(cfg, async () => { throw new Error('socket hang up') }, 'POST', '/journalentry', { body: {} })
    expect(r).toEqual({ kind: 'unknown', message: 'socket hang up' })
  })

  it('refuses a call that is not on the allow-list without making a request', async () => {
    const f = vi.fn()
    await expect(acRequest(cfg, f, 'POST', '/journalentry/void', { body: {} })).rejects.toThrow('not allowed')
    await expect(acRequest(cfg, f, 'PUT' as 'POST', '/journalentry', { body: {} })).rejects.toThrow('not allowed')
    expect(f).not.toHaveBeenCalled()
  })
})

describe('field', () => {
  it('reads a property whatever its letter case', () => {
    expect(field({ AccNo: '300-0001' }, 'accNo')).toBe('300-0001')
    expect(field({ accNo: '300-0002' }, 'accNo')).toBe('300-0002')
    expect(field({ other: 1 }, 'accNo')).toBeUndefined()
    expect(field(null, 'accNo')).toBeUndefined()
  })
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run supabase/functions/autocount/client.test.ts`
Expected: FAIL, cannot resolve `./client.ts`.

- [ ] **Step 3: Write the client**

Create `supabase/functions/autocount/client.ts`:

```ts
// HTTP to AutoCount Cloud Accounting's Integration API. The only file that builds a request.
// Reads and creates only: anything that changes or removes a posted document is refused here,
// before a request is made, whatever permissions the API key has.

export interface AcConfig {
  baseUrl: string
  accountBookId: string
  keyId: string
  apiKey: string
  timeoutMs?: number
}

export type AcReply =
  | { kind: 'ok'; status: number; body: unknown; location: string | null }
  | { kind: 'not_found' }
  | { kind: 'validation'; message: string }
  | { kind: 'auth'; message: string }
  | { kind: 'rate_limited'; retryAt: string | null }
  | { kind: 'unknown'; message: string }

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>

/** POST to one of these creates a document. Nothing else is ever created. */
export const CREATE_PATHS: readonly string[] = [
  '/journalentry', '/payment', '/knockoffentry', '/purchaseinvoice', '/quotation', '/invoice', '/creditnote',
]

/** POST searches that take filters in the body and change nothing. */
const SEARCH_PATHS: readonly string[] = ['/account/listing', '/product/listing', '/product/balancequantity']

export function isAllowed(method: string, path: string): boolean {
  const p = path.toLowerCase()
  if (p.endsWith('/void') || p.endsWith('/updatestatus')) return false
  if (method === 'GET') return true
  if (method !== 'POST') return false
  if (SEARCH_PATHS.includes(p)) return true
  if (p.endsWith('/listing')) return CREATE_PATHS.includes(p.slice(0, -'/listing'.length))
  return CREATE_PATHS.includes(p)
}

/** AutoCount's listings answer in PascalCase, its single reads in camelCase. */
export function field(row: unknown, name: string): unknown {
  if (row === null || typeof row !== 'object') return undefined
  const rec = row as Record<string, unknown>
  if (name in rec) return rec[name]
  const want = name.toLowerCase()
  for (const k of Object.keys(rec)) if (k.toLowerCase() === want) return rec[k]
  return undefined
}

async function readBody(res: Response): Promise<unknown> {
  const text = await res.text()
  if (!text) return null
  try { return JSON.parse(text) } catch { return text }
}

const messageOf = (body: unknown, status: number): string => {
  const m = field(body, 'message')
  return typeof m === 'string' && m.trim() ? m : `HTTP ${status}`
}

export async function acRequest(
  cfg: AcConfig, fetchImpl: FetchLike, method: 'GET' | 'POST', path: string,
  opts: { query?: Record<string, string | number | boolean>; body?: unknown } = {},
): Promise<AcReply> {
  if (!isAllowed(method, path)) throw new Error(`${method} ${path} is not allowed`)
  const qs = new URLSearchParams()
  for (const [k, v] of Object.entries(opts.query ?? {})) qs.set(k, String(v))
  const url = `${cfg.baseUrl}/${cfg.accountBookId}${path}${qs.size ? `?${qs}` : ''}`
  const headers: Record<string, string> = { 'Key-ID': cfg.keyId, 'API-Key': cfg.apiKey, Accept: 'application/json' }
  const init: RequestInit = { method, headers, signal: AbortSignal.timeout(cfg.timeoutMs ?? 20000) }
  if (method === 'POST') {
    headers['Content-Type'] = 'application/json'
    init.body = JSON.stringify(opts.body ?? {})
  }

  let res: Response
  try {
    res = await fetchImpl(url, init)
  } catch (e) {
    return { kind: 'unknown', message: e instanceof Error ? e.message : String(e) }
  }
  if (res.status === 429) return { kind: 'rate_limited', retryAt: res.headers.get('x-rate-limit-reset') }
  if (res.status === 404) return { kind: 'not_found' }
  if (res.status >= 500) return { kind: 'unknown', message: `HTTP ${res.status}` }
  const body = await readBody(res)
  if (res.status === 401 || res.status === 403) return { kind: 'auth', message: messageOf(body, res.status) }
  if (res.status >= 400) return { kind: 'validation', message: messageOf(body, res.status) }
  return { kind: 'ok', status: res.status, body, location: res.headers.get('location') }
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run supabase/functions/autocount/client.test.ts`
Expected: PASS (9 tests).

- [ ] **Step 5: Commit**

```bash
git add supabase/functions/autocount/client.ts supabase/functions/autocount/client.test.ts
git commit -m "feat(accounts): AutoCount HTTP client with a read-and-create allow-list"
```

---

### Task 4: Document facts — paths, reference field, checks, find-by-reference

**Files:**
- Create: `supabase/functions/autocount/documents.ts`
- Test: `supabase/functions/autocount/documents.test.ts`

**Interfaces:**
- Consumes: `field` from `./client.ts`.
- Produces:
  - `type DocType = 'receipt' | 'payment' | 'journal' | 'purchase_invoice' | 'quotation' | 'invoice' | 'credit_note' | 'knock_off'`
  - `const DOC: Record<DocType, { path: string; refField: 'docNo2' | 'ref' | null; cashDocType?: 'OR' | 'PV' }>`
  - `const PUSHABLE: readonly DocType[]` (this plan: `['journal']`)
  - `withPushRef(docType: DocType, payload: Record<string, unknown>, pushRef: string): Record<string, unknown>`
  - `checkPayload(docType: DocType, payload: unknown): string | null`
  - `docNoFromLocation(location: string | null): string | null`
  - `listingBody(docType: DocType, page: number, createdFromIso: string): Record<string, unknown>`
  - `findByRef(docType: DocType, rows: unknown[], pushRef: string): string | null`

- [ ] **Step 1: Write the failing test**

Create `supabase/functions/autocount/documents.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { DOC, PUSHABLE, checkPayload, docNoFromLocation, findByRef, listingBody, withPushRef } from './documents.ts'

const journal = (lines: Array<{ accNo?: string; dr?: number; cr?: number }>, master: Record<string, unknown> = {}) => ({
  master: { docDate: '2026-12-09', currencyCode: 'MYR', currencyRate: 1, journalType: 'GENERAL', description: 'Accrual', ...master },
  details: lines,
})

describe('DOC', () => {
  it('knows every document type and which master field carries our reference', () => {
    expect(DOC.journal).toEqual({ path: '/journalentry', refField: 'docNo2' })
    expect(DOC.receipt).toEqual({ path: '/payment', refField: 'docNo2', cashDocType: 'OR' })
    expect(DOC.payment).toEqual({ path: '/payment', refField: 'docNo2', cashDocType: 'PV' })
    expect(DOC.invoice.refField).toBe('ref')
    expect(DOC.knock_off.refField).toBeNull()
    expect(PUSHABLE).toEqual(['journal'])
  })
})

describe('withPushRef', () => {
  it('writes the reference into the master and leaves the caller\'s object alone', () => {
    const p = journal([])
    const out = withPushRef('journal', p, 'CO-0123456789abcdef0123')
    expect((out.master as Record<string, unknown>).docNo2).toBe('CO-0123456789abcdef0123')
    expect((p.master as Record<string, unknown>).docNo2).toBeUndefined()
    expect((withPushRef('invoice', { master: {}, details: [] }, 'CO-x').master as Record<string, unknown>).ref).toBe('CO-x')
  })

  it('never lets a draft choose its own AutoCount number', () => {
    const out = withPushRef('journal', journal([], { docNo: 'JV-999999' }), 'CO-x')
    expect((out.master as Record<string, unknown>).docNo).toBeNull()
  })
})

describe('checkPayload (journal)', () => {
  it('accepts a balanced entry', () => {
    expect(checkPayload('journal', journal([{ accNo: '904-0000', dr: 100.1 }, { accNo: '410-0000', cr: 100.1 }]))).toBeNull()
  })

  it('refuses an entry that does not balance, to the cent', () => {
    expect(checkPayload('journal', journal([{ accNo: 'a', dr: 100 }, { accNo: 'b', cr: 99.99 }])))
      .toBe('Debits (100.00) and credits (99.99) differ')
  })

  it('refuses fewer than two lines, a line with no account, a line with both sides, and a zero entry', () => {
    expect(checkPayload('journal', journal([{ accNo: 'a', dr: 1 }]))).toBe('A journal needs at least two lines')
    expect(checkPayload('journal', journal([{ dr: 1 }, { accNo: 'b', cr: 1 }]))).toBe('Line 1 has no account')
    expect(checkPayload('journal', journal([{ accNo: 'a', dr: 1, cr: 1 }, { accNo: 'b', cr: 0 }]))).toBe('Line 1 has both a debit and a credit')
    expect(checkPayload('journal', journal([{ accNo: 'a' }, { accNo: 'b' }]))).toBe('The journal has no amounts')
  })

  it('refuses a missing date, journal type or currency', () => {
    const lines = [{ accNo: 'a', dr: 1 }, { accNo: 'b', cr: 1 }]
    expect(checkPayload('journal', journal(lines, { docDate: '' }))).toBe('The journal has no date')
    expect(checkPayload('journal', journal(lines, { journalType: ' ' }))).toBe('The journal has no journal type')
    expect(checkPayload('journal', journal(lines, { currencyCode: null }))).toBe('The journal has no currency')
    expect(checkPayload('journal', null)).toBe('The document is empty')
  })
})

describe('docNoFromLocation', () => {
  it('reads docNo from the created document\'s link', () => {
    expect(docNoFromLocation('https://accounting-api.autocountcloud.com/1/journalentry?docNo=JV-000140')).toBe('JV-000140')
    expect(docNoFromLocation('https://x/1/payment?DocNo=PV%2DAB1226%2F001')).toBe('PV-AB1226/001')
    expect(docNoFromLocation(null)).toBeNull()
    expect(docNoFromLocation('not a url')).toBeNull()
  })
})

describe('listingBody', () => {
  it('asks for documents created since a moment, one page at a time', () => {
    expect(listingBody('journal', 2, '2026-12-08T00:00:00.000Z'))
      .toEqual({ page: 2, filter: { createdDate: { from: '2026-12-08T00:00:00.000Z' } } })
    expect(listingBody('receipt', 1, '2026-12-08T00:00:00.000Z'))
      .toEqual({ page: 1, docType: 'OR', filter: { createdDate: { from: '2026-12-08T00:00:00.000Z' } } })
  })
})

describe('findByRef', () => {
  it('finds the document that carries our reference, whatever the letter case of the row', () => {
    const rows = [
      { master: { docNo: 'JV-000138', docNo2: '' }, details: [] },
      { Master: { DocNo: 'JV-000139', DocNo2: 'CO-0123456789abcdef0123' } },
    ]
    expect(findByRef('journal', rows, 'CO-0123456789abcdef0123')).toBe('JV-000139')
    expect(findByRef('journal', rows, 'CO-ffffffffffffffffffff')).toBeNull()
  })

  it('ignores a cancelled document', () => {
    const rows = [{ master: { docNo: 'JV-000139', docNo2: 'CO-a', cancelled: true } }]
    expect(findByRef('journal', rows, 'CO-a')).toBeNull()
  })

  it('cannot find a knock-off, which has no reference field', () => {
    expect(findByRef('knock_off', [{ master: { docNo: 'KO-1' } }], 'CO-a')).toBeNull()
  })
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run supabase/functions/autocount/documents.test.ts`
Expected: FAIL, cannot resolve `./documents.ts`.

- [ ] **Step 3: Write the module**

Create `supabase/functions/autocount/documents.ts`:

```ts
// What differs between AutoCount document types: where each is created, which master field carries
// our reference (push_ref), and what we check before sending. Plans 2 and 3 add checks for the other types.
import { field } from './client.ts'

export type DocType =
  | 'receipt' | 'payment' | 'journal' | 'purchase_invoice' | 'quotation' | 'invoice' | 'credit_note' | 'knock_off'

export const DOC: Record<DocType, { path: string; refField: 'docNo2' | 'ref' | null; cashDocType?: 'OR' | 'PV' }> = {
  journal:          { path: '/journalentry',    refField: 'docNo2' },
  receipt:          { path: '/payment',         refField: 'docNo2', cashDocType: 'OR' },
  payment:          { path: '/payment',         refField: 'docNo2', cashDocType: 'PV' },
  purchase_invoice: { path: '/purchaseinvoice', refField: 'ref' },
  quotation:        { path: '/quotation',       refField: 'ref' },
  invoice:          { path: '/invoice',         refField: 'ref' },
  credit_note:      { path: '/creditnote',      refField: 'ref' },
  knock_off:        { path: '/knockoffentry',   refField: null },   // no reference field on its master
}

/** Document types this build will push. The rest are refused until their plan lands. */
export const PUSHABLE: readonly DocType[] = ['journal']

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v)
const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
const cents = (v: unknown) => Math.round((typeof v === 'number' && Number.isFinite(v) ? v : 0) * 100)
const money = (c: number) => (c / 100).toFixed(2)

/** The payload as sent: our reference in the master, and AutoCount picks the document number. */
export function withPushRef(docType: DocType, payload: Obj, pushRef: string): Obj {
  const master: Obj = { ...(isObj(payload.master) ? payload.master : {}), docNo: null }
  const ref = DOC[docType].refField
  if (ref) master[ref] = pushRef
  return { ...payload, master }
}

function checkJournal(payload: Obj): string | null {
  const master = isObj(payload.master) ? payload.master : {}
  if (!text(master.docDate)) return 'The journal has no date'
  if (!text(master.journalType)) return 'The journal has no journal type'
  if (!text(master.currencyCode)) return 'The journal has no currency'
  const lines = Array.isArray(payload.details) ? payload.details : []
  if (lines.length < 2) return 'A journal needs at least two lines'
  let dr = 0
  let cr = 0
  for (const [i, raw] of lines.entries()) {
    const line = isObj(raw) ? raw : {}
    if (!text(line.accNo)) return `Line ${i + 1} has no account`
    const d = cents(line.dr)
    const c = cents(line.cr)
    if (d < 0 || c < 0) return `Line ${i + 1} has a negative amount`
    if (d > 0 && c > 0) return `Line ${i + 1} has both a debit and a credit`
    dr += d
    cr += c
  }
  if (dr === 0 && cr === 0) return 'The journal has no amounts'
  if (dr !== cr) return `Debits (${money(dr)}) and credits (${money(cr)}) differ`
  return null
}

/** Why this document must not be sent, or null. The browser runs the same checks; this is the one that counts. */
export function checkPayload(docType: DocType, payload: unknown): string | null {
  if (!isObj(payload)) return 'The document is empty'
  if (docType === 'journal') return checkJournal(payload)
  return null
}

export function docNoFromLocation(location: string | null): string | null {
  if (!location) return null
  try {
    const url = new URL(location)
    for (const [k, v] of url.searchParams) if (k.toLowerCase() === 'docno' && v) return v
  } catch {
    // not a URL
  }
  return null
}

export function listingBody(docType: DocType, page: number, createdFromIso: string): Obj {
  const cash = DOC[docType].cashDocType
  return { page, ...(cash ? { docType: cash } : {}), filter: { createdDate: { from: createdFromIso } } }
}

/** The AutoCount number of the live document that carries pushRef, or null. */
export function findByRef(docType: DocType, rows: unknown[], pushRef: string): string | null {
  const ref = DOC[docType].refField
  if (!ref) return null
  for (const row of rows) {
    const master = field(row, 'master')
    if (field(master, ref) !== pushRef || field(master, 'cancelled') === true) continue
    const docNo = field(master, 'docNo')
    if (typeof docNo === 'string' && docNo) return docNo
  }
  return null
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run supabase/functions/autocount/documents.test.ts`
Expected: PASS (12 tests).

- [ ] **Step 5: Commit**

```bash
git add supabase/functions/autocount/documents.ts supabase/functions/autocount/documents.test.ts
git commit -m "feat(accounts): document facts, journal checks and find-by-reference"
```

---

### Task 5: Push one draft, push the queue

**Files:**
- Create: `supabase/functions/autocount/push.ts`
- Test: `supabase/functions/autocount/push.test.ts`

**Interfaces:**
- Consumes: `AcReply` from `./client.ts`; `DOC`, `PUSHABLE`, `checkPayload`, `docNoFromLocation`, `findByRef`, `listingBody`, `withPushRef`, `DocType` from `./documents.ts`.
- Produces:
  - `interface DraftRow { id: string; push_ref: string; doc_type: DocType; payload: Record<string, unknown>; needs_lookup: boolean; approved_at: string }`
  - `type Outcome = 'posted' | 'failed_validation' | 'failed_auth' | 'rate_limited' | 'unknown'`
  - `interface PushPorts { create(path: string, body: unknown): Promise<AcReply>; list(path: string, body: unknown): Promise<AcReply>; finish(id: string, outcome: Outcome, f: { docNo?: string | null; location?: string | null; error?: string | null; retryAt?: string | null }): Promise<void>; sleep(ms: number): Promise<void> }`
  - `pushOne(ports: PushPorts, d: DraftRow): Promise<Outcome>`
  - `pushQueue(ports: PushPorts, claim: () => Promise<DraftRow | null>, max?: number): Promise<{ pushed: number; outcomes: Record<Outcome, number> }>`
  - `const MAX_LOOKUP_PAGES = 10`, `const PUSH_GAP_MS = 1000`

- [ ] **Step 1: Write the failing test**

Create `supabase/functions/autocount/push.test.ts`:

```ts
import { describe, expect, it, vi } from 'vitest'
import type { AcReply } from './client.ts'
import { pushOne, pushQueue, PUSH_GAP_MS, type DraftRow, type PushPorts } from './push.ts'

const REF = 'CO-0123456789abcdef0123'
const draft = (over: Partial<DraftRow> = {}): DraftRow => ({
  id: 'd1', push_ref: REF, doc_type: 'journal', needs_lookup: false, approved_at: '2026-12-09T03:00:00.000Z',
  payload: {
    master: { docDate: '2026-12-09', currencyCode: 'MYR', currencyRate: 1, journalType: 'GENERAL' },
    details: [{ accNo: '904-0000', dr: 50 }, { accNo: '410-0000', cr: 50 }],
  },
  ...over,
})

const created: AcReply = { kind: 'ok', status: 201, body: null, location: 'https://x/1/journalentry?docNo=JV-000140' }
const page = (rows: unknown[]): AcReply => ({ kind: 'ok', status: 200, body: { data: rows, totalCount: rows.length }, location: null })

function ports(over: Partial<PushPorts> = {}) {
  return {
    create: vi.fn(async (): Promise<AcReply> => created),
    list: vi.fn(async (): Promise<AcReply> => page([])),
    finish: vi.fn(async () => {}),
    sleep: vi.fn(async () => {}),
    ...over,
  }
}

describe('pushOne', () => {
  it('creates the document with our reference and records its number', async () => {
    const p = ports()
    expect(await pushOne(p, draft())).toBe('posted')
    const [path, body] = p.create.mock.calls[0] as unknown as [string, { master: Record<string, unknown> }]
    expect(path).toBe('/journalentry')
    expect(body.master.docNo2).toBe(REF)
    expect(p.list).not.toHaveBeenCalled()
    expect(p.finish).toHaveBeenCalledWith('d1', 'posted', { docNo: 'JV-000140', location: 'https://x/1/journalentry?docNo=JV-000140' })
  })

  it('does not send a document that fails our own check', async () => {
    const p = ports()
    const bad = draft({ payload: { master: { docDate: '2026-12-09', currencyCode: 'MYR', journalType: 'GENERAL' }, details: [{ accNo: 'a', dr: 1 }, { accNo: 'b', cr: 2 }] } })
    expect(await pushOne(p, bad)).toBe('failed_validation')
    expect(p.create).not.toHaveBeenCalled()
    expect(p.finish).toHaveBeenCalledWith('d1', 'failed_validation', { error: 'Debits (1.00) and credits (2.00) differ' })
  })

  it('refuses a document type this build does not push yet', async () => {
    const p = ports()
    expect(await pushOne(p, draft({ doc_type: 'invoice' }))).toBe('failed_validation')
    expect(p.create).not.toHaveBeenCalled()
    expect(p.finish).toHaveBeenCalledWith('d1', 'failed_validation', { error: 'Invoices cannot be sent to AutoCount from Craft OS yet' })
  })

  it('maps AutoCount\'s refusals', async () => {
    const run = async (r: AcReply) => { const p = ports({ create: vi.fn(async () => r) }); return [await pushOne(p, draft()), p.finish.mock.calls[0]] }
    expect(await run({ kind: 'validation', message: 'Account 999 not found' }))
      .toEqual(['failed_validation', ['d1', 'failed_validation', { error: 'Account 999 not found' }]])
    expect(await run({ kind: 'auth', message: '401 Unauthorized.' }))
      .toEqual(['failed_auth', ['d1', 'failed_auth', { error: '401 Unauthorized.' }]])
    expect(await run({ kind: 'rate_limited', retryAt: '2026-12-09T03:01:00Z' }))
      .toEqual(['rate_limited', ['d1', 'rate_limited', { retryAt: '2026-12-09T03:01:00Z' }]])
    expect(await run({ kind: 'unknown', message: 'HTTP 502' }))
      .toEqual(['unknown', ['d1', 'unknown', { error: 'HTTP 502' }]])
    expect(await run({ kind: 'not_found' }))
      .toEqual(['failed_validation', ['d1', 'failed_validation', { error: 'AutoCount has no such endpoint' }]])
  })

  it('looks the document up first when the last answer was unknown, and does not send it again if it is there', async () => {
    const p = ports({ list: vi.fn(async () => page([{ master: { docNo: 'JV-000141', docNo2: REF } }])) })
    expect(await pushOne(p, draft({ needs_lookup: true }))).toBe('posted')
    expect(p.create).not.toHaveBeenCalled()
    const [path, body] = p.list.mock.calls[0] as unknown as [string, Record<string, unknown>]
    expect(path).toBe('/journalentry/listing')
    expect(body).toEqual({ page: 1, filter: { createdDate: { from: '2026-12-08T03:00:00.000Z' } } })
    expect(p.finish).toHaveBeenCalledWith('d1', 'posted', { docNo: 'JV-000141', location: null })
  })

  it('sends it when the lookup finds nothing', async () => {
    const p = ports()
    expect(await pushOne(p, draft({ needs_lookup: true }))).toBe('posted')
    expect(p.list).toHaveBeenCalledTimes(1)
    expect(p.create).toHaveBeenCalledTimes(1)
  })

  it('reads every page of the lookup before deciding the document is absent', async () => {
    const full = Array.from({ length: 100 }, (_, i) => ({ master: { docNo: `JV-${i}`, docNo2: '' } }))
    const list = vi.fn()
      .mockResolvedValueOnce(page(full))
      .mockResolvedValueOnce(page([{ master: { docNo: 'JV-000200', docNo2: REF } }]))
    const p = ports({ list })
    expect(await pushOne(p, draft({ needs_lookup: true }))).toBe('posted')
    expect(list).toHaveBeenCalledTimes(2)
    expect(p.create).not.toHaveBeenCalled()
  })

  it('stays unknown, and sends nothing, when the lookup itself fails', async () => {
    const p = ports({ list: vi.fn(async (): Promise<AcReply> => ({ kind: 'unknown', message: 'HTTP 503' })) })
    expect(await pushOne(p, draft({ needs_lookup: true }))).toBe('unknown')
    expect(p.create).not.toHaveBeenCalled()
    expect(p.finish).toHaveBeenCalledWith('d1', 'unknown', { error: 'Could not check AutoCount for this document: HTTP 503' })
  })

  it('looks the number up when AutoCount creates the document without telling us its number', async () => {
    const p = ports({
      create: vi.fn(async (): Promise<AcReply> => ({ kind: 'ok', status: 201, body: null, location: null })),
      list: vi.fn(async () => page([{ master: { docNo: 'JV-000142', docNo2: REF } }])),
    })
    expect(await pushOne(p, draft())).toBe('posted')
    expect(p.finish).toHaveBeenCalledWith('d1', 'posted', { docNo: 'JV-000142', location: null })
  })
})

describe('pushQueue', () => {
  it('pushes one at a time with a gap, until nothing is left', async () => {
    const p = ports()
    const rows = [draft({ id: 'a' }), draft({ id: 'b' })]
    const r = await pushQueue(p, async () => rows.shift() ?? null)
    expect(r.pushed).toBe(2)
    expect(r.outcomes.posted).toBe(2)
    expect(p.sleep).toHaveBeenCalledWith(PUSH_GAP_MS)
  })

  it('stops at the rate limit and at an API key problem', async () => {
    for (const reply of [{ kind: 'rate_limited', retryAt: null }, { kind: 'auth', message: '401' }] as AcReply[]) {
      const p = ports({ create: vi.fn(async () => reply) })
      const rows = [draft({ id: 'a' }), draft({ id: 'b' })]
      const r = await pushQueue(p, async () => rows.shift() ?? null)
      expect(r.pushed).toBe(1)
      expect(rows).toHaveLength(1)
    }
  })

  it('never pushes more than its limit in one run', async () => {
    const p = ports()
    const r = await pushQueue(p, async () => draft(), 3)
    expect(r.pushed).toBe(3)
  })
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run supabase/functions/autocount/push.test.ts`
Expected: FAIL, cannot resolve `./push.ts`.

- [ ] **Step 3: Write the module**

Create `supabase/functions/autocount/push.ts`:

```ts
// Pushing an approved draft to AutoCount, exactly once.
// The rule that matters: when we do not know whether the last attempt created the document,
// we look for it by its reference before sending anything.
import type { AcReply } from './client.ts'
import { field } from './client.ts'
import {
  DOC, PUSHABLE, checkPayload, docNoFromLocation, findByRef, listingBody, withPushRef, type DocType,
} from './documents.ts'

export interface DraftRow {
  id: string
  push_ref: string
  doc_type: DocType
  payload: Record<string, unknown>
  needs_lookup: boolean
  approved_at: string
}

export type Outcome = 'posted' | 'failed_validation' | 'failed_auth' | 'rate_limited' | 'unknown'

export interface FinishFields { docNo?: string | null; location?: string | null; error?: string | null; retryAt?: string | null }

export interface PushPorts {
  create(path: string, body: unknown): Promise<AcReply>
  list(path: string, body: unknown): Promise<AcReply>
  finish(id: string, outcome: Outcome, f: FinishFields): Promise<void>
  sleep(ms: number): Promise<void>
}

export const MAX_LOOKUP_PAGES = 10
export const PUSH_GAP_MS = 1000
const PAGE_SIZE = 100
const DAY_MS = 24 * 60 * 60 * 1000

const LABEL: Record<DocType, string> = {
  journal: 'Journals', receipt: 'Receipts', payment: 'Payments', purchase_invoice: 'Purchase invoices',
  quotation: 'Quotations', invoice: 'Invoices', credit_note: 'Credit notes', knock_off: 'Knock-offs',
}

type Lookup = { state: 'found'; docNo: string } | { state: 'absent' } | { state: 'error'; message: string }

/** Search documents created since a day before approval (wide on purpose: the match is on a unique reference). */
async function lookup(ports: PushPorts, d: DraftRow): Promise<Lookup> {
  const from = new Date(new Date(d.approved_at).getTime() - DAY_MS).toISOString()
  for (let page = 1; page <= MAX_LOOKUP_PAGES; page++) {
    const r = await ports.list(`${DOC[d.doc_type].path}/listing`, listingBody(d.doc_type, page, from))
    if (r.kind !== 'ok') return { state: 'error', message: r.kind === 'not_found' ? 'HTTP 404' : r.kind === 'rate_limited' ? 'rate limit' : r.message }
    const data = field(r.body, 'data')
    const rows = Array.isArray(data) ? data : []
    const docNo = findByRef(d.doc_type, rows, d.push_ref)
    if (docNo) return { state: 'found', docNo }
    if (rows.length < PAGE_SIZE) return { state: 'absent' }
  }
  return { state: 'error', message: `more than ${MAX_LOOKUP_PAGES * PAGE_SIZE} documents to search` }
}

export async function pushOne(ports: PushPorts, d: DraftRow): Promise<Outcome> {
  const done = async (outcome: Outcome, f: FinishFields): Promise<Outcome> => { await ports.finish(d.id, outcome, f); return outcome }

  if (!PUSHABLE.includes(d.doc_type)) {
    return done('failed_validation', { error: `${LABEL[d.doc_type]} cannot be sent to AutoCount from Craft OS yet` })
  }
  const problem = checkPayload(d.doc_type, d.payload)
  if (problem) return done('failed_validation', { error: problem })

  if (d.needs_lookup) {
    const found = await lookup(ports, d)
    if (found.state === 'found') return done('posted', { docNo: found.docNo, location: null })
    if (found.state === 'error') return done('unknown', { error: `Could not check AutoCount for this document: ${found.message}` })
  }

  const r = await ports.create(DOC[d.doc_type].path, withPushRef(d.doc_type, d.payload, d.push_ref))
  switch (r.kind) {
    case 'ok': {
      const docNo = docNoFromLocation(r.location)
      if (docNo) return done('posted', { docNo, location: r.location })
      const found = await lookup(ports, d)
      if (found.state === 'found') return done('posted', { docNo: found.docNo, location: null })
      return done('unknown', { error: 'AutoCount accepted the document but its number could not be read' })
    }
    case 'validation': return done('failed_validation', { error: r.message })
    case 'not_found': return done('failed_validation', { error: 'AutoCount has no such endpoint' })
    case 'auth': return done('failed_auth', { error: r.message })
    case 'rate_limited': return done('rate_limited', { retryAt: r.retryAt })
    case 'unknown': return done('unknown', { error: r.message })
  }
}

export async function pushQueue(
  ports: PushPorts, claim: () => Promise<DraftRow | null>, max = 20,
): Promise<{ pushed: number; outcomes: Record<Outcome, number> }> {
  const outcomes: Record<Outcome, number> = { posted: 0, failed_validation: 0, failed_auth: 0, rate_limited: 0, unknown: 0 }
  let pushed = 0
  while (pushed < max) {
    const d = await claim()
    if (!d) break
    const outcome = await pushOne(ports, d)
    outcomes[outcome]++
    pushed++
    if (outcome === 'rate_limited' || outcome === 'failed_auth') break
    await ports.sleep(PUSH_GAP_MS)
  }
  return { pushed, outcomes }
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run supabase/functions/autocount/push.test.ts`
Expected: PASS (12 tests).

- [ ] **Step 5: Commit**

```bash
git add supabase/functions/autocount/push.ts supabase/functions/autocount/push.test.ts
git commit -m "feat(accounts): push a draft exactly once, lookup before any retry"
```

---

### Task 6: Master-data sync and access rules

**Files:**
- Create: `supabase/functions/autocount/sync.ts`, `supabase/functions/autocount/access.ts`
- Test: `supabase/functions/autocount/sync.test.ts`, `supabase/functions/autocount/access.test.ts`

**Interfaces:**
- Consumes: `AcReply`, `field` from `./client.ts`.
- Produces:
  - `type SyncKind = 'account' | 'debtor' | 'creditor' | 'product' | 'payment_method' | 'department' | 'location'`
  - `const SYNC_KINDS: readonly SyncKind[]`
  - `interface MasterRow { kind: SyncKind; code: string; name: string; is_active: boolean; source: 'autocount'; raw: unknown; synced_at: string }`
  - `interface SyncPorts { call(method: 'GET' | 'POST', path: string, query: Record<string, string | number | boolean>, body?: unknown): Promise<AcReply>; upsert(rows: MasterRow[]): Promise<void>; retire(kind: SyncKind, beforeIso: string): Promise<void>; sleep(ms: number): Promise<void> }`
  - `syncKind(ports: SyncPorts, kind: SyncKind, nowIso: string): Promise<number>` (throws on an API error, before retiring anything)
  - `syncAll(ports: SyncPorts, nowIso: string): Promise<{ counts: Partial<Record<SyncKind, number>>; errors: Partial<Record<SyncKind, string>> }>`
  - `type Access = 'job' | 'approve' | 'any'`; `const ACTIONS: Record<string, Access>`; `secretMatches(given: string | null, expected: string | undefined): boolean`

- [ ] **Step 1: Write the failing tests**

Create `supabase/functions/autocount/sync.test.ts`:

```ts
import { describe, expect, it, vi } from 'vitest'
import type { AcReply } from './client.ts'
import { SYNC_KINDS, syncAll, syncKind, type MasterRow, type SyncPorts } from './sync.ts'

const NOW = '2026-12-09T19:00:00.000Z'
const page = (rows: unknown[]): AcReply => ({ kind: 'ok', status: 200, body: { data: rows, totalCount: rows.length }, location: null })

function ports(call: SyncPorts['call']) {
  const saved: MasterRow[] = []
  return {
    saved,
    call: vi.fn(call),
    upsert: vi.fn(async (rows: MasterRow[]) => { saved.push(...rows) }),
    retire: vi.fn(async () => {}),
    sleep: vi.fn(async () => {}),
  }
}

describe('syncKind', () => {
  it('copies leaf accounts through the POST search', async () => {
    const p = ports(async () => page([{ AccNo: '904-0000', Description: 'SALARIES', AccType: 'EP' }, { accNo: '410-0000', description: 'ACCRUALS' }]))
    expect(await syncKind(p, 'account', NOW)).toBe(2)
    expect(p.call).toHaveBeenCalledWith('POST', '/account/listing', { leafOnly: true, page: 1 }, {})
    expect(p.saved.map(r => [r.kind, r.code, r.name, r.is_active, r.source, r.synced_at])).toEqual([
      ['account', '904-0000', 'SALARIES', true, 'autocount', NOW],
      ['account', '410-0000', 'ACCRUALS', true, 'autocount', NOW],
    ])
    expect(p.retire).toHaveBeenCalledWith('account', NOW)
  })

  it('asks for active customers only, so the rest are retired', async () => {
    const p = ports(async () => page([{ AccNo: '300-B002', CompanyName: 'Byond Walls Sdn Bhd' }]))
    await syncKind(p, 'debtor', NOW)
    expect(p.call).toHaveBeenCalledWith('GET', '/debtor/listing', { activeOnly: true, page: 1 }, undefined)
    expect(p.saved[0]).toMatchObject({ kind: 'debtor', code: '300-B002', name: 'Byond Walls Sdn Bhd', is_active: true })
  })

  it('reads products from their nested record and keeps only status A as active', async () => {
    const p = ports(async () => page([
      { product: { productCode: 'BEAN01', productName: 'House Blend 500g', status: 'A' } },
      { product: { productCode: 'OLD01', productName: 'Old', status: 'D' } },
    ]))
    await syncKind(p, 'product', NOW)
    expect(p.call).toHaveBeenCalledWith('POST', '/product/listing', {}, { page: 1 })
    expect(p.saved.map(r => [r.code, r.is_active])).toEqual([['BEAN01', true], ['OLD01', false]])
  })

  it('reads every page, pausing between them, and skips rows with no code', async () => {
    const full = Array.from({ length: 100 }, (_, i) => ({ deptNo: `D${i}`, description: `Dept ${i}` }))
    const call = vi.fn().mockResolvedValueOnce(page(full)).mockResolvedValueOnce(page([{ deptNo: 'LAST', description: 'Last' }, { description: 'no code' }]))
    const p = ports(call)
    expect(await syncKind(p, 'department', NOW)).toBe(101)
    expect(call).toHaveBeenCalledTimes(2)
    expect(call.mock.calls[1][2]).toEqual({ leafOnly: true, activeOnly: true, page: 2 })
    expect(p.sleep).toHaveBeenCalledTimes(1)
  })

  it('retires nothing when AutoCount refuses, so a bad key cannot empty the lists', async () => {
    const p = ports(async (): Promise<AcReply> => ({ kind: 'auth', message: '401 Unauthorized.' }))
    await expect(syncKind(p, 'creditor', NOW)).rejects.toThrow('401 Unauthorized.')
    expect(p.retire).not.toHaveBeenCalled()
  })
})

describe('syncAll', () => {
  it('syncs every kind and reports the ones that failed without stopping the rest', async () => {
    const p = ports(async (_m, path): Promise<AcReply> =>
      path === '/location/listing' ? { kind: 'unknown', message: 'HTTP 502' } : page([{ accNo: 'X', deptNo: 'X', paymentMethod: 'CASH', description: 'x', companyName: 'x', product: { productCode: 'X', productName: 'x', status: 'A' } }]))
    const r = await syncAll(p, NOW)
    expect(Object.keys(r.counts).sort()).toEqual(SYNC_KINDS.filter(k => k !== 'location').slice().sort())
    expect(r.errors).toEqual({ location: 'HTTP 502' })
  })
})
```

Create `supabase/functions/autocount/access.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { ACTIONS, secretMatches } from './access.ts'

describe('ACTIONS', () => {
  it('names who may call each action', () => {
    expect(ACTIONS).toEqual({
      test_connection: 'approve', sync_master: 'approve', push: 'approve',
      list_documents: 'any', get_document: 'any',
      push_queue: 'job', sync_job: 'job',
    })
  })
})

describe('secretMatches', () => {
  it('accepts only the exact, non-empty secret', () => {
    expect(secretMatches('s3cret-value', 's3cret-value')).toBe(true)
    expect(secretMatches('s3cret-valuE', 's3cret-value')).toBe(false)
    expect(secretMatches('s3cret', 's3cret-value')).toBe(false)
    expect(secretMatches(null, 's3cret-value')).toBe(false)
    expect(secretMatches('', '')).toBe(false)
    expect(secretMatches('x', undefined)).toBe(false)
  })
})
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run supabase/functions/autocount/sync.test.ts supabase/functions/autocount/access.test.ts`
Expected: FAIL, cannot resolve `./sync.ts` and `./access.ts`.

- [ ] **Step 3: Write the two modules**

Create `supabase/functions/autocount/access.ts`:

```ts
// Who may call each action of the `autocount` function.
// job = pg_cron with the job secret; approve = accounts_approve; any = accounts_entry or accounts_approve.
export type Access = 'job' | 'approve' | 'any'

export const ACTIONS: Record<string, Access> = {
  test_connection: 'approve',
  sync_master: 'approve',
  push: 'approve',
  list_documents: 'any',
  get_document: 'any',
  push_queue: 'job',
  sync_job: 'job',
}

/** Constant-time comparison; an unset or empty secret matches nothing. */
export function secretMatches(given: string | null, expected: string | undefined): boolean {
  if (!given || !expected || given.length !== expected.length) return false
  let diff = 0
  for (let i = 0; i < given.length; i++) diff |= given.charCodeAt(i) ^ expected.charCodeAt(i)
  return diff === 0
}
```

Create `supabase/functions/autocount/sync.ts`:

```ts
// Copy AutoCount's master data into ac_master. Rows AutoCount no longer returns are retired (is_active false),
// never deleted: old drafts still point at their codes.
import { field, type AcReply } from './client.ts'

export type SyncKind = 'account' | 'debtor' | 'creditor' | 'product' | 'payment_method' | 'department' | 'location'
export const SYNC_KINDS: readonly SyncKind[] = ['account', 'debtor', 'creditor', 'product', 'payment_method', 'department', 'location']

export interface MasterRow {
  kind: SyncKind
  code: string
  name: string
  is_active: boolean
  source: 'autocount'
  raw: unknown
  synced_at: string
}

export interface SyncPorts {
  call(method: 'GET' | 'POST', path: string, query: Record<string, string | number | boolean>, body?: unknown): Promise<AcReply>
  upsert(rows: MasterRow[]): Promise<void>
  retire(kind: SyncKind, beforeIso: string): Promise<void>
  sleep(ms: number): Promise<void>
}

const PAGE_SIZE = 100
const MAX_PAGES = 50
const PAGE_GAP_MS = 700

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')

interface Source {
  method: 'GET' | 'POST'
  path: string
  query(page: number): Record<string, string | number | boolean>
  body?(page: number): unknown
  code(row: unknown): string
  name(row: unknown): string
  active?(row: unknown): boolean
}

const SOURCES: Record<SyncKind, Source> = {
  account: {
    method: 'POST', path: '/account/listing', query: page => ({ leafOnly: true, page }), body: () => ({}),
    code: r => str(field(r, 'accNo')), name: r => str(field(r, 'description')),
  },
  debtor: {
    method: 'GET', path: '/debtor/listing', query: page => ({ activeOnly: true, page }),
    code: r => str(field(r, 'accNo')), name: r => str(field(r, 'companyName')),
  },
  creditor: {
    method: 'GET', path: '/creditor/listing', query: page => ({ activeOnly: true, page }),
    code: r => str(field(r, 'accNo')), name: r => str(field(r, 'companyName')),
  },
  product: {
    method: 'POST', path: '/product/listing', query: () => ({}), body: page => ({ page }),
    code: r => str(field(field(r, 'product'), 'productCode')), name: r => str(field(field(r, 'product'), 'productName')),
    active: r => str(field(field(r, 'product'), 'status')) === 'A',
  },
  payment_method: {
    method: 'GET', path: '/paymentmethod/listing', query: page => ({ activeOnly: true, page }),
    code: r => str(field(r, 'paymentMethod')), name: r => str(field(r, 'paymentMethod')),
  },
  department: {
    method: 'GET', path: '/department/listing', query: page => ({ leafOnly: true, activeOnly: true, page }),
    code: r => str(field(r, 'deptNo')), name: r => str(field(r, 'description')),
  },
  location: {
    method: 'GET', path: '/location/listing', query: page => ({ activeOnly: true, page }),
    code: r => str(field(r, 'location')), name: r => str(field(r, 'description')),
  },
}

const reason = (r: AcReply): string =>
  r.kind === 'ok' ? '' : r.kind === 'not_found' ? 'HTTP 404' : r.kind === 'rate_limited' ? 'rate limit reached' : r.message

export async function syncKind(ports: SyncPorts, kind: SyncKind, nowIso: string): Promise<number> {
  const src = SOURCES[kind]
  let count = 0
  for (let page = 1; page <= MAX_PAGES; page++) {
    if (page > 1) await ports.sleep(PAGE_GAP_MS)
    const r = await ports.call(src.method, src.path, src.query(page), src.body?.(page))
    if (r.kind !== 'ok') throw new Error(reason(r))
    const data = field(r.body, 'data')
    const rows = Array.isArray(data) ? data : []
    const mapped: MasterRow[] = rows
      .map(row => ({
        kind, code: src.code(row), name: src.name(row), is_active: src.active ? src.active(row) : true,
        source: 'autocount' as const, raw: row, synced_at: nowIso,
      }))
      .filter(m => m.code !== '')
    if (mapped.length) await ports.upsert(mapped)
    count += mapped.length
    if (rows.length < PAGE_SIZE) break
  }
  await ports.retire(kind, nowIso)
  return count
}

export async function syncAll(ports: SyncPorts, nowIso: string) {
  const counts: Partial<Record<SyncKind, number>> = {}
  const errors: Partial<Record<SyncKind, string>> = {}
  for (const kind of SYNC_KINDS) {
    try {
      counts[kind] = await syncKind(ports, kind, nowIso)
    } catch (e) {
      errors[kind] = e instanceof Error ? e.message : String(e)
    }
    await ports.sleep(PAGE_GAP_MS)
  }
  return { counts, errors }
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run supabase/functions/autocount`
Expected: PASS (all five test files).

- [ ] **Step 5: Commit**

```bash
git add supabase/functions/autocount/sync.ts supabase/functions/autocount/sync.test.ts supabase/functions/autocount/access.ts supabase/functions/autocount/access.test.ts
git commit -m "feat(accounts): master-data sync and the function's access table"
```

---

### Task 7: The `autocount` Edge Function entry and the cron jobs

**Files:**
- Create: `supabase/functions/autocount/index.ts`
- Create: `supabase/migration-2026-12-09-accounts-cron.sql`

**Interfaces:**
- Consumes: everything from Tasks 3 to 6; `resolveSecretKey` from `../_shared/secretKey.ts`; SQL `has_accounts_cap`, `ac_claim`, `ac_finish`.
- Produces: HTTP `POST /functions/v1/autocount` with body `{ action, ... }`:
  - `test_connection` → `{ ok: true, companyName: string }`
  - `sync_master` / `sync_job` → `{ counts, errors }`
  - `push` `{ draftId }` → `{ outcome }` (409 when the draft is not waiting to be sent)
  - `push_queue` → `{ pushed, outcomes }`
  - `list_documents` `{ docType, from, to, page }` → `{ rows: LiveRow[], more: boolean }` where `LiveRow = { docNo: string; docDate: string; description: string; total: number; cancelled: boolean; ref: string }`
  - `get_document` `{ docType, docNo }` → `{ document: unknown }`
  - Errors: `{ error: string }` with 400, 401, 403, 409 or 500.
- Function secrets: `AUTOCOUNT_ACCOUNT_BOOK_ID`, `AUTOCOUNT_KEY_ID`, `AUTOCOUNT_API_KEY`, `AUTOCOUNT_JOB_SECRET`. Vault secrets for cron: `autocount_function_url`, `autocount_job_secret`.

- [ ] **Step 1: Write the entry**

Create `supabase/functions/autocount/index.ts`:

```ts
// Edge Function: autocount
//
// The only place that talks to AutoCount Cloud Accounting. The Key ID and API Key live here as function
// secrets, never in a browser. It reads and creates; it never changes or removes a posted document (client.ts).
//
// Actions (POST { action, ... }) and who may call them are in access.ts:
//   test_connection — (approve) read the company profile
//   sync_master     — (approve) copy master data into ac_master now
//   push            — (approve) { draftId }  send one approved draft
//   list_documents  — (any)     { docType, from, to, page }  live documents in AutoCount, cached 60 s
//   get_document    — (any)     { docType, docNo }  one live document
//   push_queue      — (job)     send every draft that is waiting, one per second, at most 20 per run
//   sync_job        — (job)     the nightly master-data sync
// (approve) / (any) = a Craft OS login with accounts_approve / either accounts capability, checked here
//                     (the function is deployed with --no-verify-jwt).
// (job)             = header x-autocount-job-secret equal to the function secret AUTOCOUNT_JOB_SECRET; pg_cron
//                     sends it through pg_net (supabase/migration-2026-12-09-accounts-cron.sql).
//
// Deploy: supabase functions deploy autocount --project-ref <ref> --no-verify-jwt
// Design: docs/superpowers/specs/2026-12-04-accounts-frontend-design.md

import { createClient, type SupabaseClient } from 'jsr:@supabase/supabase-js@2'
import { resolveSecretKey } from '../_shared/secretKey.ts'
import { ACTIONS, secretMatches } from './access.ts'
import { acRequest, field, type AcConfig, type AcReply } from './client.ts'
import { DOC, type DocType } from './documents.ts'
import { pushOne, pushQueue, type DraftRow, type PushPorts } from './push.ts'
import { syncAll, type SyncPorts } from './sync.ts'

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })

class Refusal extends Error {
  constructor(message: string, readonly status = 400) { super(message) }
}

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)

function config(): AcConfig {
  const accountBookId = Deno.env.get('AUTOCOUNT_ACCOUNT_BOOK_ID') ?? ''
  const keyId = Deno.env.get('AUTOCOUNT_KEY_ID') ?? ''
  const apiKey = Deno.env.get('AUTOCOUNT_API_KEY') ?? ''
  const missing = [
    !accountBookId && 'AUTOCOUNT_ACCOUNT_BOOK_ID', !keyId && 'AUTOCOUNT_KEY_ID', !apiKey && 'AUTOCOUNT_API_KEY',
  ].filter(Boolean)
  if (missing.length) throw new Refusal(`AutoCount is not set up: missing ${missing.join(', ')}`, 500)
  return { baseUrl: 'https://accounting-api.autocountcloud.com', accountBookId, keyId, apiKey }
}

/** Turn a reply that is not ok into the error the caller sees. */
function mustBeOk(r: AcReply): Extract<AcReply, { kind: 'ok' }> {
  if (r.kind === 'ok') return r
  if (r.kind === 'auth') throw new Refusal(`AutoCount refused the API key: ${r.message}`, 502)
  if (r.kind === 'rate_limited') throw new Refusal('AutoCount is busy (rate limit). Try again in a minute.', 503)
  if (r.kind === 'not_found') throw new Refusal('AutoCount has no such document', 404)
  throw new Refusal(`AutoCount: ${r.message}`, r.kind === 'validation' ? 400 : 502)
}

const docType = (v: unknown): DocType => {
  if (typeof v === 'string' && v in DOC) return v as DocType
  throw new Refusal('docType is not a known document type')
}

// ── Actions ─────────────────────────────────────────────────────────────────
async function actionTestConnection(cfg: AcConfig) {
  const r = mustBeOk(await acRequest(cfg, fetch, 'GET', '/companyprofile'))
  return { ok: true, companyName: str(field(r.body, 'companyName')) }
}

async function actionSync(admin: SupabaseClient, cfg: AcConfig) {
  const ports: SyncPorts = {
    call: (method, path, query, body) => acRequest(cfg, fetch, method, path, { query, body }),
    upsert: async (rows) => {
      const { error } = await admin.from('ac_master').upsert(rows, { onConflict: 'kind,code' })
      if (error) throw error
    },
    retire: async (kind, beforeIso) => {
      const { error } = await admin.from('ac_master').update({ is_active: false })
        .eq('kind', kind).eq('source', 'autocount').lt('synced_at', beforeIso)
      if (error) throw error
    },
    sleep,
  }
  return syncAll(ports, new Date().toISOString())
}

function pushPorts(admin: SupabaseClient, cfg: AcConfig): PushPorts {
  return {
    create: (path, body) => acRequest(cfg, fetch, 'POST', path, { body }),
    list: (path, body) => acRequest(cfg, fetch, 'POST', path, { body }),
    finish: async (id, outcome, f) => {
      const { error } = await admin.rpc('ac_finish', {
        p_id: id, p_outcome: outcome, p_doc_no: f.docNo ?? null, p_location: f.location ?? null,
        p_error: f.error ?? null, p_retry_at: f.retryAt ?? null,
      })
      if (error) throw error
    },
    sleep,
  }
}

async function claim(admin: SupabaseClient, id: string | null): Promise<DraftRow | null> {
  const { data, error } = await admin.rpc('ac_claim', { p_id: id })
  if (error) throw error
  const rows = (data ?? []) as DraftRow[]
  return rows[0] ?? null
}

async function actionPush(admin: SupabaseClient, cfg: AcConfig, body: Record<string, unknown>) {
  const id = str(body.draftId)
  if (!id) throw new Refusal('draftId is required')
  const d = await claim(admin, id)
  if (!d) throw new Refusal('This document is not waiting to be sent', 409)
  return { outcome: await pushOne(pushPorts(admin, cfg), d) }
}

const cache = new Map<string, { at: number; value: unknown }>()
const CACHE_MS = 60_000

async function actionList(cfg: AcConfig, body: Record<string, unknown>) {
  const type = docType(body.docType)
  const from = str(body.from)
  const to = str(body.to)
  const page = Math.max(1, Math.trunc(num(body.page)) || 1)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) throw new Refusal('from and to are dates (YYYY-MM-DD)')
  const key = `${type}|${from}|${to}|${page}`
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value
  const spec = DOC[type]
  const r = mustBeOk(await acRequest(cfg, fetch, 'GET', `${spec.path}/listing`, {
    query: { page, startDate: from, endDate: to, ...(spec.cashDocType ? { docType: spec.cashDocType } : {}) },
  }))
  const data = field(r.body, 'data')
  const list = Array.isArray(data) ? data : []
  const rows = list.map((row) => {
    const m = field(row, 'master')
    const total = [field(m, 'netTotal'), field(m, 'localNetTotal'), field(m, 'total')].find(v => typeof v === 'number')
    return {
      docNo: str(field(m, 'docNo')), docDate: str(field(m, 'docDate')).slice(0, 10), description: str(field(m, 'description')),
      total: num(total), cancelled: field(m, 'cancelled') === true, ref: spec.refField ? str(field(m, spec.refField)) : '',
    }
  })
  const value = { rows, more: list.length >= 100 }
  cache.set(key, { at: Date.now(), value })
  return value
}

async function actionGet(cfg: AcConfig, body: Record<string, unknown>) {
  const type = docType(body.docType)
  const docNo = str(body.docNo)
  if (!docNo) throw new Refusal('docNo is required')
  const r = mustBeOk(await acRequest(cfg, fetch, 'GET', DOC[type].path, { query: { docNo } }))
  return { document: r.body }
}

// ── Entry ───────────────────────────────────────────────────────────────────
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)

  const url = Deno.env.get('SUPABASE_URL')
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')
  const secretKey = resolveSecretKey()
  if (!url || !anonKey || !secretKey) return json({ error: 'Function is not configured: missing platform keys' }, 500)

  const parsed = await req.json().catch(() => null)
  const body: Record<string, unknown> = parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  const action = str(body.action)
  const access = ACTIONS[action]
  if (!access) return json({ error: `action must be one of: ${Object.keys(ACTIONS).join(', ')}` }, 400)

  if (access === 'job') {
    if (!secretMatches(req.headers.get('x-autocount-job-secret'), Deno.env.get('AUTOCOUNT_JOB_SECRET'))) {
      return json({ error: 'Not allowed' }, 401)
    }
  } else {
    const authHeader = req.headers.get('Authorization')
    if (!authHeader) return json({ error: 'Missing Authorization header' }, 401)
    const asCaller = createClient(url, anonKey, {
      global: { headers: { Authorization: authHeader } },
      auth: { persistSession: false, autoRefreshToken: false },
    })
    const { data: userData, error: userErr } = await asCaller.auth.getUser(authHeader.replace(/^Bearer\s+/i, ''))
    if (userErr || !userData.user) return json({ error: 'Invalid session' }, 401)
    const { data: approve } = await asCaller.rpc('has_accounts_cap', { p_cap: 'accounts_approve' })
    let allowed = approve === true
    if (!allowed && access === 'any') {
      const { data: entry } = await asCaller.rpc('has_accounts_cap', { p_cap: 'accounts_entry' })
      allowed = entry === true
    }
    if (!allowed) return json({ error: 'You do not have access to Accounts' }, 403)
  }

  const admin = createClient(url, secretKey, { auth: { persistSession: false, autoRefreshToken: false } })
  try {
    const cfg = config()
    switch (action) {
      case 'test_connection': return json(await actionTestConnection(cfg))
      case 'sync_master':
      case 'sync_job': return json(await actionSync(admin, cfg))
      case 'push': return json(await actionPush(admin, cfg, body))
      case 'push_queue': return json(await pushQueue(pushPorts(admin, cfg), () => claim(admin, null)))
      case 'list_documents': return json(await actionList(cfg, body))
      case 'get_document': return json(await actionGet(cfg, body))
      default: return json({ error: 'Unknown action' }, 400)
    }
  } catch (e) {
    if (e instanceof Refusal) return json({ error: e.message }, e.status)
    console.error(e instanceof Error ? e.message : e)
    return json({ error: 'Unexpected error' }, 500)
  }
})
```

- [ ] **Step 2: Check that the function bundles**

Run: `npx esbuild supabase/functions/autocount/index.ts --bundle --format=esm --platform=neutral --external:'jsr:*' --log-level=warning --outfile=/dev/null`
Expected: no output (no warnings, no errors).

- [ ] **Step 3: Write the cron migration**

Create `supabase/migration-2026-12-09-accounts-cron.sql`:

```sql
-- ============================================================================
-- Craft OS — Accounts on AutoCount: the two jobs (2026-12-09). Run on craft-os-dev after
-- migration-2026-12-09-accounts.sql, once the Edge Function `autocount` is deployed and the two Vault secrets
-- exist (plan Task 9). Idempotent — safe to re-run.
--
-- autocount_call_job(action) POSTs {"action": push_queue | sync_job} to the Edge Function with header
-- x-autocount-job-secret; the URL and the secret are read from Vault and never written here.
--   autocount-push  every 5 minutes: send approved drafts that are still waiting
--   autocount-sync  19:00 UTC = 03:00 Malaysia time: refresh master data
-- ============================================================================

do $$ begin
  if to_regclass('public.ac_drafts') is null then
    raise exception 'STOP: run migration-2026-12-09-accounts.sql first (ac_drafts is missing)';
  end if;
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then
    raise exception 'STOP: enable pg_cron first (Database → Extensions)';
  end if;
  if (select count(*) from vault.secrets where name in ('autocount_job_secret', 'autocount_function_url')) <> 2 then
    raise exception 'STOP: add the Vault secrets autocount_job_secret and autocount_function_url first';
  end if;
end $$;

create extension if not exists pg_net;

create or replace function autocount_call_job(p_action text) returns bigint
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_url    text;
  v_secret text;
begin
  if p_action is null or p_action not in ('push_queue', 'sync_job') then
    raise exception 'autocount_call_job: the action is push_queue or sync_job';
  end if;
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'autocount_function_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'autocount_job_secret';
  if v_url is null or v_secret is null then
    raise exception 'autocount_call_job: the Vault secrets autocount_function_url and autocount_job_secret are missing';
  end if;
  return net.http_post(
    url := v_url,
    body := jsonb_build_object('action', p_action),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-autocount-job-secret', v_secret),
    timeout_milliseconds := 120000);
end $$;
revoke all on function autocount_call_job(text) from public, anon, authenticated;

select cron.schedule('autocount-push', '*/5 * * * *', 'select public.autocount_call_job(''push_queue'')');
select cron.schedule('autocount-sync', '0 19 * * *', 'select public.autocount_call_job(''sync_job'')');

notify pgrst, 'reload schema';
select 'accounts cron applied' as result;
```

- [ ] **Step 4: Run the whole function suite and commit**

Run: `npx vitest run supabase/functions/autocount`
Expected: PASS.

```bash
git add supabase/functions/autocount/index.ts supabase/migration-2026-12-09-accounts-cron.sql
git commit -m "feat(accounts): autocount Edge Function entry and its two cron jobs"
```

---

### Task 8: Front-end model — types, journal form logic, status rules, API

**Files:**
- Create: `src/features/accounts/types.ts`, `src/features/accounts/journal.ts`, `src/features/accounts/draftStatus.ts`, `src/features/accounts/accountsApi.ts`
- Test: `src/features/accounts/journal.test.ts`, `src/features/accounts/draftStatus.test.ts`

**Interfaces:**
- Consumes: `supabase` from `src/shared/lib/supabase`; `BadgeTone` from `src/shared/components/ui`.
- Produces (`types.ts`): `DocType`, `DraftStatus`, `AcDraft`, `MasterKind`, `MasterRow`, `LiveRow`.
- Produces (`journal.ts`): `JournalLine`, `JournalFormState`, `emptyLine()`, `emptyJournal(today: string)`, `toCents(s: string): number | null`, `formatCents(c: number): string`, `journalTotals(lines): { dr: number; cr: number; balanced: boolean }`, `journalProblems(f: JournalFormState): string[]`, `toPayload(f): Record<string, unknown>`, `fromPayload(p: unknown, today: string): JournalFormState`.
- Produces (`draftStatus.ts`): `STATUS_LABEL`, `STATUS_TONE`, `canEdit(d, meId)`, `canApprove(d, meId)`, `canRetry(d)`.
- Produces (`accountsApi.ts`): `fetchDrafts`, `fetchDraft`, `saveDraft`, `submitDraft`, `approveDraft`, `rejectDraft`, `retryDraft`, `fetchMaster`, `saveManual`, `deleteManual`, `fetchSyncSummary`, `fetchStaffNames`, `callAutocount`, type `CallResult<T>`.

- [ ] **Step 1: Write the types**

Create `src/features/accounts/types.ts`:

```ts
export type DocType =
  | 'receipt' | 'payment' | 'journal' | 'purchase_invoice' | 'quotation' | 'invoice' | 'credit_note' | 'knock_off'

export type DraftStatus = 'draft' | 'submitted' | 'approved' | 'pushing' | 'posted' | 'failed' | 'unknown' | 'rejected'

export interface AcDraft {
  id: string
  push_ref: string
  doc_type: DocType
  status: DraftStatus
  payload: Record<string, unknown>
  doc_date: string
  party_code: string | null
  total: number
  description: string
  created_by: string
  created_at: string
  updated_at: string
  submitted_at: string | null
  approved_by: string | null
  approved_at: string | null
  reject_reason: string | null
  fail_kind: 'validation' | 'auth' | null
  autocount_doc_no: string | null
  last_error: string | null
}

export type MasterKind =
  | 'account' | 'debtor' | 'creditor' | 'product' | 'payment_method' | 'department' | 'location'
  | 'tax_code' | 'journal_type' | 'credit_term'

export const MANUAL_KINDS: readonly MasterKind[] = ['journal_type', 'tax_code', 'credit_term']
export const SYNCED_KINDS: readonly MasterKind[] = ['account', 'debtor', 'creditor', 'product', 'payment_method', 'department', 'location']

export interface MasterRow {
  kind: MasterKind
  code: string
  name: string
  is_active: boolean
  source: 'autocount' | 'manual'
}

/** A document already in AutoCount, as the `autocount` function lists it. */
export interface LiveRow {
  docNo: string
  docDate: string
  description: string
  total: number
  cancelled: boolean
  ref: string
}
```

- [ ] **Step 2: Write the failing tests**

Create `src/features/accounts/journal.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import {
  emptyJournal, emptyLine, formatCents, fromPayload, journalProblems, journalTotals, toCents, toPayload,
  type JournalFormState,
} from './journal'

const form = (over: Partial<JournalFormState> = {}): JournalFormState => ({
  docDate: '2026-12-09', journalType: 'GENERAL', description: 'December accrual', note: '',
  lines: [
    { ...emptyLine(), accNo: '904-0000', description: 'Salaries', dr: '1,250.50' },
    { ...emptyLine(), accNo: '410-0000', description: 'Accruals', cr: '1250.5' },
  ],
  ...over,
})

describe('toCents / formatCents', () => {
  it('reads amounts the way people type them', () => {
    expect(toCents('1,250.50')).toBe(125050)
    expect(toCents(' 12 ')).toBe(1200)
    expect(toCents('0.1')).toBe(10)
    expect(toCents('')).toBe(0)
  })

  it('refuses what is not an amount', () => {
    expect(toCents('abc')).toBeNull()
    expect(toCents('-5')).toBeNull()
    expect(toCents('1.234')).toBeNull()
  })

  it('prints cents as money', () => {
    expect(formatCents(125050)).toBe('1,250.50')
    expect(formatCents(0)).toBe('0.00')
  })
})

describe('journalTotals', () => {
  it('adds each side and says whether they balance', () => {
    expect(journalTotals(form().lines)).toEqual({ dr: 125050, cr: 125050, balanced: true })
    expect(journalTotals(form({ lines: [{ ...emptyLine(), accNo: 'a', dr: '10' }] }).lines)).toEqual({ dr: 1000, cr: 0, balanced: false })
    expect(journalTotals([emptyLine()])).toEqual({ dr: 0, cr: 0, balanced: false })
  })
})

describe('journalProblems', () => {
  it('finds nothing wrong with a complete entry', () => {
    expect(journalProblems(form())).toEqual([])
  })

  it('lists every reason an entry cannot be submitted', () => {
    const bad = form({
      docDate: '', journalType: '', description: ' ',
      lines: [
        { ...emptyLine(), accNo: '', dr: '10' },
        { ...emptyLine(), accNo: 'b', dr: '5', cr: '5' },
        { ...emptyLine(), accNo: 'c', cr: 'x' },
      ],
    })
    expect(journalProblems(bad)).toEqual([
      'Pick a date',
      'Pick a journal type',
      'Add a description',
      'Line 1: pick an account',
      'Line 2: enter a debit or a credit, not both',
      'Line 3: the amount is not a number',
    ])
  })

  it('wants two lines and equal sides', () => {
    expect(journalProblems(form({ lines: [{ ...emptyLine(), accNo: 'a', dr: '1' }] }))).toEqual(['Add at least two lines', 'Debits and credits differ by 1.00'])
    expect(journalProblems(form({ lines: [{ ...emptyLine(), accNo: 'a', dr: '10' }, { ...emptyLine(), accNo: 'b', cr: '9' }] }))).toEqual(['Debits and credits differ by 1.00'])
  })

  it('ignores lines left completely blank', () => {
    expect(journalProblems(form({ lines: [...form().lines, emptyLine()] }))).toEqual([])
  })
})

describe('toPayload / fromPayload', () => {
  it('builds AutoCount\'s journal input model', () => {
    expect(toPayload(form({ note: 'Per payroll summary' }))).toEqual({
      master: { docDate: '2026-12-09', currencyCode: 'MYR', currencyRate: 1, journalType: 'GENERAL', description: 'December accrual', note: 'Per payroll summary' },
      details: [
        { accNo: '904-0000', toAccountRate: 1, description: 'Salaries', dr: 1250.5, cr: 0, taxCode: '', deptNo: '', inclusiveTax: false },
        { accNo: '410-0000', toAccountRate: 1, description: 'Accruals', dr: 0, cr: 1250.5, taxCode: '', deptNo: '', inclusiveTax: false },
      ],
      autoFillOption: { taxCode: false, tariffCode: false },
      saveApprove: null,
    })
  })

  it('reads a saved payload back into the same form', () => {
    const f = form({ note: 'n' })
    const back = fromPayload(toPayload(f), '2026-01-01')
    expect(back.docDate).toBe('2026-12-09')
    expect(back.lines.map(l => [l.accNo, l.dr, l.cr])).toEqual([['904-0000', '1250.50', ''], ['410-0000', '', '1250.50']])
    expect(toPayload(back)).toEqual(toPayload(f))
  })

  it('gives an empty form for a payload it cannot read', () => {
    expect(fromPayload(null, '2026-12-09')).toEqual(emptyJournal('2026-12-09'))
  })

  it('uses only fields AutoCount\'s Journal Entry input model has, and every required one', () => {
    // Copied from https://accounting-api.autocountcloud.com/swagger/v1/swagger.json on 2026-12-09:
    // JournalEntryInputModel, JournalEntryMasterInputModel, JournalEntryDetailInputModel.
    const TOP = ['master', 'details', 'autoFillOption', 'saveApprove']
    const MASTER = ['docNo', 'docNo2', 'docNoFormatName', 'docDate', 'taxDate', 'currencyCode', 'currencyRate',
      'toTaxCurrencyRate', 'journalType', 'description', 'note']
    const DETAIL = ['accNo', 'toAccountRate', 'ref', 'description', 'furtherDescription', 'dr', 'cr', 'taxCode',
      'taxAdjustment', 'localTaxAdjustment', 'tariffCode', 'taxExportCountry', 'taxPermitNo', 'taxBRNo', 'taxRefNo',
      'taxRegisterNo', 'taxEntity', 'taxBillDate', 'salesAgent', 'name', 'inclusiveTax', 'deptNo']
    const p = toPayload(form()) as { master: Record<string, unknown>; details: Record<string, unknown>[] }
    expect(Object.keys(p).filter(k => !TOP.includes(k))).toEqual([])
    expect(Object.keys(p.master).filter(k => !MASTER.includes(k))).toEqual([])
    for (const line of p.details) expect(Object.keys(line).filter(k => !DETAIL.includes(k))).toEqual([])
    expect(p.master.currencyCode && p.master.journalType).toBeTruthy()   // required by the master model
    expect(p.details.every(l => !!l.accNo)).toBe(true)                    // required by the detail model
    expect(String(p.master.description).length).toBeLessThanOrEqual(80)
  })
})
```

Create `src/features/accounts/draftStatus.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { STATUS_LABEL, STATUS_TONE, canApprove, canEdit, canRetry } from './draftStatus'
import type { AcDraft, DraftStatus } from './types'

const d = (status: DraftStatus, over: Partial<AcDraft> = {}) =>
  ({ id: 'x', status, created_by: 'me', fail_kind: null, ...over }) as AcDraft

describe('draft status rules', () => {
  it('labels every status', () => {
    expect(STATUS_LABEL).toEqual({
      draft: 'Draft', submitted: 'Awaiting approval', approved: 'Sending', pushing: 'Sending',
      posted: 'Posted', failed: 'Push failed', unknown: 'Checking AutoCount', rejected: 'Rejected',
    })
    expect(STATUS_TONE.posted).toBe('success')
    expect(STATUS_TONE.failed).toBe('danger')
    expect(STATUS_TONE.rejected).toBe('danger')
  })

  it('lets only the person who entered it edit, and only before approval or after a failure', () => {
    expect(canEdit(d('draft'), 'me')).toBe(true)
    expect(canEdit(d('rejected'), 'me')).toBe(true)
    expect(canEdit(d('failed'), 'me')).toBe(true)
    expect(canEdit(d('submitted'), 'me')).toBe(false)
    expect(canEdit(d('posted'), 'me')).toBe(false)
    expect(canEdit(d('draft'), 'someone-else')).toBe(false)
  })

  it('never offers approval of your own document', () => {
    expect(canApprove(d('submitted'), 'someone-else')).toBe(true)
    expect(canApprove(d('submitted'), 'me')).toBe(false)
    expect(canApprove(d('draft'), 'someone-else')).toBe(false)
  })

  it('offers a retry only after an API key failure', () => {
    expect(canRetry(d('failed', { fail_kind: 'auth' }))).toBe(true)
    expect(canRetry(d('failed', { fail_kind: 'validation' }))).toBe(false)
    expect(canRetry(d('unknown'))).toBe(false)
  })
})
```

- [ ] **Step 3: Run the tests to verify they fail**

Run: `npx vitest run src/features/accounts`
Expected: FAIL, cannot resolve `./journal` and `./draftStatus`.

- [ ] **Step 4: Write the journal model**

Create `src/features/accounts/journal.ts`:

```ts
// The journal form: what the accountant types, the checks before Submit, and AutoCount's input model.
// supabase/functions/autocount/documents.ts repeats the checks on the server; that copy is the one that counts.

export interface JournalLine {
  accNo: string
  description: string
  dr: string
  cr: string
  taxCode: string
  deptNo: string
}

export interface JournalFormState {
  docDate: string
  journalType: string
  description: string
  note: string
  lines: JournalLine[]
}

export const emptyLine = (): JournalLine => ({ accNo: '', description: '', dr: '', cr: '', taxCode: '', deptNo: '' })

export const emptyJournal = (today: string): JournalFormState => ({
  docDate: today, journalType: '', description: '', note: '', lines: [emptyLine(), emptyLine()],
})

/** Cents for a typed amount ('' is 0); null when it is not a positive amount with at most 2 decimals. */
export function toCents(s: string): number | null {
  const t = s.replace(/,/g, '').trim()
  if (t === '') return 0
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null
  return Math.round(Number(t) * 100)
}

export function formatCents(c: number): string {
  return (c / 100).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

const isBlank = (l: JournalLine) => !l.accNo.trim() && !l.description.trim() && !l.dr.trim() && !l.cr.trim()
const usedLines = (lines: JournalLine[]) => lines.filter(l => !isBlank(l))

export function journalTotals(lines: JournalLine[]): { dr: number; cr: number; balanced: boolean } {
  let dr = 0
  let cr = 0
  for (const l of lines) {
    dr += toCents(l.dr) ?? 0
    cr += toCents(l.cr) ?? 0
  }
  return { dr, cr, balanced: dr === cr && dr > 0 }
}

export function journalProblems(f: JournalFormState): string[] {
  const out: string[] = []
  if (!f.docDate) out.push('Pick a date')
  if (!f.journalType.trim()) out.push('Pick a journal type')
  if (!f.description.trim()) out.push('Add a description')
  const lines = usedLines(f.lines)
  let amountsOk = true
  lines.forEach((l, i) => {
    const d = toCents(l.dr)
    const c = toCents(l.cr)
    if (!l.accNo.trim()) out.push(`Line ${i + 1}: pick an account`)
    if (d === null || c === null) { out.push(`Line ${i + 1}: the amount is not a number`); amountsOk = false; return }
    if ((d > 0 && c > 0) || (d === 0 && c === 0)) out.push(`Line ${i + 1}: enter a debit or a credit, not both`)
  })
  if (lines.length < 2) out.push('Add at least two lines')
  if (amountsOk) {
    const t = journalTotals(lines)
    if (t.dr !== t.cr) out.push(`Debits and credits differ by ${formatCents(Math.abs(t.dr - t.cr))}`)
  }
  return out
}

export function toPayload(f: JournalFormState): Record<string, unknown> {
  return {
    master: {
      docDate: f.docDate, currencyCode: 'MYR', currencyRate: 1, journalType: f.journalType.trim(),
      description: f.description.trim(), note: f.note.trim(),
    },
    details: usedLines(f.lines).map(l => ({
      accNo: l.accNo.trim(), toAccountRate: 1, description: l.description.trim(),
      dr: (toCents(l.dr) ?? 0) / 100, cr: (toCents(l.cr) ?? 0) / 100,
      taxCode: l.taxCode.trim(), deptNo: l.deptNo.trim(), inclusiveTax: false,
    })),
    autoFillOption: { taxCode: false, tariffCode: false },
    saveApprove: null,
  }
}

const str = (v: unknown) => (typeof v === 'string' ? v : '')
const amount = (v: unknown) => (typeof v === 'number' && v > 0 ? v.toFixed(2) : '')

export function fromPayload(p: unknown, today: string): JournalFormState {
  if (p === null || typeof p !== 'object') return emptyJournal(today)
  const o = p as { master?: Record<string, unknown>; details?: unknown }
  const m = o.master ?? {}
  const details = Array.isArray(o.details) ? o.details as Record<string, unknown>[] : []
  const lines = details.map(l => ({
    accNo: str(l.accNo), description: str(l.description), dr: amount(l.dr), cr: amount(l.cr),
    taxCode: str(l.taxCode), deptNo: str(l.deptNo),
  }))
  while (lines.length < 2) lines.push(emptyLine())
  return {
    docDate: str(m.docDate).slice(0, 10) || today, journalType: str(m.journalType),
    description: str(m.description), note: str(m.note), lines,
  }
}
```

- [ ] **Step 5: Write the status rules**

Create `src/features/accounts/draftStatus.ts`:

```ts
import type { BadgeTone } from '../../shared/components/ui'
import type { AcDraft, DraftStatus } from './types'

export const STATUS_LABEL: Record<DraftStatus, string> = {
  draft: 'Draft',
  submitted: 'Awaiting approval',
  approved: 'Sending',
  pushing: 'Sending',
  posted: 'Posted',
  failed: 'Push failed',
  unknown: 'Checking AutoCount',
  rejected: 'Rejected',
}

export const STATUS_TONE: Record<DraftStatus, BadgeTone> = {
  draft: 'neutral', submitted: 'brand', approved: 'brand', pushing: 'brand',
  posted: 'success', failed: 'danger', unknown: 'brand', rejected: 'danger',
}

type Who = Pick<AcDraft, 'status' | 'created_by' | 'fail_kind'>

/** UI gates only. ac_save_draft / ac_approve / ac_retry enforce the same rules. */
export const canEdit = (d: Who, meId: string | undefined) =>
  d.created_by === meId && (d.status === 'draft' || d.status === 'rejected' || d.status === 'failed')

export const canApprove = (d: Who, meId: string | undefined) => d.status === 'submitted' && d.created_by !== meId

export const canRetry = (d: Who) => d.status === 'failed' && d.fail_kind === 'auth'
```

- [ ] **Step 6: Write the API module**

Create `src/features/accounts/accountsApi.ts`:

```ts
import { supabase } from '../../shared/lib/supabase'
import type { AcDraft, DocType, DraftStatus, MasterKind, MasterRow } from './types'

const DRAFT_COLUMNS = 'id, push_ref, doc_type, status, payload, doc_date, party_code, total, description, created_by, created_at, ' +
  'updated_at, submitted_at, approved_by, approved_at, reject_reason, fail_kind, autocount_doc_no, last_error'

export async function fetchDrafts(opts: { docType?: DocType; statuses?: DraftStatus[]; limit?: number } = {}): Promise<AcDraft[]> {
  let q = supabase.from('ac_drafts').select(DRAFT_COLUMNS).order('updated_at', { ascending: false }).limit(opts.limit ?? 200)
  if (opts.docType) q = q.eq('doc_type', opts.docType)
  if (opts.statuses?.length) q = q.in('status', opts.statuses)
  const { data, error } = await q
  if (error) throw new Error(`Loading documents failed: ${error.message}`)
  return (data ?? []) as unknown as AcDraft[]
}

export async function fetchDraft(id: string): Promise<AcDraft | null> {
  const { data, error } = await supabase.from('ac_drafts').select(DRAFT_COLUMNS).eq('id', id).maybeSingle()
  if (error) throw new Error(`Loading the document failed: ${error.message}`)
  return data as unknown as AcDraft | null
}

export interface SaveInput {
  id: string
  docType: DocType
  payload: Record<string, unknown>
  docDate: string
  partyCode: string | null
  total: number
  description: string
}

const rpc = async (fn: string, args: Record<string, unknown>): Promise<void> => {
  const { error } = await supabase.rpc(fn, args)
  if (error) throw new Error(error.message)
}

export const saveDraft = (i: SaveInput) => rpc('ac_save_draft', {
  p_id: i.id, p_doc_type: i.docType, p_payload: i.payload, p_doc_date: i.docDate,
  p_party_code: i.partyCode, p_total: i.total, p_description: i.description,
})
export const submitDraft = (id: string) => rpc('ac_submit', { p_id: id })
export const approveDraft = (id: string) => rpc('ac_approve', { p_id: id })
export const rejectDraft = (id: string, reason: string) => rpc('ac_reject', { p_id: id, p_reason: reason })
export const retryDraft = (id: string) => rpc('ac_retry', { p_id: id })

export async function fetchMaster(kind: MasterKind, activeOnly = true): Promise<MasterRow[]> {
  let q = supabase.from('ac_master').select('kind, code, name, is_active, source').eq('kind', kind).order('code').limit(5000)
  if (activeOnly) q = q.eq('is_active', true)
  const { data, error } = await q
  if (error) throw new Error(`Loading ${kind} list failed: ${error.message}`)
  return (data ?? []) as MasterRow[]
}

export async function saveManual(kind: MasterKind, code: string, name: string): Promise<void> {
  const { error } = await supabase.from('ac_master')
    .upsert({ kind, code: code.trim(), name: name.trim(), source: 'manual', is_active: true }, { onConflict: 'kind,code' })
  if (error) throw new Error(error.message)
}

export async function deleteManual(kind: MasterKind, code: string): Promise<void> {
  const { error } = await supabase.from('ac_master').delete().eq('kind', kind).eq('code', code).eq('source', 'manual')
  if (error) throw new Error(error.message)
}

/** How many active rows each synced list holds, and when the newest row was copied. */
export async function fetchSyncSummary(kinds: readonly MasterKind[]): Promise<{ counts: Record<string, number>; lastSync: string | null }> {
  const counts: Record<string, number> = {}
  for (const kind of kinds) {
    const { count, error } = await supabase.from('ac_master').select('code', { count: 'exact', head: true }).eq('kind', kind).eq('is_active', true)
    if (error) throw new Error(error.message)
    counts[kind] = count ?? 0
  }
  const { data } = await supabase.from('ac_master').select('synced_at').eq('source', 'autocount')
    .order('synced_at', { ascending: false }).limit(1)
  return { counts, lastSync: (data?.[0]?.synced_at as string | undefined) ?? null }
}

export async function fetchStaffNames(ids: string[]): Promise<Record<string, string>> {
  const unique = [...new Set(ids.filter(Boolean))]
  if (!unique.length) return {}
  const { data, error } = await supabase.from('staff').select('id, name').in('id', unique)
  if (error) throw new Error(error.message)
  return Object.fromEntries((data ?? []).map(s => [s.id as string, s.name as string]))
}

export type CallResult<T> = { ok: true; data: T } | { ok: false; error: string }

/** POST to the `autocount` Edge Function; a non-2xx answer's reason is in its body. */
export async function callAutocount<T = Record<string, unknown>>(body: Record<string, unknown>): Promise<CallResult<T>> {
  const { data, error } = await supabase.functions.invoke('autocount', { body })
  if (error) {
    let detail = error.message
    const ctx = (error as { context?: Response }).context
    if (ctx && typeof ctx.json === 'function') {
      try {
        const parsed = await ctx.json()
        if (parsed?.error) detail = parsed.error
      } catch {
        // not JSON — keep the generic message
      }
    }
    return { ok: false, error: detail }
  }
  if (data?.error) return { ok: false, error: data.error }
  return { ok: true, data: data as T }
}
```

- [ ] **Step 7: Run the tests and the type check**

Run: `npx vitest run src/features/accounts && npx tsc -b --noEmit`
Expected: PASS (2 files), no type errors.

- [ ] **Step 8: Commit**

```bash
git add src/features/accounts
git commit -m "feat(accounts): journal form model, draft status rules and the Accounts API module"
```

---

### Task 9: Journal form page

**Files:**
- Create: `src/features/accounts/DraftStatusBadge.tsx`, `src/features/accounts/JournalForm.tsx`
- Test: `src/features/accounts/JournalForm.test.tsx`

**Interfaces:**
- Consumes: Task 8's `journal.ts`, `draftStatus.ts`, `accountsApi.ts`, `types.ts`; `useAuth` from `src/features/auth/AuthContext` (`staff.id`); `businessDateMYT` from `src/shared/lib/procurement`; `Badge`, `Button`, `ButtonLink`, `Card`, `PageHeader` from `src/shared/components/ui`.
- Produces: default export `JournalFormPage` (routes `/accounts/journal/new` and `/accounts/journal/:id`); `DraftStatusBadge({ status })`.
- Input labels the test relies on: `Date`, `Journal type`, `Description`, `Line N account`, `Line N debit`, `Line N credit`; buttons `Save draft`, `Submit for approval`, `Add line`.

- [ ] **Step 1: Write the failing test**

Create `src/features/accounts/JournalForm.test.tsx`:

```tsx
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import type { AcDraft } from './types'

const api = vi.hoisted(() => ({
  fetchDraft: vi.fn(),
  fetchMaster: vi.fn(),
  saveDraft: vi.fn(),
  submitDraft: vi.fn(),
}))
vi.mock('./accountsApi', () => api)
vi.mock('../auth/AuthContext', () => ({ useAuth: () => ({ staff: { id: 'me' } }) }))

import JournalFormPage from './JournalForm'

const show = (path: string) => render(
  <MemoryRouter initialEntries={[path]}>
    <Routes>
      <Route path="/accounts/journal/new" element={<JournalFormPage />} />
      <Route path="/accounts/journal/:id" element={<JournalFormPage />} />
      <Route path="/accounts/journal" element={<p>journal list</p>} />
    </Routes>
  </MemoryRouter>,
)

const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })

beforeEach(() => {
  api.fetchMaster.mockImplementation(async (kind: string) =>
    kind === 'journal_type' ? [{ kind, code: 'GENERAL', name: 'General', is_active: true, source: 'manual' }]
      : kind === 'account' ? [
          { kind, code: '904-0000', name: 'SALARIES', is_active: true, source: 'autocount' },
          { kind, code: '410-0000', name: 'ACCRUALS', is_active: true, source: 'autocount' },
        ]
      : [])
  api.saveDraft.mockResolvedValue(undefined)
  api.submitDraft.mockResolvedValue(undefined)
})
afterEach(() => { cleanup(); vi.clearAllMocks() })

const fill = async () => {
  await screen.findByRole('option', { name: 'GENERAL — General' })
  type('Journal type', 'GENERAL')
  type('Description', 'December accrual')
  type('Line 1 account', '904-0000')
  type('Line 1 debit', '100')
  type('Line 2 account', '410-0000')
}

describe('JournalFormPage', () => {
  it('shows what is wrong and saves nothing when the entry does not balance', async () => {
    show('/accounts/journal/new')
    await fill()
    type('Line 2 credit', '90')
    fireEvent.click(screen.getByRole('button', { name: 'Submit for approval' }))
    expect(await screen.findByText('Debits and credits differ by 10.00')).toBeTruthy()
    expect(api.saveDraft).not.toHaveBeenCalled()
  })

  it('saves and submits a balanced entry, then returns to the list', async () => {
    show('/accounts/journal/new')
    await fill()
    type('Line 2 credit', '100')
    fireEvent.click(screen.getByRole('button', { name: 'Submit for approval' }))
    await waitFor(() => expect(api.submitDraft).toHaveBeenCalledTimes(1))
    const saved = api.saveDraft.mock.calls[0][0]
    expect(saved.docType).toBe('journal')
    expect(saved.total).toBe(100)
    expect(saved.description).toBe('December accrual')
    expect(saved.payload.details).toHaveLength(2)
    expect(api.submitDraft).toHaveBeenCalledWith(saved.id)
    expect(await screen.findByText('journal list')).toBeTruthy()
  })

  it('saves a draft without checking that it balances', async () => {
    show('/accounts/journal/new')
    await fill()
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }))
    await waitFor(() => expect(api.saveDraft).toHaveBeenCalledTimes(1))
    expect(api.submitDraft).not.toHaveBeenCalled()
  })

  it('shows a posted document read-only with its AutoCount number', async () => {
    const posted = {
      id: 'd1', status: 'posted', created_by: 'me', doc_type: 'journal', fail_kind: null, autocount_doc_no: 'JV-000140',
      reject_reason: null, last_error: null,
      payload: { master: { docDate: '2026-12-09', journalType: 'GENERAL', description: 'Done' }, details: [{ accNo: '904-0000', dr: 5 }, { accNo: '410-0000', cr: 5 }] },
    } as unknown as AcDraft
    api.fetchDraft.mockResolvedValue(posted)
    show('/accounts/journal/d1')
    expect(await screen.findByText('JV-000140')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Submit for approval' })).toBeNull()
    expect((screen.getByLabelText('Description') as HTMLInputElement).disabled).toBe(true)
  })

  it('shows why a document was rejected and lets its author edit it', async () => {
    api.fetchDraft.mockResolvedValue({
      id: 'd2', status: 'rejected', created_by: 'me', doc_type: 'journal', fail_kind: null, autocount_doc_no: null,
      reject_reason: 'Wrong account', last_error: null,
      payload: { master: { docDate: '2026-12-09', journalType: 'GENERAL', description: 'Fix me' }, details: [] },
    } as unknown as AcDraft)
    show('/accounts/journal/d2')
    expect(await screen.findByText('Wrong account')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Submit for approval' })).toBeTruthy()
  })
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run src/features/accounts/JournalForm.test.tsx`
Expected: FAIL, cannot resolve `./JournalForm`.

- [ ] **Step 3: Write the badge and the page**

Create `src/features/accounts/DraftStatusBadge.tsx`:

```tsx
import { Badge } from '../../shared/components/ui'
import { STATUS_LABEL, STATUS_TONE } from './draftStatus'
import type { DraftStatus } from './types'

export function DraftStatusBadge({ status }: { status: DraftStatus }) {
  return <Badge tone={STATUS_TONE[status]}>{STATUS_LABEL[status]}</Badge>
}
```

Create `src/features/accounts/JournalForm.tsx`:

```tsx
import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext'
import { businessDateMYT } from '../../shared/lib/procurement'
import { Button, ButtonLink, Card, PageHeader } from '../../shared/components/ui'
import { fetchDraft, fetchMaster, saveDraft, submitDraft } from './accountsApi'
import { DraftStatusBadge } from './DraftStatusBadge'
import { canEdit } from './draftStatus'
import {
  emptyJournal, emptyLine, formatCents, fromPayload, journalProblems, journalTotals, toPayload,
  type JournalFormState, type JournalLine,
} from './journal'
import type { AcDraft, MasterRow } from './types'

const INPUT = 'w-full rounded-lg border border-border-mid bg-white px-3 h-10 text-sm text-brown-dark disabled:bg-cream disabled:text-brown-muted'
const LABEL = 'block text-xs font-medium text-brown-muted mb-1'

export default function JournalFormPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { staff } = useAuth()
  const today = useMemo(() => businessDateMYT(new Date()), [])
  const [draftId] = useState(() => id ?? crypto.randomUUID())
  const [draft, setDraft] = useState<AcDraft | null>(null)
  const [form, setForm] = useState<JournalFormState>(() => emptyJournal(today))
  const [accounts, setAccounts] = useState<MasterRow[]>([])
  const [journalTypes, setJournalTypes] = useState<MasterRow[]>([])
  const [departments, setDepartments] = useState<MasterRow[]>([])
  const [taxCodes, setTaxCodes] = useState<MasterRow[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [problems, setProblems] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    ;(async () => {
      try {
        const [acc, deb, cred, jt, dept, tax, existing] = await Promise.all([
          fetchMaster('account'), fetchMaster('debtor'), fetchMaster('creditor'), fetchMaster('journal_type'),
          fetchMaster('department'), fetchMaster('tax_code'), id ? fetchDraft(id) : Promise.resolve(null),
        ])
        if (!alive) return
        setAccounts([...acc, ...deb, ...cred])
        setJournalTypes(jt)
        setDepartments(dept)
        setTaxCodes(tax)
        if (id && !existing) setError('This document does not exist.')
        if (existing) { setDraft(existing); setForm(fromPayload(existing.payload, today)) }
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : String(e))
      } finally {
        if (alive) setLoading(false)
      }
    })()
    return () => { alive = false }
  }, [id, today])

  const editable = draft ? canEdit(draft, staff?.id) : !id
  const totals = journalTotals(form.lines)
  const setLine = (i: number, patch: Partial<JournalLine>) =>
    setForm(f => ({ ...f, lines: f.lines.map((l, n) => (n === i ? { ...l, ...patch } : l)) }))

  const save = async (thenSubmit: boolean) => {
    setError(null)
    if (thenSubmit) {
      const found = journalProblems(form)
      setProblems(found)
      if (found.length) return
    } else {
      setProblems([])
    }
    setBusy(true)
    try {
      await saveDraft({
        id: draftId, docType: 'journal', payload: toPayload(form), docDate: form.docDate || today,
        partyCode: null, total: totals.dr / 100, description: form.description.trim(),
      })
      if (thenSubmit) await submitDraft(draftId)
      navigate('/accounts/journal')
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  if (loading) return <p className="text-sm text-brown-muted">Loading…</p>

  return (
    <div>
      <PageHeader
        eyebrow="Accounts"
        title={id ? 'Journal entry' : 'New journal entry'}
        subtitle={draft?.autocount_doc_no ? <>AutoCount no. <strong>{draft.autocount_doc_no}</strong></> : 'Saved in Craft OS until someone approves it'}
        actions={<>{draft && <DraftStatusBadge status={draft.status} />}<ButtonLink to="/accounts/journal" variant="ghost">Back</ButtonLink></>}
      />

      {draft?.status === 'rejected' && draft.reject_reason && (
        <Card className="mb-4 border border-bad/25"><p className="text-sm text-bad"><strong>Rejected:</strong> <span>{draft.reject_reason}</span></p></Card>
      )}
      {draft && (draft.status === 'failed' || draft.status === 'unknown') && draft.last_error && (
        <Card className="mb-4 border border-bad/25"><p className="text-sm text-bad"><strong>AutoCount said:</strong> <span>{draft.last_error}</span></p></Card>
      )}
      {error && <Card className="mb-4 border border-bad/25"><p className="text-sm text-bad">{error}</p></Card>}

      <Card className="mb-4">
        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <label className={LABEL} htmlFor="jf-date">Date</label>
            <input id="jf-date" type="date" className={INPUT} disabled={!editable} value={form.docDate}
              onChange={e => setForm(f => ({ ...f, docDate: e.target.value }))} />
          </div>
          <div>
            <label className={LABEL} htmlFor="jf-type">Journal type</label>
            <select id="jf-type" className={INPUT} disabled={!editable} value={form.journalType}
              onChange={e => setForm(f => ({ ...f, journalType: e.target.value }))}>
              <option value="">Select…</option>
              {journalTypes.map(t => <option key={t.code} value={t.code}>{`${t.code} — ${t.name}`}</option>)}
              {form.journalType && !journalTypes.some(t => t.code === form.journalType) && <option value={form.journalType}>{form.journalType}</option>}
            </select>
          </div>
          <div>
            <label className={LABEL} htmlFor="jf-desc">Description</label>
            <input id="jf-desc" className={INPUT} maxLength={80} disabled={!editable} value={form.description}
              onChange={e => setForm(f => ({ ...f, description: e.target.value }))} />
          </div>
        </div>
        <div className="mt-4">
          <label className={LABEL} htmlFor="jf-note">Note (optional)</label>
          <textarea id="jf-note" className={`${INPUT} h-20 py-2`} disabled={!editable} value={form.note}
            onChange={e => setForm(f => ({ ...f, note: e.target.value }))} />
        </div>
      </Card>

      <Card padded={false} className="mb-4 overflow-x-auto">
        <datalist id="jf-accounts">{accounts.map(a => <option key={`${a.kind}-${a.code}`} value={a.code}>{a.name}</option>)}</datalist>
        <datalist id="jf-depts">{departments.map(d => <option key={d.code} value={d.code}>{d.name}</option>)}</datalist>
        <datalist id="jf-tax">{taxCodes.map(t => <option key={t.code} value={t.code}>{t.name}</option>)}</datalist>
        <table className="w-full text-sm min-w-[720px]">
          <thead>
            <tr className="text-left text-xs text-brown-muted border-b border-border-mid">
              <th className="p-3 w-44">Account</th><th className="p-3">Description</th><th className="p-3 w-28">Dept</th>
              <th className="p-3 w-24">Tax</th><th className="p-3 w-32 text-right">Debit</th><th className="p-3 w-32 text-right">Credit</th><th className="p-3 w-10" />
            </tr>
          </thead>
          <tbody>
            {form.lines.map((l, i) => (
              <tr key={i} className="border-b border-border-mid/60">
                <td className="p-2">
                  <input aria-label={`Line ${i + 1} account`} list="jf-accounts" className={INPUT} disabled={!editable} value={l.accNo}
                    onChange={e => setLine(i, { accNo: e.target.value })} />
                  <p className="text-[11px] text-brown-muted mt-0.5 truncate">{accounts.find(a => a.code === l.accNo)?.name ?? ''}</p>
                </td>
                <td className="p-2 align-top"><input aria-label={`Line ${i + 1} description`} className={INPUT} maxLength={100} disabled={!editable} value={l.description} onChange={e => setLine(i, { description: e.target.value })} /></td>
                <td className="p-2 align-top"><input aria-label={`Line ${i + 1} department`} list="jf-depts" className={INPUT} disabled={!editable} value={l.deptNo} onChange={e => setLine(i, { deptNo: e.target.value })} /></td>
                <td className="p-2 align-top"><input aria-label={`Line ${i + 1} tax code`} list="jf-tax" className={INPUT} disabled={!editable} value={l.taxCode} onChange={e => setLine(i, { taxCode: e.target.value })} /></td>
                <td className="p-2 align-top"><input aria-label={`Line ${i + 1} debit`} inputMode="decimal" className={`${INPUT} text-right`} disabled={!editable} value={l.dr} onChange={e => setLine(i, { dr: e.target.value })} /></td>
                <td className="p-2 align-top"><input aria-label={`Line ${i + 1} credit`} inputMode="decimal" className={`${INPUT} text-right`} disabled={!editable} value={l.cr} onChange={e => setLine(i, { cr: e.target.value })} /></td>
                <td className="p-2 align-top">
                  {editable && form.lines.length > 2 && (
                    <button type="button" aria-label={`Remove line ${i + 1}`} className="h-10 px-2 text-brown-muted hover:text-bad"
                      onClick={() => setForm(f => ({ ...f, lines: f.lines.filter((_, n) => n !== i) }))}>×</button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td className="p-3" colSpan={4}>
                {editable && <Button variant="secondary" size="sm" onClick={() => setForm(f => ({ ...f, lines: [...f.lines, emptyLine()] }))}>Add line</Button>}
              </td>
              <td className="p-3 text-right font-medium">{formatCents(totals.dr)}</td>
              <td className="p-3 text-right font-medium">{formatCents(totals.cr)}</td>
              <td />
            </tr>
          </tfoot>
        </table>
      </Card>

      {problems.length > 0 && (
        <Card className="mb-4 border border-bad/25">
          <ul className="text-sm text-bad list-disc pl-5">{problems.map(p => <li key={p}>{p}</li>)}</ul>
        </Card>
      )}

      {editable && (
        <div className="flex gap-3 justify-end">
          <Button variant="secondary" disabled={busy} onClick={() => save(false)}>Save draft</Button>
          <Button disabled={busy} onClick={() => save(true)}>Submit for approval</Button>
        </div>
      )}
    </div>
  )
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run src/features/accounts/JournalForm.test.tsx && npx tsc -b --noEmit`
Expected: PASS (5 tests), no type errors.

- [ ] **Step 5: Commit**

```bash
git add src/features/accounts/DraftStatusBadge.tsx src/features/accounts/JournalForm.tsx src/features/accounts/JournalForm.test.tsx
git commit -m "feat(accounts): journal entry form with draft, submit and read-only states"
```

---

### Task 10: Approvals page

**Files:**
- Create: `src/features/accounts/Approvals.tsx`
- Test: `src/features/accounts/Approvals.test.tsx`

**Interfaces:**
- Consumes: `fetchDrafts`, `fetchStaffNames`, `approveDraft`, `rejectDraft`, `retryDraft`, `callAutocount` from `accountsApi.ts`; `canApprove`, `canRetry` from `draftStatus.ts`; `formatCents` from `journal.ts`; `useAuth`.
- Produces: default export `ApprovalsPage` (route `/accounts/approvals`).
- Behaviour: Approve calls `approveDraft(id)` then `callAutocount({ action: 'push', draftId: id })`. A push that does not answer `posted` is reported on the page; the cron job retries what can be retried.

- [ ] **Step 1: Write the failing test**

Create `src/features/accounts/Approvals.test.tsx`:

```tsx
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import type { AcDraft } from './types'

const api = vi.hoisted(() => ({
  fetchDrafts: vi.fn(),
  fetchStaffNames: vi.fn(),
  approveDraft: vi.fn(),
  rejectDraft: vi.fn(),
  retryDraft: vi.fn(),
  callAutocount: vi.fn(),
}))
vi.mock('./accountsApi', () => api)
vi.mock('../auth/AuthContext', () => ({ useAuth: () => ({ staff: { id: 'owner' } }) }))

import ApprovalsPage from './Approvals'

const draft = (over: Partial<AcDraft>): AcDraft => ({
  id: 'd1', push_ref: 'CO-1', doc_type: 'journal', status: 'submitted', doc_date: '2026-12-09', party_code: null,
  total: 100, description: 'December accrual', created_by: 'acct', created_at: '', updated_at: '', submitted_at: '',
  approved_by: null, approved_at: null, reject_reason: null, fail_kind: null, autocount_doc_no: null, last_error: null,
  payload: { master: {}, details: [{ accNo: '904-0000', description: 'Salaries', dr: 100, cr: 0 }, { accNo: '410-0000', description: 'Accruals', dr: 0, cr: 100 }] },
  ...over,
})

beforeEach(() => {
  api.fetchStaffNames.mockResolvedValue({ acct: 'Aina', owner: 'Eric' })
  api.approveDraft.mockResolvedValue(undefined)
  api.rejectDraft.mockResolvedValue(undefined)
  api.retryDraft.mockResolvedValue(undefined)
  api.callAutocount.mockResolvedValue({ ok: true, data: { outcome: 'posted' } })
})
afterEach(() => { cleanup(); vi.clearAllMocks() })

const show = () => render(<MemoryRouter><ApprovalsPage /></MemoryRouter>)

describe('ApprovalsPage', () => {
  it('shows the lines and who entered the document', async () => {
    api.fetchDrafts.mockResolvedValue([draft({})])
    show()
    expect(await screen.findByText('December accrual')).toBeTruthy()
    expect(screen.getByText('Entered by Aina')).toBeTruthy()
    expect(screen.getByText('904-0000')).toBeTruthy()
  })

  it('approves, sends to AutoCount and reloads', async () => {
    api.fetchDrafts.mockResolvedValue([draft({})])
    show()
    fireEvent.click(await screen.findByRole('button', { name: 'Approve' }))
    await waitFor(() => expect(api.callAutocount).toHaveBeenCalledWith({ action: 'push', draftId: 'd1' }))
    expect(api.approveDraft).toHaveBeenCalledWith('d1')
    await waitFor(() => expect(api.fetchDrafts).toHaveBeenCalledTimes(2))
  })

  it('says so when the approved document did not reach AutoCount yet', async () => {
    api.fetchDrafts.mockResolvedValue([draft({})])
    api.callAutocount.mockResolvedValue({ ok: true, data: { outcome: 'unknown' } })
    show()
    fireEvent.click(await screen.findByRole('button', { name: 'Approve' }))
    expect(await screen.findByText(/Approved\. AutoCount has not confirmed it yet/)).toBeTruthy()
  })

  it('offers no approval of a document you entered yourself', async () => {
    api.fetchDrafts.mockResolvedValue([draft({ created_by: 'owner' })])
    show()
    expect(await screen.findByText('You entered this, so someone else must approve it.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull()
  })

  it('needs a reason to reject', async () => {
    api.fetchDrafts.mockResolvedValue([draft({})])
    show()
    fireEvent.click(await screen.findByRole('button', { name: 'Reject' }))
    const box = screen.getByLabelText('Reason for rejecting')
    const confirm = screen.getByRole('button', { name: 'Confirm reject' }) as HTMLButtonElement
    expect(confirm.disabled).toBe(true)
    fireEvent.change(box, { target: { value: 'Wrong account' } })
    fireEvent.click(confirm)
    await waitFor(() => expect(api.rejectDraft).toHaveBeenCalledWith('d1', 'Wrong account'))
  })

  it('offers Retry for a push that failed on the API key, and shows what AutoCount said', async () => {
    api.fetchDrafts.mockResolvedValue([draft({ id: 'd9', status: 'failed', fail_kind: 'auth', last_error: '401 Unauthorized.' })])
    show()
    const card = (await screen.findByText('401 Unauthorized.')).closest('[data-draft]') as HTMLElement
    fireEvent.click(within(card).getByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(api.retryDraft).toHaveBeenCalledWith('d9'))
    await waitFor(() => expect(api.callAutocount).toHaveBeenCalledWith({ action: 'push', draftId: 'd9' }))
  })
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run src/features/accounts/Approvals.test.tsx`
Expected: FAIL, cannot resolve `./Approvals`.

- [ ] **Step 3: Write the page**

Create `src/features/accounts/Approvals.tsx`:

```tsx
import { useCallback, useEffect, useState } from 'react'
import { useAuth } from '../auth/AuthContext'
import { Button, Card, PageHeader } from '../../shared/components/ui'
import { approveDraft, callAutocount, fetchDrafts, fetchStaffNames, rejectDraft, retryDraft } from './accountsApi'
import { DraftStatusBadge } from './DraftStatusBadge'
import { canApprove, canRetry } from './draftStatus'
import { formatCents } from './journal'
import type { AcDraft } from './types'

const TYPE_LABEL: Record<AcDraft['doc_type'], string> = {
  journal: 'Journal entry', receipt: 'Receipt', payment: 'Payment', purchase_invoice: 'Purchase invoice',
  quotation: 'Quotation', invoice: 'Invoice', credit_note: 'Credit note', knock_off: 'Knock-off',
}

const PUSH_NOTE: Record<string, string> = {
  failed_validation: 'Approved, but AutoCount refused it. It went back to the person who entered it.',
  failed_auth: 'Approved, but AutoCount refused the API key. Check Accounts Settings, then press Retry.',
  rate_limited: 'Approved. AutoCount is busy; it will be sent within 5 minutes.',
  unknown: 'Approved. AutoCount has not confirmed it yet; Craft OS checks again within 5 minutes and never sends it twice.',
}

type Line = { accNo?: string; description?: string; dr?: number; cr?: number }

export default function ApprovalsPage() {
  const { staff } = useAuth()
  const [rows, setRows] = useState<AcDraft[]>([])
  const [names, setNames] = useState<Record<string, string>>({})
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [rejecting, setRejecting] = useState<string | null>(null)
  const [reason, setReason] = useState('')
  const [note, setNote] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const list = await fetchDrafts({ statuses: ['submitted', 'failed', 'unknown'] })
      setRows(list)
      setNames(await fetchStaffNames(list.map(d => d.created_by)))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  const act = async (id: string, step: () => Promise<void>, push: boolean) => {
    setBusyId(id); setError(null); setNote(null)
    try {
      await step()
      if (push) {
        const r = await callAutocount<{ outcome: string }>({ action: 'push', draftId: id })
        if (!r.ok) setNote(`Approved. Sending failed for now (${r.error}); it will be retried within 5 minutes.`)
        else if (r.data.outcome !== 'posted') setNote(PUSH_NOTE[r.data.outcome] ?? null)
      }
      setRejecting(null); setReason('')
      await load()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div>
      <PageHeader eyebrow="Accounts" title="Approvals" subtitle="Nothing reaches AutoCount until someone other than its author approves it" />
      {error && <Card className="mb-4 border border-bad/25"><p className="text-sm text-bad">{error}</p></Card>}
      {note && <Card className="mb-4" tone="white"><p className="text-sm text-brown-dark">{note}</p></Card>}
      {loading && <p className="text-sm text-brown-muted">Loading…</p>}
      {!loading && rows.length === 0 && <Card><p className="text-sm text-brown-muted">Nothing is waiting.</p></Card>}

      <div className="space-y-4">
        {rows.map(d => {
          const lines = (Array.isArray(d.payload.details) ? d.payload.details : []) as Line[]
          const mine = d.created_by === staff?.id
          return (
            <Card key={d.id} data-draft={d.id}>
              <div className="flex items-start justify-between gap-3 flex-wrap">
                <div>
                  <p className="text-xs text-brown-muted">{TYPE_LABEL[d.doc_type]} · {d.doc_date}</p>
                  <p className="text-base font-medium text-brown-dark">{d.description || '(no description)'}</p>
                  <p className="text-xs text-brown-muted">{`Entered by ${names[d.created_by] ?? 'someone'}`}</p>
                </div>
                <div className="text-right">
                  <DraftStatusBadge status={d.status} />
                  <p className="text-lg font-semibold text-brown-dark mt-1">RM {formatCents(Math.round(d.total * 100))}</p>
                </div>
              </div>

              {lines.length > 0 && (
                <table className="w-full text-sm mt-3">
                  <tbody>
                    {lines.map((l, i) => (
                      <tr key={i} className="border-t border-border-mid/60">
                        <td className="py-1.5 pr-3 w-32 font-mono text-xs">{l.accNo}</td>
                        <td className="py-1.5 pr-3 text-brown-muted">{l.description}</td>
                        <td className="py-1.5 pr-3 w-28 text-right">{l.dr ? formatCents(Math.round(l.dr * 100)) : ''}</td>
                        <td className="py-1.5 w-28 text-right">{l.cr ? formatCents(Math.round(l.cr * 100)) : ''}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

              {d.last_error && <p className="text-sm text-bad mt-3">{d.last_error}</p>}

              {d.status === 'submitted' && mine && (
                <p className="text-sm text-brown-muted mt-3">You entered this, so someone else must approve it.</p>
              )}

              <div className="flex gap-2 justify-end mt-4 flex-wrap">
                {canRetry(d) && <Button disabled={busyId === d.id} onClick={() => act(d.id, () => retryDraft(d.id), true)}>Retry</Button>}
                {canApprove(d, staff?.id) && rejecting !== d.id && (
                  <>
                    <Button variant="secondary" disabled={busyId === d.id} onClick={() => { setRejecting(d.id); setReason('') }}>Reject</Button>
                    <Button disabled={busyId === d.id} onClick={() => act(d.id, () => approveDraft(d.id), true)}>Approve</Button>
                  </>
                )}
              </div>

              {rejecting === d.id && (
                <div className="mt-3">
                  <label className="block text-xs font-medium text-brown-muted mb-1" htmlFor={`rej-${d.id}`}>Reason for rejecting</label>
                  <textarea id={`rej-${d.id}`} className="w-full rounded-lg border border-border-mid px-3 py-2 text-sm" maxLength={500}
                    value={reason} onChange={e => setReason(e.target.value)} />
                  <div className="flex gap-2 justify-end mt-2">
                    <Button variant="ghost" onClick={() => setRejecting(null)}>Cancel</Button>
                    <Button variant="danger" disabled={!reason.trim() || busyId === d.id}
                      onClick={() => act(d.id, () => rejectDraft(d.id, reason.trim()), false)}>Confirm reject</Button>
                  </div>
                </div>
              )}
            </Card>
          )
        })}
      </div>
    </div>
  )
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run src/features/accounts/Approvals.test.tsx && npx tsc -b --noEmit`
Expected: PASS (6 tests), no type errors.

- [ ] **Step 5: Commit**

```bash
git add src/features/accounts/Approvals.tsx src/features/accounts/Approvals.test.tsx
git commit -m "feat(accounts): approvals page with approve, reject and retry"
```

---

### Task 11: Journal list, Overview, Accounts Settings and routes

**Files:**
- Create: `src/features/accounts/overview.ts`, `src/features/accounts/JournalList.tsx`, `src/features/accounts/AccountsOverview.tsx`, `src/features/accounts/AccountsSettings.tsx`
- Test: `src/features/accounts/overview.test.ts`
- Modify: `src/App.tsx` (imports near the other feature imports; routes after the `/pos/einvoice` route)

**Interfaces:**
- Consumes: Tasks 8 to 10.
- Produces: `overviewCounts(drafts: AcDraft[], meId: string | undefined, today: string): { mine: number; awaiting: number; failed: number; postedToday: number }`; `type ListFilter = 'all' | 'mine' | 'awaiting' | 'failed' | 'posted'`; `filterDrafts(drafts, filter, meId, today): AcDraft[]`; `hasKeyProblem(drafts: AcDraft[]): boolean`; pages `JournalListPage`, `AccountsOverviewPage`, `AccountsSettingsPage` (default exports).
- Routes: `/accounts`, `/accounts/journal` (accepts `?show=mine|awaiting|failed|posted`), `/accounts/journal/new`, `/accounts/journal/:id`, `/accounts/approvals`, `/accounts/settings`.

- [ ] **Step 1: Write the failing test**

Create `src/features/accounts/overview.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { filterDrafts, hasKeyProblem, overviewCounts } from './overview'
import type { AcDraft, DraftStatus } from './types'

const d = (id: string, status: DraftStatus, created_by: string, updated_at = '2026-12-09T02:00:00Z') =>
  ({ id, status, created_by, updated_at }) as AcDraft

const drafts = [
  d('a', 'draft', 'me'), d('b', 'rejected', 'me'), d('c', 'draft', 'other'),
  d('e', 'submitted', 'me'), d('f', 'submitted', 'other'),
  d('g', 'failed', 'other'), d('h', 'unknown', 'me'),
  d('i', 'posted', 'me', '2026-12-08T20:00:00Z'),   // 04:00 on the 9th in Malaysia
  d('j', 'posted', 'me', '2026-12-08T10:00:00Z'),   // 18:00 on the 8th in Malaysia
]

describe('overviewCounts', () => {
  it('counts my drafts, what awaits approval, failed pushes and what was posted today in Malaysia', () => {
    expect(overviewCounts(drafts, 'me', '2026-12-09')).toEqual({ mine: 2, awaiting: 2, failed: 2, postedToday: 1 })
  })
})

describe('filterDrafts', () => {
  it('returns the rows behind each counter', () => {
    const ids = (f: Parameters<typeof filterDrafts>[1]) => filterDrafts(drafts, f, 'me', '2026-12-09').map(x => x.id)
    expect(ids('mine')).toEqual(['a', 'b'])
    expect(ids('awaiting')).toEqual(['e', 'f'])
    expect(ids('failed')).toEqual(['g', 'h'])
    expect(ids('posted')).toEqual(['i'])
    expect(ids('all')).toHaveLength(9)
  })
})

describe('hasKeyProblem', () => {
  it('is true only while a push is stopped on the API key', () => {
    expect(hasKeyProblem(drafts)).toBe(false)
    expect(hasKeyProblem([{ ...d('k', 'failed', 'me'), fail_kind: 'validation' } as AcDraft])).toBe(false)
    expect(hasKeyProblem([{ ...d('k', 'failed', 'me'), fail_kind: 'auth' } as AcDraft])).toBe(true)
  })
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run src/features/accounts/overview.test.ts`
Expected: FAIL, cannot resolve `./overview`.

- [ ] **Step 3: Write the counters**

Create `src/features/accounts/overview.ts`:

```ts
import type { AcDraft } from './types'

export type ListFilter = 'all' | 'mine' | 'awaiting' | 'failed' | 'posted'

/** The calendar day in Malaysia (UTC+8, no DST) of an ISO timestamp. */
const dayMYT = (iso: string) => new Date(new Date(iso).getTime() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10)

export function filterDrafts(drafts: AcDraft[], filter: ListFilter, meId: string | undefined, today: string): AcDraft[] {
  switch (filter) {
    case 'mine': return drafts.filter(d => d.created_by === meId && (d.status === 'draft' || d.status === 'rejected'))
    case 'awaiting': return drafts.filter(d => d.status === 'submitted')
    case 'failed': return drafts.filter(d => d.status === 'failed' || d.status === 'unknown')
    case 'posted': return drafts.filter(d => d.status === 'posted' && dayMYT(d.updated_at) === today)
    default: return drafts
  }
}

export function overviewCounts(drafts: AcDraft[], meId: string | undefined, today: string) {
  const n = (f: ListFilter) => filterDrafts(drafts, f, meId, today).length
  return { mine: n('mine'), awaiting: n('awaiting'), failed: n('failed'), postedToday: n('posted') }
}

/** AutoCount refused the API key on some push: nothing more will post until the key is fixed. */
export const hasKeyProblem = (drafts: AcDraft[]) => drafts.some(d => d.status === 'failed' && d.fail_kind === 'auth')
```

- [ ] **Step 4: Write the three pages**

Create `src/features/accounts/AccountsOverview.tsx`:

```tsx
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext'
import { businessDateMYT } from '../../shared/lib/procurement'
import { ButtonLink, Card, PageHeader } from '../../shared/components/ui'
import { fetchDrafts } from './accountsApi'
import { hasKeyProblem, overviewCounts } from './overview'
import type { AcDraft } from './types'

export default function AccountsOverviewPage() {
  const { staff } = useAuth()
  const today = useMemo(() => businessDateMYT(new Date()), [])
  const [drafts, setDrafts] = useState<AcDraft[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    fetchDrafts({ limit: 1000 }).then(setDrafts).catch(e => setError(e instanceof Error ? e.message : String(e)))
  }, [])

  const c = overviewCounts(drafts ?? [], staff?.id, today)
  const tiles = [
    { label: 'My drafts', value: c.mine, to: '/accounts/journal?show=mine' },
    { label: 'Awaiting approval', value: c.awaiting, to: '/accounts/journal?show=awaiting' },
    { label: 'Push failed', value: c.failed, to: '/accounts/journal?show=failed' },
    { label: 'Posted today', value: c.postedToday, to: '/accounts/journal?show=posted' },
  ]

  return (
    <div>
      <PageHeader eyebrow="Accounts" title="Overview" subtitle="Documents entered here are approved, then posted to AutoCount"
        actions={<ButtonLink to="/accounts/journal/new">New journal entry</ButtonLink>} />
      {error && <Card className="mb-4 border border-bad/25"><p className="text-sm text-bad">{error}</p></Card>}
      {hasKeyProblem(drafts ?? []) && (
        <Card className="mb-4 border border-bad/25">
          <p className="text-sm text-bad"><strong>AutoCount API key problem.</strong> AutoCount refused the key, so approved documents are not being posted. An approver should check Accounts Settings, then press Retry on Approvals.</p>
        </Card>
      )}
      <div className="grid gap-4 grid-cols-2 lg:grid-cols-4">
        {tiles.map(t => (
          <Link key={t.label} to={t.to}>
            <Card className="hover:shadow-card">
              <p className="text-xs text-brown-muted">{t.label}</p>
              <p className="text-3xl font-semibold text-brown-dark mt-1">{drafts ? t.value : '–'}</p>
            </Card>
          </Link>
        ))}
      </div>
    </div>
  )
}
```

Create `src/features/accounts/JournalList.tsx`:

```tsx
import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext'
import { businessDateMYT } from '../../shared/lib/procurement'
import { Badge, ButtonLink, Card, PageHeader } from '../../shared/components/ui'
import { callAutocount, fetchDrafts } from './accountsApi'
import { DraftStatusBadge } from './DraftStatusBadge'
import { formatCents } from './journal'
import { filterDrafts, type ListFilter } from './overview'
import type { AcDraft, LiveRow } from './types'

const FILTERS: { id: ListFilter; label: string }[] = [
  { id: 'all', label: 'All' }, { id: 'mine', label: 'My drafts' }, { id: 'awaiting', label: 'Awaiting approval' },
  { id: 'failed', label: 'Push failed' }, { id: 'posted', label: 'Posted today' },
]

const monthEnd = (month: string) => {
  const [y, m] = month.split('-').map(Number)
  return `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`
}

export default function JournalListPage() {
  const { staff } = useAuth()
  const [params, setParams] = useSearchParams()
  const today = useMemo(() => businessDateMYT(new Date()), [])
  const show = (FILTERS.find(f => f.id === params.get('show'))?.id ?? 'all') as ListFilter
  const [drafts, setDrafts] = useState<AcDraft[]>([])
  const [month, setMonth] = useState(today.slice(0, 7))
  const [live, setLive] = useState<LiveRow[] | null>(null)
  const [liveError, setLiveError] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    fetchDrafts({ docType: 'journal', limit: 500 }).then(setDrafts).catch(e => setError(e instanceof Error ? e.message : String(e)))
  }, [])

  useEffect(() => {
    let alive = true
    setLive(null); setLiveError(null)
    callAutocount<{ rows: LiveRow[] }>({ action: 'list_documents', docType: 'journal', from: `${month}-01`, to: monthEnd(month), page: 1 })
      .then(r => { if (!alive) return; if (r.ok) setLive(r.data.rows); else setLiveError(r.error) })
    return () => { alive = false }
  }, [month])

  const rows = filterDrafts(drafts, show, staff?.id, today)

  return (
    <div>
      <PageHeader eyebrow="Accounts" title="Journal" subtitle="Journal entries in Craft OS and in AutoCount"
        actions={<ButtonLink to="/accounts/journal/new">New journal entry</ButtonLink>} />
      {error && <Card className="mb-4 border border-bad/25"><p className="text-sm text-bad">{error}</p></Card>}

      <div className="flex gap-2 flex-wrap mb-3">
        {FILTERS.map(f => (
          <button key={f.id} type="button" onClick={() => setParams(f.id === 'all' ? {} : { show: f.id })}
            className={`h-8 px-3 rounded-lg text-xs border ${show === f.id ? 'bg-brown-btn text-white border-brown-btn' : 'bg-white text-brown-muted border-border-mid'}`}>
            {f.label}
          </button>
        ))}
      </div>

      <Card padded={false} className="mb-8 overflow-x-auto">
        <table className="w-full text-sm min-w-[640px]">
          <thead><tr className="text-left text-xs text-brown-muted border-b border-border-mid">
            <th className="p-3 w-28">Date</th><th className="p-3">Description</th><th className="p-3 w-32 text-right">Amount</th>
            <th className="p-3 w-40">Status</th><th className="p-3 w-32">AutoCount no.</th>
          </tr></thead>
          <tbody>
            {rows.map(d => (
              <tr key={d.id} className="border-b border-border-mid/60 hover:bg-cream">
                <td className="p-3">{d.doc_date}</td>
                <td className="p-3"><Link className="text-brown-dark underline-offset-2 hover:underline" to={`/accounts/journal/${d.id}`}>{d.description || '(no description)'}</Link></td>
                <td className="p-3 text-right">{formatCents(Math.round(d.total * 100))}</td>
                <td className="p-3"><DraftStatusBadge status={d.status} /></td>
                <td className="p-3 font-mono text-xs">{d.autocount_doc_no ?? ''}</td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td className="p-4 text-brown-muted" colSpan={5}>No documents here.</td></tr>}
          </tbody>
        </table>
      </Card>

      <div className="flex items-end justify-between gap-3 mb-3 flex-wrap">
        <h2 className="text-base font-medium text-brown-dark">In AutoCount</h2>
        <label className="text-xs text-brown-muted">Month{' '}
          <input type="month" className="ml-1 rounded-lg border border-border-mid h-8 px-2 text-sm" value={month} onChange={e => e.target.value && setMonth(e.target.value)} />
        </label>
      </div>
      <Card padded={false} className="overflow-x-auto">
        {liveError && <p className="p-4 text-sm text-bad">{liveError}</p>}
        {!liveError && live === null && <p className="p-4 text-sm text-brown-muted">Loading from AutoCount…</p>}
        {live && (
          <table className="w-full text-sm min-w-[640px]">
            <thead><tr className="text-left text-xs text-brown-muted border-b border-border-mid">
              <th className="p-3 w-28">Date</th><th className="p-3 w-32">No.</th><th className="p-3">Description</th>
              <th className="p-3 w-32 text-right">Amount</th><th className="p-3 w-36" />
            </tr></thead>
            <tbody>
              {live.map(r => (
                <tr key={r.docNo} className="border-b border-border-mid/60">
                  <td className="p-3">{r.docDate}</td>
                  <td className="p-3 font-mono text-xs">{r.docNo}</td>
                  <td className="p-3">{r.description}</td>
                  <td className="p-3 text-right">{formatCents(Math.round(r.total * 100))}</td>
                  <td className="p-3 space-x-1">
                    {r.cancelled && <Badge tone="danger">Void</Badge>}
                    {r.ref.startsWith('CO-') && <Badge tone="brand">From Craft OS</Badge>}
                  </td>
                </tr>
              ))}
              {live.length === 0 && <tr><td className="p-4 text-brown-muted" colSpan={5}>No journal entries in this month.</td></tr>}
            </tbody>
          </table>
        )}
      </Card>
      <p className="text-xs text-brown-muted mt-2">Shows up to 100 entries per month. To change or void a posted entry, use AutoCount or enter a reversing journal.</p>
    </div>
  )
}
```

Create `src/features/accounts/AccountsSettings.tsx`:

```tsx
import { useCallback, useEffect, useState } from 'react'
import { Button, Card, PageHeader } from '../../shared/components/ui'
import { callAutocount, deleteManual, fetchMaster, fetchSyncSummary, saveManual } from './accountsApi'
import { MANUAL_KINDS, SYNCED_KINDS, type MasterKind, type MasterRow } from './types'

const KIND_LABEL: Record<MasterKind, string> = {
  account: 'Accounts', debtor: 'Customers', creditor: 'Suppliers', product: 'Products', payment_method: 'Payment methods',
  department: 'Departments', location: 'Locations', tax_code: 'Tax codes', journal_type: 'Journal types', credit_term: 'Credit terms',
}

const INPUT = 'rounded-lg border border-border-mid bg-white px-3 h-9 text-sm'

function ManualList({ kind }: { kind: MasterKind }) {
  const [rows, setRows] = useState<MasterRow[]>([])
  const [code, setCode] = useState('')
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(() => fetchMaster(kind, false).then(setRows).catch(e => setError(e instanceof Error ? e.message : String(e))), [kind])
  useEffect(() => { load() }, [load])

  const run = async (step: () => Promise<void>) => {
    setError(null)
    try { await step(); setCode(''); setName(''); await load() } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
  }

  return (
    <Card>
      <h3 className="text-sm font-medium text-brown-dark mb-1">{KIND_LABEL[kind]}</h3>
      <p className="text-xs text-brown-muted mb-3">AutoCount does not share this list. Type each code exactly as it appears in AutoCount.</p>
      {error && <p className="text-sm text-bad mb-2">{error}</p>}
      <ul className="text-sm mb-3">
        {rows.map(r => (
          <li key={r.code} className="flex items-center justify-between border-t border-border-mid/60 py-1.5">
            <span><span className="font-mono text-xs">{r.code}</span> <span className="text-brown-muted">{r.name}</span></span>
            <button type="button" className="text-xs text-brown-muted hover:text-bad" aria-label={`Remove ${r.code}`}
              onClick={() => run(() => deleteManual(kind, r.code))}>Remove</button>
          </li>
        ))}
        {rows.length === 0 && <li className="text-brown-muted border-t border-border-mid/60 py-1.5">None yet.</li>}
      </ul>
      <div className="flex gap-2 flex-wrap">
        <input aria-label={`${KIND_LABEL[kind]} code`} placeholder="Code" className={`${INPUT} w-32`} value={code} onChange={e => setCode(e.target.value)} />
        <input aria-label={`${KIND_LABEL[kind]} name`} placeholder="Name" className={`${INPUT} flex-1 min-w-32`} value={name} onChange={e => setName(e.target.value)} />
        <Button size="sm" variant="secondary" disabled={!code.trim()} onClick={() => run(() => saveManual(kind, code, name))}>Add</Button>
      </div>
    </Card>
  )
}

export default function AccountsSettingsPage() {
  const [summary, setSummary] = useState<{ counts: Record<string, number>; lastSync: string | null } | null>(null)
  const [busy, setBusy] = useState<'test' | 'sync' | null>(null)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)

  const load = useCallback(() => fetchSyncSummary(SYNCED_KINDS).then(setSummary).catch(e => setMessage({ ok: false, text: e instanceof Error ? e.message : String(e) })), [])
  useEffect(() => { load() }, [load])

  const test = async () => {
    setBusy('test'); setMessage(null)
    const r = await callAutocount<{ companyName: string }>({ action: 'test_connection' })
    setMessage(r.ok ? { ok: true, text: `Connected to ${r.data.companyName}` } : { ok: false, text: r.error })
    setBusy(null)
  }

  const sync = async () => {
    setBusy('sync'); setMessage(null)
    const r = await callAutocount<{ counts: Record<string, number>; errors: Record<string, string> }>({ action: 'sync_master' })
    if (!r.ok) setMessage({ ok: false, text: r.error })
    else {
      const failed = Object.entries(r.data.errors)
      setMessage(failed.length
        ? { ok: false, text: `Synced, except: ${failed.map(([k, v]) => `${KIND_LABEL[k as MasterKind] ?? k} (${v})`).join('; ')}` }
        : { ok: true, text: 'Master data is up to date' })
    }
    await load()
    setBusy(null)
  }

  return (
    <div>
      <PageHeader eyebrow="Accounts" title="Accounts Settings" subtitle="The link to AutoCount Cloud Accounting" />
      <Card className="mb-4">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div>
            <h3 className="text-sm font-medium text-brown-dark">AutoCount connection</h3>
            <p className="text-xs text-brown-muted">The API key is kept on the server. It is never shown here.</p>
          </div>
          <div className="flex gap-2">
            <Button variant="secondary" disabled={busy !== null} onClick={test}>{busy === 'test' ? 'Testing…' : 'Test connection'}</Button>
            <Button disabled={busy !== null} onClick={sync}>{busy === 'sync' ? 'Syncing…' : 'Sync now'}</Button>
          </div>
        </div>
        {message && <p className={`text-sm mt-3 ${message.ok ? 'text-ok' : 'text-bad'}`}>{message.text}</p>}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-4">
          {SYNCED_KINDS.map(k => (
            <div key={k}><p className="text-xs text-brown-muted">{KIND_LABEL[k]}</p><p className="text-lg font-semibold text-brown-dark">{summary ? summary.counts[k] ?? 0 : '–'}</p></div>
          ))}
        </div>
        <p className="text-xs text-brown-muted mt-3">
          {summary?.lastSync ? `Last synced ${new Date(summary.lastSync).toLocaleString('en-MY', { timeZone: 'Asia/Kuala_Lumpur' })}. Syncs by itself every night at 3:00 am.` : 'Not synced yet. Press Sync now.'}
        </p>
      </Card>
      <div className="grid gap-4 lg:grid-cols-3">
        {MANUAL_KINDS.map(k => <ManualList key={k} kind={k} />)}
      </div>
    </div>
  )
}
```

- [ ] **Step 5: Add the routes**

In `src/App.tsx`, add with the other feature imports:

```tsx
import AccountsOverviewPage from './features/accounts/AccountsOverview'
import JournalListPage from './features/accounts/JournalList'
import JournalFormPage from './features/accounts/JournalForm'
import ApprovalsPage from './features/accounts/Approvals'
import AccountsSettingsPage from './features/accounts/AccountsSettings'
```

and insert directly after the `/pos/einvoice` `<Route>`:

```tsx
      <Route path="/accounts" element={<ProtectedRoute requireCap="accounts_entry"><AppLayout><AccountsOverviewPage /></AppLayout></ProtectedRoute>} />
      <Route path="/accounts/journal" element={<ProtectedRoute requireCap="accounts_entry"><AppLayout><JournalListPage /></AppLayout></ProtectedRoute>} />
      <Route path="/accounts/journal/new" element={<ProtectedRoute requireCap="accounts_entry"><AppLayout><JournalFormPage /></AppLayout></ProtectedRoute>} />
      <Route path="/accounts/journal/:id" element={<ProtectedRoute requireCap="accounts_entry"><AppLayout><JournalFormPage /></AppLayout></ProtectedRoute>} />
      <Route path="/accounts/approvals" element={<ProtectedRoute requireCap="accounts_approve"><AppLayout><ApprovalsPage /></AppLayout></ProtectedRoute>} />
      <Route path="/accounts/settings" element={<ProtectedRoute requireCap="accounts_approve"><AppLayout><AccountsSettingsPage /></AppLayout></ProtectedRoute>} />
```

- [ ] **Step 6: Run everything**

Run: `npx vitest run && npx tsc -b --noEmit && npm run build`
Expected: the full suite passes, no type errors, the build succeeds.

- [ ] **Step 7: Commit**

```bash
git add src/features/accounts src/App.tsx
git commit -m "feat(accounts): Overview, Journal list, Accounts Settings and routes"
```

---

### Task 12: Live on craft-os-dev against the AutoCount test book

This task needs two things from the owner first. Stop and ask if either is missing:

1. An AutoCount account book named `Craftale TEST` (free mode), separate from the real book 34225.
2. An API key in that book (Settings → API Keys) with **every permission whose name contains `.Get`**, plus `KnockOffEntry.OutstandingTransactions` and `JournalEntry.CreateRecord`. Nothing with Update, Delete, Void or UpdateStatus.

**Files:**
- No new files. Applies Task 2's and Task 7's SQL, deploys the function.

**Interfaces:**
- Consumes: everything above; the Supabase CLI logged in to the account that owns craft-os-dev.
- Produces: Accounts working end to end on dev; a journal entry created through Craft OS visible in the `Craftale TEST` book.

- [ ] **Step 1: Confirm the target is the test book**

Ask the owner for the test book's Account Book ID (the number in the AutoCount address bar). It must not be `34225`. Do not continue if it is.

- [ ] **Step 2: Set the function secrets without showing them**

The owner copies each value in AutoCount (Settings → API Keys → the copy buttons). After each copy, run the matching line; each reads the clipboard and prints nothing but its last line:

```bash
supabase secrets set --project-ref egznnbjmicebbhwasloy AUTOCOUNT_ACCOUNT_BOOK_ID="<the test book's number>" >/dev/null && echo "book id set"
```

```bash
supabase secrets set --project-ref egznnbjmicebbhwasloy AUTOCOUNT_KEY_ID="$(pbpaste)" >/dev/null && pbcopy < /dev/null && echo "key id set"
```

```bash
supabase secrets set --project-ref egznnbjmicebbhwasloy AUTOCOUNT_API_KEY="$(pbpaste)" >/dev/null && pbcopy < /dev/null && echo "api key set"
```

```bash
S="$(openssl rand -hex 32)" && supabase secrets set --project-ref egznnbjmicebbhwasloy AUTOCOUNT_JOB_SECRET="$S" >/dev/null && printf %s "$S" | pbcopy && unset S && echo "AUTOCOUNT_JOB_SECRET set; value on the clipboard"
```

Then, in the dev dashboard → Integrations → Vault → Secrets → **Add new secret**: name `autocount_job_secret`, description `Accounts jobs → Edge Function autocount`, value: paste → Save. Clear the clipboard at once: `pbcopy < /dev/null`.

Then in the SQL editor (no secret in it):

```sql
select vault.create_secret('https://egznnbjmicebbhwasloy.supabase.co/functions/v1/autocount', 'autocount_function_url',
                           'Accounts jobs target (dev)')
 where not exists (select 1 from vault.secrets where name = 'autocount_function_url');
select name, created_at from vault.secrets where name in ('autocount_job_secret', 'autocount_function_url') order by name;
```

Expected: two rows. `supabase secrets list --project-ref egznnbjmicebbhwasloy` lists the four `AUTOCOUNT_*` names (digests only).

- [ ] **Step 3: Deploy the function, then apply the cron migration**

Run: `supabase functions deploy autocount --project-ref egznnbjmicebbhwasloy --no-verify-jwt`
Expected: `Deployed Functions on project egznnbjmicebbhwasloy: autocount`.

SQL editor: load `supabase/migration-2026-12-09-accounts-cron.sql`, Run. Expected: one row `accounts cron applied`.

- [ ] **Step 4: Connection and sync, in the browser**

Start this worktree's `craft-os-dev` launch entry (its `.env.local` must point to `egznnbjmicebbhwasloy`; copy `.env.local` from another dev worktree if this one has none). Sign in as the owner.

- Accounts → Accounts Settings → **Test connection**. Expected: `Connected to <the test book's company name>`. If it names CRAFTALE SDN BHD's real book, stop: the secrets point at 34225.
- **Sync now**. Expected: `Master data is up to date` and non-zero Accounts. If a list reports an error, read it: `HTTP 403` means the key lacks that list's `.Get` permission.
- Under Journal types, add the journal type codes the test book uses (AutoCount → Master Data → Journal Type; a new book has `GENERAL`).

- [ ] **Step 5: One journal entry, end to end**

A second dev login is needed, because nobody approves their own entry. Use a dev staff account whose role has `accounts_entry` (grant it in Settings → System Roles on dev if none has).

1. As that user: Accounts → Journal → **New journal entry**. Two lines, RM 1.00 debit and RM 1.00 credit, on two accounts from the test book. **Submit for approval**. Expected: the list shows it as `Awaiting approval`.
2. As the owner: Accounts → Approvals → **Approve**. Expected: the card leaves the list with no warning note.
3. Accounts → Journal: the entry is `Posted` with an AutoCount number, and the same number appears under **In AutoCount** with the `From Craft OS` badge.
4. In AutoCount's web app, open that journal in the test book. Check: it is posted (not pending approval), its second document number (`DocNo2`) is the draft's `CO-…` reference, and the two lines match.

If step 4 shows the journal held for approval inside AutoCount, the test book has AutoCount's own Approval Workflow on. Report it to the owner; do not change `saveApprove` without their decision.

- [ ] **Step 6: The two failure paths that matter**

- **Validation:** enter and submit a journal that uses an account code that does not exist in the test book (type it by hand), approve it. Expected: a note that AutoCount refused it; the entry shows `Push failed` with AutoCount's message, and its author can edit and resubmit it.
- **No double posting:** in the SQL editor, take the posted draft from Step 5 back to an unknown answer, then let the queue run:

```sql
update ac_drafts set status = 'unknown', needs_lookup = true, next_attempt_at = now(), autocount_doc_no = null
 where autocount_doc_no is not null and doc_type = 'journal'
 returning id, push_ref;
select public.autocount_call_job('push_queue');
```

Wait 15 seconds, then:

```sql
select status, autocount_doc_no, push_attempts from ac_drafts where needs_lookup = false and doc_type = 'journal' order by updated_at desc limit 1;
select action, detail from ac_events order by id desc limit 3;
```

Expected: `posted` with the **same** AutoCount number as before, found by the lookup. In AutoCount the test book still has exactly one journal carrying that `CO-…` reference.

- [ ] **Step 7: Record the outcome**

Run: `npx vitest run && npx tsc -b --noEmit`
Expected: PASS.

Push the branch and tell the owner what was checked, what was not (prod is untouched; Cash Book, Purchase and Sales are Plans 2 and 3), and the two things Plan 2 needs from this run: whether the account listing returned customer and supplier accounts, and whether the journal posted without AutoCount's own approval.

```bash
git push -u origin feature/accounts
```
