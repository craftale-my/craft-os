# Accounts front end on AutoCount Cloud — design

Date: 2026-12-04
Status: approved by owner in chat, awaiting spec review

## Goal

Give the accountant one place in Craft OS to enter day-to-day accounting documents, with AutoCount Cloud Accounting kept as the ledger behind it. The accountant should not need to log in to AutoCount for routine entry. Every document passes an approval step in Craft OS before it reaches AutoCount.

## Decisions taken with the owner

| Topic | Decision |
| --- | --- |
| Backend | AutoCount Cloud Accounting stays the ledger (account book 34225 for prod) |
| Front end | Built by us, as a new Accounts module inside Craft OS |
| Main user of v1 | The accountant, for daily entry |
| Document scope of v1 | Cash Book (receipts OR, payments PV), Journal Entry, Purchase Invoice, Sales (Quotation, Invoice, Credit Note), Knock Off + open-items lookup |
| Write policy | Draft in Craft OS, approved by someone else, then pushed to AutoCount |
| Architecture | Approach B: local drafts and approvals, cached master data, background push queue |
| MCP | Not part of the front end. A read-only MCP for Claude may be added later as a separate piece |

## What AutoCount's API can and cannot do

The Integration API (115 operations, spec at `https://accounting-api.autocountcloud.com/swagger/v1/swagger.json`) reads and writes documents and master data only. It has no reports (P&L, balance sheet, trial balance, aging), no account balances or opening balances, no bank reconciliation, no fiscal-year or period locking, no users or settings. Rate limit: 100 requests per minute per account book.

Consequence: month-end close, bank reconciliation, financial reports and any correction of an already posted document stay in AutoCount's own web app in v1.

## Out of scope for v1

- Financial reports and dashboards
- Bank reconciliation
- Editing, deleting or voiding documents that are already in AutoCount (fix with a reversing entry, or in AutoCount)
- Automatic posting of POS sales (will reuse the same push queue later)
- Any MCP server for Claude

## 1. Pages

A new `Accounts` module in the Craft OS navigation. UI strings in English.

| Page | Purpose |
| --- | --- |
| Overview | Four counters: My drafts, Awaiting approval, Push failed, Posted today. Each opens its filtered list |
| Cash Book | List and create receipts (OR) and payments (PV). A receipt or payment can pick the invoices it settles |
| Journal | List and create journal entries. Submit is blocked while debits and credits differ |
| Purchase Invoice | List and create supplier bills, with photo or PDF attachments |
| Sales | List and create quotations, invoices and credit notes. A quotation can be copied into an invoice draft |
| Open Items | Pick a customer or supplier and see its outstanding documents. Create a knock-off draft from here |
| Approvals | Approvers see the draft in full, then Approve or Reject. Reject needs a reason |
| Settings | Master-data sync status and last sync time, a Sync now button, an API connection test |

Every list shows two kinds of rows: documents already in AutoCount (read live, see section 4) and local drafts with their status badge.

## 2. Permissions

Two new capabilities, following the existing Craft OS capability pattern:

- `accounts_entry`: create, edit and submit drafts; view lists and open items.
- `accounts_approve`: approve or reject submitted drafts; retry failed pushes. The owner holds it by default and can grant it to others.

The person who submitted a draft cannot approve it. Row-level security on every new table enforces both rules; the UI only hides what the database already refuses.

## 3. Data (Supabase)

All new tables use the `ac_` prefix.

### Master-data copies

`ac_accounts`, `ac_debtors`, `ac_creditors`, `ac_products`, `ac_tax_codes`, `ac_payment_methods`, `ac_departments`, `ac_locations`.

Each row keeps the AutoCount code, the display fields the forms need, the raw AutoCount record as `jsonb`, and `synced_at`. They are read-only to users and written only by the sync job. Sync runs nightly and on demand from Settings.

### `ac_drafts`

| Column | Meaning |
| --- | --- |
| `id` | uuid, also the reference written into the AutoCount document (see section 4) |
| `doc_type` | `receipt`, `payment`, `journal`, `purchase_invoice`, `quotation`, `invoice`, `credit_note`, `knock_off` |
| `status` | `draft`, `submitted`, `approved`, `pushing`, `posted`, `failed`, `unknown`, `rejected` |
| `payload` | the AutoCount input model for that document type, as `jsonb` |
| `doc_date`, `party_code`, `total` | copied out of the payload for lists and filters |
| `created_by`, `submitted_at` | entry side |
| `approved_by`, `approved_at`, `reject_reason` | approval side |
| `autocount_doc_no`, `autocount_location` | filled after a successful push |
| `push_attempts`, `last_error`, `last_attempt_at` | push bookkeeping |

Status changes go through SQL functions (`ac_submit`, `ac_approve`, `ac_reject`, `ac_mark_*`) that check the allowed transition, so the table never holds an impossible state.

### `ac_attachments`

Files in a private Storage bucket, linked to a draft.

### `ac_events`

Append-only audit trail: who did what to which draft, when, with the AutoCount response where there was one.

## 4. Backend and push flow

One Supabase Edge Function, `autocount`, is the only thing that talks to AutoCount. The account book ID, Key ID and API Key live in Supabase secrets and never reach the browser.

Actions:

- `sync_master`: refresh the master-data copies.
- `list_documents`, `get_document`, `open_items`: live reads for the lists and Open Items, cached for 60 seconds.
- `push`: send approved drafts to AutoCount.
- `test_connection`: calls Get Company Profile.

API key permissions: every read method, plus `CreateRecord` for the document types in scope (and `KnockOffEntry` create). No update, delete, void or status methods.

Push rules:

