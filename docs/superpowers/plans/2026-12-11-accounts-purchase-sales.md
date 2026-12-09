# Accounts Plan 3: Purchase Invoice and Sales Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The accountant enters supplier bills (with the bill's photo or PDF), quotations, sales invoices and credit notes in Craft OS; after approval each one reaches AutoCount exactly once.

**Architecture:** Plans 1 and 2's draft → approve → push pipeline is reused unchanged. Four document types become pushable (`purchase_invoice`, `quotation`, `invoice`, `credit_note`); all four carry our reference in `master.ref`, so the existing find-by-reference lookup covers them. One form model and one page serve the four types. Attachments live in Craft OS only (a private Storage bucket plus `ac_attachments`): AutoCount's API has no attachment endpoint.

**Tech Stack:** React 19 + TypeScript + Tailwind (Vite), Supabase Postgres with RLS and SQL functions, Supabase Storage, Supabase Edge Function `autocount` (Deno), Vitest.

**Spec:** `docs/superpowers/specs/2026-12-04-accounts-frontend-design.md` (sections 1, 3 `ac_attachments`, 5, and its Amendments). **Earlier plans:** `2026-12-09-accounts-foundation-journal.md`, `2026-12-10-accounts-cashbook-knockoff.md` (both live on dev, branch `feature/accounts` at `c740763`).

## How this plan carries its code

Unlike Plan 2, the code is not pre-written in patch files. Each task below fixes the contract (file, exported names, rules, exact messages, the cases its tests must cover); the implementer writes the failing tests first, then the code. The payload contract in the next section is the one thing every task shares: copy it, do not re-derive it.

## What AutoCount does (test book "Testing", 76412)

Observed on 2026-12-09 unless marked *(spec)*, which means read from AutoCount's Swagger file and to be confirmed live in Task 7.

1. `POST /invoice` and `POST /purchaseinvoice` accept the bodies below and answer `201` with a `location` header ending `?docNo=I-000001` / `?docNo=PI-000001`.
2. Required by AutoCount: `creditTerm` and `salesLocation` / `purchaseLocation` on every type; `debtorCode` + `debtorName` (invoice, credit note), `creditorCode` + `creditorName` (purchase invoice), `debtorName` only (quotation); `accNo` on every line except a quotation's, whose lines have no account at all *(spec)*.
3. A stored document carries `master.ref`, `netTotal`, `cancelled`, `debtorName` / `creditorName`, `supplierInvoiceNo`, `status` (`Full Payment`, …), `submitEInvoice`.
4. `GET …/listing?page=&startDate=&endDate=` works for all four types; `POST …/listing` accepts `filter.createdDate.from` for all four *(spec for quotation and credit note)*.
5. There is no listing for credit terms: they are typed by hand in Accounts Settings (`ac_master` kind `credit_term`, Plan 1). Locations are synced (`HQ` on the test book). The customer and supplier listings carry no default credit term, so the form cannot prefill it.
6. Credit note: `master.reason` (80) and `master.ourInvoiceNo` (50) *(spec)*. A credit note does not reduce an invoice by itself: it is an open credit on the customer's account, matched on Open Items (Plan 2 already lets `CN` be knocked off).
7. e-Invoice: `master.submitEInvoice` on invoices and credit notes. The test book has no e-Invoice set up, so only `false` can be tested.
8. No attachment endpoint exists.

## Payload contract

What `ac_drafts.payload` holds for the four types (browser builds it, SQL reads facts from it, the function builds the outgoing body from an allow-list of exactly these fields):

```jsonc
{
  "master": {
    "docDate": "2026-12-10",
    // invoice, credit_note, quotation:
    "debtorCode": "300-T001",        // quotation: may be "" (a prospect who is not a customer yet)
    "debtorName": "Customer One",
    "salesLocation": "HQ",
    // purchase_invoice instead:
    "creditorCode": "400-T001", "creditorName": "Supplier One", "purchaseLocation": "HQ",
    "creditTerm": "C.O.D.",
    "currencyRate": 1,
    "description": "…",              // ≤ 80
    "note": "",
    "inclusiveTax": false,
    "supplierInvoiceNo": "SUP-1",    // purchase_invoice only, required, ≤ 50
    "ourInvoiceNo": "I-000002",      // credit_note only, optional, ≤ 50
    "reason": "Returned goods",      // credit_note only, required, ≤ 80
    "submitEInvoice": false          // invoice and credit_note only, always a boolean
  },
  "details": [
    { "accNo": "500-0000",           // absent on a quotation
      "description": "…",            // required, ≤ 100
      "qty": 1, "unitPrice": 100, "taxCode": "", "deptNo": "" }
  ]
}
```

