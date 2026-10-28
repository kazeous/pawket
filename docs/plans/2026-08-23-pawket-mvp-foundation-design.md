# Pawket MVP foundation design

Date: 2026-08-23
Status: Owner-approved; amended 2026-08-24

## 1. Purpose

Pawket is a Vietnam-first creator-commerce platform for artists. The first release lets an approved artist publish a creator page, receive tips, and accept commissions. Buyer funds move directly to the artist through VietQR or bank transfer. Pawket coordinates the transaction and records evidence, but it does not hold buyer transaction funds, provide a wallet, or operate escrow. The only approved narrow exception is a small creator-funded receiving-account verification deposit, recorded as a refundable liability and returned to the same creator account within five to seven business days.

The primary 60–90 day success measure is completed creator–buyer value exchange:

- verified tips;
- paid commissions that reach successful delivery;
- buyers who return for another paid interaction.

Creator growth and gross transaction value are supporting metrics rather than the primary optimization target.

## 2. Product boundaries

### 2.1 MVP scope

The MVP includes:

- public creator pages;
- artist application and admin approval;
- guest and authenticated tips;
- fixed-price commission packages;
- custom-quote commissions;
- dynamic VietQR payment instructions;
- optional artist-connected SePay reconciliation;
- manual artist payment confirmation as fallback;
- private commission threads and files;
- delivery, revision, review-window, dispute, and refund evidence workflows;
- general-audience and gated adult-content capability;
- in-app, email, and opt-in Discord notifications;
- internal administration, moderation, policy configuration, and audit history.

### 2.2 Explicit non-goals

The MVP does not include:

- merchandise, inventory, variants, shipping, or fulfillment;
- international payment methods or currencies other than VND;
- platform custody, escrow, stored balances, or automated buyer refunds;
- general-purpose direct messaging;
- native mobile applications;
- a third-party developer platform, API keys, GraphQL, or configurable outbound webhooks;
- active transaction fees, creator subscriptions, or paid promotion;
- web push notifications;
- Kubernetes or separately deployed domain microservices.

Merchandise remains a later subsystem. Adult content remains disabled in production until the launch gate in section 13 passes.

## 3. Platform role and transaction model

The artist is the receiving seller. Pawket:

- publishes the artist's offering;
- captures the buyer's intent and commission terms;
- creates transaction-specific payment instructions;
- records buyer claims, provider events, artist confirmations, and refund evidence;
- coordinates the commission lifecycle;
- provides dispute review and account-level enforcement.

Pawket does not guarantee recovery of funds. A refund approved through dispute review is transferred directly from the artist to the buyer. Pawket records the outcome and may restrict an account that refuses to comply with a valid platform decision.

## 4. Users, roles, and access

### 4.1 Guest

A guest may:

- browse content allowed by the active content filter;
- create one scoped tip intent;
- provide an optional display name and message;
- receive the transaction reference and status view associated with that intent.

A guest cannot access private creator, order, thread, payment, or file data.

### 4.2 Buyer

An authenticated buyer may:

- manage their profile and linked identities;
- view their own tips and commission history;
- submit commission briefs;
- accept a quote or fixed-package terms;
- access threads and files for their commissions;
- request revisions within the locked allowance;
- accept delivery or open a dispute.

### 4.3 Artist

Artist capability requires a reviewed application. An artist may:

- manage their public page and content labels;
- configure receiving-account and optional SePay connection details;
- configure tips and commission packages;
- review requests, create quotes, manage capacity, communicate, deliver files, and provide refund evidence;
- configure notification channels and optional MFA.

### 4.4 Moderator and owner admin

A moderator receives only the evidence needed for an assigned review queue. Owner-level administration controls creator approval, policy, fee configuration capability, disputes, enforcement, and system settings. Privileged actions require step-up authentication and produce an append-only audit event.

## 5. Creator onboarding and identity

Buyer registration is open. Creator mode requires:

- verified email;
- a private date of birth showing the applicant is at least 18 on submission, plus a versioned truthfulness attestation;
- reviewed portfolio or public social presence;
- intended content category;
- proof of control over the configured receiving account;
- admin approval.

Phone collection and SMS verification are deferred until Pawket has a real
delivery provider, budget, abuse controls, and an operating owner. They are
not creator-approval preconditions for increment 2 or the initial MVP. A
future policy may add them prospectively through a separate reviewed design;
existing approvals are not silently downgraded.

