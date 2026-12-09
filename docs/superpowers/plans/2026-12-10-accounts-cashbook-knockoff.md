# Accounts Plan 2: Cash Book and Knock Off Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The accountant enters receipts (OR) and payments (PV) in Craft OS, ticks the invoices or bills each one pays, and matches open items by hand; after approval each document reaches AutoCount exactly once and the invoices are knocked off there.

**Architecture:** Plan 1's draft → approve → push pipeline is reused unchanged. Three document types become pushable (`receipt`, `payment`, `knock_off`). A receipt or payment may carry a `settle` list of ours; when it is posted, SQL creates its knock-off draft (already approved, linked by `parent_id`) and the function pushes it next. A knock-off has no reference field in AutoCount, so it is found again by its account and exact lines.

**Tech Stack:** React 19 + TypeScript + Tailwind (Vite), Supabase Postgres with RLS and SQL functions, Supabase Edge Function `autocount` (Deno), Vitest.

**Spec:** `docs/superpowers/specs/2026-12-04-accounts-frontend-design.md` (sections 1 and 4, and its Amendments). **Plan 1:** `docs/superpowers/plans/2026-12-09-accounts-foundation-journal.md` (live on dev).

## How this plan carries its code

Every line of code in this plan was written and run before the plan was written. The code is in patch files next to this document, two per task:

```
docs/superpowers/plans/2026-12-10-accounts-cashbook-knockoff/task-N-tests.patch
docs/superpowers/plans/2026-12-10-accounts-cashbook-knockoff/task-N-code.patch
```

Each task is: apply the tests patch, run the tests and see them fail, apply the code patch, run the tests and see them pass, commit. Apply with `git apply <file>`; if `git apply --check <file>` refuses, stop and report (the branch has moved since 2026-12-09, commit `80522b9`), do not hand-merge.

The patches were applied in order on a clean copy of `feature/accounts` at `80522b9`; the numbers under "Expected" in each task are what that run printed. Final state of that run: 273 test files, 3023 tests passing; `tsc -b --noEmit` clean; the function bundles; `npm run build` succeeds. Read each patch before applying it: the Interfaces block of each task says what to look for.

## What AutoCount does (checked on the test book "Testing", 76412, on 2026-12-09)

These were observed by calling the API, not read from documentation. The code depends on each one.

1. **Receipts and payments** are both created at `POST /payment`; `master.docType` is `OR` or `PV`. The reference goes in `master.docNo2`. The reply's `location` header ends `…/payment?docNo=OR-000001`.
2. **Lines must equal payment methods.** Otherwise: `400 Total Payment not equal to Total Amount.`
3. **One document may mix payment methods** (BANK + CASH); `master.journalType` is a single value. Each payment method carries its own `journalType` (`BANK`, `CASH`) in the payment-method listing; we send the first method's.
4. **A receipt has no knock-off lines.** Settling invoices is a separate Knock Off Entry.
5. **Knock Off Entry**: `{ master: { accNo, docDate }, details: [{ docNo, docType, knockOffAmount }] }`. Invoices (`IV`) are positive, the receipt (`OR`) negative; supplier bills (`PI`) negative, the payment (`PV`) positive. Debits must equal credits (`400 Total debit amount "50" not equals total credit amount "80.00"`); an amount over what is open is refused (`400 KnockOffAmount "40" exceed outstanding amount "30.00" for document "I-000002"`).
6. **Open items**: `GET /knockoffentry/outstandingtransactions?accNo=&docDate=` returns `[{ sourceType, docNo, docDate, amount, knockOffAmount }]`; `amount` is signed (invoice `+100`, receipt `-130`, bill `-80`, payment `+80`), `knockOffAmount` is what is already matched, as a positive figure. Fully matched documents are not returned. An unknown account returns `[]`.
7. **Knock-off listing** rows are `{ master: { docNo, accNo, totalDR, … }, details: [{ docNo, sourceType, knockOffAmount }] }` and the listing accepts `filter.accNo: { multiSelect: [accNo] }`. There is no reference field, so a knock-off is recognised by account plus exact lines.
8. **The account listing includes customer and supplier accounts** (`300-T001`, `400-T001`), so `ac_master` kind `account` already offers them on lines.
9. **Receipt listing rows** carry `master.docNo2`, `dealWith`, `netTotal`, `status` (`Unapplied`, `Fully Applied`).

