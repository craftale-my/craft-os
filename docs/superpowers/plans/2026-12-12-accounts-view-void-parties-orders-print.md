# Accounts Plan 4: Document View, Void, Customers and Suppliers, Orders and Returns, Print

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Each task below is a contract: files, behaviour, exact names and messages. Write tests first.

**Goal:** Close the largest gaps between the Craft OS Accounts module and AutoCount's own screens: open any posted document, see whether it is paid, void it with approval, keep customers and suppliers, see who owes what, enter purchase orders and purchase returns, mark quotations won or lost, and print a document.

**Architecture:** Unchanged from Plans 1–3. Everything that changes the ledger is a row in `ac_drafts` that someone else approves and the `autocount` Edge Function sends exactly once. Reads go live through the function. Five new `doc_type` values: `purchase_order`, `purchase_return`, `void`, `customer`, `supplier`.

**Tech stack:** React 19 + TypeScript + Tailwind + Vite + Vitest; Supabase Postgres (RLS, SQL functions); Edge Function `autocount` (Deno).

## Global Constraints

- UI strings, code comments, SQL comments in English. Comments are sparse and explain why.
- Dev only: Supabase project `egznnbjmicebbhwasloy`, AutoCount test book 76412. Never the real book 34225 or prod.
- The API key and Key ID stay function secrets. No secret is printed or committed.
- A document is created, voided or changed in AutoCount only from an approved draft, by someone other than its author. The two exceptions are status marks on a quotation or purchase order (Task 2, `set_status`), which change no ledger figure.
- `client.ts` stays the only file that builds a request, and refuses every method and path not listed in Task 2.
- Money is MYR at rate 1. Amounts are whole cents; quantities up to 4 decimals.
- Existing behaviour and tests of Plans 1–3 must not change, except where a task says so.
- Do not commit, stash or switch branches inside a task; the controller commits.

## Facts about the AutoCount API (verified on the test book or in the Swagger file)

- `GET {path}?docNo=` returns `{ master, details }`. The master carries `status` (text, e.g. `Full Payment`, `Pending`), `outstandingAmount`, `dueDate`, `cancelled`, `voidReason`, `totalExTax`, `tax`, `netTotal`, `finalTotal`.
- `POST {path}/void?docNo=` with `{ voidReason }` (required, at most 300 characters) answers 204. Exists for journalentry, payment, purchaseinvoice, quotation, invoice, creditnote, purchaseorder, purchasereturn. A knock-off has no void: `DELETE /knockoffentry?docNo=` answers 204.
- `GET {path}/knockoffdetails?docNo=` returns `[{ knockOffDocNo, knockOffDate, knockOffAmount }]` for invoice, creditnote, journalentry, payment, purchaseinvoice, purchasereturn.
- `POST /purchaseorder`: master as a quotation's but `creditorCode`* `creditorName`* `purchaseLocation`* `creditTerm`*; lines without `accNo`; `autoFillOption: { taxCode }`.
- `POST /purchasereturn`: master as a purchase invoice's plus `reason` (≤80), `supplierInvoiceNo` (≤50), `supplierCNNo` (≤50); lines with `accNo`*; `autoFillOption: { accNo, taxCode, tariffCode }`.
- `PUT /quotation/updatestatus?docNo=` with `{ documentStatus: int, lostReason? ≤100 }`; `PUT /purchaseorder/updatestatus?docNo=` with `{ documentStatus: int }`. Both 204. The integers are not documented: the controller finds them on the test book and fills `STATUS_CODES` (Task 2).
- `GET /debtor?code=`, `POST /debtor`, `PUT /debtor?code=` (full record), same for `/creditor`. Record fields used here: `accNo` (≤12), `companyName`* (≤100), `registerNo` (≤25), `address` (≤200), `postCode` (≤10), `phone1` (≤25), `emailAddress` (≤255), `attention` (≤40), `currencyCode`*, `creditTerm`*, `isActive`.
- `GET /companyprofile` returns the company's name and address fields.

---

### Task 1: SQL

