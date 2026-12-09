# Handbook — design

Date: 2026-12-09. Approved by the owner in chat the same day.

## Purpose

One place in Craft OS for every SOP and company policy. The owner and HR write
and change articles in the app; staff read the ones opened to them. The first
article is the outlet compliance checklist (DBKL, Bomba, KKM, Bangunan, exterior
renovation permit). HR SOPs follow.

## Navigation

A sixth module in the switcher: **Handbook**, description "SOPs and company
policies", with one page, `/handbook`. It has no capability, so every signed-in
staff member sees it. Ordinary staff have the flat sidebar and get one more
entry.

## Pages

| Route | Who | What |
|---|---|---|
| `/handbook` | everyone | Articles grouped by category, title search. Editors also see drafts (badge "Draft"), a "New article" button and "Manage categories". |
| `/handbook/:id` | readers of that article | Title, category, "Updated <date> by <name>", body. Editors see "Edit". |
| `/handbook/new`, `/handbook/:id/edit` | `manage_handbook` | Title, category, audience, body editor. "Save draft", "Publish" (or "Save" / "Unpublish" when published), "Delete" with a confirm. |

Category management is a sheet on `/handbook`: add, rename, reorder (up/down),
delete. A category that still has articles cannot be deleted; the sheet says so.
Reordering rewrites the whole order as 10, 20, 30….

Empty states: no articles the reader may see → "No articles yet."; search with
no match → "No articles match your search."

## Languages (added 2026-12-09, owner's choice)

One article holds a Chinese and an English version: `title_zh` / `body_zh` and
`title_en` / `body_en`. Either may be empty; a language exists for an article
once it has a title, and at least one title is required. Neither is primary.

- The reader picks 中文 or English on `/handbook`; the choice is remembered on
  the device (first visit: Chinese on a Chinese-language device, else English).
- Lists show the title in that language, falling back to the other. Search
  matches either title.
- An article with both shows a 中文 / English switch. An article with one shows
  it to everyone, with "Not available in English yet. Showing 中文." when it is
  not the reader's language.
- The editor has a language switch; each language has its own title and body.
  Content in a language with no title is refused, since it would never show.
- The app's own labels stay English.

## Permissions

- **Read.** Each article has an audience: `all` ("All staff") or `managers`
  ("Managers only"). Managers only = the existing `view_team` capability.
  Drafts are visible to editors only.
- **Write.** New capability `manage_handbook` ("Manage Handbook"). Defaults:
  owner, admin, hr true; manager, supervisor, staff false. The owner can change
  it in Settings → System Roles like any other capability.
- RLS enforces both rules. The front-end gates are for the UI only.

## Data

```
handbook_categories
  id uuid pk default gen_random_uuid()
  name text not null unique           -- 1..60 chars, trimmed
  sort_order int not null default 0
  created_at timestamptz default now()

handbook_articles
  id uuid pk default gen_random_uuid()
  category_id uuid not null references handbook_categories on delete restrict
  title_zh, title_en text not null default ''  -- trimmed, <= 120; at least one set
  body_zh, body_en text not null default ''    -- HTML, <= 200 000 chars each
  audience text not null default 'all'    check in ('all','managers')
  status text not null default 'draft'    check in ('draft','published')
  created_by uuid references staff on delete set null
  updated_by uuid references staff on delete set null
  created_at, updated_at timestamptz default now()
```

A `before insert or update` trigger stamps `updated_at = now()`,
`updated_by = auth.uid()` and, on insert, `created_by`. The client does not
send them.

SQL helper `has_handbook_cap(p_cap text)`: reads the caller's role override
from `system_role_permissions`, else the built-in default for
`manage_handbook` and `view_team`, else false. It is its own function so the
existing `has_menu_cap` / `staff_has_cap` are not redefined. Only active staff
pass.

RLS:

- `handbook_categories`: select for any active staff; insert/update/delete
  with `has_handbook_cap('manage_handbook')`.
- `handbook_articles` select: `has_handbook_cap('manage_handbook')`, or
  `status = 'published'` and (`audience = 'all'` or
  `has_handbook_cap('view_team')`), caller an active staff member.
- `handbook_articles` insert/update/delete: `has_handbook_cap('manage_handbook')`.
- `anon` has no grants on either table.

## Editor and rendering

TipTap (`@tiptap/react`, starter kit, table extensions): headings H2/H3, bold,
italic, bullet and numbered lists, tables, undo/redo. Each body is stored as
HTML. Reading uses the same TipTap schema in read-only mode, which parses the
HTML and drops anything outside the schema (scripts, event handlers, unknown
tags), so stored HTML is never injected raw. Handbook pages are lazy-loaded so
the editor stays out of the main bundle.

Unsaved changes: "Back" and "Cancel" ask before leaving, and the browser asks
on reload or tab close. Sidebar links are not intercepted (the app's router has
no navigation blocker).

## First content

The migration seeds two categories, "Outlet Compliance" and "HR". A separate
seed script inserts the article "拿到 License 后：各部门检查清单" / "After the
licence: what each department inspects" (both languages, audience Managers
only, published) under Outlet Compliance. The
three points the owner has not yet confirmed are marked 待确认 in the article.

## Not in this version

Revision history, read acknowledgement, images and attachments, licence expiry
reminders, per-branch or per-department audiences.

## Testing

- Unit: nav test covers the new module; a pure helper that groups and filters
  articles (category order, search, draft visibility) has its own tests.
- SQL: a VERIFY script run on dev checks, per role, what each can read and
  write, inside a transaction that rolls back.
- Browser on dev: create, publish, read as staff, Managers only hidden from
  staff, edit, unpublish, delete, category management.

## Rollout

Dev SQL → VERIFY → browser check → PR. Prod SQL and merge wait for the owner.
Order on prod: migration, then seed, then merge.

## Files

- SQL: `supabase/migration-2026-12-09-handbook.sql`, `…-handbook-verify.sql`,
  `supabase/seed-2026-12-09-handbook-outlet-compliance.sql`.
- App: `src/features/handbook/` (pages, `RichText.tsx`, `api.ts`, `group.ts`),
  nav entry in `src/shared/lib/nav.ts`, capability in `src/shared/types/index.ts`.

## Status

2026-12-09: migration, VERIFY and seed applied on craft-os-dev; browser-checked
there as owner and as staff. Prod untouched.