1. Approving a draft sets it to `approved` and triggers a push right away. A scheduled job every 5 minutes picks up anything still `approved`.
2. Pushes run one at a time, at most one request per second.
3. Each pushed document carries the draft `id` in a reference field. Which input-model field holds it is the first step of the implementation plan, checked against the Swagger spec for each document type.
4. Outcome handling:

| AutoCount answer | What happens |
| --- | --- |
| 201 Created | `posted`, store the document number from the `location` header |
| 400 validation error | `failed`, show AutoCount's message, accountant edits and resubmits (goes through approval again) |
| 401 or 403 | `failed`, banner "AutoCount API key problem" in Accounts and a notification to approvers |
| 429 rate limit | stay `approved`, retry after the reset time in `x-rate-limit-reset` |
| timeout or 5xx | `unknown`. Before any retry, search AutoCount by the draft `id` for that date; found means `posted`, not found means `approved` again. Never a blind retry |

## 5. Sales documents and e-Invoice

AutoCount's own e-Invoice is enabled from 2026-07-01, so sales invoices and credit notes pushed from Craft OS are submitted to LHDN by AutoCount, the same as when they are keyed in AutoCount today. POS retail sales are not entered here, so this does not overlap with the Craft OS MyInvois integration.

## 6. Testing and environments

- AutoCount has one real account book (34225). A second account book, `Craftale TEST`, is opened in AutoCount's free mode and used by the dev Supabase project. Only prod uses 34225.
- Unit tests build each document type's payload and validate it against the Swagger schema.
- The push flow is tested against a stand-in AutoCount server for four cases: 201, 400, 429, timeout followed by found and not found.
- Before release, one real document of each type is pushed into `Craftale TEST` and checked in AutoCount's web app.

## Prerequisites before implementation

- Owner opens the `Craftale TEST` account book and an API key for it.
- Owner widens the prod key "Craft OS" to the permissions in section 4 when v1 goes live.
- Implementation starts from the latest `main`.

## Amendments after reading the API spec (2026-12-09)

Checked against AutoCount's Swagger file and documentation while writing the implementation plan. Where these differ from the sections above, these win.

- **Three plans.** v1 is built in three plans: (1) foundation + Journal Entry, (2) Cash Book, Open Items and Knock Off, (3) Purchase Invoice and Sales. Plan 1: `docs/superpowers/plans/2026-12-09-accounts-foundation-journal.md`.
- **One master table.** `ac_master(kind, code, name, is_active, source, raw, synced_at)` replaces the eight `ac_*` copies in section 3.
- **Lists AutoCount does not expose.** There are no listing endpoints for tax codes, journal types or credit terms. They are kept by hand in Accounts Settings (`source = 'manual'`), so `ac_tax_codes` is not synced. Currency is fixed to MYR.
- **Reference field (section 4, rule 3).** Journal and Cash Book carry the reference in `docNo2` (25 chars), sales and purchase documents in `ref` (40 chars). The reference is `push_ref` = `CO-` + the first 20 hex digits of the draft id, not the full id. Knock Off has no reference field; Plan 2 matches it by account and lines.
- **Lookup before retry.** Listings cannot filter by the reference, so the lookup lists documents created since the day before approval and matches the reference in the rows.
- **Receipts that settle invoices.** The Cash Book input model has no knock-off lines. "This receipt settles these invoices" becomes a linked Knock Off draft, pushed after its receipt (Plan 2).
- **Statuses.** `failed` carries `fail_kind` (`validation` or `auth`). Only `auth` failures can be retried by an approver; `validation` failures are edited and resubmitted.
- **Deferred.** The in-app notification to approvers on an API key failure moves to Plan 2 (Plan 1 shows a banner on Overview). `ac_attachments` moves to Plan 3.
- **To confirm on the test book (Plan 1, Task 12).** Whether a pushed document is posted or held when AutoCount's own Approval Workflow is on (`saveApprove` is sent as `null`), and whether the account listing includes customer and supplier accounts.

## Amendments from the Plan 2 probe (2026-12-09)

Observed on the AutoCount test book (76412) while writing Plan 2 (`docs/superpowers/plans/2026-12-10-accounts-cashbook-knockoff.md`).

- A receipt or payment that settles invoices or bills is two AutoCount documents: the Cash Book entry, then a Knock Off Entry. Craft OS creates the second by itself, already approved, when the first is posted (`ac_drafts.parent_id`).
- A knock-off is found again by its account and exact lines, never by a reference; the lookup ignores knock-offs other drafts already own.
- The account listing does include customer and supplier accounts.
- Receipts settle invoices only and payments settle bills only; everything else is matched on Open Items.

## Amendments from Plan 3 (2026-12-09)

Decided while writing and running Plan 3 (`docs/superpowers/plans/2026-12-11-accounts-purchase-sales.md`) against the test book.

- **Lines are by account.** Purchase invoices, invoices and credit notes carry an account, description, quantity and price per line; quotation lines have no account (AutoCount's model has none). Products are not used.
- **Attachments stay in Craft OS.** AutoCount's API has no attachment endpoint. Files live in the private bucket `ac-attachments` with rows in `ac_attachments`, on all four purchase and sales types; they freeze when the draft is submitted.
- **e-Invoice (section 5) is a tick per invoice and credit note, off by default.** The test book has no e-Invoice set up, so only "not submitted" has been exercised. Whether production defaults it to on is an owner decision before go-live.
- **A supplier's bill number is entered once**: a second draft with the same supplier and number is refused while the first is not rejected.
- **Quotation → invoice is a copy.** Nothing links the two documents afterwards.
- **A credit note is an open credit**, matched against its invoice on Open Items.
- **Totals in Craft OS are before tax**; AutoCount adds tax from the tax code and its own total shows in the live list.

