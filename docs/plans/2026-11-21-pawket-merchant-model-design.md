# Pawket as merchant, creator earnings and creator identity verification — design

Status: **draft for owner approval** (2026-11-21). Written by Claude from the owner's decisions in chat on 2026-11-21.
Covers two new increments: **Increment 14** (creator identity verification) and **Increment 15** (Pawket as merchant:
payments into Pawket's company account, creator earnings, withdrawals, fee and tax withholding). Each increment gets its
own implementation plan after this design is approved.

Legal and tax statements below come from secondary sources (news, law-firm and tax-advisory summaries) read on
2026-11-21, not from the official texts. They are inputs for the owner's lawyer and accountant, not legal advice. Every
statement marked **[lawyer]** or **[accountant]** must be confirmed before real money flows under this model.

## 1. Intent

Today Pawket never holds funds: buyers pay the artist directly by VietQR, the artist (or the artist's own SePay
connection) confirms receipt, and refunds are transfers from the artist to the buyer. Monetization is designed but
inactive.

The owner wants two things:

1. **A platform fee.** Pawket must earn from the transactions it carries.
2. **No per-artist payment setup.** Many artists will not create a SePay account. Payment confirmation must be automatic
   without each artist connecting anything.

The owner's chosen model: **Pawket is the seller.** Buyers buy commissions from Pawket's company and pay into Pawket's
company bank account; tips also go to Pawket's account. SePay, connected to Pawket's own account, confirms incoming
payments. Each creator accrues an earnings balance and requests a withdrawal when they want it.

Separately, the owner asked that creator information collection be changed to whatever the law requires. Research found
that Vietnam's E-commerce Law, in force since 1 July 2026, requires electronic identity verification of sellers before
they can list goods or services. That applies to Pawket even under today's direct-payment model, so it becomes its own
increment, built first.

## 2. Owner decisions (2026-11-21, in chat)

| # | Decision | Owner's words |
| --- | --- | --- |
| M1 | Change the platform model to collection and payout so Pawket can charge a fee and artists need no SePay of their own | "muốn thu phí nền tảng, và không phải artist nào cũng sẵn sàng tạo sepay, cho nên là thay đổi kế hoạch nền tảng cho cả thu hộ và chi hộ đi" |
| M2 | SePay is the partner used for collection; money lands in Pawket's company account | "sepay sẽ là công ty đối tác phụ trách thu tiền, nhưng tiền sẽ là về tài khoản công ty của pawket" |
| M3 | Change creator information collection to what the law requires | "thay đổi trong phương thức thu thập thông tin của artist như luật yêu cầu luôn" |
| M4 | Pawket is the seller of record for commissions (artists are Pawket's service providers) | Picked "Pawket là người bán" over "Artist là người bán" |
| M5 | Tips also go to Pawket's account; creators request withdrawals when they need them | "tip vẫn phải về tài khoản pawket rồi creator sẽ tự tạo yêu cầu rút tiền khi cần" (replaces an earlier pick of "tips paid directly to the artist") |
| M6 | Build approach A: change the existing payments, orders and resolutions modules in place, locking the payment model per order | Picked "A: sửa tại chỗ" |
| M7 | Creators may be Vietnamese individuals, household businesses (hộ kinh doanh) and foreign artists | "cá nhân, hkd và artist nước ngoài" |
| M8 | The price a creator sets is what the buyer pays, VAT included; when a creator sets a price, their dashboard shows every deduction so they can estimate what they will receive | "VAT nằm trong giá nên khi artist niêm yết giá, dashboard của họ phải thông báo luôn tất cả phí sẽ trừ để họ có thể ước lượng" |
| M9 | A suspended, removed or closed creator can still withdraw their balance; the owner may hold it only during an open dispute or fraud check, with a recorded reason; the withdrawal minimum is waived at closure | Picked "Vẫn rút được" |

Earlier in the same conversation the owner first picked "a licensed partner" for where funds sit, then replaced it with
M2. Claude explained that with M2 SePay only reads Pawket's account, so in law Pawket itself receives the money; M4 is
the structure chosen so that the money in Pawket's account is Pawket's own sales revenue rather than funds collected on
behalf of artists.

## 3. Goals, non-goals, anti-goals

**Goals**

- G1. Buyers pay commissions and tips into Pawket's company account through VietQR with a unique reference; SePay on
  that account confirms automatically. No artist-side payment setup.
- G2. Pawket deducts a configurable percentage fee from what artists earn.
- G3. Each creator has an earnings balance, sees its history, and requests withdrawals to their own verified bank account.
- G4. Pawket refunds buyers from its own account when a dispute, agreement or cancellation calls for it.
- G5. Pawket withholds personal income tax on creator payouts by a rule the accountant sets, and produces the records the
  accountant needs (sales, fees, payouts, withholding per creator per period).
- G6. Creators are identified as the law requires (electronic identity verification before listing) and that identity
  is the basis for tax withholding and the payout destination.

**Non-goals (this design)**

- Automatic outbound transfers. SePay is read-only; the owner sends payouts and refunds from the company's internet
  banking. Bank disbursement APIs are a later option.
- Issuing VAT e-invoices from Pawket. Pawket exports sales records for the accountant's e-invoice software; an e-invoice
  provider integration is later.
- Merchandise, card payments, payment gateways, buyer payments from abroad.
- Cross-border payouts. Foreign artists are supported (M7), but in Increment 15 they can receive merchant orders and tips
  only once they have a Vietnamese bank account in their own name; payouts to foreign bank accounts are a later design
  (see section 11).
- Tip refunds (unchanged: "later, not scheduled"); exceptional cases are handled by owner corrections.
- Partial or milestone payouts during a commission.

**Anti-goals (would make this a failure even if it works)**

- A1. **The balance becomes an e-wallet.** Creator balances must stay "money Pawket owes the creator": no top-ups, no
  transfers between users, no spending the balance on Pawket, withdrawals only to the creator's own verified account.
  Breaking any of these risks the balance being treated as an unlicensed e-wallet. **[lawyer]**
- A2. **Real money flows before the lawyer and accountant sign off**, or before database backups are running (the
  database becomes the record of what Pawket owes every creator).
- A3. **Creator bank or identity data leaks.** Identity numbers, addresses and bank details are encrypted, owner-only,
  revealed with step-up and logged, and minimized when no longer needed.
- A4. **Money is lost between systems.** Every incoming transfer is either matched to an intent or lands in the owner's
  unmatched queue; every payout and refund is either matched to an outgoing transfer or stays visibly open.

## 4. Constraints

### 4.1 Legal and tax (secondary sources; all [lawyer] or [accountant])

- **Collection and disbursement on behalf of others** ("dịch vụ hỗ trợ thu hộ, chi hộ") is an intermediary payment
  service under Decree 52/2024/NĐ-CP, licensed by the State Bank; the reported minimum charter capital is VND 50 billion.
  This is why Pawket must be the seller (M4) rather than collect for artists. The tip framing (below) and the balance
  rules (A1) exist for the same reason. **[lawyer]**
- **SePay** reads transactions on the bank account it is linked to. It does not hold or send money, and no evidence was
  found that SePay holds an intermediary payment licence. It is a technical integration, not a legal shield.
- **E-commerce Law 122/2025/QH15 and Decree 248/2026/NĐ-CP** (both effective 1 July 2026): an intermediary e-commerce
  platform must electronically verify a seller's identity against official identity data before the seller's goods or
  services are displayed. For individuals the reported fields are full name, date of birth, personal identification
  number and residential address. Applies to services. The verification channel (VNeID, CCCD chip, licensed eKYC) and any
  transition period were not stated in the sources read. **[lawyer: read the official texts]**
- **Decree 117/2025/NĐ-CP** requires e-commerce platforms with a payment function to withhold and pay VAT and PIT on
  behalf of individual sellers per transaction; Decree 68/2026/NĐ-CP is reported to amend it. Under M4 artists are
  Pawket's service providers, not sellers on a platform, so the expected regime is instead PIT withholding by Pawket as
  the payer of service income, plus VAT on Pawket's own sales. Which regime applies is **[accountant]**.
- **Tips under M5.** A tip is a gift from the buyer to the creator; Pawket sells nothing. Receiving it into Pawket's
  account and paying it out looks like collection on behalf of others. The lawyer must define the framing (for example,
  the buyer purchases a Pawket "support" item and the creator receives a share). The system design does not depend on the
  name chosen, but the buyer-facing copy and the creator service contract do. **[lawyer]**
- **Personal data protection.** Identity numbers and addresses are personal data; consent, purpose limitation, retention
  and any impact-assessment dossier follow Vietnam's personal data protection rules. **[lawyer]**
- **Record retention.** Sales, payout and withholding records are accounting records with statutory retention periods
  longer than Pawket's current minimization windows. **[accountant]**

### 4.2 Codebase (how it works today)

- `payment_intents` (`packages/database/src/schema/tips.ts`) bind every tip or commission payment to the creator
  (`creator_user_id`) and the creator's proven receiving account (`account_version_id`, encrypted `destination_envelope`),
  with a `settlement_lane` of `manual_attested` or `provider_bound`.
- `payment_confirmations` default to `source = creator_manual`: the creator attests receipt with step-up. The SePay lane
  confirms through per-creator OAuth connections (`payments_sepay_connections`, unique per creator), with an inbox,
  processing, decisions, transactions and an unmatched review queue. The SePay OAuth adapter still returns
  `contract_unverified`, so no creator has ever connected.
- Commission refunds (`commission_refund_obligations`, `commission_refund_sends`, `commission_refund_events`) model "the
  creator owes the buyer": the buyer enters a destination, the creator reveals it with step-up, sends, records the send;
  sources are `agreement`, `ruling`, `correction`, `late_payment`, `late_payment_provider`, `suspension_cancel`,
  `fulfillment_freeze`.
- The creator-verification deposit already receives money into Pawket's operating account (`OPERATING_BANK_*` settings)
  with owner reconciliation, refund obligations and an unmatched-deposit queue. This is the existing precedent for money
  arriving in Pawket's own account.
- Creator applications store a private date of birth (`dob_envelope`), a truthfulness attestation and a proposed
  receiving account proven by the deposit. No government identity number is collected ("No government ID in the MVP").
- Terms snapshots are immutable and events are append-only; corrections are compensating events. Approach A relies on
  this to lock the payment model per order.
- Production today: every commerce switch is disabled, and creator applications return 409 `policies_unpublished`, so
  there are no approved production creators and no production payments to migrate.

### 4.3 Process

- AGENTS.md: no product code before an approved spec and plan; never enable a commerce switch without the owner's
  recorded approval; record decisions in `docs/decisions/active-decisions.md` before implementation. AGENTS.md's project
  intent and its "no custody" boundary are changed by this design; the owner's approval of this design is the product
  review that boundary demands, and the legal, compliance and security reviews are gates G-L1 to G-L4 below.

## 5. Approaches considered

### 5.1 Where buyer money sits

| Option | Trade-off | Outcome |
| --- | --- | --- |
| Licensed intermediary holds funds and splits payouts | Lawful and automated; needs a registered company, a gateway contract, gateway fees, creator KYC with the gateway, longest integration; no public evidence found of a Vietnamese gateway offering marketplace split payouts | Picked first, then replaced by the owner |
| Pawket's company account, confirmed by Pawket's SePay | Fastest; reuses SePay code; legal risk depends on the seller-of-record structure | **Chosen (M2)** |

### 5.2 Who sells to the buyer

| Option | Trade-off | Outcome |
| --- | --- | --- |
| Pawket is the seller; artists are Pawket's service providers | Money received is Pawket's revenue, so no collection on behalf of others; Pawket invoices and pays VAT on the full price, is liable to the buyer for delivery, withholds PIT on creator payouts, needs a service contract with every creator; tips need a framing | **Chosen (M4)** |
| Artist is the seller; Pawket collects on their behalf | Keeps today's marketplace role and Decree 117 withholding; receiving others' money into Pawket's account is an unlicensed intermediary service | Rejected |

### 5.3 How to build the payment change

| Option | Trade-off | Outcome |
| --- | --- | --- |
| A. Change payments, orders and resolutions in place; lock `payment_model` per order and per tip | Reuses references, VietQR, intents, SePay inbox and reconciliation, refund state machines and their tests; legacy orders finish under their old terms; every "the creator is the payee" assumption must be found and handled | **Chosen (M6)** |
| B. New checkout module beside the old one, retire the old one later | Clean separation; duplicates reference, VietQR, reconciliation and refund logic, and creates two paths through orders and disputes | Rejected |

### 5.4 How to verify creator identity (Increment 14)

| Option | Trade-off | Outcome |
| --- | --- | --- |
| VNeID integration | Most official; Pawket must register with the Ministry of Public Security; timeline unknown | Candidate |
| Licensed eKYC provider checked against the national population database | Faster, per-check fee; chip verification may need an NFC phone | Candidate |
| Creator uploads ID photos; owner reviews by hand | Cheap; likely not "electronic verification" under the law | Rejected |

Decision: build behind a **provider-neutral verification port** (as object storage is today) and pick the provider after
the lawyer reads Decree 248 (owner step OS-ID-1).

## 6. Increment 14 — creator identity verification

Built before the full switch-on (see section 8). Independent of the payment model.

### 6.1 What changes for a creator applicant

1. The applicant picks a **creator type** (M7): Vietnamese individual, household business, or foreign individual. The
   type is part of the identity record and drives the fields, the name check and the tax status in Increment 15.
2. New application step "Xác minh danh tính" before submission: the applicant completes the provider's verification
   flow. Pawket receives, from the provider, the verified fields and the provider's reference and assurance result:

   | Creator type | Verified fields |
   | --- | --- |
   | Vietnamese individual | Full legal name, date of birth, personal identification number, residential address |
   | Household business | Business name, business registration or tax number, business address, and the representative's full name, date of birth and personal identification number (the representative is verified as a Vietnamese individual) |
   | Foreign individual | Full legal name, date of birth, nationality, passport (or other official identity document) number, residential address |

   The route for foreign sellers under Decree 248 and whether one provider covers all three types are open to the lawyer
   and the provider choice (Q-L4, OS-ID-1). If no provider covers a type, that type stays unavailable until one does.
3. The self-entered date of birth is replaced by the verified one (the representative's, for a household business); the
   18-or-older rule is evaluated on the verified date.
4. **Bank account name check.** The receiving account must be in the verified name: the legal name for individuals, the
   business name or its representative's legal name for a household business. The applicant's typed holder label is not
   evidence. When reconciling the verification deposit, the owner records the **sender name exactly as shown on the
   company's bank statement**; the system compares it with the verified name (normalized: uppercase, diacritics removed,
   whitespace collapsed) and the owner cannot approve a mismatch. The same check applies whenever a creator proves a new
   receiving account.
5. The owner cannot approve an application without a passed verification for the applicant's current identity record.
6. Creator page publishing, package listing and accepting tips or orders require a passed verification. Creators approved
   before Increment 14 (none in production; local and test data only) are blocked from those actions until they verify.

### 6.2 Data and access

- New identity-verification records linked to the user and the application revision: provider, provider reference,
  outcome (`passed`, `failed`, `expired`, `superseded`), verified-at, assurance summary, and encrypted envelopes for legal
  name, identification number and address. Date of birth reuses the existing envelope pattern.
- A keyed fingerprint enforces **one creator account per identity**: the personal identification number (individuals and
  household-business representatives), the nationality plus document number (foreign individuals), and the business
  registration number (household businesses). A second account with the same identity is refused with a generic message
  and flagged to the owner.
- Reveal is owner-only, with the primary-plus-second-factor proof (60 minutes) used for other sensitive actions, and
  every reveal is written to an access log. Creators see their own data masked.
- The public artist name stays separate from the legal identity; nothing from the identity record is ever public.
- Retention: kept while the creator capability exists and then for the statutory period the lawyer and accountant set
  (identity is needed for tax records under Increment 15); minimized after that. Failed and superseded attempts are
  minimized after a short window (builder proposes; owner approves in the plan).

### 6.3 Provider port and switch

- Port operations: start a verification session for a user (returns a redirect or embedded flow), receive the provider
  result (callback or webhook, verified, idempotent, stored raw like SePay events), fetch a result by reference.
- A fake provider for local and CI tests. The real provider adapter is written once OS-ID-1 picks the provider.
- New switch, default disabled, owner-approved like the others (name left to the plan, for example
  `CREATOR_IDENTITY_MODE=disabled|enabled`). With it disabled, creator applications cannot be submitted once Increment 14
  is deployed, because the law makes verification a precondition; this matches today's state where applications are
  blocked by unpublished policies.

### 6.4 Copy and policy

- Vietnamese UI copy for the new step, the mismatch error and the creator's own masked view.
- The privacy notice and creator terms gain the identity-processing purpose, retention and provider disclosure. These are
  among the policies the owner publishes on `/admin/policies` after the switch-on.

## 7. Increment 15 — Pawket as merchant

### 7.1 Payment model per order and per tip

- Each commission order's terms snapshot and each tip snapshot lock `payment_model`: `direct` (today) or `merchant`
  (new). The model is chosen when the order's payment opens (or the tip intent is created) from the active mode setting
  and never changes afterwards.
- Orders and tips locked as `direct` finish exactly as today, including creator manual confirmation and creator-paid
  refunds. New ones are `merchant` once the merchant mode is switched on.
- The locked snapshot also records the **fee rate** and the tax-presentation rule in force (see 7.5), so creators and
  buyers see the economics that will apply.

### 7.2 Money in

- Merchant intents target Pawket's company account (from settings, like `OPERATING_BANK_*`; the same account may be used
  for the verification deposit). The VietQR payload, reference format and exact-text fallback reuse today's code; the
  account name shown is the company's.
- **Creator bank details are no longer shown to buyers** for merchant payments.
- One platform SePay connection on Pawket's company account replaces per-creator connections for merchant payments:
  webhook authenticated with Pawket's SePay API key, plus a polling or reconciliation source using Pawket's SePay API
  token. The exact provider contract (webhook auth header, payload fields including incoming versus outgoing direction,
  transaction API) is verified against SePay's documentation and a test account before build. **[builder, owner step
  OS-M-3]**