Test data left in the test book by these checks, all marked `[TEST]`: customer `300-T001`, supplier `400-T001`, invoices `I-000001` (fully matched) and `I-000002` (RM 30 still open), bill `PI-000001` (open, RM 80), receipts `OR-000001` (matched) and `OR-000002` (RM 30 open), payment `PV-000001` (open, RM 80), knock-off `KO-000001`. Task 8 uses the open ones.

## Design decisions in this plan

- **`settle` and `partyCode` are ours.** They live in the draft payload beside AutoCount's fields and are never sent: the function builds each outgoing body from an allow-list.
- **The knock-off inherits the receipt's approval.** The approver sees the settlement lines on the receipt's card; when the receipt posts, its knock-off is created `approved`, with the same author and approver. A knock-off entered by hand on Open Items goes through approval like any document.
- **A receipt settles invoices (`IV`) only; a payment settles bills (`PI`) only.** Anything else (credit notes, earlier receipts, journals) is matched on Open Items.
- **Line amounts are positive.** AutoCount allows a negative line on a receipt or payment (it reverses the side); v1 does not offer it.
- **A found knock-off must not belong to another draft.** Two identical knock-offs are possible (two RM 30 part-payments of the same invoice with the same receipt cannot be, but the lookup must not assume it), so the lookup skips AutoCount numbers already recorded on other drafts.
- **Derived, not trusted.** As for journals in Plan 1, a receipt's, payment's and knock-off's date, total, description and party are computed in SQL from the payload; the arguments are ignored for these types.

## Global Constraints

- UI strings are English. Code comments are English.
- **Prod Supabase (`yfsoesxzurzjdwstszru`) and the real account book (34225) are never touched.** Dev is `egznnbjmicebbhwasloy`; it talks to the AutoCount test book 76412 only.
- AutoCount keys exist only as Edge Function secrets. No task prints, logs or stores one.
- The function never sends `PUT`, `DELETE`, `/void` or `/updatestatus` (enforced in `client.ts`, unchanged here).
- A document reaches AutoCount exactly once: lookup before any resend; when unsure, `needs_review`. Nothing in this plan may weaken that.
- Currency `MYR`, rate `1`. A draft never sets AutoCount's `docNo`.
- Draft statuses and outcomes are Plan 1's, unchanged: `draft`, `submitted`, `approved`, `pushing`, `posted`, `failed`, `unknown`, `needs_review`, `rejected`.
- The person who entered a document cannot approve it (database-enforced, unchanged).
- Commands: tests `npx vitest run <paths>`; type check `npx tsc -b --noEmit`; bundle check `npx esbuild supabase/functions/autocount/index.ts --bundle --format=esm --platform=neutral --external:'jsr:*' --log-level=warning --outfile=/dev/null`.
- Work on branch `feature/accounts` (worktree `.claude/worktrees/accounts`). Commit after every task; commit messages end with the session's `Co-Authored-By` line.

## File structure

| File | Change | Responsibility |
| --- | --- | --- |
| `supabase/migration-2026-12-10-accounts-cashbook.sql` | create | `parent_id`, payload-derived facts for the three types, `ac_spawn_knock_off` |
| `supabase/migration-2026-12-10-accounts-cashbook-verify.sql` | create | Self-check, rolls back |
| `supabase/migration-2026-12-09-accounts-verify.sql` | modify | One message changed (`The document has no date.`) |
| `supabase/functions/autocount/documents.ts` (+ test) | modify | Bodies, checks and find-again rules for receipt, payment, knock-off |
| `supabase/functions/autocount/push.ts` (+ test) | modify | Knock-off lookup by lines; `takenDocNos` port |
| `supabase/functions/autocount/index.ts`, `access.ts` (+ test) | modify | `open_items` action; push the settlement after its receipt; `party` on live rows |
| `src/features/accounts/types.ts`, `accountsApi.ts` | modify | `parent_id`, `party`, payment methods, open items |
| `src/features/accounts/cashbook.ts` (+ test) | create | Receipt/payment form model |
| `src/features/accounts/knockoff.ts` (+ test) | create | Knock-off form model |
| `src/features/accounts/docs.ts` (+ test) | create | Type labels, where each draft opens |
| `src/features/accounts/CashForm.tsx` (+ test) | create | Receipt and payment page |
| `src/features/accounts/KnockOffForm.tsx` (+ test) | create | Open items and knock-off page |
| `src/features/accounts/DocumentList.tsx` (+ test), `CashList.tsx` | create | One list component for every type; the four list pages |
| `src/features/accounts/JournalList.tsx` | replace | Re-exports the shared list |
| `src/features/accounts/DraftSummary.tsx` (+ test) | create | What an approver sees, per type |
| `src/features/accounts/Approvals.tsx`, `AccountsOverview.tsx` (+ test) | modify | Use the summary; count and link every type |
| `src/shared/lib/nav.ts` (+ test), `src/shared/components/Sidebar.tsx`, `src/App.tsx` | modify | Receipts, Payments, Open Items |

