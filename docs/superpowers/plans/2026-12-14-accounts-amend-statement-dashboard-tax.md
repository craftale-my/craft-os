# Accounts Plan 5 — change posted documents, statement, dashboard, pay from a document, tax details

> **For agentic workers:** each task is dispatched to one agent with this file as its requirements. Read the
> Global Constraints and your own task; other tasks are context only.

**Goal:** A posted document can be changed (through approval, sent to AutoCount exactly once); a customer or
supplier has a statement for a period; the Overview shows what AutoCount's home page shows; an invoice or bill
is paid from its own page; a customer or supplier carries the tax details an e-Invoice needs.

**Architecture:** unchanged — drafts in `ac_drafts`, a second person approves, the `autocount` Edge Function
pushes. New draft type `amend`. Statement and dashboard are read-only function actions computed from AutoCount
listings. Tax details ride inside the existing `customer` / `supplier` draft.

**Tech stack:** React 19 + TS + Tailwind + Vitest; Supabase Postgres; Deno Edge Function tested with vitest
(`npx vitest run supabase/functions/autocount`).

## Global Constraints

- Work only in this worktree. Never touch prod, never call the network, never deploy, never run SQL on a
  database (the controller does). Do not commit, stash, switch branch or `git add`.
- UI strings English, plain words, no jargon ("Change", not "Amend", in everything the user reads). Comments
  sparse and English.
- Nothing reaches AutoCount without approval by someone other than the author, except reads.
- A push that is sent again after an unknown answer must never apply twice and must never report success for
  something it did not do: read the target first.
- Test first. Finish with the task's test command and `npx tsc -b --noEmit` clean.
- AutoCount facts (verified on the test book):
  - `GET {path}?docNo=` → `{ master, details }`, payments also `paymentDetails`. `PUT {path}?docNo=` takes the
    same body as `POST {path}` (`master`, `details`, `paymentDetails`, `autoFillOption`, `saveApprove`) → 204.
  - Live master fields: trade docs `docDate, debtorCode|creditorCode, debtorName|creditorName, creditTerm,
    description, note, ref, salesLocation|purchaseLocation, inclusiveTax, cancelled, netTotal`; lines `accNo,
    description, qty, unitPrice, taxCode, deptNo, discount`. Cash book: master `docType (OR|PV), docDate,
    dealWith, description, note, docNo2`; lines `accNo, description, amount, taxCode, deptNo`; paymentDetails
    `paymentMethod, paymentAmt, chequeNo, bankCharge, paymentBy`. Journal: master `docDate, description, note,
    docNo2`; lines `accNo, description, dr, cr, taxCode, deptNo, ref`.
  - Listings (`GET {path}/listing?page=&startDate=&endDate=`, payments also `docType=`) return rows of
    `{ master, details[, paymentDetails] }` in PascalCase; read fields with `field()` from `client.ts`.
  - Tax entity: `GET /taxentity/listing?page=1` → `{ data: [{ TaxEntityId, Name, TIN, Classification,
    BusinessRegistrationNumber, IdentityType, IdentityNo }] }`; `GET /taxentity?taxEntityId=` → full record;
    `POST /taxentity` → 201; `PUT /taxentity?taxEntityId=` → 204. Fields: `tin(20) taxBranchId(10)
    classification(1: 'B' business) identityType(8) identityNo(30) businessRegistrationNumber(20)
    sstRegistrationNumber(17) tourismTaxRegistrationNumber(17) msicCode(5) businessActivityDescription(300)
    name(100) address(200) postCode(10) city(50) phone(25) emailAddress(255) countryCode(3) stateCode(50)
    taxCategory(1) taxClassification(1)`. AutoCount's own form requires name, address, post code, city, phone,
    email; defaults MSIC `00000` / `NOT APPLICABLE`, country Malaysia. A customer or supplier record has a
    text field `taxEntity` linking it; what text it holds is NOT yet known (the controller finds out on the
    test book) — keep it in one function.