**Files:** create `supabase/migration-2026-12-12-accounts-plan4.sql` and `supabase/migration-2026-12-12-accounts-plan4-verify.sql`. Both re-runnable. The first ends with `select 'accounts plan 4 applied'`, the verify with `select 'VERIFY accounts plan 4 OK'` and follows the style of `supabase/migration-2026-12-11-accounts-trade-verify.sql` (runs in a transaction it rolls back, impersonates users through `request.jwt.claims`).

1. `ac_drafts.doc_type` check gains `purchase_order`, `purchase_return`, `void`, `customer`, `supplier`.
2. New column `ac_drafts.voided_at timestamptz` (null).
3. Unique index `ac_drafts_doc_no_uidx` is rebuilt as `(doc_type, autocount_doc_no) where autocount_doc_no is not null and doc_type not in ('customer', 'supplier')` (the same customer may be changed many times). `ac_finish` and `ac_resolve` skip their "number already used" check for these two types.
4. `ac_save_draft` restated from the Plan 3 version, same signature, adding:
   - `purchase_order`, `purchase_return`: handled exactly like `purchase_invoice` in the trade branch (party from `master.creditorCode`, date from `master.docDate`), without the bill-number guard.
   - `void`: payload must have `target.docType` in (journal, receipt, payment, purchase_invoice, quotation, invoice, credit_note, knock_off, purchase_order, purchase_return), non-blank `target.docNo`, and `voidReason` of 1–300 characters after trim, else `A void needs the document and a reason.` Date from `payload.docDate`. Party null. Refused with `A void of % is already entered in Craft OS.` when another void draft with status other than `rejected` has the same target type and number (case-insensitive, trimmed; advisory lock as `ac_bill_taken` does). Helper `ac_void_taken(p_id, p_type, p_no)`, not executable by users.
   - `customer`, `supplier`: payload must have `mode` in (`create`, `edit`) and `record.accNo` of 1–12 characters and non-blank `record.companyName`, else `A customer or supplier needs a code and a name.` Party = upper-trimmed `record.accNo`; date = today in Malaysia when `p_doc_date` is null; total 0. Refused with `A change to % is already waiting in Craft OS.` when another draft of the same type and party has a status other than `posted` or `rejected`. Helper `ac_party_taken(p_id, p_type, p_party)`.
5. `ac_bill_taken` ignores drafts with `voided_at` set.
6. `ac_finish`, restated: when a `void` draft becomes `posted`, set `voided_at = now()` on every other draft whose `doc_type = payload.target.docType` and `autocount_doc_no = payload.target.docNo`, and log `voided` on each with the void draft's id. Same in `ac_resolve` when a void is marked posted.
7. `ac_master` gets no schema change. The function writes customer and supplier rows with the service role (Task 2).

Verify covers: each new type saves and submits; a second void of the same target is refused and is allowed after the first is rejected; a second waiting change of the same customer is refused; two posted changes of one customer both finish; a posted void stamps `voided_at` on the original and frees its supplier bill number; an entry-only user cannot approve; Plan 1–3 verifies still pass (run them too).

### Task 2: Edge Function

**Files:** `supabase/functions/autocount/{client.ts,documents.ts,push.ts,access.ts,index.ts}` and their tests; new `supabase/functions/autocount/special.ts` (+ test) for void and customer/supplier pushes.

**client.ts** — `acRequest` accepts `'GET' | 'POST' | 'PUT' | 'DELETE'`. `isAllowed`:
- `CREATE_PATHS` adds `/purchaseorder`, `/purchasereturn`, `/debtor`, `/creditor`.
- POST `<p>/void` only for p in journalentry, payment, purchaseinvoice, quotation, invoice, creditnote, purchaseorder, purchasereturn.
- PUT only `/debtor`, `/creditor`, `/quotation/updatestatus`, `/purchaseorder/updatestatus`.
- DELETE only `/knockoffentry`.
- Everything else as before. PUT sends a JSON body; DELETE sends none.