---

### Task 1: Database — settlement knock-offs and payload-derived facts

**Files:**
- Create: `supabase/migration-2026-12-10-accounts-cashbook.sql`, `supabase/migration-2026-12-10-accounts-cashbook-verify.sql`
- Modify: `supabase/migration-2026-12-09-accounts-verify.sql` (two expected messages)
- Patches: `task-1-tests.patch`, `task-1-code.patch`

**Interfaces:**
- Consumes: Plan 1's `ac_drafts`, `ac_save_draft`, `ac_finish(…, p_attempt)`, `ac_resolve`, `ac_claim`.
- Produces:
  - Column `ac_drafts.parent_id uuid` (unique when not null: one knock-off per receipt or payment).
  - `ac_save_draft` (same signature): for `receipt` and `payment`, `doc_date` = `payload.master.docDate`, `description` = `payload.master.description`, `total` = sum of `payload.details[].amount`, `party_code` = `payload.partyCode`; for `knock_off`, `doc_date` = `payload.master.docDate`, `party_code` = `payload.master.accNo`, `total` = sum of positive `knockOffAmount`, `description` = `'Knock-off ' || accNo`. A missing date raises `The document has no date.` (for journals too: Plan 1's verify is updated).
  - `ac_spawn_knock_off(p_parent uuid, p_doc_no text) returns uuid` (no user may execute it): creates the settlement draft for a posted receipt or payment that has `payload.settle`; returns null when there is nothing to settle or one exists already. Called from `ac_finish` on `posted` and from `ac_resolve` on `mark_posted`.
  - Settlement draft shape: `doc_type 'knock_off'`, `status 'approved'`, `parent_id`, `created_by` and `approved_by` copied from the parent, payload `{ master: { accNo, docDate }, details: [...settle lines signed, { docNo: <parent's AutoCount no>, docType: 'OR' | 'PV', knockOffAmount: ∓sum }] }`.

- [ ] **Step 1: Apply the tests patch**

Run: `git apply docs/superpowers/plans/2026-12-10-accounts-cashbook-knockoff/task-1-tests.patch`
Read the new verify file: its six checks are the specification of this task.

- [ ] **Step 2: Run the new verify on craft-os-dev to see it fail**

Run `supabase/migration-2026-12-10-accounts-cashbook-verify.sql` on dev (project `egznnbjmicebbhwasloy`).
Expected: an error such as `column "parent_id" does not exist` or `VERIFY FAIL: 1 receipt facts are …`. The transaction aborts and leaves nothing.

- [ ] **Step 3: Apply the code patch and read the migration**

Run: `git apply docs/superpowers/plans/2026-12-10-accounts-cashbook-knockoff/task-1-code.patch`
Check while reading: `ac_save_draft`, `ac_finish` and `ac_resolve` are restated whole (they replace Plan 1's); compare each with `supabase/migration-2026-12-09-accounts.sql` and confirm the only differences are the new branches in `ac_save_draft`, the date message, and one `perform ac_spawn_knock_off(...)` line in each of the other two.

- [ ] **Step 4: Apply the migration on dev, then run both verify files**

Run `supabase/migration-2026-12-10-accounts-cashbook.sql`. Expected: `accounts cashbook applied`.
Run `supabase/migration-2026-12-10-accounts-cashbook-verify.sql`. Expected: `VERIFY accounts cashbook OK`.
Run `supabase/migration-2026-12-09-accounts-verify.sql`. Expected: `VERIFY accounts OK` (Plan 1's rules still hold).
Run the first verify a second time. Expected: `VERIFY accounts cashbook OK` again (it left nothing behind).

Both were run this way on dev on 2026-12-09 inside one rolled-back transaction with the migration, and printed these results.

- [ ] **Step 5: Commit**

```bash
git add supabase/migration-2026-12-10-accounts-cashbook.sql supabase/migration-2026-12-10-accounts-cashbook-verify.sql supabase/migration-2026-12-09-accounts-verify.sql
git commit -m "feat(accounts): settlement knock-offs and payload-derived facts for receipts, payments and knock-offs"
```

---

### Task 2: Function — bodies, checks and find-again rules for the three types

**Files:**
- Modify: `supabase/functions/autocount/documents.ts`, `supabase/functions/autocount/documents.test.ts`
- Patches: `task-2-tests.patch`, `task-2-code.patch`

**Interfaces:**
- Produces (all exported from `documents.ts`):
  - `PUSHABLE` = `['journal', 'receipt', 'payment', 'knock_off']`
  - `withPushRef(docType, payload, pushRef)`: for `receipt`/`payment` returns `{ master: { docDate, currencyCode, currencyRate, journalType, dealWith, description, note, docType: 'OR' | 'PV', docNo: null, docNo2: pushRef }, details: [{ accNo, toAccountRate, description, amount, taxCode, deptNo, inclusiveTax }], paymentDetails: [{ paymentMethod, chequeNo, paymentAmt, toBankRate, bankCharge }], autoFillOption, saveApprove: null }` and nothing else (`settle`, `partyCode` dropped); for `knock_off` returns `{ master: { accNo, docDate, docNo: null }, details: [{ docNo, docType, knockOffAmount }] }`.
  - `checkPayload(docType, payload)`: new refusals for the three types (messages are in the tests).
  - `SETTLES: { receipt: 'IV', payment: 'PI' }`, `KO_SIGN: Record<string, 1 | -1 | 0>`.
  - `listingBody(docType, page, createdFromIso, payload?)`: for `knock_off` adds `filter.accNo = { multiSelect: [payload.master.accNo] }`.
  - `findKnockOff(rows, payload, taken: readonly string[]): string | null` and `findLive(docType, rows, pushRef, payload, taken): string | null`.

- [ ] **Step 1: Apply the tests patch**

Run: `git apply docs/superpowers/plans/2026-12-10-accounts-cashbook-knockoff/task-2-tests.patch`

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run supabase/functions/autocount`
Expected: `Tests 12 failed | 75 passed (87)`, all failures in `documents.test.ts`.

- [ ] **Step 3: Apply the code patch**

Run: `git apply docs/superpowers/plans/2026-12-10-accounts-cashbook-knockoff/task-2-code.patch`

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run supabase/functions/autocount`
Expected: `Test Files 5 passed (5)`, `Tests 87 passed (87)`.

- [ ] **Step 5: Commit**

```bash
git add supabase/functions/autocount/documents.ts supabase/functions/autocount/documents.test.ts
git commit -m "feat(autocount): receipt, payment and knock-off bodies, checks and find-again rules"
```

---

### Task 3: Function — knock-off lookup, open items, settlement push

**Files:**
- Modify: `supabase/functions/autocount/push.ts`, `push.test.ts`, `index.ts`, `access.ts`, `access.test.ts`
- Patches: `task-3-tests.patch`, `task-3-code.patch`

**Interfaces:**
- Consumes: Task 2's `findLive`, `listingBody`; Task 1's `parent_id`.
- Produces:
  - `PushPorts.takenDocNos(docType: DocType, exceptDraftId: string): Promise<string[]>` (asked only for knock-offs). `index.ts` implements it from `ac_drafts.autocount_doc_no`.
  - `lookup` passes the draft's payload to `listingBody` and uses `findLive`.
  - Action `open_items` (`any`): body `{ accNo, date }` → `{ rows: [{ docNo, docType, docDate, amount, outstanding, side: 'debit' | 'credit' }] }`, only documents with something still open.
  - Action `push` answer: `{ outcome }` or, when the document posted, `{ outcome: 'posted', settlement: Outcome | null }`: after a receipt or payment posts, its `approved` child (`parent_id`) is claimed and pushed in the same call, one second later.
  - `list_documents` rows gain `party` (`dealWith`, or `companyName` for knock-offs).

- [ ] **Step 1: Apply the tests patch**

Run: `git apply docs/superpowers/plans/2026-12-10-accounts-cashbook-knockoff/task-3-tests.patch`

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run supabase/functions/autocount`
Expected: `Tests 2 failed | 91 passed (93)` (the knock-off lookup tests in `push.test.ts` and the actions table in `access.test.ts`).

- [ ] **Step 3: Apply the code patch**

Run: `git apply docs/superpowers/plans/2026-12-10-accounts-cashbook-knockoff/task-3-code.patch`

- [ ] **Step 4: Run the tests and the bundle check**

Run: `npx vitest run supabase/functions/autocount`
Expected: `Test Files 5 passed (5)`, `Tests 93 passed (93)`.
Run: `npx esbuild supabase/functions/autocount/index.ts --bundle --format=esm --platform=neutral --external:'jsr:*' --log-level=warning --outfile=/dev/null`
Expected: no output.

- [ ] **Step 5: Commit**

```bash
git add supabase/functions/autocount
git commit -m "feat(autocount): knock-off lookup by lines, open items, settlement pushed after its receipt"
```

---

### Task 4: Front-end model — receipts, payments, knock-offs

**Files:**
- Create: `src/features/accounts/cashbook.ts`, `cashbook.test.ts`, `knockoff.ts`, `knockoff.test.ts`, `docs.ts`, `docs.test.ts`
- Modify: `src/features/accounts/types.ts`, `accountsApi.ts`, `Approvals.test.tsx` (its fixture gains `parent_id: null`)
- Patches: `task-4-tests.patch`, `task-4-code.patch`

**Interfaces:**
- Produces (`cashbook.ts`): `CashKind`, `CashLine`, `CashMethod`, `SettleLine`, `CashFormState`, `MethodInfo { code, journalType, acceptChequeNo }`, `SETTLE_TYPE`, `CASH_WORDS`, `emptyCash(today)`, `emptyCashLine()`, `emptyCashMethod()`, `cashTotals(f)` (cents: `lines`, `methods`, `settle`, `onParty`), `cashProblems(kind, f): string[]`, `toCashPayload(f, methods): Record<string, unknown>`, `fromCashPayload(p, today)`, `mergeSettle(kind, current, open)`.
- Produces (`knockoff.ts`): `OpenItem`, `KoLine`, `KoFormState`, `emptyKo(today, accNo?)`, `toKoLines(items)`, `koTotals(lines)`, `koProblems(f)`, `toKoPayload(f)`, `fromKoPayload(p, today)`, `mergeKoLines(current, open)`.
- Produces (`docs.ts`): `TYPE_LABEL`, `draftPath(d): string | null` (`/accounts/journal|receipts|payments|knockoffs/<id>`).
- Produces (`accountsApi.ts`): `fetchPaymentMethods(): Promise<MethodInfo[]>`, `fetchOpenItems(accNo, date): Promise<OpenItem[]>`; `AcDraft.parent_id`; `LiveRow.party`.

- [ ] **Step 1: Apply the tests patch**

Run: `git apply docs/superpowers/plans/2026-12-10-accounts-cashbook-knockoff/task-4-tests.patch`

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run src/features/accounts`
Expected: `Test Files 3 failed | 8 passed (11)`: the three new test files cannot resolve their modules.

- [ ] **Step 3: Apply the code patch**

Run: `git apply docs/superpowers/plans/2026-12-10-accounts-cashbook-knockoff/task-4-code.patch`

- [ ] **Step 4: Run the tests and the type check**

Run: `npx vitest run src/features/accounts && npx tsc -b --noEmit`
Expected: `Test Files 11 passed (11)`, `Tests 95 passed (95)`, no type errors.

- [ ] **Step 5: Commit**

```bash
git add src/features/accounts
git commit -m "feat(accounts): receipt, payment and knock-off form models"
```

---

### Task 5: Receipt and payment page

**Files:**
- Create: `src/features/accounts/CashForm.tsx`, `CashForm.test.tsx`
- Patches: `task-5-tests.patch`, `task-5-code.patch`

**Interfaces:**
- Consumes: Task 4's `cashbook.ts` and API functions.
- Produces: default export `CashFormPage({ kind }: { kind: 'receipt' | 'payment' })`. Behaviour: choosing a known customer (receipt) or supplier (payment) fills "Received from" / "Pay to" and the first line's account, then loads that party's open invoices or bills live and lists them under "Invoices this receipt pays" / "Bills this payment pays"; a posted or foreign draft is read-only and asks AutoCount for nothing; a draft of another type shows "This document does not exist."
- Input labels the tests rely on: `Date`, `Customer (optional)` / `Supplier (optional)`, `Received from` / `Pay to`, `Description`, `Line N account`, `Line N amount`, `Payment method N`, `Payment method N amount`, `Pay <docNo>`.

- [ ] **Step 1: Apply the tests patch**

Run: `git apply docs/superpowers/plans/2026-12-10-accounts-cashbook-knockoff/task-5-tests.patch`

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run src/features/accounts/CashForm.test.tsx`
Expected: FAIL, cannot resolve `./CashForm`.

- [ ] **Step 3: Apply the code patch**

Run: `git apply docs/superpowers/plans/2026-12-10-accounts-cashbook-knockoff/task-5-code.patch`

- [ ] **Step 4: Run the test and the type check**

Run: `npx vitest run src/features/accounts/CashForm.test.tsx && npx tsc -b --noEmit`
Expected: `Tests 6 passed (6)`, no type errors.

- [ ] **Step 5: Commit**

```bash
git add src/features/accounts/CashForm.tsx src/features/accounts/CashForm.test.tsx
git commit -m "feat(accounts): receipt and payment form with invoices it settles"
```

---

### Task 6: Open items and knock-off page

**Files:**
- Create: `src/features/accounts/KnockOffForm.tsx`, `KnockOffForm.test.tsx`
- Patches: `task-6-tests.patch`, `task-6-code.patch`

**Interfaces:**
- Consumes: Task 4's `knockoff.ts` and API functions.
- Produces: default export `KnockOffFormPage` (routes `/accounts/knockoffs/new` and `/accounts/knockoffs/:id`). Behaviour: pick a customer or supplier and a date; the account's open documents load live in two columns (debits, credits); the accountant types how much to knock off each; Submit is refused unless debits equal credits. A knock-off the system created (`parent_id`) or one already posted is read-only.
- Input labels: `Customer or supplier`, `Date`, `Knock off <docNo>`.

- [ ] **Step 1: Apply the tests patch**

Run: `git apply docs/superpowers/plans/2026-12-10-accounts-cashbook-knockoff/task-6-tests.patch`

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run src/features/accounts/KnockOffForm.test.tsx`
Expected: FAIL, cannot resolve `./KnockOffForm`.

- [ ] **Step 3: Apply the code patch**

Run: `git apply docs/superpowers/plans/2026-12-10-accounts-cashbook-knockoff/task-6-code.patch`

- [ ] **Step 4: Run the test and the type check**

Run: `npx vitest run src/features/accounts/KnockOffForm.test.tsx && npx tsc -b --noEmit`
Expected: `Tests 4 passed (4)`, no type errors.

- [ ] **Step 5: Commit**

```bash
git add src/features/accounts/KnockOffForm.tsx src/features/accounts/KnockOffForm.test.tsx
git commit -m "feat(accounts): open items page that builds a knock-off"
```

---

### Task 7: Lists, approval summary, overview, navigation and routes

**Files:**
- Create: `src/features/accounts/DocumentList.tsx`, `DocumentList.test.tsx`, `CashList.tsx`, `DraftSummary.tsx`, `DraftSummary.test.tsx`
- Replace: `src/features/accounts/JournalList.tsx` (now `export { default } from './DocumentList'`)
- Modify: `src/features/accounts/Approvals.tsx`, `AccountsOverview.tsx`, `AccountsOverview.test.tsx`, `src/shared/lib/nav.ts`, `nav.test.ts`, `src/shared/components/Sidebar.tsx`, `src/App.tsx`
- Patches: `task-7-tests.patch`, `task-7-code.patch`

**Interfaces:**
- Consumes: Tasks 4 to 6.
- Produces:
  - `DocumentList(props: { docType?, title, subtitle, newPath?, newLabel?, noun?, footnote? })`: the journal list generalised. With a `docType` it shows drafts of that type and the live AutoCount list; without one it shows every draft with a Type column and no live list. Its default export is still the journal list page, so `JournalList.test.tsx` passes untouched.
  - `CashList.tsx`: `ReceiptListPage`, `PaymentListPage`, `KnockOffListPage`, `AllDocumentsPage`.
  - `DraftSummary({ d })`: per type, everything that will be posted. Receipt/payment: payer, party account, journal type, note, lines, payment methods, settlement lines. Knock-off: account, each document's side and amount, and a note when the system created it. Journal: as before.
  - `Approvals.tsx` uses `DraftSummary` and `TYPE_LABEL`; after an approve it reports a settlement that did not post.
  - Overview counts every type; tiles open `/accounts/documents?show=…`; buttons for New receipt, New payment, New journal entry.
  - Nav leaves (order): `acc-overview`, `acc-receipts` (`/accounts/receipts`), `acc-payments` (`/accounts/payments`), `acc-journal`, `acc-knockoffs` (`/accounts/knockoffs`, label "Open Items"), `acc-approvals`, `acc-settings`.
  - Routes: `/accounts/documents`, `/accounts/receipts`, `/accounts/receipts/new`, `/accounts/receipts/:id`, the same three for `payments`, `/accounts/knockoffs`, `/accounts/knockoffs/new`, `/accounts/knockoffs/:id`; all `accounts_entry`.

- [ ] **Step 1: Apply the tests patch**

Run: `git apply docs/superpowers/plans/2026-12-10-accounts-cashbook-knockoff/task-7-tests.patch`

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run src/features/accounts src/shared/lib/nav.test.ts`
Expected: `Test Files 4 failed | 11 passed (15)`, `Tests 3 failed | 102 passed (105)`.

- [ ] **Step 3: Apply the code patch**

Run: `git apply docs/superpowers/plans/2026-12-10-accounts-cashbook-knockoff/task-7-code.patch`

- [ ] **Step 4: Run everything**

Run: `npx vitest run && npx tsc -b --noEmit && npm run build`
Expected: `Test Files 273 passed (273)`, `Tests 3023 passed (3023)`, no type errors, the build succeeds. (Counts move if `main` has been merged since; what matters is zero failures.)

- [ ] **Step 5: Commit**

```bash
git add src/features/accounts src/shared/lib/nav.ts src/shared/lib/nav.test.ts src/shared/components/Sidebar.tsx src/App.tsx
git commit -m "feat(accounts): receipts, payments and open items in lists, approvals, overview and navigation"
```

---

### Task 8: Live on craft-os-dev against the AutoCount test book

Nothing here touches prod or account book 34225. The test key "Craft OS dev (test)" already has what this task needs: every `.Get`, `KnockOffEntry.OutstandingTransactions`, `JournalEntry.CreateRecord`, `Payment.CreateRecord`, `KnockOffEntry.CreateRecord` (added 2026-12-09, together with create rights for customers, suppliers, invoices, bills and credit notes that only the test data used).

**Files:** none new. Task 1's SQL was applied in Task 1.

**Interfaces:**
- Consumes: everything above; dev logins with `accounts_entry` (the `manager` role has it on dev) and the owner.
- Produces: receipts, payments and knock-offs posted from Craft OS into the test book, and a record of what was seen.

- [ ] **Step 1: Deploy the function to dev**

Run: `supabase functions deploy autocount --project-ref egznnbjmicebbhwasloy --no-verify-jwt`
Expected: `Deployed Functions.` for `autocount`.
Then, as the owner in Craft OS on dev: Accounts → Accounts Settings → **Sync now**. Expected: `Master data is up to date`, Customers 1, Suppliers 1, Payment methods 2.

- [ ] **Step 2: Open items show what the test book holds**

As the entry user: Accounts → Open Items → **Match open items** → customer `300-T001`, today's date.
Expected: under Debits `I-000002` with 30.00 still open; under Credits `OR-000002` with 30.00 still open. Leave without saving.
Supplier `400-T001`: Debits `PV-000001` 80.00, Credits `PI-000001` 80.00.

- [ ] **Step 3: A payment that settles a bill, end to end**

1. Entry user: Accounts → Payments → **New payment**. Supplier `400-T001`; the first line's account becomes `400-T001`. Description `[TEST] pay PI-000001 again`. Line amount `10`. Payment method `CASH`, amount `10`. Under "Bills this payment pays", `PI-000001`: pay `10`. **Submit for approval**.
2. Owner: Accounts → Approvals. The card shows the payee, the line, `Paid by CASH` and `PI-000001 … Settled by this document once it is posted`. **Approve**.
3. Expected: no warning note. Accounts → Payments: the payment is `Posted` with a `PV-…` number. Accounts → Open Items: a knock-off for `400-T001` is `Posted` with a `KO-…` number, opened read-only with the note "Created by Craft OS to settle a receipt or payment".
4. Check in AutoCount's data through Craft OS: Open Items → Match open items → `400-T001`: `PI-000001` now shows 70.00 still open, and the new `PV-…` does not appear (fully matched).

- [ ] **Step 4: A plain receipt and a knock-off entered by hand**

1. Entry user: New receipt, no customer, "Received from" `[TEST] Walk-in`, description `[TEST] counter cash`, line account `500-0000`, amount `5`, method `CASH` `5`. Submit; owner approves. Expected: `Posted`, an `OR-…` number, and no knock-off created for it.
2. Entry user: Open Items → Match open items → `300-T001`: knock off `I-000002` 30 against `OR-000002` 30. Submit; owner approves. Expected: `Posted` with a `KO-…` number; `300-T001` then shows "Nothing is open on this account."

- [ ] **Step 5: The refusals**

- Entry user: a receipt for `300-T001` with line `20` and method `15`. Expected on Submit: `Lines (20.00) and payment methods (15.00) differ`; nothing saved.
- Entry user: Match open items on `400-T001`, knock off `PI-000001` 80 against `PV-000001` 80 (more than the 70 still open on the bill). Expected on Submit: `PI-000001: 80.00 is more than the 70.00 still open`.
- A knock-off AutoCount refuses: the entry user enters the same knock-off twice, `PI-000001` 70 against `PV-000001` 70, and submits both (both pass our checks, because both were built while 70 was still open). The owner approves the first: expected `Posted`. The owner approves the second: expected a note that AutoCount refused it, the document shows `Push failed`, and opening it shows `AutoCount said: KnockOffAmount "70" exceed outstanding amount "0" for document "PI-000001"` (wording may differ slightly). Its author can open it; nothing is open any more, so it stays a failed draft: note that as the expected end state.

- [ ] **Step 6: No double posting for a knock-off**

In the SQL editor on dev, take the knock-off from Step 4 back to an unknown answer and let the queue run:

```sql
update ac_drafts set status = 'unknown', needs_lookup = true, next_attempt_at = now(), autocount_doc_no = null
 where id = (select id from ac_drafts where doc_type = 'knock_off' and parent_id is null and status = 'posted'
              and payload -> 'master' ->> 'accNo' = '300-T001' order by updated_at desc limit 1)
 returning id, payload -> 'master' ->> 'accNo' as acc;
select public.autocount_call_job('push_queue');
```

Wait 20 seconds, then:

```sql
select status, autocount_doc_no, push_attempts, needs_lookup from ac_drafts
 where doc_type = 'knock_off' and parent_id is null and payload -> 'master' ->> 'accNo' = '300-T001' order by updated_at desc limit 1;
```

Expected: `posted` with the same `KO-…` number as before, `needs_lookup` false. It was found by its account and lines, not sent again (a resend would have been refused by AutoCount anyway: nothing is open any more).

- [ ] **Step 7: Record the outcome**

Run: `npx vitest run && npx tsc -b --noEmit`
Expected: PASS.

```bash
git push origin feature/accounts
```

Tell the owner what was posted to the test book (document numbers), what was refused and how it read on screen, and anything that did not behave as this plan says.

---

## What this plan leaves out

- Purchase Invoice with attachments, Quotation, Invoice, Credit Note (Plan 3).
- Negative lines on a receipt or payment; bank charges; foreign currency.
- Settling anything but invoices from a receipt, or bills from a payment (use Open Items).
- An in-app notification when a push fails (the Overview banner and the Approvals list show it).
- Prod. Going live needs its own steps: wider permissions on the real key, secrets, both migrations, the cron jobs, and the owner's go-ahead.