## Contracts

### Draft type `amend` (shown to users as "Change")

`ac_drafts.doc_type = 'amend'`, `description = 'Change <docNo>'`, payload:

```jsonc
{
  "target": { "docType": "<journal|receipt|payment|purchase_invoice|quotation|invoice|credit_note|purchase_order|purchase_return>", "docNo": "I-000004" },
  "basis": "<fingerprint the function gave for the live document when the form opened>",
  "docDate": "2026-12-09",            // day the change was entered
  "record": { /* exactly the payload a NEW draft of target.docType would carry, without `settle` */ },
  "before": { /* the same shape, as the form loaded it — for the approver's eyes only, never sent */ }
}
```

### Function actions (all access `any` unless said)

- `get_document` — adds `basis: string` to its answer (fingerprint of the live document).
- `statement { side: 'customer'|'supplier', code, from, to }` →
  `{ party: { code, name }, from, to, opening, rows: [{ date, docNo, docType, description, debit, credit, balance }], closing, truncated }`.
  `docType` is one of our type names (`invoice`, `credit_note`, `receipt`, `journal`, `purchase_invoice`,
  `purchase_return`, `payment`). Balance = what the customer owes us / what we owe the supplier. `debit`
  raises it, `credit` lowers it; one of the two is 0.
- `dashboard {}` → `{ asOf, sales: { total, days: [{ date, total }] } /* 30 days, every day present */,
  receivable: { total, overdue, count }, payable: { total, overdue, count, truncated },
  quotations: { pending: { count, total }, won: { count, total }, lost: { count, total } } /* 365 days */ }`.
- `tax_entities {}` (exists) → `{ rows }`; `get_tax_entity { id }` → `{ record }`.
- `get_party` — adds `tax: <full tax entity record> | null` (the one its `taxEntity` links to).

### Party payload gains optional tax details

```jsonc
{ "mode": "create"|"edit", "record": {…}, "original": {…},
  "tax": { "name", "tin", "businessRegistrationNumber", "sstRegistrationNumber", "identityType", "identityNo",
           "address", "postCode", "city", "stateCode", "countryCode", "phone", "emailAddress" },   // or absent
  "taxOriginal": { /* same keys, as loaded; absent when the party had none */ } }
```

---

### Task 1: Backend (SQL + Edge Function)

**Files:** new `supabase/migration-2026-12-14-accounts-plan5.sql` (+ `-verify.sql`); `supabase/functions/autocount/`
`client.ts`, `documents.ts`, `special.ts`, `push.ts`, `index.ts`, `access.ts`, new `ledger.ts` (statement +
dashboard maths, pure) and tests beside each.

SQL (model it on `migration-2026-12-12-accounts-plan4.sql`: same style, re-runnable, restate functions whole):
- allow `doc_type = 'amend'`; add `ac_drafts.amended_at timestamptz`.
- `ac_amend_taken(p_id, p_type, p_doc_no)`: true when another `amend` for the same target (type exact, number
  without case or surrounding blanks) has a status outside `posted`, `rejected`, `failed`, or a `void` of that
  target has a status outside `rejected`, `failed`. `ac_save_draft` refuses with
  `A change to <docNo> is already waiting in Craft OS.` / `<docNo> is being voided or is void.` (advisory lock
  like `ac_void_taken`). Also make `ac_void_taken` callers refuse a void while an amend of the same target is
  waiting: `A change to <docNo> is waiting. Approve or reject it first.`
- `ac_save_draft` branch for `amend`: target type in the nine above and a non-blank number; `basis` non-blank
  text; `record` an object; `docDate` a date. Row: `doc_date = docDate`, `description = 'Change ' || docNo`,
  `total = p_total`, `party_code = p_party_code`.
- `amend` is left out of the `(doc_type, autocount_doc_no)` unique index and of the "number already used"
  checks, exactly as `void` is. A posted amend stores the target's number in `autocount_doc_no`.