- Incoming events keep today's guarantees: verified, persisted raw, idempotent, exact amount and reference match, expiry
  rules, unmatched events into the owner's review queue. Audit findings PAY-1, PAY-2 and PAY-3 are fixed for the platform
  connection as part of this increment rather than carried over.
- Fallback confirmation for merchant intents is by the **owner** (not the creator), with step-up and the same evidence
  fields as today's manual confirmation, for transfers SePay missed.
- **Dedicated account.** The company account used for merchant payments carries only Pawket money: buyer payments,
  creator payouts, Pawket refunds and verification deposits. Anything else that lands there is dispositioned by the owner
  as `unrelated` (excluded from reconciliation, kept for the accountant's export).
- **Timing and amount rules (fixes PAY-3).** A merchant transfer is on time when the **bank's transaction time** reported
  by SePay is before the intent's expiry; how late Pawket processes the event never matters. A transfer with the exact
  amount and reference that is on time confirms the intent even if processed after expiry. A transfer that is late by
  bank time, has the wrong amount, or has no or an unknown reference is never matched to an intent: commission orders
  closed as `payment_expired` are not revived (Increment 8 decision D10), expired tips stay expired, and the money becomes a **transfer
  refund** owed by Pawket.
- **Transfer refunds** are a new refund kind not tied to an order: they record the incoming transaction, the amount, and
  the destination. The destination is the sending account shown on the bank record when SePay or the statement provides
  it; otherwise the item waits in the owner's unmatched queue until the sender contacts support with proof of the
  transfer. The owner sends and records them like other Pawket refunds.

### 7.3 Creator earnings ledger

- An append-only ledger per creator, in VND integers, with idempotent entries keyed by their source:
  - **Tip credit** when a merchant tip payment is confirmed: amount minus fee.
  - **Commission credit** when a merchant order reaches a terminal paid outcome: amount paid minus any buyer refund, minus
    the fee on the part the creator keeps. Terminal outcomes are buyer acceptance, automatic completion after the review
    window, or a dispute resolution that leaves the creator part of the payment.
  - **Fee** entries recorded alongside each credit (so fee revenue is reportable).
  - **Correction** entries by the owner, with reason, step-up and audit (for rulings after completion, mistaken credits,
    tip exceptions).
  - **Withdrawal** entries: reserved, paid (with withheld tax and net transfer recorded), cancelled or failed (released).
- Balances: **available** (credits minus fees minus corrections minus reserved and paid withdrawals) and **pending**
  (merchant commission payments received but not yet terminal; shown to the creator, not withdrawable).
- A post-completion correction may make the available balance negative; the creator cannot withdraw until it is positive
  again, and later credits offset it.
- **Standing and holds (M9).** Suspension, removal and account closure do not freeze the balance. The owner may place a
  **hold** on a creator's balance (or part of it) only while a dispute, trust case or fraud check about that creator is
  open; a hold records the case, the reason and the amount, needs step-up, is audited, and is released when the case
  closes or by the owner. Held amounts are not withdrawable.
- **Closure.** When a creator account closes with a positive balance, the withdrawal minimum is waived and the remaining
  balance is paid to the proven receiving account: by the creator's final request if they can still sign in, otherwise
  by an owner-initiated final payout. A negative balance at closure is written off by an owner correction; recovery
  outside the system is the owner's business.
- Database constraints enforce the anti-goal A1 rules: entries only from defined sources, no user-to-user entries, no
  top-ups, no spending.

### 7.4 Withdrawals

1. The creator requests an amount between the owner-set minimum and the available balance, with the 60-minute
   primary-plus-second-factor proof. Unlike today's creator step-up, the **second factor is mandatory** for withdrawals:
   a creator without TOTP or a passkey must enrol one before the first request. The amount is reserved immediately.
2. Destination: the creator's current proven Vietnamese receiving account that passed the name check in 6.1. A creator
   who changes accounts must prove the new one (existing deposit flow plus the name check) before withdrawing to it.
   Foreign artists need a Vietnamese bank account in their own name in this increment.
3. Pawket computes **PIT withheld** and the **net transfer** using the withholding rule in force (7.5) and shows both to
   the creator before they confirm.
4. The owner's payout queue lists open requests with destination, gross, withheld, net and a unique payout reference.
   The owner sends the net amount from the company's internet banking with the reference in the transfer content.
5. SePay's outgoing-transaction event matched by amount and reference marks the withdrawal paid. If no event arrives,
   the owner records the send manually with the bank reference (step-up). A send recorded manually and later seen by
   SePay is reconciled, not duplicated.
6. The owner can reject a request (reason required; reservation released) or mark a send failed (released or retried).
7. Optional owner-set withdrawal fee and limits (minimum amount, maximum open requests per creator); values are owner
   settings, defaults chosen in the plan.

### 7.5 Fee and tax

- **Fee:** one owner-set percentage for commissions and one for tips (may be equal, may be zero), versioned like other
  owner policies, applied to new merchant orders and tips only, and locked into their snapshots.
- **Tax presentation (M8):** the price a creator sets is what the buyer pays, VAT included. The VAT portion is computed
  from the price by the accountant's rule (Q-A1) and comes out of the creator's side. Buyers see one price, as today.
- **Deduction preview (M8):** wherever a creator sets a price (package editor, custom quote, tip settings) and on each
  order and tip, the creator sees the breakdown: price, VAT portion, Pawket fee, estimated tax withheld at payout, and the
  estimated amount they receive. The tax line is labelled as an estimate, because withholding is applied at withdrawal
  and depends on the creator's tax status; for a household business it reads that the business declares its own tax.
  The preview uses the rules in force; the order or tip snapshot records the rules actually locked.
- **PIT withholding rule:** a versioned owner setting fed by the accountant: rate, per-payment threshold, whether the
  threshold applies per payment or cumulatively per period, and per-creator tax status derived from the creator type
  (Vietnamese individual without a commitment, Vietnamese individual with a low-income commitment, household business
  issuing its own invoice and declaring its own tax, foreign individual under the non-resident or foreign-contractor
  rule). The system applies the rule at withdrawal time and records the inputs on each withdrawal. Because withdrawals
  are creator-initiated, the accountant must say how splitting withdrawals below a threshold is treated. **[accountant]**
- **Records for the accountant:** period exports of merchant sales (per order and tip, with buyer type, gross, VAT
  portion per the presentation rule), fees, creator credits, payouts with withheld PIT per creator, refunds, unmatched
  transfers, and creator identity fields needed for withholding declarations. Format is CSV unless the accountant asks
  otherwise. Pawket does not file declarations or issue withholding certificates itself in this increment.

### 7.6 Refunds (merchant orders)

- The existing refund obligation model gains a payer: `creator` for direct orders (unchanged) and `pawket` for merchant
  orders. For `pawket`, the buyer enters the destination as today; the owner (not the creator) reveals it with step-up,
  sends from the company account, and SePay's outgoing event or the owner's manual record closes it.
- The creator is never asked to send money for a merchant order. A refund before a commission's terminal outcome simply
  reduces or removes the creator's credit; a refund after it is an owner correction against the creator's balance.
- Late payments, suspension cancellations and fulfilment freezes on merchant orders become Pawket refunds.
- The buyer's confirm-or-deny step and the refund deadlines stay for Pawket-paid refunds (they are the evidence that the
  money arrived). A deadline missed by Pawket raises an owner alert and never pauses the creator's intake (that pause,
  Increment 8 decision D4, applies only to creator-paid refunds on `direct` orders).