The public identity may be an artist name. Legal and bank-account identity are not displayed publicly. Pawket does not collect or store government identity documents in the MVP.

Approval, rejection, resubmission, suspension, and reinstatement record the actor, reason, and timestamp. A rejected application has a 14-calendar-day reapplication cooldown unless the owner reopens the decision as an explicit correction.

The approved receiving-account proof method is a small applicant-funded
challenge deposit from the proposed creator account to Pawket's operating
account using an exact amount and unique reference. Owner reconciliation
creates a refund obligation to the same account between business days five
and seven. The deposit is not buyer money, revenue, a fee, wallet value, or
escrow and cannot be spent or redirected.

## 6. Authentication

The MVP supports:

- verified email and password;
- Google OAuth;
- Discord OAuth;
- database-backed revocable sessions in secure, HTTP-only cookies.

Provider identities remain separate records linked to one Pawket user. Linking requires an explicit authenticated flow. Accounts are not merged solely because two providers report the same email address.

Password hashing, OAuth, session, and TOTP protocol behavior use a maintained authentication library. Pawket does not implement custom cryptographic protocol code.

TOTP MFA is mandatory for administrators and optional for artists. Enrollment produces one-time recovery codes that are displayed once and stored only as hashes. Changing receiving-account or integration configuration requires recent re-authentication and the enrolled second factor. Privileged admin actions always require step-up authentication.

## 7. Commission products and entry routes

### 7.1 Fixed price, immediate payment

The artist publishes a package that allows immediate payment. The buyer submits the required brief and accepts the displayed scope, price, deadline, revision allowance, review window, cancellation policy, and artist terms. Pawket locks a terms snapshot and opens payment.

### 7.2 Fixed price, artist approval

The buyer submits a brief without receiving payment instructions. The artist accepts or rejects the request. Acceptance locks the displayed terms and opens payment.

### 7.3 Custom quote

The buyer submits a brief. The artist replies with an offer containing scope, VND price, deadline, revision allowance, review window, cancellation policy, and offer expiry. Buyer acceptance locks that version and opens payment. Later edits create a new offer version and require fresh buyer acceptance.

All routes converge at a locked terms snapshot. Payment must be confirmed before fulfillment starts.

## 8. Commission lifecycle

Commission fulfillment uses a separate state axis from payment and dispute review:

1. Request or terms preparation.
2. Terms accepted and payment pending.
3. Payment confirmed and work in progress.
4. Draft review with revision loops within the included allowance.
5. Final delivery with immutable timestamp and asset references.
6. Buyer acceptance or automatic completion after the review window.
7. Completed, cancelled, or refunded outcome.

The platform review-window default is seven calendar days. An artist may select three through fourteen calendar days for a package or custom quote. The selected value is disclosed before payment and locked in the terms snapshot. Opening a dispute pauses automatic completion until the dispute reaches a terminal outcome.

The lifecycle preserves every accepted offer version, transition actor, reason, and timestamp. It does not rewrite historical terms.

## 9. Tips

A guest or signed-in buyer selects an amount and optional message. Pawket creates a tip record and a payment intent with an exact VND amount, unique transfer reference, and expiry timestamp. The artist's active receiving account supplies the VietQR destination.

A tip becomes completed only after its payment is confirmed. Buyer-reported transfer evidence alone cannot complete it. A completed tip may later carry separately recorded refund evidence without deleting the original confirmation.

## 10. Payments and reconciliation

### 10.1 Payment instructions

Pawket creates a dynamic VietQR for every tip or commission payment intent. It includes:

- artist receiving bank;
- receiving account number;
- exact VND amount;
- unique Pawket transfer reference.

An artist-uploaded static QR is a fallback. The transaction UI clearly indicates when exact amount or reference cannot be prefilled.

### 10.2 Verification sources

Payment confirmation is hybrid:

- SePay confirms a matching transfer when the artist has an active connection;
- the artist may manually confirm unmatched transfers or transfers made without SePay;
- a buyer may report a transfer and attach evidence, but that event remains untrusted.

Buyer reporting is optional. SePay may confirm directly from any nonterminal pending state.

### 10.3 Payment state and invariants

Payment maintains its own lifecycle:

- awaiting transfer, with an optional buyer-reported claim attached as non-authoritative evidence;
- verifying or unmatched review;
- confirmed;
- expired or rejected;
- refund evidence recorded.