- when an amend finishes as posted (`ac_finish`, `ac_resolve` mark_posted): `ac_stamp_amended` updates the
  original posted draft of that type and number, if Craft OS has one: `amended_at = now()`, `payload =
  amend.payload -> 'record'`, `total = amend.total`, and `doc_date` / `description` from the record's master
  when present. (The row was discarded? then skip it — the `ac_drafts_discarded_guard` trigger from
  `migration-2026-12-13-accounts-discard.sql` raises on any update of a discarded row.)
- verify script: save → guard refusals → finish stamps the original; two amends of one target cannot both wait;
  amend + void interplay; everything rolled back at the end like the other verify scripts.

Function:
- `client.ts`: `PUT` allowed on the eight document paths (`/knockoffentry` stays out) and on `/taxentity`;
  `POST /taxentity` allowed as a create path. Nothing else widens.
- `documents.ts`: `canonical(docType, doc)` — a plain object holding only what our forms own, the same for a
  live document (`{ master, details, paymentDetails }` as AutoCount returns it) and for our own draft payload
  of that type (read the existing body builders to see how a payload maps to AutoCount's fields; the
  comparison must be made on AutoCount field names AFTER building the body, i.e. `canonical(type, liveDoc)`
  vs `canonical(type, bodyBuiltFrom(record))`). Text trimmed, null and missing = `''`; money to 2 decimals,
  quantity and unit price to 4; dates to `YYYY-MM-DD`; lines in order. `fingerprint(docType, liveDoc)` = hex
  SHA-256 of its JSON (Web Crypto, async). `checkPayload('amend', …)` validates target, basis, and `record`
  with that type's existing check; a cash record carrying `settle` is refused
  (`A change cannot settle documents; use Open Items`).
- `special.ts` `pushAmend(ports, d)`:
  1. read the target. Not found → `failed_validation` `AutoCount has no <label> <docNo>`. Receipt/payment of
     the other kind → as the void does. `cancelled` → `failed_validation` `<docNo> is void and cannot be changed`.
  2. `canonical(live)` equals `canonical(body)` → `posted`, nothing sent (this is also how a resend learns the
     first attempt worked).
  3. `fingerprint(live) !== basis` → with `needs_lookup`: `needs_review`
     `AutoCount holds neither what this change started from nor what it asked for. Check <docNo> in AutoCount.`;
     otherwise `failed_validation`
     `<docNo> changed in AutoCount after this was entered. Open it again and enter the change again.`
  4. `PUT {path}?docNo=` with the body the create path would send for `record`, plus: the document's own
     number, and our reference field (`ref` / `docNo2`) carried over from the live master so the link to the
     original Craft OS draft survives. Reply ok → `posted` with AutoCount's `docNo`. Validation refusal → with
     `needs_lookup` `needs_review` (prefix `AutoCount refused the change on a second attempt: `), else
     `failed_validation` with AutoCount's message. Other replies through the existing `refusal()`.
  Never spawns a knock-off. Clears the list caches like a void.
- `pushParty` with `tax`: before the party is written, settle the tax entity — (a) the live party links to one
  → read it; send `PUT` with only the fields that differ from `taxOriginal`, refusing with the party-style
  conflict message when AutoCount moved one of them meanwhile; (b) no link → look for an entity with the same
  TIN (or, when the TIN is blank, the same name, case-insensitive) in the listing and use it; else `POST` one
  (defaults: `classification 'B'`, `msicCode '00000'`, `businessActivityDescription 'NOT APPLICABLE'`,
  `countryCode 'MYS'`), then find it in the listing again to learn its id. Then the party record carries
  `taxEntity: taxEntityLink(entity)` — one exported function, for now returning the entity's TIN, or its name
  when the TIN is blank. Any tax-entity step that fails ends the push with that outcome before the party is
  touched. `checkParty`: when `tax` is present, name, address, postCode, city, phone and emailAddress are
  required and every field respects the lengths above.