Rules shared by browser, SQL and function:

- Line amount = `round(qty × unitPrice, 2)`; the document total is the sum of line amounts, **before tax**. AutoCount adds tax from the line's tax code; the live list shows AutoCount's own `netTotal`.
- `qty` > 0 with at most 4 decimals; `unitPrice` ≥ 0 with at most 2 decimals; every line amount > 0.
- Outgoing body: the fields above, blank `taxCode` / `deptNo` / `debtorCode` sent as `null`, plus `docNo: null`, `ref: <push_ref>`, `autoFillOption` with every flag `false` (`{accNo,taxCode,tariffCode,localTotalCost}` invoice; `{accNo,taxCode,tariffCode,unitCost}` credit note; `{accNo,taxCode,tariffCode}` purchase invoice; `{taxCode}` quotation), `saveApprove: null`. Nothing else in the payload is sent.

## Design decisions in this plan

- **Lines are by account, not by product.** Craftale's accounting documents are service and expense lines; stock items stay in the Inventory module. `productCode` is never sent.
- **No discount column, no tax-inclusive prices, MYR only.**
- **e-Invoice is an explicit tick per document, off by default**, labelled "Submit e-Invoice to LHDN through AutoCount", and shown to the approver. It cannot be tested on the test book. Whether it should default to on in production is the owner's decision before go-live.
- **One supplier bill number once.** A second purchase-invoice draft with the same supplier and the same `supplierInvoiceNo` (case-insensitive, trimmed) is refused at save while the first is not rejected: paying a bill twice starts with entering it twice.
- **A quotation is copied, not converted.** "Copy to invoice" on a quotation opens a new invoice form prefilled from it; the accountant picks the customer (if the quotation had none) and an account per line. The quotation itself is untouched; nothing links the two.
- **Attachments belong to the draft and freeze with it.** The author adds and removes files while the draft is editable (`draft`, `rejected`, `failed`); anyone with an Accounts capability can open them. Images and PDF, 10 MB each. Offered on all four types.
- **Derived, not trusted.** As in Plans 1 and 2, date, total, description and party are computed in SQL from the payload.

## Global Constraints

- UI strings are English. Code comments are English.
- **Prod Supabase (`yfsoesxzurzjdwstszru`) and the real account book (34225) are never touched.** Dev is `egznnbjmicebbhwasloy`; it talks to the AutoCount test book 76412 only.
- AutoCount keys exist only as Edge Function secrets. No task prints, logs or stores one.
- The function never sends `PUT`, `DELETE`, `/void` or `/updatestatus` (enforced in `client.ts`, unchanged here).
- A document reaches AutoCount exactly once: lookup before any resend; when unsure, `needs_review`. Nothing in this plan may weaken that.
- Currency `MYR`, rate `1`. A draft never sets AutoCount's `docNo`.
- Draft statuses and outcomes are unchanged.
- The person who entered a document cannot approve it (database-enforced, unchanged).
- Commands: tests `npx vitest run <paths>`; type check `npx tsc -b --noEmit`; bundle check `npx esbuild supabase/functions/autocount/index.ts --bundle --format=esm --platform=neutral --external:'jsr:*' --log-level=warning --outfile=/dev/null`.
- Work on branch `feature/accounts` (worktree `.claude/worktrees/accounts`). Commit after every task; commit messages end with the session's `Co-Authored-By` line.

## File structure