Confirmation creates an immutable record containing source, actor or provider event, timestamp, amount, transfer reference, and idempotency key. Unique provider event IDs and guarded transitions prevent duplicate or out-of-order delivery from confirming the same payment twice. Unmatched events enter a review queue and never mutate an arbitrary order.

### 10.4 Refunds

Pawket does not move refund funds. Artist-to-buyer refund evidence is attached to the payment and dispute outcome. A refund record cannot delete or overwrite the original payment confirmation.

## 11. Disputes and enforcement

Pawket publishes a minimum commission and refund policy. Artist terms may add conditions but cannot override the platform minimum.

A buyer opens a dispute from the relevant order. The review record includes:

- locked terms and offer history;
- payment events and evidence;
- thread messages;
- reference, draft, revision, and final-delivery assets;
- relevant state transitions and timestamps.

An open dispute freezes automatic commission completion and preserves evidence. A moderator or owner records the reviewed outcome and reason. Enforcement may warn, restrict, suspend, or remove an account under the published policy.

## 12. File and storage design

### 12.1 Upload policy

Reference uploads accept JPEG, PNG, WebP, GIF, and PDF. Each file is limited to 25 MB and each request is limited to ten reference files.

Draft and final delivery additionally accept PSD, CLIP, and ZIP. Each file is limited to 250 MB and all files attached to one commission are limited to 1 GB.

The system validates actual media signatures rather than trusting filename extension or client media type. New uploads remain quarantined until asynchronous malware scanning succeeds. Scanner failure or unavailability keeps the asset quarantined and prevents valid draft or final delivery.

### 12.2 Authorization

Commission buckets are private. A short-lived upload or download grant is issued only after authorization against the related order and thread. Discord and email notifications never embed private files.

### 12.3 Provider portability

OCI Object Storage is the initial production provider through its S3 Compatibility API. Domain modules call a provider-neutral storage port.

The canonical asset record stores:

- stable asset identifier;
- backend identifier;
- bucket role and object key;
- checksum and byte size;
- detected media type;
- owner and visibility;
- scan and lifecycle state.

It does not use a provider URL as canonical identity. Provider configuration supplies endpoint, region, addressing style, bucket, access credentials, and optional CDN base URL.

The storage port supports initiate upload, complete upload, authorized download, metadata inspection, deletion, and multipart lifecycle where needed. Provider-specific grants are opaque to domain code.

### 12.4 OCI-to-AWS migration

A future switch uses this sequence:

1. Configure and verify the AWS adapter with the common contract suite.
2. Direct new uploads to AWS.
3. Copy existing objects in background batches using the same logical keys.
4. Verify byte size and checksum.
5. Change each verified asset's backend pointer.
6. Retain the OCI copy through a rollback window.
7. Delete source objects only after migration audit, backup confirmation, and rollback-window expiry.

Reads route by each asset's backend identifier, allowing mixed providers during migration without downtime.

## 13. Content safety

Pawket supports general-audience and age-restricted adult creator content. Adult content requires:

- explicit creator and listing labels;
- an age gate;
- obscured previews;
- safe-by-default discovery filters;
- contextual reporting for creators, listings, requests, messages, and files;
- a documented moderation and appeals process.

Illegal, exploitative, non-consensual, or minor-related sexual content is prohibited without exception.

Adult-content functionality remains behind a production-disabled feature flag until a dedicated legal, compliance, privacy, and moderation review passes for Vietnam. Failure to pass that review leaves the general-audience product operational and adult content disabled.

## 14. Architecture

### 14.1 Style

Pawket uses a TypeScript modular monolith. Domain modules have explicit ownership while sharing one transactional PostgreSQL database.

Selected runtime stack:

- Next.js App Router for public SSR, authenticated web UI, and HTTP ingress;
- Drizzle for PostgreSQL access;
- BullMQ over Valkey for background-job delivery;
- one Node worker entrypoint from the same codebase;
- AWS SDK-compatible storage client behind the storage port.

Domain and application modules do not depend on Next.js runtime primitives. Route handlers adapt HTTP requests into application commands. Server-rendered components may call internal read services directly instead of loopback HTTP. Browser clients and future external consumers use the versioned HTTP contract.

### 14.2 Modules

- **Identity and Access:** users, identities, sessions, roles, MFA, creator applications.
- **Creator and Catalog:** creator pages, tip settings, packages, availability, content labels.
- **Orders and Commissions:** requests, offers, locked terms, fulfillment, review windows.
- **Payments:** receiving accounts, payment intents, QR instructions, provider events, reconciliation, confirmations, refund evidence.
- **Threads and Assets:** order threads, messages, references, drafts, final deliveries, storage grants.
- **Trust and Safety:** reports, disputes, moderation, enforcement, appeals.
- **Notifications:** in-app, email, Discord preferences and delivery attempts.
- **Admin and Policy:** system configuration, policy versions, review queues, future monetization configuration, audit history.

