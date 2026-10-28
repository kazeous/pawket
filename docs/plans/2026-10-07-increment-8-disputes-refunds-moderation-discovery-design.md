# Increment 8 — disputes, refunds, moderation and appeals

Date: 07/10/2026, Asia/Saigon.
Status: OWNER-APPROVED 07/10/2026, including the §22 defaults ("approved, keep
§22 defaults, write the Stage A plan"). The direction (D1–D17) and the five
design sections were approved in conversation the same day. This permits writing
the Stage A implementation plan only. It does not permit product code,
production changes or activation.

This is a product and architecture specification, not an implementation plan.
Table, route and file names are logical unless they refer to code that already
exists. UI copy shown to users is Vietnamese; this document is English.

Related: [owner review record](../decisions/2026-10-07-increment-8-owner-review.md),
[domain inventory](../audits/2026-10-07-increment-8-domain-inventory.md),
foundation design 23/08 (§3, §4.4, §8, §10.4, §11, §13, §17, §18, §24),
[I6 design](2026-09-25-increment-6-commissions-discovery-design.md) §9–§11,
[I7 design](2026-10-01-increment-7-threads-files-delivery-discovery-design.md) §4, §11, §12,
I3 decisions on [contextual reporting](../decisions/2026-08-29-increment-3-contextual-reporting.md)
and [suspension](../decisions/2026-08-29-increment-3-suspension-publication.md).

## 1. Outcome

Every paid commission has a fair, audited way to end, and bad actors can be
restrained with a path back. Buyer and creator first try to agree: either can
propose cancelling with a refund, or completing with a partial refund. If they
cannot agree, or in clear cases, a dispute goes to the owner, who reads the
order's evidence and rules. A refund is always a transfer from the creator to
the buyer: the buyer enters where to receive it, the creator sends it and
records it, the buyer confirms. A creator who misses a refund deadline stops
taking new orders until they catch up. In Stage B, people can report listings,
requests, messages and files; the owner can warn, restrict, suspend or remove
any account; and penalties can be appealed through a help center that also
publishes the rules.

Example (Stage A): a 1,000,000 ₫ portrait, final delivered 10/11 14:00 with a
7-day review window. On 12/11 the buyer proposes "complete, refund 300,000 ₫".
The creator declines on 13/11. The buyer still has the 5 days that were left and
opens a dispute on 14/11 ("not as agreed"). The creator responds on 16/11. On
18/11 the owner rules "complete with a 200,000 ₫ refund". The order is
`completed` (`ruling`), the slot is freed, and a 200,000 ₫ refund obligation is
created. The buyer enters their account on 18/11; the creator has until the end
of the 5th business day after that, sees a VietQR with the exact amount and a
`PKR…` reference, sends it on 20/11 and records the bank reference. The buyer
confirms receipt on 21/11.

Nothing in I8 moves money. Pawket records evidence, decisions and obligations.
Real commission money stays off until I8, I9 and the other gates in §24 are
accepted.

## 2. Baseline

Already approved and binding on I8:

- Foundation §3 and §10.4: Pawket does not hold buyer funds, does not guarantee
  recovery, and does not move refund money. An approved refund is transferred
  directly from the artist to the buyer; Pawket records it and may restrict an
  account that refuses to comply. A refund record never deletes or overwrites the
  original payment confirmation.
- Foundation §11: a dispute review record includes locked terms and offer
  history, payment events and evidence, thread messages, reference/draft/final
  assets and relevant transitions. An open dispute freezes automatic completion
  and preserves evidence. Enforcement may warn, restrict, suspend or remove.
- Foundation §13: contextual reporting covers creators, listings, requests,
  messages and files, with a documented moderation and appeals process.
- Foundation §18–§19: privileged actions need step-up and an append-only audit
  event; incorrect decisions are corrected by compensating events, never erased.
- I3: a report never automatically hides content or suspends anyone. Suspension
  hides the page; reinstatement does not republish automatically.
- I6: paid orders hold a capacity slot until a valid terminal outcome. Payment
  confirmation is never reverted. Post-payment cancellation, late payments to
  closed orders and the effect of suspension on paid orders were left to I8.
- I7: the completion-hold and evidence-hold ports exist and return false. Review
  window starts at final delivery; `completionDueAt` is the single deadline for
  buyer commands and automatic completion, with the D7 48-hour pause grace. Only
  the order's buyer and creator can read its thread and files; the owner has no
  private-content access. Files are deleted 180 days after the terminal outcome
  unless an evidence hold is active (enforcement still `report_only`).
- AGENTS.md: no custody, escrow, balances or automatic fund movement; payment
  confirmation is untrusted until verified; least privilege and idempotency.

Source baseline: `a47fd7f37401f10533158b178407bf2525cf2c80` (`main`, PR #38).
See the [domain inventory](../audits/2026-10-07-increment-8-domain-inventory.md).

## 3. Decisions taken in discovery (07/10/2026)

| # | Decision | Chosen |
| --- | --- | --- |
| D1 | Shape | One spec, two stages: A "order exits" (the money gate), B "trust & safety" |
| D2 | Exit model | Agree first, then escalate: proposals between parties; dispute for stalemates and clear cases |
| D3 | Refund destination | Buyer enters a refund account; encrypted, shown only to that order's creator as a VietQR, purged after use |
| D4 | Late refund | Past the deadline, the creator's new commission intake pauses automatically and the owner gets a case |
| D5 | When a dispute can open | Defined triggers only; completion stays final |
| D6 | Ruling outcomes | Money outcomes only (complete or close, with or without refund); the opener may withdraw before a ruling |
| D7 | Files after refund | Buyer keeps creator files only if the order ends `completed` |
| D8 | Staff access | Private content only inside an open case; read-only, logged |
| D9 | Suspended creator's paid orders | Creator may finish; each buyer may cancel with a full refund; owner may freeze fulfilment |
| D10 | Payment after close | Buyer claim → creator confirms → full refund owed; never revive the order |
| D11 | Reviewers | Owner only; permissions modelled per action for a later moderator role |
| D12 | Enforcement | Warning, restriction, suspension, removal, for creators and buyers |
| D13 | Appeals | Restrictions, suspensions, removals and content hides, once, within 14 days; warnings and rulings final |
| D14 | New report targets | Public commission packages, commission briefs, thread messages and files |
| D15 | Notices | Dashboard and order pages in I8; I9 notifications are a hard gate before money |
| D16 | Architecture | New `resolutions` module; refunds in `payments`; staff side in `trust` |
| D17 | Help center | `/help` with published policies and "my cases"; locked accounts reach their case by a signed email link |

Section 22 lists smaller defaults that were not discussed individually and need
confirmation in spec review.

## 4. Scope

### Stage A — order exits

- Cancellation proposals and settlements between buyer and creator.
- Disputes: triggers, statements, owner questions, withdrawal, rulings,
  corrections; the completion hold and evidence hold.
- New order end states and a new reservation outcome for paid orders that close.
- Commission refund obligations with the buyer refund account, refund VietQR,
  send and receipt records, deadlines and the intake pause.
- Late-payment claims for orders that closed before payment.
- Effects of creator suspension on paid orders: buyer cancel option, freeze;
  effects of buyer suspension.
- Owner case queue, case-scoped evidence access and access log.
- Help center: commission and refund policy page, "my cases" for disputes,
  claims and refunds.
- Buyer, creator and owner screens.

### Stage B — trust & safety

- Reports on public commission packages, commission briefs, thread messages and
  thread/submission files; hide actions.
- Penalty ladder for any account; restriction checks at command commit;
  `removed` creator capability; account `closed` effects.
- Appeals and appeal review.
- Help center additions: community rules, enforcement and appeals policy, reports
  filed, penalties, appeals; signed-link access for locked accounts; enforcement
  notice email.

### Deferred

| Item | Where |
| --- | --- |
| Moderator role and case assignment | Later; permissions modelled per action now (D11) |
| Tip refunds and late tip payments | Later design; tips unchanged |
| Detecting outgoing refunds through SePay | Later; needs I5 live provider evidence |
| Disputes after completion; appeals of rulings | Not planned (D5, D13) |
| Staff ordering more work or extra revision rounds | Not planned (D6) |
| Contact form, FAQ or article CMS in the help center | Not planned (D17) |
| Email, in-app and Discord notifications for disputes and refunds | I9 (D15); only account-level enforcement notices use email in I8 |
| Break-glass staff access outside a case | Not planned (D8) |
| Adult content | Stays behind the foundation's disabled flag |

## 5. Actors and access

| Actor | May |
| --- | --- |
| Buyer of the order | Propose, answer proposals, open disputes on buyer triggers, add statements, withdraw own dispute, enter/correct refund account, confirm or deny receipt, file a late-payment claim, cancel after creator suspension, report the creator's messages/files (B), appeal own penalties (B) |
| Creator of the order | Propose, answer proposals, open disputes on creator triggers, add statements, withdraw own dispute, view the refund VietQR (recent re-auth), record a refund send, answer a late-payment claim, report the buyer's brief/messages/files (B), appeal own penalties and hides (B) |
| Owner | Everything in §13–§16 through cases; private content only inside an open case (D8) |
| Anyone, including guests | Read published policies; report a public commission package (B), with the existing guest bot control |
| Locked account holder (B) | Through a signed help-center link only: read their penalty notice, submit and track one appeal |
| Unrelated user | Nothing on the order; a request for someone else's case returns not found |

- Every command and every read re-checks the current session and role, as in
  I7; a revoked session gets nothing, including through a stale page.
- A buyer acting as creator on their own order, or the reverse, is rejected by
  role, not by UI hiding.
- Suspended creators keep access to their refund obligations so they can comply.
  Account-suspended users cannot sign in; their obligations follow §9 and §12.

## 6. Cancellation proposals

| Field | Rule |
| --- | --- |
| Kind | `cancel_with_refund` or `complete_with_refund` |
| Amount | Integer VND. Cancel: 0 ≤ X ≤ amount paid. Complete: 1 ≤ X ≤ amount paid − 1, only when the order is `delivered` |
| Note | Required, ≤ 2,000 code points, normalised as I7 message text |
| Response time | 72 hours |

- Either party may propose on an `in_progress` or `delivered` order, including
  while a dispute is open. One pending proposal per order; at most 3 proposals
  per party per order (§22).
- The other party accepts or declines; the proposer may withdraw; at the deadline
  it expires. Declined, withdrawn and expired are terminal for that proposal.
- Accepting `cancel_with_refund`: order → `closed` (`cancelled_by_agreement`).
  Accepting `complete_with_refund`: order → `completed` (`agreement`). Both
  release the slot in the same transaction and create a refund obligation when
  X > 0. An open dispute closes as `settled`.
- A pending proposal on a `delivered` order is a completion hold. When it ends
  without agreement and the order is still `delivered`, the buyer gets back the
  review time that was left when it was made, and at least 48 hours (§8).
- Accept races with buyer acceptance, change requests, dispute rulings and
  automatic completion only through the order version; exactly one commits.

## 7. Disputes and rulings

### 7.1 Opening

| Opener | Trigger (D5) |
| --- | --- |
| Buyer | Order `delivered` and `now < completionDueAt` |
| Buyer | Order `in_progress` and `now ≥ dueAt + 7 days` |
| Buyer | Within 7 days after any proposal on the order ended declined or expired |
| Creator | Within 7 days after their own proposal ended declined or expired |

- Fields: reason category (§22), statement (≤ 4,000 code points), requested
  outcome (one of the ruling outcomes with an amount), and an acknowledgement
  that the owner will review the order's private messages and files (D8).
- One open dispute per order. A party who withdrew may open another on the same
  order only after a new trigger event (a new final delivery or a newly ended
  proposal); the overdue trigger does not re-arm.
- Opening creates the dispute, a `dispute` case, the completion hold and the
  evidence hold atomically. It races with completion through the order version.
- A completed or closed order cannot be disputed.

### 7.2 While open

- The other party has 5 days to respond with a statement and their requested
  outcome. The owner may rule after the response or after the deadline, and may
  extend it.
- Each party may add statements, at most 10 in total per dispute, append-only.
- The owner may post questions that both parties see; parties answer with
  statements.
- Thread messages continue. Submissions, buyer acceptance and change requests are
  paused. Proposals remain available; an accepted proposal settles the dispute.
- The opener may withdraw before a ruling. The order returns to its previous
  state; on a `delivered` order the buyer gets back the review time that was left
  at opening, and at least 48 hours.

### 7.3 Ruling

| Outcome | Allowed when | Order result |
| --- | --- | --- |
| Complete, refund X (0 ≤ X ≤ amount − 1) | Order `delivered` | `completed` (`ruling`) |
| Close, refund X (0 ≤ X ≤ amount) | Any open dispute | `closed` (`cancelled_by_ruling`) |

The UI presents these as four choices: complete with no refund; complete with a
partial refund; close with a full refund; close with a partial refund (including
no refund).

- The owner must hold a fresh step-up and write reasoning shown to both parties
  (≤ 4,000 code points) plus an optional internal note (≤ 2,000). The ruling
  records the order's locked policy revision.
- The ruling ends the order, releases the slot exactly once, closes the dispute
  and its case, and creates the refund obligation when X > 0, in one transaction.
- Rulings are final (D13). A clear error is fixed by a **correction** within 30
  days of the ruling (§22): step-up, reason, audit. A correction changes only the
  money outcome: a higher amount creates a supplementary obligation for the
  difference; a lower amount reduces an obligation that has not been sent, or is
  recorded only if it has (Pawket never reverses a transfer). The order's end
  state and file access do not change.

## 8. Order end states and timing

New transitions (existing I6/I7 transitions unchanged):

| From | To | Actor and condition |
| --- | --- | --- |
| `in_progress`, `delivered` | `closed` (`cancelled_by_agreement`) | Accepted `cancel_with_refund` proposal |
| `delivered` | `completed` (`agreement`) | Accepted `complete_with_refund` proposal |
| `in_progress`, `delivered` | `closed` (`cancelled_by_ruling`) | Ruling "close" |
| `delivered` | `completed` (`ruling`) | Ruling "complete" |
| `in_progress`, `delivered` | `closed` (`buyer_cancelled_after_suspension`) | Buyer cancel while the creator is suspended or removed (§12) |
| `in_progress`, `delivered` | `closed` (`fulfilment_frozen`) | Owner freezes the suspended creator's fulfilment (§12) |

- Every new terminal transition releases the reservation in the same transaction,
  exactly once. The reservation table allows `released` only for slots never
  occupied and `completed` only for completed orders; closing a paid order adds a
  distinct `cancelled` outcome rather than loosening either constraint.
- The thread becomes read-only once the order ends, as I7 already does for
  `completed`. Refund and claim evidence therefore attaches to the refund or claim
  record (§9, §11), not to the thread.
- **Review clock restoration.** When a proposal on a `delivered` order is made, or
  a dispute is opened on one, the order records the remaining review time
  `R = completionDueAt − now`. If the order is still `delivered` when the proposal
  ends without agreement, or the dispute is withdrawn, at time `E`, the new
  `completionDueAt` is `E + max(R, 48 h)`. It remains the single deadline for buyer
  commands and automatic completion, and the I7 pause grace still applies on top.
- Holds: an open dispute or a pending proposal on a `delivered` order makes
  `hasActiveCompletionHold` true. Both buyer acceptance and automatic completion
  consult it inside the completing transaction (I7 §11).
- **Files (D7):** after the order ends `closed` following payment, the buyer can
  no longer download creator submissions (§22: also the creator's thread
  attachments). The buyer keeps their own uploads and the thread text. Screens say
  that Pawket cannot recall copies already downloaded. After `completed` (any
  kind), access is unchanged from I7.
- **Retention:** files of a paid order that closes are deleted 180 days after the
  close, like completed orders. While any case referencing the order is open, the
  evidence hold blocks deletion; afterwards files become eligible no earlier than
  30 days after the last hold ended (§22). Enforcement remains `report_only` until
  the owner approves it.
- Every transition writes a commission event (actor, reason, version) and an
  outbox event with IDs and states only.

```mermaid
flowchart LR
  P[in_progress] -->|final| D[delivered]
  D -->|changes requested| P
  D -->|accept / window elapsed, no hold| C[completed]
  D -->|agreed partial refund / ruling complete| C
  P -->|agreed cancel / ruling close / suspension cancel / freeze| X[closed]
  D -->|agreed cancel / ruling close / suspension cancel / freeze| X
```

## 9. Refund obligations

Owned by `payments`. One obligation per cause, linked to the order and to the
original payment confirmation, which is never modified.

| Source | Amount |
| --- | --- |
| Accepted proposal | Proposed X |
| Ruling | Ruled X |
| Correction | Supplementary difference |
| Late-payment claim confirmed (creator or owner) or provider late match | Amount received |
| Buyer cancel after suspension | Full amount paid |
| Fulfilment freeze | Full amount paid |

States:

```mermaid
stateDiagram-v2
  [*] --> awaiting_destination
  awaiting_destination --> awaiting_send: buyer enters refund account
  awaiting_send --> sent: creator records send
  sent --> received: buyer confirms
  sent --> presumed_received: 7 days, no answer
  sent --> not_received: buyer denies (owner case)
  not_received --> received: owner accepts evidence
  not_received --> awaiting_send: owner requires a new send (new deadline)
  awaiting_destination --> waived: owner
  awaiting_send --> waived: owner
  not_received --> waived: owner
```

- **Refund account.** Bank (from the existing VietQR bank list), account number
  and holder name, validated like receiving accounts. Each field is encrypted with
  the existing keyring and bound to the obligation record. Pawket cannot verify it;
  the buyer is told the account is their responsibility. The buyer may correct it
  until a send is recorded; a correction restarts the deadline (§22) and is
  audited.
- **Deadline.** The end of the 5th Vietnam business day after the refund account
  is entered, using the existing business calendar. No deadline runs while the
  obligation awaits a destination; after 30 days without one it appears as aging
  in the owner's refunds view.
- **Creator view.** A VietQR with the exact amount and a unique refund reference
  `PKR…` in the transfer content, plus the account text for manual entry. Viewing
  requires a re-authentication within the last 60 minutes; every view writes an
  access entry. Only the order's creator sees it; the owner sees it only inside a
  case about that obligation.
- **Send record.** Transfer date (not in the future, not before the obligation),
  the bank's transaction reference (normalised, 1–64 characters), optional note,
  and up to 3 evidence files (JPEG, PNG, WebP, PDF; 25 MB each; scanned and
  counted in the order quota, new file context `resolution_evidence`).
- **Receipt.** The buyer answers received or not received within 7 days of the
  send record; silence becomes `presumed_received`. "Not received" opens a
  `refund_not_received` case.
- **Purge.** The encrypted refund account is deleted 30 days after a terminal
  state (`received`, `presumed_received`, `waived`). The bank name and the last 4
  digits of the account number are kept.
- Recording a send, confirming, denying and waiving each race only through the
  obligation version; replays with the same request ID return the recorded result.

## 10. Intake pause

- Condition: the creator has at least one obligation in `awaiting_send` whose
  deadline has passed.
- Effect: no new briefs or fixed checkouts to that creator, no accepting requests,
  no new quotes, and no buyer acceptance of an existing quote. Payment intents
  already issued and paid orders are unaffected (§22).
- Checked at commit under the same creator lock as capacity, fail closed. A
  checkout racing with a deadline passing either commits before the pause or is
  refused.
- Public pages show only that the creator is temporarily not accepting orders,
  never why. The creator's workspace shows which refund is overdue.
- The pause lifts automatically when every overdue obligation has a send recorded,
  or when the owner extends a deadline or waives an obligation.
- When a deadline passes, a `refund_overdue` case opens for the owner, who may
  extend, waive, or (Stage B) apply a penalty.

## 11. Late-payment claims

- Eligible: the buyer's own order closed from `awaiting_payment` (`payment_expired`,
  `buyer_cancelled`, `creator_cancelled`, `security_invalidated`,
  `eligibility_invalidated`), within 30 days of the close. One claim per order.
- Fields: transfer time, amount in VND, the bank's transaction reference, optional
  note, up to 3 evidence files (same rules as §9).
- The creator has 5 days to answer **received**, with the amount that actually
  arrived (a full refund of that amount becomes owed), or **not received**. No
  answer is treated as not received. Either "not received" path opens a
  `late_payment` case where the owner rules "refund owed" (with an amount) or
  "claim rejected".
- The order is never revived, no slot is taken, and evidence is never carried to a
  new order.
- Provider hook: if SePay matches a transfer exactly to a closed order's intent
  (amount, reference, destination revision), the refund obligation is created
  without a claim. SePay is not live; this is designed and tested with fixtures
  only and does not change I5's evidence gate.

## 12. Suspension and freeze

- **Creator suspended** (capability, existing action; or account access, Stage B):
  new intake is blocked as today. Paid orders continue; the creator keeps thread
  and submission access for those orders only (already the case in code; I8 adds
  tests). Each buyer with an `in_progress` or `delivered` order gets a one-sided
  "cancel with full refund", available until the order completes. It closes the
  order (`buyer_cancelled_after_suspension`), creates a full refund obligation and
  supersedes any open proposal or dispute. Reinstatement removes the option from
  orders that were not cancelled.
- **Freeze.** While a creator is suspended, the owner may freeze their fulfilment
  (step-up, reason). Every live paid order closes (`fulfilment_frozen`) with a full
  refund obligation, in one transaction; those threads become read-only for both
  parties, and the creator keeps access to their refund obligations. A freeze cannot be
  undone for orders it closed. Removal of a creator (Stage B) freezes
  automatically.
- **Account-suspended creator.** Cannot sign in, so cannot act on obligations;
  overdue obligations follow §10 and open cases as usual.
- **Buyer suspended.** Orders continue: the creator may deliver and automatic
  completion applies. The owner may still rule open disputes. The buyer's pending
  proposals lapse. Obligations owed to the buyer remain; while the buyer cannot
  sign in they cannot enter a destination, so no deadline runs.

## 13. Cases and case-scoped access

Owned by `trust`.

| Case kind | Opened by | Stage |
| --- | --- | --- |
| `dispute` | Dispute opening | A |
| `refund_not_received` | Buyer denies receipt | A |
| `refund_overdue` | Deadline passing | A |
| `late_payment` | Creator denies or does not answer a claim | A |
| `report` | Report on a package, brief, message or file | B |
| `appeal` | Appeal submission | B |

- One owner queue at `/admin/cases`, filterable by kind, age and deadline. The
  existing page/showcase report triage keeps its data and flow and is listed in the
  same queue view; no data migration.
- A case is `open` or `resolved` with a resolution kind, a version and an
  append-only timeline. Every owner action needs a fresh step-up, a reason and a
  request ID, and writes an admin audit event.
- **Evidence access (D8).** While a case is open, the owner can read:
  - for `dispute`, `refund_*` and `late_payment` cases, the whole order: locked
    terms and offer history, payment events, thread, submissions, files,
    proposals, statements, refund records and the refund account (for refund cases
    only);
  - for `report` cases, the reported item plus context: a message with the 20
    messages before and after; a file with the message or submission that carries
    it; a brief with its reference files;
  - for `appeal` cases, the evidence of the case that led to the penalty.
- Access is read-only. Every view, preview and download writes an access-log entry
  (case, item, time, owner session). The log can be appended to but never changed
  or deleted, and only the owner can read it.
- When a case resolves, its private evidence closes; the case keeps a summary of
  decisions, reasons and timestamps.

## 14. Reports (Stage B)

| Target | Reporter | Binding |
| --- | --- | --- |
| Public commission package | Anyone; guests pass the existing bot challenge and rate limits | Exact published package revision |
| Commission brief | The order's creator, once per order | The submitted brief |
| Thread message | The other participant of the order | The message |
| Thread or submission file | The other participant of the order | The file |

- Reasons use the existing taxonomy. The reported person never learns who
  reported. A person cannot report their own content; one report per item per
  reporter.
- Owner actions from a `report` case: dismiss; hide; open a penalty (§15).
  - Package hide: a visibility hold on the package, as for showcases.
  - Message hide: the text is replaced for both parties with a removal notice; the
    original is kept as evidence.
  - File hide: downloads and previews stop for both parties; the file is kept as
    evidence and is not deleted early.
  - A brief cannot be hidden; the creator can decline the request. The only
    actions are dismiss or a penalty.
- A hide is visible to the content owner in "my cases" with its explanation and is
  appealable (§16). Reporting never changes order state.

## 15. Penalties (Stage B)

| Step | Effect | End date | Appealable |
| --- | --- | --- | --- |
| Warning | Recorded; shown in "my cases" and as an account banner | — | No |
| Restriction | One named capability blocked at command commit | Optional | Yes |
| Suspension | Creator capability (page hidden, existing) or account access (all sessions revoked, existing); optional freeze | Optional | Yes |
| Removal | Creator capability `removed` (terminal; the page can never publish again; fulfilment frozen) or account `closed` | — | Yes |

Restrictions: `commission_intake` (creator), `commission_buying` (buyer: no new
briefs, checkouts or quote acceptance), `dispute_opening` (buyer: no new disputes;
responding still allowed), `reporting` (anyone).

- The owner always chooses; nothing is applied automatically. Each penalty has a
  reason category, a Vietnamese explanation for the user, an internal note, a link
  to its case and the policy version in force.
- Penalties with an end date expire automatically through the worker. Applying,
  expiring and reversing write events and admin audit entries.
- Account-level suspension and removal send an `enforcement_notice` email to the
  verified address through the existing security-email path, with the signed
  help-center link (§17). Other penalties are shown in the product only (D15).
- Removal keeps handles, published revisions, orders, reports and audit history,
  as I3 requires for suspension.

## 16. Appeals (Stage B)

- Appealable: restrictions, suspensions, removals and content hides. One appeal per
  action, within 14 days of the action, statement ≤ 4,000 code points.
- The action stays in force during the appeal. An `appeal` case gives the owner the
  original case's evidence.
- The owner must write new reasoning and chooses upheld, reduced (e.g. suspension
  to restriction, or an earlier end date) or reversed. The decision is final.
- Reversing a hide releases it; reversing a suspension reinstates the capability or
  access, but a creator must still publish again (I3); reversing a removal restores
  the previous state the same way.
- The original reporter is not told about an appeal.

## 17. Help center

`/help` on the Pawket domain.

- **Policies.** Stage A: the commission and refund minimum policy, which is the
  current commission policy revision document (existing `owner_reviewed`
  mechanism). Stage B: community rules, and enforcement and appeals, as new
  versioned policy documents in `trust`. Every case records the policy versions in
  force when it opened.
- **My cases.** Signed-in users see their disputes, late-payment claims and refund
  obligations (A), and reports they filed (status only), penalties and appeals (B).
- **Locked accounts (B).** The `enforcement_notice` email carries a link with a
  256-bit random token, stored only as a SHA-256 hash and bound to the user and the
  penalty. Opening it gives a session cookie limited to the `/help` path and to that
  one case, valid 30 minutes. The token allows submitting the appeal for 14 days,
  then read-only status until 90 days after the penalty. A "send me a new link"
  form accepts an email address, always shows the same reply, sends a fresh link
  only to the verified address of an account with an active account-level penalty,
  and revokes earlier links. It is rate-limited per network and per address HMAC.
- No contact form, FAQ or article CMS.

## 18. Screens

UI copy is Vietnamese and receives the same copy audit as I7. Draft labels are
illustrative; the plan fixes final copy.

| Surface | Main content and actions |
| --- | --- |
| Order page, buyer and creator | "Gặp vấn đề với đơn?" panel: propose (kind, amount, note), pending proposal with accept/decline/withdraw and its deadline, "Mở khiếu nại" when a trigger applies; dispute panel with statements, owner questions, response deadline and withdrawal; ruling summary |
| Order page, refund panel | Buyer: enter or correct refund account, confirm or deny receipt, deadline. Creator: re-auth, VietQR and account text, record send with evidence |
| Order page, after close | Outcome, refund status, D7 notice on files, 180-day deletion date |
| Closed unpaid order | "Tôi đã chuyển khoản sau khi đơn đóng" claim form and claim status |
| Order page, creator suspended | Buyer: "Hủy đơn và yêu cầu hoàn tiền toàn bộ" with consequences stated |
| Creator workspace | Intake paused banner with the overdue refund and how to lift it |
| Public creator page | Packages shown as temporarily not accepting orders during a pause, without a reason |
| `/help` | Policies; my cases; signed-link landing and resend form (B) |
| `/admin/cases` | Queue; case detail with evidence tabs, timeline and access log; ruling, correction, extend, waive, freeze; refunds view with aging list; reports, penalties and appeals (B) |

Empty, loading, expired-deadline and refused states follow I6/I7 patterns: a
refused command returns a reasoned error and the page shows the current state.

## 19. Architecture

### 19.1 Modules

| Module | Owns |
| --- | --- |
| `resolutions` (new package) | Proposals, disputes, statements, owner questions, rulings, corrections, late-payment claims, the suspension cancel option; implements the completion-hold and evidence-hold ports |
| `payments` (existing) | Commission refund obligations, encrypted refund accounts, refund references and VietQR, send/receipt records, the "has an overdue refund" query used by intake |
| `orders` (existing) | New end states, the reservation outcome, review clock restoration, the D7 rule, the intake-pause and restriction checks at commit |
| `trust` (existing) | Cases, case-scoped access and log, new report targets and hides, penalties, appeals, help-center tokens, new policy documents |
| `identity` (existing) | Capability `removed`, account `closed` effects, the restriction lookup port, the `enforcement_notice` email purpose |
| `commission-files` (existing) | `resolution_evidence` context, hidden message/file rendering, download blocks for hides and D7, report-target lookups |
| Worker (existing app) | Proposal expiry, dispute response deadlines (marker only), refund deadline, overdue case and presumed-received scans, late-claim deadlines, refund-account purge, penalty expiry |
| Web (existing app) | Party actions, `/help`, `/admin/cases` |

`resolutions` never writes order or payment tables; it calls `orders` and
`payments` ports inside the same transaction, as Threads and Orders do in I7.
`trust` reads order evidence only through ports that check an open case.

### 19.2 Transactions that must be atomic

1. Accept a proposal + order end state + reservation outcome + refund obligation +
   dispute settled + events and outbox.
2. Ruling + dispute closed + order end state + reservation outcome + refund
   obligation + case resolved + admin audit.
3. Open a dispute + case + completion and evidence holds + events.
4. Record a send / confirm / deny + obligation state + intake-pause recomputation +
   case opened when needed.
5. Freeze + every live order closed + reservations + obligations + audit.
6. Buyer cancel after suspension + order closed + reservation + obligation +
   superseded proposal/dispute.
7. Penalty + capability or access change + session revocation + case + audit (B).

Network calls (storage, email) stay outside long transactions, as in I7.

### 19.3 Races

| Race | Resolution |
| --- | --- |
| Automatic completion vs dispute opening vs proposal acceptance vs buyer accept | Order version; exactly one commits; the hold is read inside the completing transaction |
| Two proposals at once | One pending proposal per order, enforced in the database |
| Ruling vs settlement | Order version |
| Recording a send vs the overdue scan | Obligation version; a send committed first prevents the case |
| Checkout vs a deadline passing | Creator lock shared with capacity; the pause is evaluated at commit |
| Freeze vs buyer cancel after suspension | Order version; each order closes once with one obligation |

## 20. Security and privacy

- Refund accounts: per-field encryption with record binding using the existing
  keyring; view requires recent re-authentication and is logged; purge 30 days
  after the obligation ends; never in logs, outbox payloads, metrics or error
  messages.
- Owner actions: fresh step-up, reason, request ID, admin audit event.
- Case access log and case timelines are append-only.
- Help-center tokens: 256-bit, hashed at rest, single user and penalty, path-scoped
  cookie, short session, rate-limited constant-response resend.
- Rate limits on proposals, statements, claims and reports, in addition to the
  per-order caps.
- Text inputs: NFC normalisation, no control characters, code-point limits as in
  I7; free text is encrypted where I6/I7 encrypt comparable fields (notes,
  statements, reasons shown to parties).
- Outbox events carry IDs and states only.
- Reporter identity is never shown to the reported party.

## 21. Switches, pause fairness and rollout

- `COMMISSION_RESOLUTION_MODE` (`disabled` | `enabled`) gates Stage A.
  `TRUST_ENFORCEMENT_MODE` (`disabled` | `enabled`) gates Stage B (new report
  targets, penalties, appeals, signed links). Both ship `disabled` in
  `compose.prod.yaml`, like every commerce switch.
- New config rule: `COMMISSION_PAYMENTS_MODE` other than `disabled` requires
  `COMMISSION_FULFILLMENT_MODE=enabled` and `COMMISSION_RESOLUTION_MODE=enabled`.
  The app refuses to start otherwise.
- `/help` policy pages are readable regardless of switches; "my cases" entries and
  `/admin/cases` features follow their stage's switch.
- While resolution is disabled, party commands and worker transitions in §6–§12
  are unavailable; reads still work. Any deadline that falls inside a recorded off
  period moves to the resume time + 48 hours, using a durable switch record like
  I7's fulfilment pause.
- Each stage: expand-only migrations, deployed switched off, worker before web
  (PR #26). Once a resolved order, refund obligation or penalty exists, rollback is
  forward-only; release notes say so. An old worker binary must never process the
  new states.
- Local verification runs per task. Production audits are deferred to the final
  audit at the owner's request; each deploy gets the usual health and revision
  check.

## 22. Defaults to confirm in spec review

| Default | Value |
| --- | --- |
| Proposal response time; maximum proposals per party per order | 72 h; 3 |
| Dispute response time; overdue trigger; window after a declined/expired proposal | 5 days; `dueAt` + 7 days; 7 days |
| Statements per party per dispute; size | 10; 4,000 code points |
| Review time restored after a failed proposal or withdrawn dispute | Remaining time, at least 48 h |
| Dispute reasons | not delivered, not as agreed, incomplete delivery, creator cannot complete, communication breakdown, other |
| Ruling "complete" outcomes | Only for `delivered` orders |
| Correction window and effect | 30 days; money outcome only, never reverses a transfer |
| Re-opening after withdrawal | Only on a new trigger event |
| Refund send deadline; buyer confirmation window; account purge; aging view | 5 business days; 7 days; 30 days after terminal; 30 days without destination |
| Refund account correction | Allowed until a send is recorded; restarts the deadline |
| Refund and claim evidence files | Up to 3; JPEG, PNG, WebP, PDF; 25 MB each; counted in the order quota; attached to the refund or claim record. Changed from the conversation (receipt posted in the thread) because the thread is read-only once the order ends |
| Intake pause scope | New orders, request acceptance, quotes and quote acceptance; issued intents unaffected |
| D7 scope | Creator submissions and the creator's thread attachments |
| File eligibility after holds | 180 days after close, and at least 30 days after the last hold ended |
| Late-payment claim window; creator response time | 30 days after close; 5 days |
| Report context for a message | 20 messages before and after |
| Appeal window; token lifetime; help-center session | 14 days; 14 days to appeal then read-only to 90 days; 30 minutes |

## 23. Testing

- **Rules:** table-driven tests of every allowed and forbidden transition for
  proposals, disputes, rulings, corrections, obligations, claims, penalties and
  appeals, including amount bounds and trigger windows.
- **Races against PostgreSQL:** every row in §19.3; slot released exactly once;
  one obligation per cause.
- **Idempotency:** replays return the recorded result; a different payload with the
  same request ID is a conflict.
- **Holds and time:** dispute and pending proposal block acceptance and automatic
  completion; evidence hold blocks retention; review clock restoration (including
  the 48 h floor and interaction with I7 pause grace); resolution switch pause.
- **Access matrix:** buyer, creator, owner with and without an open case, unrelated
  user, guest, suspended creator (fulfilment and refunds), account-suspended user,
  token holder (own case only; expired, revoked and reused tokens; every other
  path refused).
- **Privacy:** refund account encrypted at rest; reveal requires recent re-auth and
  writes an access entry; purge on schedule; absent from logs and outbox; hidden
  messages and files never served; D7 download block; reporter anonymity.
- **Config and database:** start-up refusal for payments without fulfilment and
  resolution; expand-only migration review; constraints reject inconsistent end
  states, kinds and reservation outcomes.
- **Worker:** scans are idempotent, use `skip locked`, and leave readiness
  semantics unchanged.
- **Local browser end-to-end.** Stage A: agreed cancellation with refund;
  dispute → ruling → refund → presumed received; overdue refund pausing and lifting
  intake; late-payment claim; buyer cancel after suspension; freeze. Stage B:
  report a message → hide → appeal reversed; report a package; locked account
  appealing through the signed link.
- **Vietnamese copy audit** of every new screen.

## 24. Gates not closed by I8

- I9 notifications accepted (D15).
- Policy text: I8 drafts the Vietnamese commission and refund minimum policy,
  community rules, and enforcement and appeals text for the owner to edit and
  publish. A legal review remains a separate gate before real money.
- I6 open items: artist terms and paid-order retention. The support and dispute
  owner is the owner (D11), recorded in the policy text.
- I5 provider evidence and the remaining testing-backlog rows.
- Owner approval to enforce file retention.
- The final production audit, and owner approval to enable each switch.

## 25. Next steps

1. Owner reviews this spec, including §22.
2. On approval, write the Stage A implementation plan in `docs/plans/`. As in I7,
   the Stage B plan is written after Stage A merges, using what Stage A built.
3. Implementation only after the plan is approved and an execution method is
   chosen.