| File | Change | Responsibility |
| --- | --- | --- |
| `supabase/migration-2026-12-11-accounts-trade.sql` | create | Payload-derived facts for the four types, duplicate-bill guard, `ac_attachments`, bucket and its policies |
| `supabase/migration-2026-12-11-accounts-trade-verify.sql` | create | Self-check, rolls back |
| `supabase/functions/autocount/documents.ts` (+ test) | modify | Bodies and checks for the four types; `PUSHABLE` |
| `supabase/functions/autocount/index.ts` | modify | `party` on live rows of the four types |
| `src/features/accounts/trade.ts` (+ test) | create | Form model for the four types |
| `src/features/accounts/attachmentsApi.ts`, `Attachments.tsx` (+ tests) | create | Storage calls; the files block |
| `src/features/accounts/TradeForm.tsx` (+ test) | create | The page for all four types |
| `src/features/accounts/TradeList.tsx` | create | Four list pages |
| `src/features/accounts/docs.ts`, `DraftSummary.tsx`, `AccountsOverview.tsx`, `accountsApi.ts` (+ tests) | modify | Paths, approver's view, buttons |
| `src/shared/lib/nav.ts` (+ test), `src/App.tsx` | modify | Navigation and routes |

---

### Task 1: Database — facts for the four types, duplicate-bill guard, attachments

**Files:**
- Create: `supabase/migration-2026-12-11-accounts-trade.sql`, `supabase/migration-2026-12-11-accounts-trade-verify.sql`

**Interfaces:**
- Consumes: `ac_drafts`, `ac_save_draft` as left by `migration-2026-12-10-accounts-cashbook.sql`, `has_accounts_cap`.
- Produces:
  - `ac_save_draft` (same signature, restated whole): for `purchase_invoice`, `quotation`, `invoice`, `credit_note`: `doc_date` = `payload.master.docDate`; `description` = `payload.master.description`; `party_code` = `payload.master.creditorCode` (purchase invoice) or `debtorCode` (others; null when blank); `total` = sum over `payload.details` of `round(qty * unitPrice, 2)` where both are JSON numbers. A missing date raises `The document has no date.` The caller's `p_doc_date`, `p_party_code`, `p_total`, `p_description` are ignored for every type from now on.
  - Duplicate guard, purchase invoice only, on insert and on update: when another draft (`id <> p_id`, `doc_type = 'purchase_invoice'`, `status <> 'rejected'`) has the same `party_code` and the same `lower(trim(payload.master.supplierInvoiceNo))` (non-blank), raise `Bill <no> from this supplier is already entered in Craft OS.`
  - Table `ac_attachments (id uuid pk default gen_random_uuid(), draft_id uuid not null references ac_drafts(id) on delete cascade, path text not null unique, file_name text not null, mime_type text not null, size_bytes integer not null check (size_bytes > 0), uploaded_by uuid not null default auth.uid(), created_at timestamptz not null default now())`, index on `draft_id`. `path` must start with `draft_id || '/'`.
  - Helper `ac_can_attach(p_draft uuid) returns boolean` (security definer, stable): the caller has `accounts_entry`, is the draft's `created_by`, and its status is `draft`, `rejected` or `failed`.
  - RLS on `ac_attachments`: select for either Accounts capability; insert and delete when `ac_can_attach(draft_id)` (insert also `uploaded_by = auth.uid()`). No update.
  - Bucket `ac-attachments`: private, `file_size_limit` 10485760, `allowed_mime_types` `image/jpeg, image/png, image/webp, image/heic, application/pdf`. `storage.objects` policies for this bucket: select for either capability; insert and delete when `ac_can_attach(((storage.foldername(name))[1])::uuid)`; the cast is guarded so a non-uuid folder is refused, not an error.