**documents.ts**
- `DocType` adds the five types. `DOC` adds `purchase_order: { path: '/purchaseorder', refField: 'ref' }`, `purchase_return: { path: '/purchasereturn', refField: 'ref' }`. `void`, `customer`, `supplier` have no entry in `DOC`: introduce `type LedgerDocType = Exclude<DocType, 'void' | 'customer' | 'supplier'>` and key `DOC` by it; `PUSHABLE` lists all thirteen.
- `TRADE` adds `purchase_order` (name `purchase order`, supplier, code required, no line account, no e-Invoice, `autoFill: { taxCode: false }`) and `purchase_return` (name `purchase return`, supplier, line account, `extra: ['reason', 'supplierInvoiceNo', 'supplierCNNo']`, `autoFill: { accNo: false, taxCode: false, tariffCode: false }`). `checkTrade`: a purchase return needs `reason` (≤80, `The purchase return has no reason`), `supplierInvoiceNo` and `supplierCNNo` optional (≤50 each, `The supplier bill number is over 50 characters`, `The supplier credit note number is over 50 characters`). `tradeBody` trims `supplierCNNo` and sends blank as null.
- `KO_SIGN` already has `PR: 1`.
- `checkPayload` for `void`: target type known, `docNo` non-blank, reason 1–300 (`The void has no document`, `The void has no reason`, `The void reason is over 300 characters`). For `customer` / `supplier`: `mode` is create or edit (`The record does not say whether it is new`), `accNo` 1–12 (`The record has no code`, `The code is over 12 characters`), `companyName` 1–100, `creditTerm` non-blank (`The record has no credit term`), `currencyCode === 'MYR'`, each optional text within its limit, `isActive` boolean.
- `partyBody(record)`: allow-list of the eleven record fields above, text trimmed, blank optional text as null.

**special.ts** — `pushVoid(ports, d)` and `pushParty(ports, d)`, called from `pushOne` before the generic path when `d.doc_type` is one of the three. Ports add `get(path, query)`, `voidDoc(path, docNo, reason)`, `remove(path, docNo)`, `put(path, query, body)`, `saveParty(kind, code, name, isActive, raw)`.
- **Void.** `GET` the target. `not_found`: a knock-off whose draft `needs_lookup` is `posted` (it was deleted); otherwise `failed_validation` `AutoCount has no <label> <docNo>`. `cancelled === true`: `posted`. Otherwise send the void (or the delete for a knock-off): ok → `posted`; validation → `failed_validation` with AutoCount's message; auth → `failed_auth`; rate limit → `rate_limited`; unknown → `unknown`. `docNo` reported to `finish` is the target's number. Auth, rate-limit and unknown replies on the first `GET` map the same way and send nothing.
- **Customer / supplier, create.** `GET /debtor?code=` (or `/creditor`). Found with the same name (trimmed, case-insensitive) → `posted`. Found with another name → `failed_validation` `Code <code> is already used by "<name>" in AutoCount`. `not_found` → `POST` the record → ok → `posted`.
- **Customer / supplier, edit.** `GET`; `not_found` → `failed_validation` `AutoCount has no <customer|supplier> <code>`; found → `PUT ?code=` with the live record overlaid by `partyBody(record)` (fields the form does not own keep their live values) → ok → `posted`.
- After `posted` in both modes call `saveParty` so the new name is selectable at once; a failure there is logged and does not change the outcome. `index.ts` implements it as an upsert into `ac_master` (`kind` debtor/creditor, `source` autocount, `synced_at` now, `raw` = the record sent), matching what `sync.ts` writes.

**index.ts actions** (access in `access.ts`):
- `get_document` (any) now answers `{ document, settledBy }`: `settledBy` is `[{ docNo, date, amount }]` from `knockoffdetails` for the types that have it, `[]` when it has none, `null` when that second call failed (the document still shows). Accepts the two new ledger types.
- `list_documents` rows gain `status` (master `status` text or ''), `outstanding` (number or null), `dueDate` (YYYY-MM-DD or '').
- `aging` (any) `{ side: 'customer' | 'supplier' }`: reads invoice (or purchase invoice) listings from 24 months ago to today, at most 20 pages, keeps rows not cancelled with `outstandingAmount > 0`, answers `{ rows: [{ partyCode, partyName, docNo, docDate, dueDate, total, outstanding }], truncated }`. Cached 5 minutes per side.
- `get_party` (any) `{ side, code }` → `{ record }` (the live record) or 404 `AutoCount has no such customer` / `supplier`.
- `company_profile` (any) → `{ profile }` (the body of `/companyprofile`), cached 1 hour.
- `set_status` (any) `{ docType: 'quotation' | 'purchase_order', docNo, status, lostReason? }`: `status` must be a key of `STATUS_CODES[docType]`; sends the PUT; answers `{ ok: true }`. `STATUS_CODES = { quotation: { pending: 0, success: 1, lost: 2 }, purchase_order: { pending: 0, closed: 1 } }` — exported from `documents.ts`, values to be confirmed by the controller on the test book. `lostReason` required (≤100) when status is `lost`, else not sent.
- The list cache is cleared for a type when a void of that type posts through `push`.