- A cancellation by agreement is a terminal outcome: the creator is credited with the amount paid minus the agreed refund,
  minus the fee on the part they keep.

### 7.7 Tips under the merchant model

- Guests and buyers tip as today (VND 10,000 to 5,000,000, presets, hidden guest name and message until confirmed), but
  pay Pawket's account. Copy follows the lawyer's framing (Q-L2). The creator sees confirmed tips and the credit in their
  earnings.

### 7.8 Creator service contract

- A versioned creator service contract (Pawket as buyer of the creator's services; fee, payout, withholding, refunds,
  liability, IP and delivery obligations) published through the existing policy versioning. Creators must accept the
  current version before receiving merchant orders or tips; a new version requires re-acceptance before new merchant
  orders. Text is drafted by the owner and reviewed by the lawyer (gate G-L1).

### 7.9 Owner administration

- Payout queue, refund queue (merchant), unmatched incoming and outgoing transfers, owner fallback confirmation, fee and
  withholding settings, creator ledger view with corrections, period exports. Every money action uses step-up and writes
  an audit event.

### 7.10 Creator dashboard

- Earnings page: available, pending, history (credits, fees, corrections, withdrawals), withdrawal request with the
  withheld and net preview, status of open requests, the receiving account in use (masked).

### 7.11 Notifications