- Verify file (one transaction, rolled back, same helpers as Plan 2's verify): (1) an invoice's four facts come from the payload, wrong arguments ignored, total `round`ed per line (`qty 3 × 33.33` + `qty 1 × 0.01` = `100.00`); (2) a purchase invoice's party is `creditorCode`; (3) a quotation with a blank `debtorCode` saves with a null party; (4) a second bill with the same supplier and `" sup-1 "` vs `"SUP-1"` is refused with the message above, a different supplier is accepted, and it is accepted again after the first is rejected; (5) the author can attach to an editable draft, another entry user cannot, and nobody can once it is submitted; (6) the bucket exists and is private. Prints `VERIFY accounts trade OK`.

- [ ] **Step 1:** Write the verify file. Run it on dev: it fails (`relation "ac_attachments" does not exist` or a fact check).
- [ ] **Step 2:** Write the migration (header comment listing T1–T4 as Plan 2's does; a `STOP` guard when `ac_drafts.parent_id` is missing; idempotent; ends `select 'accounts trade applied' as result;`).
- [ ] **Step 3:** Run the migration on dev → `accounts trade applied`. Run the three verify files → `VERIFY accounts trade OK`, `VERIFY accounts cashbook OK`, `VERIFY accounts OK`. Run the new verify a second time → OK again.
- [ ] **Step 4:** Commit `feat(accounts): facts, duplicate-bill guard and attachments for purchase and sales documents`.

---

### Task 2: Function — bodies and checks for the four types

**Files:**
- Modify: `supabase/functions/autocount/documents.ts`, `documents.test.ts`, `index.ts`, `push.test.ts` (only where it used an unpushable type as its example)

**Interfaces:**
- Produces (exported from `documents.ts`):
  - `PUSHABLE` = all eight types.
  - `withPushRef(docType, payload, pushRef)` for the four types returns exactly the outgoing body of the Payload contract; the generic spread-everything fallback is deleted (every type now has an allow-list).
  - `checkPayload` refusals for the four types, first problem wins, `<Doc>` = `purchase invoice` / `quotation` / `invoice` / `credit note`:
    `The <doc> has no date` · `The <doc> must be in MYR at rate 1` (currencyRate ≠ 1) · `The <doc> has no supplier` / `has no customer` (code; not for a quotation) · `The <doc> has no supplier name` / `customer name` · `The name is over 100 characters` · `The <doc> has no credit term` · `The <doc> has no location` · `The <doc> description is over 80 characters` · `The purchase invoice has no supplier bill number` · `The supplier bill number is over 50 characters` · `The credit note has no reason` · `The reason is over 80 characters` · `The invoice number is over 50 characters` (ourInvoiceNo) · `The <doc> does not say whether to submit an e-Invoice` (invoice, credit note: `submitEInvoice` not a boolean) · `Prices that include tax are not supported` (`inclusiveTax` true) · `The <doc> has no lines` · `Line N has no account` (not a quotation) · `Line N has no description` · `Line N description is over 100 characters` · `Line N has no quantity` (not a number > 0) · `Line N quantity has more than 4 decimal places` · `Line N has a negative price` · `Line N price has more than 2 decimal places` · `Line N has no amount` (rounded amount ≤ 0).
- `index.ts` `actionList`: `party` also reads `debtorName`, `creditorName`.
- Tests: one accepted body per type compared whole against the contract (blank tax code → `null`, a stray payload key is not sent, `ref` and `docNo: null` set); one test per refusal above; `findByRef` finds an invoice row by `master.ref` and skips a cancelled one; `listingBody('invoice', …)` has no `docType` and no `accNo` filter.

- [ ] **Step 1:** Write the failing tests. Run `npx vitest run supabase/functions/autocount` → new tests fail.
- [ ] **Step 2:** Implement. Run the same command → all pass. Run the bundle check → no output.
- [ ] **Step 3:** Commit `feat(autocount): purchase invoice, quotation, invoice and credit note bodies and checks`.

---

### Task 3: Front-end model for the four types

**Files:**
- Create: `src/features/accounts/trade.ts`, `trade.test.ts`
- Modify: `src/features/accounts/docs.ts`, `docs.test.ts`

**Interfaces:**
- Produces (`trade.ts`):
  - `type TradeKind = 'purchase_invoice' | 'quotation' | 'invoice' | 'credit_note'`
  - `TRADE_WORDS: Record<TradeKind, { one: string; party: 'Customer' | 'Supplier'; partyKind: 'debtor' | 'creditor'; hasAccount: boolean; eInvoice: boolean }>` (`one`: `purchase invoice`, `quotation`, `invoice`, `credit note`).
  - `interface TradeLine { accNo: string; description: string; qty: string; unitPrice: string; taxCode: string; deptNo: string }`
  - `interface TradeFormState { docDate: string; partyCode: string; partyName: string; creditTerm: string; location: string; description: string; note: string; supplierInvoiceNo: string; ourInvoiceNo: string; reason: string; submitEInvoice: boolean; lines: TradeLine[] }`
  - `emptyTrade(today)`, `emptyTradeLine()` (qty `'1'`), `lineCents(l): number | null`, `tradeTotal(f): number` (cents), `tradeProblems(kind, f): string[]` (every problem, wording for a person: `Pick a date`, `Pick the customer` / `Pick the supplier`, `Enter the customer's name`, `Pick a credit term`, `Pick a location`, `Add a description`, `Description is over 80 characters`, `Enter the supplier's bill number`, `Give the reason for the credit note`, `Add at least one line`, `Line N: pick an account`, `Line N: add a description`, `Line N: the quantity is not a number above 0`, `Line N: the price is not a number`, `Line N: enter a price`), `toTradePayload(kind, f)` (the Payload contract exactly; blank lines dropped), `fromTradePayload(kind, p, today)`, `quotationToInvoice(p, today): TradeFormState` (customer, name, term, location, description, lines with `accNo: ''`; date = today; e-Invoice off).
- `docs.ts`: `BASE` gains `purchase_invoice: '/accounts/bills'`, `quotation: '/accounts/quotations'`, `invoice: '/accounts/invoices'`, `credit_note: '/accounts/credit-notes'`.
- Tests: totals round per line (3 × 33.33 + 1 × 0.01 = 100.00); each problem message; payload round-trip per kind (`fromTradePayload(toTradePayload(f))` equals `f`); a quotation payload has no `accNo` and no `submitEInvoice`; `quotationToInvoice` keeps lines and blanks accounts; `draftPath` for the four types.

- [ ] **Step 1:** Failing tests → `npx vitest run src/features/accounts/trade.test.ts src/features/accounts/docs.test.ts` fails.
- [ ] **Step 2:** Implement → passes; `npx tsc -b --noEmit` clean.
- [ ] **Step 3:** Commit `feat(accounts): purchase and sales form model`.

---

### Task 4: Attachments

**Files:**
- Create: `src/features/accounts/attachmentsApi.ts` (not `attachments.ts`: it would collide with `Attachments.tsx` on a case-insensitive disk), `attachmentsApi.test.ts`, `Attachments.tsx`, `Attachments.test.tsx`

**Interfaces:**
- Consumes: Task 1's table and bucket.
- Produces (`attachmentsApi.ts`): `interface Attachment { id; draft_id; path; file_name; mime_type; size_bytes; created_at }`, `ATTACH_MAX_BYTES = 10 * 1024 * 1024`, `ATTACH_TYPES` (the five MIME types), `fileProblem(file): string | null` (`<name> is not a photo or PDF`, `<name> is over 10 MB`), `fetchAttachments(draftId)`, `uploadAttachment(draftId, file)` (path `<draftId>/<random uuid>.<ext>`; uploads to the bucket, then inserts the row; if the row insert fails the object is removed), `removeAttachment(a)` (row first, then object), `attachmentUrl(a)` (signed URL, 60 seconds).
- Produces (`Attachments.tsx`): `Attachments({ draftId, editable, beforeUpload }: { draftId: string; editable: boolean; beforeUpload?: () => Promise<boolean> })`. Heading `Files`; each file is a button `Open <file name>` with its size; when `editable`, a `Remove <file name>` button per file and a file input labelled `Add a photo or PDF` (`accept="image/*,application/pdf"`, multiple). `beforeUpload` runs first (the form uses it to save the draft so the row exists) and a `false` answer cancels the upload. Errors show inline (`role="alert"`). With no files and not editable it renders nothing.
- Tests (API module mocked): lists files; hides add and remove when not editable; refuses a `.zip` with the message and uploads nothing; calls `beforeUpload` before `uploadAttachment`; a failed upload shows its message.

- [ ] **Step 1:** Failing tests. **Step 2:** Implement; tests and `tsc` pass. **Step 3:** Commit `feat(accounts): files attached to a draft`.

---

### Task 5: The purchase and sales page

**Files:**
- Create: `src/features/accounts/TradeForm.tsx`, `TradeForm.test.tsx`
- Modify: `src/features/accounts/accountsApi.ts` only if a helper is missing

**Interfaces:**
- Consumes: Tasks 3 and 4; `fetchMaster` for `debtor` / `creditor`, `account`, `credit_term`, `location`, `tax_code`, `department`; `saveDraft`, `submitDraft`, `fetchDraft`. Follow `CashForm.tsx` for layout, read-only rules, save/submit flow and error display.
- Produces: default export `TradeFormPage({ kind }: { kind: TradeKind })`.
  - Labels the tests rely on: `Date`, `Customer` / `Supplier`, `Customer name` / `Supplier name`, `Credit term`, `Location`, `Description`, `Note`, `Supplier bill number`, `Invoice being credited (optional)`, `Reason`, `Submit e-Invoice to LHDN through AutoCount`, `Line N account`, `Line N description`, `Line N quantity`, `Line N price`, `Line N tax code`; buttons `Add line`, `Save draft`, `Submit for approval`, and on a quotation that has been saved, `Copy to invoice`.
  - Picking a customer or supplier fills the name. With exactly one active location it is preselected. Shows `Total before tax`.
  - `/accounts/invoices/new?from=<quotation draft id>` loads that draft and starts from `quotationToInvoice`; a `from` that is not a quotation is ignored.
  - With no credit term in Settings, a notice: `No credit terms yet. Add them in Accounts Settings.`
  - A posted, submitted, approved or foreign draft is read-only; a draft of another type shows `This document does not exist.`
  - `Attachments` under the lines, `beforeUpload` = save the draft (without the Submit checks) and report success.
  - `saveDraft` is called with `docDate`, `partyCode`, `total`, `description` from the form even though SQL recomputes them.
- Tests (API mocked, as `CashForm.test.tsx` does): a new invoice saves the contract payload; Submit lists the problems and saves nothing; choosing the supplier fills the name; a credit note shows Reason and an invoice does not; a quotation shows no account column and no e-Invoice tick; `?from=` prefills lines with blank accounts; a posted draft is read-only; the wrong type shows the not-exist message.

- [ ] **Step 1:** Failing tests. **Step 2:** Implement; `npx vitest run src/features/accounts && npx tsc -b --noEmit` pass. **Step 3:** Commit `feat(accounts): purchase invoice, quotation, invoice and credit note form`.

---

### Task 6: Lists, approver's view, overview, navigation, routes

**Files:**
- Create: `src/features/accounts/TradeList.tsx`
- Modify: `DraftSummary.tsx`, `DraftSummary.test.tsx`, `AccountsOverview.tsx`, `AccountsOverview.test.tsx`, `src/shared/lib/nav.ts`, `nav.test.ts`, `src/App.tsx`

**Interfaces:**
- `TradeList.tsx`: `InvoiceListPage`, `QuotationListPage`, `CreditNoteListPage`, `BillListPage`, each a `DocumentList` with its `docType`, title (`Invoices`, `Quotations`, `Credit Notes`, `Purchase Invoices`), `newPath`, `newLabel` (`New invoice`, `New quotation`, `New credit note`, `New purchase invoice`), and Plan 2's void footnote.
- `DraftSummary`: a branch for the four types: party name and code, credit term, location, for a bill `Supplier bill <no>`, for a credit note `Reason: …` and `Credits <invoice no>` when set, for invoice and credit note `e-Invoice: will be submitted to LHDN` or `e-Invoice: not submitted`; each line with account (not quotation), description, `qty × price`, amount; a `Total before tax` row; then `<Attachments draftId editable={false} />`.
- Overview: buttons `New invoice`, `New purchase invoice` beside the existing three.
- Nav leaves, in this order: `acc-overview`, `acc-invoices` (`/accounts/invoices`, "Invoices"), `acc-quotations` ("Quotations"), `acc-credit-notes` (`/accounts/credit-notes`, "Credit Notes"), `acc-bills` (`/accounts/bills`, "Purchase Invoices"), `acc-receipts`, `acc-payments`, `acc-journal`, `acc-knockoffs`, `acc-approvals`, `acc-settings`; the four new ones need `accounts_entry`.
- Routes: list, `/new`, `/:id` for `invoices`, `quotations`, `credit-notes`, `bills`; all `accounts_entry`.

- [ ] **Step 1:** Failing tests (summary per type, nav order, overview buttons). **Step 2:** Implement. **Step 3:** `npx vitest run && npx tsc -b --noEmit && npm run build` → zero failures. **Step 4:** Commit `feat(accounts): purchase and sales documents in lists, approvals, overview and navigation`.

---

### Task 7: Live on craft-os-dev against the AutoCount test book

Nothing here touches prod or account book 34225. The test key needs `Quotation.CreateRecord` besides what Plan 2 gave it (invoice, purchase invoice and credit note create rights are there already); a `403` on the quotation push means it is missing.

- [ ] **Step 1:** Deploy: `supabase functions deploy autocount --project-ref egznnbjmicebbhwasloy --no-verify-jwt`. In Accounts Settings on dev add credit term `C.O.D.`; Sync now (Locations 1).
- [ ] **Step 2: Purchase invoice with a file.** Entry user: New purchase invoice, supplier `400-T001`, bill number `[TEST]-B2`, term `C.O.D.`, location `HQ`, one line `610-0000` qty 2 × 12.50; attach a small PDF; Submit. Owner: the card shows the bill number, the line, total 25.00 and the file; Approve. Expected: `Posted`, a `PI-…` number; Open Items for `400-T001` lists it with 25.00 open; the file can no longer be removed.
- [ ] **Step 3: The same bill again** → refused at save: `Bill [TEST]-B2 from this supplier is already entered in Craft OS.`
- [ ] **Step 4: Invoice, then a receipt that settles it** (this also covers Plan 2's untested path). Invoice for `300-T001`, one line `500-0000` 1 × 40, e-Invoice off; approve → `I-…`. New receipt from `300-T001` for 40 ticking that invoice; approve → `OR-…` and an automatic `KO-…`; Open Items for the customer no longer lists the invoice.
- [ ] **Step 5: Quotation and copy.** Quotation for `300-T001`, one line 1 × 55; approve → `QT-…` (or the 403 above: add the permission to the test key, Retry). Open it, Copy to invoice: the new form has the line with no account; pick `500-0000`, save, submit, approve → second `I-…`.
- [ ] **Step 6: Credit note.** Credit note for `300-T001` crediting the invoice from Step 5, reason `[TEST] price correction`, one line `500-0000` 1 × 5; approve → `CN-…`. Open Items: knock the credit note off against that invoice for 5.00; approve → `KO-…`; the invoice shows 50.00 open.
- [ ] **Step 7: No double posting.** Force the posted invoice from Step 4 to `unknown` with `needs_lookup = true`, `autocount_doc_no = null` (the SQL of Plan 2 Task 8 Step 6 with `doc_type = 'invoice'`), run `select public.autocount_call_job('push_queue')`, wait 20 s: `posted` again with the same number, and AutoCount's invoice list has no extra row.
- [ ] **Step 8: A refusal from AutoCount.** An invoice whose credit term does not exist in AutoCount (add `[TEST] NOPE` in Settings first, remove it after): approve → `Push failed` with AutoCount's message; the author can edit and resubmit.
- [ ] **Step 9:** `npx vitest run && npx tsc -b --noEmit`; `git push origin feature/accounts`. Report the document numbers, what was refused and how it read, and anything marked *(spec)* above that turned out different (then correct this plan and the spec's amendments).

---

## What this plan leaves out

- Products, units, discounts, tax-inclusive prices, foreign currency, sales agents, delivery addresses.
- Sending attachments to AutoCount (no endpoint), and files on receipts, payments and journals.
- A link between a quotation and the invoice copied from it; quotation status (`/updatestatus` is forbidden to the function).
- Settling an invoice from its credit note in one step (use Open Items).
- Prod. Going live needs its own steps: wider permissions on the real key, secrets, the three migrations, the cron jobs, the e-Invoice default decided, and the owner's go-ahead.