### 14.3 Data ownership

A module never updates another module's tables directly. Synchronous cross-module changes use explicit application commands within a controlled database transaction. Asynchronous effects use versioned events written to a transactional outbox in the same commit as the business change.

PostgreSQL is the source of truth. Valkey, generated previews, notifications, and future search projections are rebuildable or retryable.

## 15. Production topology

Production runs as ARM64-compatible containers on the owner's Oracle Ampere A1 VM, managed by Coolify:

- **web:** Next.js UI, API, auth, and webhook ingress;
- **worker:** outbox, reconciliation, notification, storage, scan orchestration, and migration jobs;
- **PostgreSQL:** transactional source of truth and outbox;
- **Valkey:** queue, cache, and rate-limit state;
- **malware scanner capability:** isolated from request handling; an unavailable scanner fails closed;
- **OCI Object Storage:** private commission assets and off-VM artifacts.

Coolify provides TLS termination, private service networking, deployment lifecycle, and health routing. PostgreSQL, Valkey, and scanner interfaces are not exposed publicly.

A release runs database migration once before shifting traffic. Migrations follow forward-compatible expand/contract sequencing so the prior application revision can continue operating during rollback.

## 16. API boundaries

Buyer and artist browser commands use versioned HTTP/JSON endpoints under `/api/v1`. Money-affecting or repeat-sensitive commands require idempotency where repetition could duplicate effects.

Dedicated boundaries include:

- SePay webhook ingress;
- asset upload/download grants;
- owner/admin APIs under a privileged namespace.

Every request validates schema, authentication or scoped guest capability, authorization, and domain preconditions. Webhook ingress authenticates the provider request, applies replay protection, stores the provider event, and returns before retryable reconciliation side effects.

## 17. Notifications

The MVP supports:

- in-app notifications;
- transactional email;
- opt-in Discord direct messages for explicitly linked Discord identities.

Security-critical account notices continue to use verified email. Discord messages contain only a minimal event summary and a Pawket link; they exclude private messages, commission files, receiving-account details, and sensitive payment data.

Users configure non-security categories per channel. Notification failure is observable and retryable but never changes payment, commission, delivery, or dispute state.

## 18. Security controls

- Least-privilege role and resource authorization on every private operation.
- Secure, HTTP-only, revocable sessions.
- Admin TOTP and step-up authentication.
- Recent re-authentication for receiving-account and integration changes.
- Application encryption for receiving-account details and creator integration tokens.
- Encryption keys and platform credentials supplied through Coolify secrets.
- Private object storage and short-lived access grants.
- Webhook authentication, replay protection, unique provider event IDs, and idempotent transitions.
- Rate limiting for auth, guest tips, messaging, uploads, reports, and payment claims.
- Append-only audit history for payment confirmation, creator approval, moderation, disputes, receiving-account changes, and policy/configuration changes.
- No secret, raw credential, private payment detail, or production export in Git or local project documents.

## 19. Reliability and recovery

- Business changes and outbox rows commit atomically.
- Workers use bounded retries with backoff and a dead-letter/manual review queue.
- Worker or Valkey outages leave committed outbox work pending in PostgreSQL.
- Object-storage failures leave assets pending and cannot mark delivery successful.
- Incorrect manual decisions use compensating events; historical payment and moderation records are not erased.
- Failed notification or preview jobs cannot roll back confirmed payment or order state.
- PostgreSQL receives a daily base backup plus continuous WAL archive to encrypted off-VM storage.
- Restore is verified monthly in an isolated environment.
- Storage-provider migration is rehearsed before production cutover.

## 20. Observability

Structured telemetry correlates:

- deployment revision;
- request and actor;
- order and commission;
- payment intent and provider event;
- outbox and worker job;
- notification delivery.

Operational metrics cover HTTP latency/error rate, database pool, VM CPU/memory/disk, outbox age, retries, dead letters, and object-storage errors.

Payment metrics distinguish accepted, duplicate, unmatched, manually confirmed, rejected, and delayed reconciliation events. Product metrics measure QR creation, payment confirmation, commission start, successful delivery, and repeat buyer behavior.