Tests: every new branch of `isAllowed`, both bodies and checks, every reply kind in void and party pushes (with fake ports), `set_status` validation.

### Task 3: Front end, shared model

**Files:** `src/features/accounts/{types.ts,docs.ts,draftStatus.ts,accountsApi.ts,trade.ts,DraftSummary.tsx}` (+ tests).
- `DocType` adds the five types; `AcDraft.voided_at: string | null` (added to `DRAFT_COLUMNS`). `LiveRow` gains `status`, `outstanding`, `dueDate`.
- `TYPE_LABEL`: `Purchase order`, `Purchase return`, `Void`, `Customer`, `Supplier`. Paths: `/accounts/purchase-orders`, `/accounts/purchase-returns`, `/accounts/voids`, `/accounts/customers/drafts`, `/accounts/suppliers/drafts` (so `draftPath` gives `/accounts/customers/drafts/<id>`).
- `viewPath(docType, docNo)` = `/accounts/view/<docType>/<encodeURIComponent(docNo)>`; `printPath` likewise under `/accounts/print/`. Only for ledger types.
- `TradeKind` adds `purchase_order` (as quotation: no account column, supplier side) and `purchase_return` (as credit note on the supplier side: `Reason` required, `Supplier bill number` and `Supplier credit note number` optional). `orderToBill(payload)` mirrors `quotationToInvoice`.
- API: `fetchDocument(docType, docNo)` → `{ document, settledBy }`; `fetchAging(side)`; `fetchParty(side, code)`; `fetchCompanyProfile()`; `setDocStatus(docType, docNo, status, lostReason?)`; `fetchDraftByDocNo(docType, docNo)`.
- `DraftSummary` branches: void (`Void <label> <docNo>` and the reason), customer/supplier (`New` or `Change` + each filled field), the two new trade kinds.
- A posted draft with `voided_at` shows a `Void` badge beside `Posted` wherever `DraftStatusBadge` is used (pass the draft, keep the old prop working).

### Task 4: Document view, payment status, void