- `ledger.ts` (pure, fully unit-tested) + thin wiring in `index.ts`:
  - statement: `closingNow` = signed sum of the party's open items (the existing open-items reader; customer
    side: debit positive, supplier side: credit positive). Movements between `from` and today come from the
    listings — customer: invoice `+netTotal`, credit note `−netTotal`, receipt (`OR`) `−` the amounts of its
    lines whose `accNo` is the customer's code, journal lines on that code (`dr` +, `cr` −); supplier:
    purchase invoice `+`, purchase return `−`, payment (`PV`) lines on the code `−`, journal lines on the code
    (`cr` +, `dr` −). Cancelled documents are left out. `opening = closingNow − Σ(movements from `from` to
    today)`; rows are the movements dated `from..to`, by date then number, each with the running balance;
    `closing` = the last balance (or `opening`). At most 10 pages per listing; more → `truncated: true`.
    Refuse a period over 366 days or `from > to`. Cached 60 s per `side|code|from|to`.
  - dashboard: sales = non-cancelled invoices of the last 30 days by day (`netTotal`); receivable / payable
    from the existing aging rows (overdue = due date before today); quotations of the last 365 days by
    `documentStatus` 0 / 1 / 2, cancelled left out. Cached 5 minutes; shares the in-flight promise.
- `access.ts`: new actions as above.

**Test command:** `npx vitest run supabase/functions/autocount`.

### Task 2: Front end — change a posted document

**Files:** `src/features/accounts/` — `types.ts`, `docs.ts`, `accountsApi.ts`, `liveDoc.ts`/`view.ts`,
`TradeForm.tsx`, `JournalForm.tsx`, `CashForm.tsx` and their pure helpers (`trade.ts`, `journal…`, `cash…`),
`DocumentView.tsx`, `DraftSummary.tsx`, `DraftStatusBadge.tsx`, `CashList.tsx` (new `ChangeListPage`, modelled
on `VoidListPage`), `Approvals.tsx`, `src/shared/lib/nav.ts`, `src/App.tsx`.

- `DocumentView`: a non-cancelled document of the nine types gets an `Edit` link (left of `Void`) to
  `/accounts/changes/new?type=<docType>&no=<docNo>`.
- Routes `/accounts/changes` (list of `amend` drafts, nav item `Changes` just above `Voids`),
  `/accounts/changes/new`, `/accounts/changes/:id`. One page component (`ChangeFormPage`) resolves the target
  (from the query, or from the saved draft) and renders the existing form for that type in "change mode".
- Change mode of a form: starts from the live document (`fetchDocument` → the form's state; `liveToTrade`
  exists for trade types, write the equivalents for journal and cash book and test them against the live
  field names in Global Constraints), or from `draft.payload.record` when the draft exists. Title
  `Change <type name> <docNo>`, subtitle `Nothing changes in AutoCount until someone else approves it`. The
  party (customer / supplier / deal-with account) and the document type cannot be changed — lock those inputs.
  No files section, no settle section, no "copy from". Saving writes doc type `amend` with the payload in
  Contracts: `basis` from `fetchDocument().basis` (kept from the first load when the draft already exists),
  `record` = what the form would save for a new document, `before` = the same built from the untouched live
  state. `p_total` = new total, `p_party_code` = party. Submit refuses when nothing differs from `before`
  (`Nothing was changed`). The form's usual problems list applies. `DiscardButton` stays.
  A voided target, or one AutoCount no longer has, shows the error and no form.
- `DraftSummary` for `amend`: `Change <docNo>` with a `View document` link, then only what differs between
  `before` and `record`: header fields as `Label: old → new`, and the lines as two small tables `Before` /
  `After` when any line differs. Approvals lists them like any draft.