- Through the existing notification module: tip credited, commission credited, withdrawal requested (owner), withdrawal
  paid or rejected (creator), refund sent (buyer). Discord carries summaries only, never amounts with account data.

### 7.12 Switches

- A merchant mode for tips and for commission payments (names left to the plan; for example a new `merchant` value of
  `TIP_PAYMENTS_MODE` and `COMMISSION_PAYMENTS_MODE`), a platform SePay ingress switch, and a creator payouts switch.
  All default disabled and each needs its own recorded owner approval in the `go-live.md` format.
- Config refuses `merchant` modes unless identity verification is enabled, the platform SePay settings are present and
  the payouts switch is enabled, so money cannot accrue without a way to pay it out.

### 7.13 Retired after Increment 15

- Per-creator SePay OAuth connections (never usable in production) and their routes are removed once no `direct` intent
  can use them. Creator manual confirmation and creator-paid refunds remain only for `direct` orders until none are open,
  then are retired by a later clean-up.

## 8. Sequencing and gates

1. **As already decided:** Increment 11 R3, then the CAT-1 fix.
2. **Increment 14 — identity verification** (new gate before the full switch-on, because the law already applies to
   today's direct model). Needs OS-ID-1 (lawyer reads Decree 248; provider chosen and contracted).
3. **Full switch-on** as decided on 2026-11-21, with the direct model as the interim: tips and commissions still pay the
   artist directly, free, until Increment 15 is switched on. Per-creator SePay stays inert.
4. **Increment 15 — Pawket as merchant**, built after the switch-on. Gates before any merchant switch is enabled:
   - G-L1 Lawyer: seller-of-record structure, creator service contract, buyer terms.
   - G-L2 Lawyer: tip framing and the balance rules in A1.
   - G-L3 Accountant: VAT and invoicing approach, PIT withholding rule, record retention, export format.
   - G-L4 Privacy: identity data processing documented per the lawyer's advice.
   - G-O1 A dedicated company bank account (used only for Pawket money, see 7.2) opened and linked to Pawket's SePay;
     webhook and API, including outgoing-transaction events and the counterpart account fields, verified in SePay's test
     and live environments (OS-M-3).
   - G-O2 Database backups running (`PAWKET_BACKUP_MODE` on, Increment 10 A2) and one restore verified, because the ledger
     is the record of what Pawket owes creators.
   - G-O3 Per-switch owner approvals recorded in the `go-live.md` format.
5. Remaining Increment 10 work, then Increments 12 and 13, as already planned (the order relative to Increment 15 beyond
   G-O2 is the owner's call).

## 9. Effects on existing decisions and documents (applied after approval)

- `AGENTS.md`: project intent ("Payments must not depend on ... a platform-held wallet"; "seller-owned QR payment
  details") and the "Do not invent custody ..." boundary are rewritten to describe the merchant model, the A1 balance
  rules and the legal gates.
- `docs/decisions/active-decisions.md`: "Direct-commerce facilitator only" is replaced by M1–M6 and this design's rules;
  "No government ID in the MVP" is replaced by Increment 14; the SePay decision is replaced by the platform connection;
  manual confirmation and creator-paid refunds are marked as applying to `direct` orders only; the full switch-on entry
  gains the Increment 14 gate.
- `docs/plans/current-plan.md`: product boundary rewritten; Increments 14 and 15 added with this design as their spec.
- `docs/progress/current-status.md`: next actions reordered per section 8; owner steps added.
- `docs/plans/2026-08-23-pawket-mvp-foundation-design.md`: §2.2 non-goals (custody, active fees), §3 platform role and
  §21 monetization are superseded by this design; the file stays as history.
- The Increment 8 commission and refund policy draft is rewritten for Pawket-paid refunds before legal review.

## 10. Open questions

**Owner (needed before the merchant switch-on, not before planning)**

- Q-O2. Initial fee rates for commissions and tips, and whether the launch period is fee-free (rate 0) at first.
  (Q-O1, tax presentation, was answered: M8.)

**Lawyer**

- Q-L1. Confirm the seller-of-record structure, buyer terms and creator service contract; whether Pawket still counts as
  an intermediary e-commerce platform under Law 122/2025 for the identity rule once it is the seller.
- Q-L2. Tip framing under M5.
- Q-L3. Balance rules sufficient to avoid e-wallet classification.
- Q-L4. Decree 248 verification channel, required fields, retention and transition for existing sellers, for each
  creator type: Vietnamese individuals, household businesses and foreign sellers.
- Q-L5. Personal data processing obligations for identity data, including foreign artists' data.
- Q-L6. Contracting with foreign artists for services delivered from abroad (contract form, governing law).

**Accountant**

- Q-A1. VAT treatment and e-invoicing for sales to individuals.
- Q-A2. PIT withholding rule on creator payouts, including split withdrawals, low-income commitments and household
  businesses; whether Decree 117 or payer withholding applies.
- Q-A3. Retention periods and export format.
- Q-A4. Tax on payments to foreign individuals (non-resident PIT or foreign contractor tax) and to household businesses
  (invoice required, no withholding); how the VAT portion is computed from a VAT-inclusive price (M8).

**Left to the builder (decide in the plan)**

- Switch and table names; ledger schema; exact reference formats for payouts; default withdrawal limits; minimization
  windows for failed verification attempts; whether the verification deposit also moves to the platform SePay
  connection (optional, not required).

## 11. Calls made by Claude (owner to check)

- Identity verification is its own increment, built **before** the full switch-on, adding a gate to the 2026-11-21
  switch-on decision.
- The full switch-on still runs on the direct model as an interim; merchant payments replace it for new orders later.
- Commission earnings are credited only at the order's terminal outcome; tip earnings at payment confirmation.
- Fee is a percentage deducted from creator earnings, rate locked per order and tip.
- Payouts and refunds are sent manually by the owner from internet banking and reconciled through SePay's outgoing
  events; no bank disbursement API.
- Withdrawals go only to a proven receiving account whose holder name matches the verified legal name.
- A negative balance after a post-completion correction blocks withdrawals until offset.
- Database backups (`PAWKET_BACKUP_MODE`) become a hard gate before merchant switches, reversing the 2026-11-21
  acceptance of no backups for the direct-model switch-on only for this increment.
- One creator account per verified identity (personal ID, passport plus nationality, or business registration number).
- **Foreign artists without a Vietnamese bank account in their own name cannot receive merchant orders or tips** in
  Increment 15; cross-border payouts (foreign accounts, currency, foreign-exchange paperwork) are a later design. This
  avoids accruing balances Pawket cannot pay out.
- Timing rule for incoming transfers: on time is judged by the bank's transaction time; late, wrong-amount or
  unreferenced transfers always become Pawket transfer refunds (no revival of closed orders or expired tips).
- The company account is dedicated to Pawket money; unrelated entries are excluded by the owner.
- The bank name check uses the sender name the owner reads from the company's bank statement, not the applicant's typed
  label.
- A second factor (TOTP or passkey) is mandatory for creator withdrawals.
- Buyer confirm-or-deny and refund deadlines stay for Pawket-paid refunds; a missed Pawket deadline never pauses the
  creator's intake.
- Owner holds on a balance require an open dispute, trust case or fraud check; a closed account with a balance gets an
  owner-initiated final payout; a negative balance at closure is written off.

## 12. Sources (secondary; read 2026-11-21)

- Decree 52/2024/NĐ-CP: https://thuvienphapluat.vn/van-ban/Tien-te-Ngan-hang/Decree-52-2024-ND-CP-regulations-on-cashless-payments-613117.aspx?tab=1
- Intermediary capital summary: https://gvlawyers.com.vn/cap-nhat-phap-luat-thang-05-nam-2024
- Payment assurance account (consolidated SBV text): https://vbpl.moj.gov.vn/TW/Lists/vbpq/Attachments/186078/29.2025.VBHN.NHNN.doc
- Decree 117/2025/NĐ-CP (EY): https://www.ey.com/vi_vn/technical/tax/tax-and-law-updates/tin-nhanh-tu-van-thue-nhan-su-thang-6-nam-2025-nghi-dinh-117-ve-quan-ly-thue-doi-voi-hoat-dong-kinh-doanh-tren-nen-tang-thuong-mai-dien-tu-nen-tang-so
- E-commerce Law 122/2025/QH15: https://thuvienphapluat.vn/van-ban/Thuong-mai/Luat-Thuong-mai-dien-tu-2025-so-122-2025-QH15-662035.aspx?tab=3
- Decree 248/2026 Q&A (Công Thương): https://tapchicongthuong.vn/q-a-ve-luat-thuong-mai-dien-tu-va-nghi-dinh-248--nguoi-ban-tren-san-thuong-mai-dien-tu-se-duoc-xac-thuc-danh-tinh-nhu-the-nao-531935.htm
- Ministry briefing on Law 122 and Decree 248: https://tapchicongthuong.vn/bo-cong-thuong-pho-bien-luat-thuong-mai-dien-tu-va-nghi-dinh-so-248-2026-nd-cp-531199.htm
- SePay on gateways versus its model: https://sepay.vn/blog/cong-thanh-toan-la-gi/