**Files:** new `DocumentView.tsx`, `VoidForm.tsx`, `VoidList` export in `CashList.tsx`; modify `DocumentList.tsx`, `TradeForm.tsx`, `CashForm.tsx`, `JournalForm.tsx`, `KnockOffForm.tsx`, `nav.ts`, `App.tsx`.
- `/accounts/view/:docType/:docNo` (`DocumentViewPage`): type, number, date, due date, party code and name, description, note, our reference; a status badge (`Void` with the void reason; else the master's status text); lines (account when present, description, quantity, unit price, tax code, amount); totals (before tax, tax, total, outstanding when above 0); `Settled by` list linking to each knock-off's view; when a Craft OS draft made it, `Entered in Craft OS by <name>` linking to the draft and its files (read-only `Attachments`). Journal shows debit and credit columns; receipt and payment show payment methods; knock-off shows its lines. Unknown shapes degrade to showing what is there.
- Buttons: `Print` (new tab, Task 7); `Void` (when not cancelled) → `/accounts/voids/new?type=&no=`; quotation: `Mark won`, `Mark lost` (asks a reason), `Reopen`, `Copy to invoice`; purchase order: `Mark closed`, `Reopen`, `Copy to purchase invoice`. Status buttons call `setDocStatus` and reload.
- `DocumentList` live table: the number links to the view; a `Status` column shows the status text, `RM x due` when outstanding is above 0, and an `Overdue` badge when also past `dueDate`. Footnotes no longer tell the user to void in AutoCount.
- A posted draft's own page shows `Open in AutoCount view` linking to the view.
- `VoidForm` (`/accounts/voids/new`, `/accounts/voids/:id`): loads the target live and shows number, date, party, total; `Reason` textarea (required, 300); `Save draft`, `Submit for approval`. Refuses to start when the target is already void. Payload `{ target: { docType, docNo }, voidReason, docDate: today }`; total = the target's total; description = `Void <docNo>`. Knock-off wording: `Delete knock-off` instead of `Void`.
- Nav gains `Voids` (`/accounts/voids`, drafts only list).

### Task 5: Customers, suppliers, aging

**Files:** new `party.ts` (+test), `PartyList.tsx`, `PartyPage.tsx`, `PartyForm.tsx`, `Aging.tsx`, `aging.ts` (+test); `nav.ts`, `App.tsx`.
- `/accounts/customers`, `/accounts/suppliers`: searchable list from `ac_master` (code, name, active), `New customer` / `New supplier`, a `Waiting changes` section listing drafts of that type not yet posted.
- `/accounts/customers/:code` (and suppliers): live record (`fetchParty`), open documents today (`fetchOpenItems`) with a total and aging buckets by document date, buttons `Edit`, `New invoice` (`/accounts/invoices/new?party=<code>`; `New purchase invoice` for a supplier), `New receipt` / `New payment`. `TradeForm` and `CashForm` accept `?party=`.
- `PartyForm` (`/accounts/customers/new`, `/accounts/customers/new?code=` to change an existing one, `/accounts/customers/drafts/:id`): fields Code (locked when changing), Name, Registration no., Address, Postcode, Phone, Email, Attention, Credit term (select from `credit_term`), Active. `partyProblems` mirrors the server checks. Payload `{ mode, record }` with `currencyCode: 'MYR'`.
- `/accounts/aging?side=customer|supplier`: `bucketOf(dueDate, today)` → `Not due`, `1–30`, `31–60`, `61–90`, `Over 90`; one row per party with a column per bucket and a total, a grand-total row, expandable to its documents (linking to the view); a note that it counts invoices only and unapplied credits show on the party's page; `truncated` shows a warning.

### Task 6: Purchase orders and purchase returns

**Files:** `TradeForm.tsx`, `TradeList.tsx`, `nav.ts`, `App.tsx` (+ tests). Lists and forms for the two kinds at the Task 3 paths; `Copy to purchase invoice` from a purchase order draft and from its view (`/accounts/bills/new?from=<draftId>` or `?fromDoc=purchase_order:<docNo>` reading the live document).

### Task 7: Print

**Files:** new `PrintDocument.tsx`, `print.ts` (+test); `App.tsx` (route outside `AppLayout`, still behind `accounts_entry`).
- `/accounts/print/:docType/:docNo` for quotation, invoice, credit note, purchase order, purchase return, receipt, payment. A4 page: the logo `/craft-logo.jpg`, company name, registration number and address from `fetchCompanyProfile()`; the title (`QUOTATION`, `INVOICE`, `CREDIT NOTE`, `PURCHASE ORDER`, `PURCHASE RETURN`, `OFFICIAL RECEIPT`, `PAYMENT VOUCHER`); number, date, due date and credit term; the other party's name and address; lines; totals; description and note; a `VOID` watermark when cancelled; `This is a computer-generated document.` A `Print or save as PDF` button calls `window.print()` and is hidden on paper (`@media print`), as is everything but the sheet.
- `print.ts` holds the pure shaping (`toPrintModel(docType, document, profile)`), so it is tested without a browser.

### Task 8: Live test on dev (controller)

Add the permissions the new calls need to the test key (void for each type, `KnockOffEntry.DeleteRecord`, `PurchaseOrder` and `PurchaseReturn` create/get, `Debtor` and `Creditor` update, the two `UpdateStatus`). Apply the SQL on dev and run all four verifies. Deploy the function. Then on the test book: find the status integers; post a purchase order and copy it to a bill; post a purchase return and knock it off against a bill; create a customer and a supplier, change one; void an invoice that has a knock-off (expect AutoCount's refusal), delete the knock-off, void again; force a void and a customer to `unknown` and confirm nothing is sent twice; open the view, aging and print pages in the browser.