- `DraftStatusBadge` / lists: a posted original whose draft has `amended_at` shows a quiet `Changed` tag.
- Tests for every pure helper, the change-mode behaviours (locked party, nothing-changed refusal, payload
  shape), the summary diff, the route page.

**Test command:** `npx vitest run src/features/accounts`.

### Task 3: Front end — statement, overview, pay from a document, tax details

**Files:** `src/features/accounts/` — `accountsApi.ts`, new `statement.ts`, `StatementPage.tsx`,
`PrintStatement.tsx`, `dashboard.ts`, `AccountsOverview.tsx`, `PartyPage.tsx`, `PartyForm.tsx`, `party.ts`,
`DocumentView.tsx`, `view.ts`, `CashForm.tsx`, `src/App.tsx`.

- Statement: `PartyPage` gets a `Statement` link → `/accounts/customers/:code/statement` (and suppliers).
  Period defaults to the first day of last month through today; `Show` reloads. Table: Date, Number (link to
  the document's view), Type, Description, Debit, Credit, Balance; first row `Balance brought forward`, last
  row `Balance`. A `truncated` answer shows `This period has more documents than can be read at once; choose a
  shorter period.` `Print` opens `/accounts/print/statement/:side/:code?from=&to=` (outside `AppLayout`, like
  `PrintDocument`): company header from `fetchCompanyProfile`, party name and address, the same table,
  `STATEMENT OF ACCOUNT`, period, and the balance due.
- Overview: above the existing queue cards, four cards from `dashboard`: `Sales, last 30 days` (total and a
  small inline SVG bar chart of the days — no chart library), `Customers owe us` (total, overdue in red, link
  to Aging), `We owe suppliers` (same; `truncated` → `at least`), `Quotations, last 12 months` (pending / won
  / lost counts and totals). A failed dashboard call shows one quiet line and never hides the queue cards.
- Pay from a document: `viewActions` gives an invoice with money outstanding `Receive payment` →
  `/accounts/receipts/new?party=<code>&settle=<docNo>`, and a purchase invoice that is not void `Pay` →
  `/accounts/payments/new?party=<code>&settle=<docNo>` (AutoCount reports no outstanding amount on a purchase
  invoice, so the button shows unless its status text says it is fully paid). `CashForm` with `settle=` on a
  new draft: once the party's open items load, that document's row is filled with its full outstanding amount
  and the first line amount is set to the same when the line is still empty. Unknown number → nothing happens.
- Tax details: `PartyForm` gets a collapsible section `Tax details (for e-Invoice)` with a switch
  `This <customer|supplier> has tax details`: Name (defaults to the party name), TIN, Business registration
  no., SST no., Identity type (select: blank, `NRIC`, `BRN`, `PASSPORT`, `ARMY`), Identity no., Address, Post
  code, City, State (text), Country (default `MYS`), Phone, Email. Loaded from `fetchParty().tax` on a change;
  payload per Contracts (`tax` absent when the switch is off; `taxOriginal` on a change that loaded some).
  `partyProblems` mirrors the server's required fields and lengths. `PartyPage` shows TIN and registration
  number when the party has them.
- Tests for the pure helpers (`statement.ts`, `dashboard.ts`, the settle prefill, tax payload and problems)
  and the pages' main states.

**Test command:** `npx vitest run src/features/accounts`.

### Task 4: Controller — review, live test on book 76412, record

Review both sides independently; fix Critical/Important. Apply SQL on dev and run all verify scripts. Deploy
the function to dev. On the test book: find the text a party's `taxEntity` holds and fix `taxEntityLink`;
change an invoice, a bill, a receipt and a journal (approve, push, read back); change one with a stale basis
(refused); force `unknown` and resend (nothing sent twice); statement of 300-T001 and 400-T001 against
AutoCount's own figures; dashboard against AutoCount's home page; receive a payment from an invoice; a
customer with tax details created and changed. Browser-check every new page. Push, ledger, memory.