Business audit history is retained separately from shorter-lived operational logs.

## 21. Monetization evolution

The MVP is free and does not calculate or collect platform fees.

A later owner dashboard may independently enable and configure:

- percentage fees on eligible transactions;
- creator subscriptions;
- paid promotion or boosted placement.

Configuration changes require audit history and effective timestamps. Existing transactions retain the policy snapshot in effect when the buyer committed.

Because funds move directly to the artist, transaction-percentage fees use an accrued-balance model. Pawket records fee liability per eligible transaction, issues a periodic statement, and receives a separate artist payment through QR/SePay. Overdue balances may restrict monetized capabilities under a published enforcement policy but cannot rewrite historical orders.

The MVP preserves transaction amounts, terms snapshots, actors, and immutable events needed for this future module but does not ship dormant fee calculation or billing behavior.

## 22. Testing strategy

### 22.1 Domain and integration

- Test every allowed and forbidden payment, commission, and dispute transition.
- Test offer versioning and immutable terms snapshots.
- Test transaction, module ownership, outbox, idempotency, and concurrency behavior against PostgreSQL.
- Test duplicate, out-of-order, unmatched, and manually confirmed payment events.

### 22.2 Provider contracts

- Run SePay adapter tests against authenticated event fixtures and reconciliation cases.
- Run one common storage contract suite against OCI and AWS adapters.
- Verify private access, multipart lifecycle, checksums, failure behavior, and short-lived grants.

### 22.3 End to end

- Guest tip with automatic and manual confirmation.
- Fixed immediate, fixed approval, and custom-quote commission routes.
- Draft, revision, final delivery, buyer acceptance, and timed completion.
- Dispute opening, evidence preservation, outcome, refund evidence, and account enforcement.
- Private-file authorization across buyer, artist, moderator, unrelated user, and guest roles.
- General-audience filtering and disabled adult-content launch state.

### 22.4 Security and operations

- Role matrix, session revocation, OAuth linking, MFA recovery, admin step-up, rate limits, and webhook replay.
- Media signature validation, quarantine, scanner failure, ZIP handling, and upload quotas.
- ARM64 container build, migration dry run, Coolify health gate, backup restore, and OCI-to-AWS migration rehearsal.

### 22.5 Go-live sequence

1. Run local domain, integration, provider-contract, end-to-end, security, and container checks.
2. Push the focused revision after reviewing branch, upstream, and diff.
3. Coolify runs the migration release job and deploys only if health/readiness gates pass.
4. Run read-only production smoke flows and inspect telemetry.
5. Continue local and production audits in parallel, with separate evidence records.

## 23. Acceptance criteria for the foundation

The foundation is successful when:

- a guest can create and complete a verified tip without an account;
- an approved artist can publish both fixed and custom-quote commission offerings;
- all three commission entry routes converge on immutable accepted terms;
- work cannot begin from Pawket's perspective before payment confirmation;
- buyer-reported payment cannot independently confirm money;
- private threads and files are inaccessible outside the relevant roles;
- commission delivery, revision, timed completion, dispute, and refund evidence are auditable;
- duplicate provider events cannot duplicate payment confirmation or downstream effects;
- an OCI-stored asset can be migrated to AWS without changing its logical identity or taking reads offline;
- a failed side effect, worker, cache, storage request, or notification cannot corrupt core transaction state;
- production can be restored from off-VM backup evidence;
- adult content remains disabled until its independent launch review passes.

## 24. Delivery decomposition

Implementation planning should decompose this design into independently reviewable increments in this order:

1. Repository, runtime, database, deployment, observability, and security foundation.
2. Identity, authentication, creator application, and admin approval.
3. Creator page, catalog, content labels, and discovery safety.
4. Payment intent, dynamic VietQR, manual confirmation, and guest tips.
5. SePay connection, webhook ingestion, reconciliation, and review queue.
6. Commission packages, custom quotes, terms snapshots, and fulfillment state.
7. Threads, file quarantine, storage grants, revisions, and delivery.
8. Disputes, refund evidence, moderation, enforcement, and appeals.
9. Email, in-app, and Discord notification channels.
10. Production hardening, restore drill, provider migration rehearsal, and go-live audit.

This document is an umbrella foundation design, not one oversized implementation plan. After owner approval, only increment 1 transitions into a focused implementation specification and plan. Each later increment receives its own focused specification, implementation plan, and verification gate. Merchandise, international payments, and active monetization require later design cycles rather than being appended to this MVP plan.
