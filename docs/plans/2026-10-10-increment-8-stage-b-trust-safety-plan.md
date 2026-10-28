# Increment 8 Stage B — Trust and Safety Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

Status: OWNER-APPROVED 10/10/2026 with P1–P9 confirmed ("approved, confirm P1–P9, subagent-driven, dispatch codex to do the code"). Codex implements, Claude verifies and commits.

**Goal:** People can report public commission packages, commission briefs, thread messages and thread/submission files. The owner can hide content and warn, restrict, suspend or remove any account. Penalties and hides can be appealed once within 14 days, including by locked accounts through a signed help-center link. Everything ships behind `TRUST_ENFORCEMENT_MODE=disabled`.

**Architecture:** Stage B lives in the existing `trust` package, the staff side from D16. It reuses the Stage A case system (`trust_cases`, case-scoped evidence access, append-only access log). `trust` depends only on `@pawket/database` and `@pawket/security`, so `identity`, `catalog`, `orders`, `commission-files` and `resolutions` implement structural ports that `trust` declares. `apps/web` and `apps/worker` wire them together, the same pattern as I3 visibility holds and Stage A cases. Every penalty writer locks in this order: commission creator fence (`lockCommissionCreator`) for the subject user, then creator capability, then creator page, then user row. That matches the existing suspension order and the Stage A rule that the fence is never taken after the user row.

**Tech Stack:** TypeScript, Next.js 16 App Router, Drizzle ORM and drizzle-kit, PostgreSQL 18 (guard triggers, check constraints, plpgsql), BullMQ/Valkey worker, Vitest, Playwright, zod, authentik OIDC step-up (`apps/web/src/platform/oidc-command-registry.ts`), worker security-email handoffs.

**Spec:** `docs/plans/2026-10-07-increment-8-disputes-refunds-moderation-discovery-design.md`, Stage B: §4, §5 (Stage B rows), §13 (report and appeal cases), §14–§17, §18 (B rows), §19.1 (`trust`, `identity`, `commission-files` rows), §19.2 item 7, §20, §21, §22 (report context, appeal window, token lifetime), §23 (Stage B rows). Binding decisions: `docs/decisions/active-decisions.md` (D8, D11–D14, D17 and the Stage A execution rulings).

## 0. Decisions for the owner to confirm (P1–P9)

The spec leaves these open. Each has a recommended default, and the tasks below assume it.

| # | Question | Recommended default |
| --- | --- | --- |
| P1 | What happens to the existing direct creator suspend/reinstate on `/admin/creator-applications`? | While `TRUST_ENFORCEMENT_MODE=disabled` it works exactly as today. While enabled, new suspensions go through the penalty ladder (appealable, recorded). The legacy action can then only reinstate capabilities that were suspended without a penalty, and any other use is refused with `use_penalty`. |
| P2 | Where can a penalty come from? | Only from a case: any `trust_cases` row of any kind, open or resolved, or an I3 page/showcase report (`public_content_reports`). The penalized user must be a party to that source (buyer or creator of the case's order, the owner of the reported content, or the creator behind the I3 report). There are no standalone penalties. Owner accounts cannot be penalized. |
| P3 | How are reports grouped into cases? | One open `report` case per reported item. Later reports on the same item join the open case. The owner closes the case as `dismissed` (no action taken) or `actioned` (at least one hide or penalty recorded on it). |
| P4 | What does removal do? | Creator-capability removal and closing an account that holds a creator capability both set the capability to `removed` and freeze fulfilment in the same transaction (Stage A `fulfillment_frozen` exits). If the creator has live paid orders while `COMMISSION_RESOLUTION_MODE=disabled`, removal is refused with `resolution_disabled`. |
| P5 | Signed help link mechanics | The email link is `/help/locked#t=<token>`. Keeping the token in the fragment keeps it out of server and proxy logs. The page POSTs the token to `/help/locked/session`, which sets an HttpOnly, Secure, `SameSite=Strict` cookie `pawket_help` with `Path=/help/locked`, valid 30 minutes. Resend limits: 3 per address HMAC per 24 h and 10 per network HMAC per hour, always the same response. |
| P6 | Fairness when `TRUST_ENFORCEMENT_MODE` is off for a while | Appeal deadlines (14 days) go through `trust_enforcement_effective_deadline`: an off period inside the window moves the deadline to resume time + 48 h, mirroring `commission_resolution_effective_deadline`. Penalty end dates and the 90-day read-only link window are not extended; expiry always favours the user, so it keeps running while disabled. |
| P7 | Who publishes the community rules and the enforcement and appeals policy? | The owner, on a new `/admin/policies` screen (fresh step-up, audit, `owner_reviewed`). I write the Vietnamese drafts as a local document for the owner to edit. The commission policy still has no publishing path, and this plan does not add one (recorded as a gap, §16). |
| P8 | How long does a warning banner stay? | Until the user clicks "Tôi đã hiểu" (`acknowledged_at` is recorded). The warning stays in "my cases" permanently. |
| P9 | Penalty reason categories | `spam_or_scam`, `harassment_or_hate`, `prohibited_or_age_restricted_content`, `intellectual_property`, `privacy`, `impersonation`, `refund_non_compliance`, `dispute_or_report_abuse`, `other`. |

## Global Constraints

- No git writes by the implementer. Claude reviews, verifies against the real suites, and commits. Branch: `claude/i8-stage-b-trust-safety` from `main` (`ed8ae14` or later).
- New switch `TRUST_ENFORCEMENT_MODE` (`disabled` | `enabled`), default `disabled`. Both services in `compose.prod.yaml` and `.env.example` set `disabled`. I3 page/showcase reporting and triage keep working whatever the switch says.
- Migrations are expand-only, numbered 0052–0058. Never edit 0000–0051. Each migration is generated with `corepack pnpm --filter @pawket/database db:generate --name <name>`; hand-written trigger and function SQL is then appended after `--> statement-breakpoint`, as in 0046.
- Lock order for every enforcement writer: `lockCommissionCreator(subject)`, then creator capability `FOR UPDATE`, then creator page, then `identity_users` `FOR UPDATE`. Never take the fence after a user row lock.
- Restriction and penalty checks run at command commit, after the command has locked the subject's `identity_users` row `FOR SHARE` (the same row the penalty writer locks `FOR UPDATE`).
- Free text is normalised to NFC with no control characters except `\n` in multi-line fields. Code-point limits: report detail 1,000; penalty explanation 2,000; internal note 2,000; hide/restore/close/lift reason 2,000; appeal statement 4,000; appeal decision reasoning 4,000; policy document 16,000. Report detail, penalty explanation, internal note, appeal statement and appeal reasoning are encrypted with the existing keyring and record binding (`encryptSensitiveField`).
- Outbox payloads carry IDs and states only. Free text, emails, tokens and reporter identity never appear in outbox, logs, metrics or error messages.
- Reporter identity is never shown to the reported party. Party views show hides and penalties, never reports filed against them.
- Owner commands: an action-bound step-up proof consumed in the command transaction (60-minute window, existing), an idempotency key, a request ID, an admin audit row, and replay returns the recorded result before any step-up is consumed (Stage A ruling).
- Per-action owner action classes (D11): `owner.trust_hide`, `owner.trust_restore`, `owner.trust_report_close`, `owner.trust_penalty_apply`, `owner.trust_penalty_lift`, `owner.trust_appeal_decide`, `owner.trust_policy_publish`. Evidence reads reuse `owner.case_evidence` and `owner.case_file`.
- Party command classes, which need no fresh proof: `trust.report_submit`, `trust.appeal_submit`, `trust.warning_acknowledge`.
- Fixed values: appeal window 14 days (P6); help-link appeal use 14 days, read-only until 90 days after the penalty; help session 30 minutes; report context 20 messages before and after; authenticated reports 10 per actor per 15 minutes; guest package reports 5 per network per 15 minutes plus the existing proof-of-work challenge (difficulty 18).
- UI copy is Vietnamese; docs, specs and code comments are English.
- New browser specs go in `apps/web/playwright.increment-six.config.ts` and are added to `testIgnore` in `apps/web/playwright.config.ts`. Every new worker readiness key is added to the expectation in `apps/web/tests/increment-three-acceptance.playwright.ts:527` (both were CI failures on PR #39).
- No new workspace package, so the Dockerfile `COPY` list does not change. If a task adds one anyway, add its `package.json` to the Dockerfile.

## Review Focus

1. **Locked-account link reuse:** an old link after a resend, an expired link, a link for another penalty, or a `pawket_help` cookie sent to any path outside `/help/locked` must each give "liên kết không còn hiệu lực" plus the resend option. None may show another penalty, another user's data, or anything from the normal session. Tested in Task 7 (`help-link-service.integration.test.ts`: `revoked, expired and foreign tokens are refused without revealing the case`).
2. **Hidden content side channels:** hidden message text must not reach the party thread JSON, "my cases", outbox events or error text. A hidden file must not get a new download or preview grant (already-issued grants expire after `COMMISSION_FILE_POLICY.downloadGrantSeconds`). A hidden package must not be reachable by direct URL or by a checkout carrying its old revision ID. The owner still sees originals, but only inside an open case and with access logging. Tested in Task 5 (`content-hide-read.integration.test.ts`).
3. **Overlapping penalties:** expiry, lift or appeal reversal of one suspension must not reinstate a capability or account that another active penalty still covers. Capability and access are recomputed from all active penalties inside the ending transaction. Tested in Task 6 (`penalty-effects.integration.test.ts`: `ending one of two suspensions keeps the subject suspended`) and Task 9 (expiry).
4. **Commit-time races:** a checkout, quote acceptance, dispute opening or report racing with a restriction being applied must either commit before it or be refused, never commit after it. Tested in Task 6 (`restriction-commit-race.integration.test.ts`, two connections).
5. **Reporter anonymity:** the reported user's views ("my cases", order page, help-link case page, penalty explanation template) never show who reported, whether the reporter was the buyer or the creator, or the report reference. A brief can only be reported by the order's creator, so the existence of a brief report is never shown to the buyer at all. Tested in Task 10 (`my-cases-anonymity.test.tsx`) and Task 4 (`private-report-service.integration.test.ts`: `party projections never contain reporter fields`).

---

## File map

| Area | Create | Modify |
| --- | --- | --- |
| Config | — | `packages/config/src/increment-eight.ts`, `packages/config/src/index.ts` (env merge), `compose.prod.yaml`, `.env.example`, `.github/workflows/verify.yml` env (only if it lists switches) |
| Database | `packages/database/src/schema/trust-enforcement.ts`; migrations `0052`–`0058`; `packages/database/tests/trust-enforcement-schema.integration.test.ts` | `packages/database/src/schema/{trust-cases,identity-core,creator-applications,index}.ts` |
| Trust | `packages/trust/src/{enforcement-policy,enforcement-deadlines,trust-policy-service,penalty-port,penalty-service,private-report-service,report-target-port,content-hide-port,content-hide-service,appeal-service,help-link-service,enforcement-maintenance,enforcement-view}.ts` | `packages/trust/src/{case-port,case-service,report-service,index}.ts` |
| Identity | `packages/identity/src/{enforcement-port,enforcement-notice-port}.ts` | `packages/identity/src/{security-email,creator-standing-port,index}.ts` |
| Catalog / Orders / Files / Resolutions | `packages/catalog/src/package-report-target.ts`, `packages/orders/src/brief-report-target.ts`, `packages/commission-files/src/thread-report-target.ts`, `packages/resolutions/src/removal-freeze.ts` | `packages/catalog/src/commission-packages.ts`, `packages/orders/src/{order-service,ports}.ts`, `packages/commission-files/src/{thread-port,file-service,ports}.ts`, `packages/resolutions/src/{dispute-service,owner-service,index}.ts`, `packages/admin/src/creator-review-service.ts` |
| Worker | `apps/worker/src/trust-enforcement-config.ts` | `apps/worker/src/{worker-runtime,worker-health,security-email,index}.ts`, `ops/alerts/*.yml`, `ops/runbooks/trust-enforcement.md` (new) |
| Web platform | `apps/web/src/platform/{trust-enforcement-http,help-link-http}.ts` | `apps/web/src/platform/{runtime,oidc-command-registry,case-http,case-evidence,resolution-http}.ts` |
| Web routes | `app/api/v1/reports/route.ts`, `app/api/v1/reports/challenge/route.ts`, `app/api/v1/help/{appeals,warnings}/…`, `app/api/v1/admin/{penalties,policies}/…`, `app/help/locked/{page.tsx,session/route.ts,appeal/route.ts,case/page.tsx,resend/page.tsx,link-request/route.ts}`, `app/admin/policies/page.tsx` | `app/help/page.tsx`, `app/help/cases/page.tsx`, `app/admin/cases/*`, `app/admin/content-reports/content-report-workbench.tsx`, commission order pages |
| UI | `apps/web/src/ui/trust/{report-dialog,hidden-content,enforcement-banner,penalty-card,appeal-form,locked-case,penalty-form,report-case-panel,appeal-case-panel,penalties-tab,policy-publisher,trust-client}.tsx/.ts` | `apps/web/src/ui/{help/my-cases,help/help-policy,cases/case-detail,cases/case-queue,cases/evidence-tabs,commissions/commission-thread,commissions/submission-card,commissions/commission-detail,commissions/commission-pages}.tsx` |
| Tests | `apps/web/tests/trust-enforcement.playwright.ts` and unit/integration files named per task | `apps/web/playwright.config.ts`, `apps/web/playwright.increment-six.config.ts`, `apps/web/tests/increment-three-acceptance.playwright.ts`, `apps/web/tests/increment-six-global-setup.ts` |

Test commands used below:

- Unit: `corepack pnpm exec vitest run --config vitest.config.ts <file>`
- Integration: `TEST_DATABASE_URL=postgresql://pawket:pawket_dev_only@127.0.0.1:5432/pawket_test corepack pnpm exec vitest run --config vitest.integration.config.ts <file>`
- Type check: `corepack pnpm -r --if-present typecheck`

---

### Task 1: Enforcement switch, pause fairness and trust policy documents

**Files:**
- Modify: `packages/config/src/increment-eight.ts`, `packages/config/src/index.ts`, `compose.prod.yaml` (web and worker env), `.env.example`
- Create: `packages/database/src/schema/trust-enforcement.ts` (start the file with the tables below), migration `0052_increment_8_trust_enforcement_foundation.sql`
- Create: `packages/trust/src/enforcement-policy.ts`, `packages/trust/src/enforcement-deadlines.ts`, `packages/trust/src/trust-policy-service.ts`
- Test: `packages/config/tests/increment-eight.test.ts` (extend), `packages/trust/tests/enforcement-policy.test.ts`, `packages/database/tests/trust-enforcement-schema.integration.test.ts`, `packages/trust/tests/trust-policy-service.integration.test.ts`

**Interfaces:**
- Produces: `TRUST_ENFORCEMENT_MODE` in `incrementEightEnvShape`; `type TrustEnforcementMode = "disabled" | "enabled"`; `resolveIncrementEightEnv` returns `{ COMMISSION_RESOLUTION_MODE, TRUST_ENFORCEMENT_MODE }`.
- Produces in `enforcement-policy.ts`:
  - `TRUST_ENFORCEMENT_POLICY` with these frozen values: `appealWindowMs: 1_209_600_000`, `helpLinkAppealMs: 1_209_600_000`, `helpReadOnlyMs: 7_776_000_000`, `helpSessionMs: 1_800_000`, `resumeGraceMs: 172_800_000`, `messageContext: 20`, `reportDetailMax: 1_000`, `explanationMax: 2_000`, `internalNoteMax: 2_000`, `actionReasonMax: 2_000`, `appealStatementMax: 4_000`, `decisionReasoningMax: 4_000`, `policyDocumentMax: 16_000`, `actorReportLimit: 10`, `guestReportLimit: 5`, `reportWindowMs: 900_000`, `linkRequestsPerAddress: 3`, `linkAddressWindowMs: 86_400_000`, `linkRequestsPerNetwork: 10`, `linkNetworkWindowMs: 3_600_000`.
  - `TRUST_RESTRICTIONS = ["commission_intake", "commission_buying", "dispute_opening", "reporting"] as const`, `TRUST_PENALTY_KINDS = ["warning", "restriction", "suspension", "removal"] as const`, `TRUST_PENALTY_TARGETS = ["creator_capability", "account"] as const`, `TRUST_PENALTY_REASONS` (the P9 list), `TRUST_POLICY_KINDS = ["community_rules", "enforcement_appeals"] as const`.
  - `class TrustEnforcementError extends Error { code }` with codes `not_available | invalid_request | enforcement_disabled | not_authorized | owner_step_up_required | version_conflict | idempotency_conflict | restricted | duplicate | rate_limited | window_closed | invalid_transition | resolution_disabled | use_penalty | dependency_unavailable`, plus `trustFail(code): never`.
  - `normalizeTrustText(value: unknown, min: number, max: number, options?: { multiline?: boolean }): string`, throwing `invalid_request`.
- Produces in `enforcement-deadlines.ts`: `effectiveEnforcementDeadline(db: PawketDatabase | PawketTransaction, deadline: Date): Promise<Date | null>` (calls the SQL function); `recordEnforcementModeTransition(db: PawketDatabase, input: { mode: TrustEnforcementMode; at: Date }): Promise<void>` (opens or closes the single open pause row; idempotent).
- Produces in `trust-policy-service.ts`: `createTrustPolicyService(input: { db; applicationRevision; consumeStepUpProof; now?; idFactory? })` returning
  - `readCurrent(kind: TrustPolicyKind): Promise<{ revisionId: string; kind; revisionNumber: number; document: string; checksum: string; effectiveAt: string } | null>`
  - `readCurrentIds(tx): Promise<{ communityRulesRevisionId: string | null; enforcementRevisionId: string | null }>`
  - `publish(command: { owner: { userId; sessionId }; stepUpProofId; idempotencyKey; requestId; kind; expectedRevisionNumber: number; document: string }): Promise<{ revisionId: string; revisionNumber: number }>`, using action class `owner.trust_policy_publish`.

**Schema (0052):**
- `trust_enforcement_pauses (id uuid pk, started_at timestamptz not null, ended_at timestamptz, version int not null default 1)`, with a unique index on `(true)` where `ended_at is null` and checks as in `commission_resolution_pauses`.
- SQL function `trust_enforcement_effective_deadline(deadline timestamptz) returns timestamptz`, a copy of `commission_resolution_effective_deadline` over the new table (inclusive start, exclusive end, +48 h, null while a pause is open).
- `trust_policy_revisions (id uuid pk, kind text check in TRUST_POLICY_KINDS, revision_number int > 0, document text 1..16000 NFC, approval_kind text check in ('synthetic','owner_reviewed'), actor_user_id text fk null, actor_session_id text null, checksum text ~ '^sha256:[a-f0-9]{64}$', source text 1..200, effective_at timestamptz, created_at timestamptz)`. Unique `(kind, revision_number)`. Approval check: `owner_reviewed` requires actor and session; `synthetic` requires both null. Rows are immutable (reuse `commission_reject_history_mutation()`).
- `trust_policy_current (kind text pk, revision_id uuid fk not null, updated_at)`. A guard trigger requires the revision's kind to equal the row's kind and its revision number to be higher than the previous one.

- [ ] **Step 1: Write the failing tests**
  - `increment-eight.test.ts`: `TRUST_ENFORCEMENT_MODE defaults to disabled` and `rejects values other than disabled and enabled`.
  - `enforcement-policy.test.ts`: `normalizeTrustText trims nothing, applies NFC, rejects control characters except newline in multiline` (input `"Tiêu"` returns `"Tiêu"`; `"a\u0007"` throws `invalid_request`; `"a\nb"` throws without `multiline` and passes with it); `limits count code points` (1,000 `"𝒜"` passes `max 1000`, 1,001 throws).
  - `trust-enforcement-schema.integration.test.ts`: `effective deadline moves to resume plus 48 hours` (pause 2026-11-01T00:00Z–2026-11-03T00:00Z, deadline 2026-11-02T00:00Z gives 2026-11-05T00:00Z); `effective deadline is null while a pause is open`; `policy revisions are immutable and current pointer must advance` (an UPDATE of `trust_policy_revisions` raises 23514; pointing current at revision 1 after revision 2 raises 23514).
  - `trust-policy-service.integration.test.ts`: `publish requires a consumed owner.trust_policy_publish proof` (proof for `owner.case_rule` gives `owner_step_up_required`); `publish with a stale expectedRevisionNumber gives version_conflict`; `replay returns the same revision without consuming a second proof`; `publish writes an admin audit row with kind and revision number but not the document`.
- [ ] **Step 2: Run them to verify they fail**
  Run: unit and integration commands above with these files. Expected: FAIL (modules and tables missing).
- [ ] **Step 3: Implement config, schema and migration 0052, the policy module, deadlines and the policy service**
  Copy the pause-recording approach from Stage A resolution maintenance (`packages/resolutions/src/maintenance.ts`). Policy checksum: `sha256:` plus hex of the UTF-8 document, as `commissionPolicyChecksum`.
- [ ] **Step 4: Run the tests to verify they pass; run `corepack pnpm compose:validate`**
  Expected: PASS; compose validation SUCCESS with `TRUST_ENFORCEMENT_MODE: disabled` in both services.
- [ ] **Step 5: Commit** — `feat(trust): add the enforcement switch, pause fairness and versioned trust policies`

---

### Task 2: Widen trust cases for report and appeal cases

**Files:**
- Modify: `packages/database/src/schema/trust-cases.ts`, `packages/trust/src/case-port.ts`, `packages/trust/src/case-service.ts`
- Create: migration `0053_increment_8_trust_case_kinds.sql`
- Test: `packages/database/tests/trust-cases-schema.integration.test.ts` (extend), `packages/trust/tests/case-service.integration.test.ts` (extend)

**Interfaces:**
- Consumes: `trust_policy_revisions` (Task 1).
- Produces:
  - `TRUST_CASE_KINDS` gains `report` and `appeal`.
  - `TrustCaseSourceType` gains `commission_package | commission_brief | commission_message | commission_file | trust_appeal`.
  - `openCase` command `orderId: string | null` plus optional `communityPolicyRevisionId` and `enforcementPolicyRevisionId: string | null`.
  - `recordCaseEvent` actions gain `report_added | content_hidden | content_restored | penalty_applied`.
  - Resolution kinds: report `dismissed | actioned`; appeal `upheld | reduced | reversed`.
  - `case-service` evidence sections gain `report_context | package_revision | brief | appeal_source`, served through new optional `TrustCaseEvidencePort` members `reportContext(tx, caseId)`, `packageRevision(tx, caseId)`, `brief(tx, orderId)`, `appealSource(tx, caseId)` (implemented in Tasks 5 and 8).

**Schema (0053), expand-only:**
- `trust_cases.order_id` drops `NOT NULL`. A new check requires `order_id` to be non-null for kinds `dispute`, `refund_not_received`, `refund_overdue`, `late_payment` and for sources `commission_brief`, `commission_message`, `commission_file`. `order_id` must be null for source `commission_package`. For `appeal`, `order_id` is nullable and equals the original case's order when there is one.
- New nullable columns `community_policy_revision_id` and `enforcement_policy_revision_id` (FK `trust_policy_revisions`, restrict).
- Replace `trust_cases_source_check` and `trust_cases_resolution_check` with the widened versions. Replace `trust_case_events_transition_check` and `CREATE OR REPLACE` both `trust_check_case_event()` and `trust_guard_case_event()` so the four new actions are allowed in the open → open position, like `question_posted`.
- `trust_case_access_log_item_check` adds `report_context`, `package_revision`, `brief`, `appeal_source`.
- Update `trust_guard_case()` so the two policy columns are immutable after insert.
- `case-evidence-hold.ts` keeps working unchanged: rows with a null `order_id` never match an order.

- [ ] **Step 1: Write the failing tests**
  - Schema: `report case on a package has no order` (insert `kind='report', source_type='commission_package', order_id=null` succeeds; the same with an order fails 23514); `dispute case still requires an order` (null `order_id` fails 23514); `report_added keeps the case open and advances the version`; `appeal resolves only as upheld, reduced or reversed`; `policy revision columns cannot change after insert`.
  - Service: `listQueue filters kind report and appeal`; `getCase returns orderId null for package report cases`; `readEvidence refuses report_context on a dispute case with not_available`; `readEvidence of section brief on a report case of source commission_brief writes access-log item brief`.
- [ ] **Step 2: Run them to verify they fail.** Expected: FAIL.
- [ ] **Step 3: Implement migration 0053, the schema and the port/service changes**
  Existing Stage A callers pass `orderId: string` and keep compiling.
- [ ] **Step 4: Run the new tests plus every existing case test**
  Run: integration command with `packages/trust/tests packages/database/tests/trust-cases-schema.integration.test.ts apps/web/tests/case-evidence.integration.test.ts apps/web/tests/commission-owner-cases.integration.test.ts`. Expected: PASS, no Stage A regressions.
- [ ] **Step 5: Commit** — `feat(trust): widen cases for reports and appeals`

---

### Task 3: Penalty records, identity enforcement port and restriction reads

**Files:**
- Modify: `packages/database/src/schema/trust-enforcement.ts`, `packages/database/src/schema/creator-applications.ts` (capabilities and events), `packages/database/src/schema/identity-core.ts` (handoff purpose)
- Create: migration `0054_increment_8_penalties.sql`, `packages/identity/src/enforcement-port.ts`, `packages/trust/src/penalty-port.ts`
- Modify: `packages/identity/src/security-email.ts` (`SecurityEmailPurpose` gains `enforcement_notice`), `packages/identity/src/creator-standing-port.ts`, `packages/identity/src/index.ts`, `packages/trust/src/index.ts`
- Test: `packages/database/tests/trust-enforcement-schema.integration.test.ts` (extend), `packages/identity/tests/enforcement-port.integration.test.ts`, `packages/trust/tests/penalty-port.integration.test.ts`

**Interfaces:**
- Produces in `identity/src/enforcement-port.ts`: `createIdentityEnforcementPort(input: { clearPublishedHeadForSuspension(tx, input: { creatorUserId; actorUserId: string | null; actorSessionId: string | null; reasonCode; requestId; occurredAt }): Promise<{ pageId: string | null; previousPublishedRevisionId: string | null }>; newId?(): string })` returning:
  - `lockSubject(tx, userId): Promise<{ userId; accessStatus: "active" | "access_suspended" | "closed"; isOwner: boolean; capability: { id: string; state: "active" | "suspended" | "removed"; version: number } | null } | null>`. It takes capability `FOR UPDATE`, then the user row `FOR UPDATE`. The caller already holds `lockCommissionCreator(userId)`.
  - `setCreatorCapability(tx, { userId; state: "active" | "suspended" | "removed"; penaltyId: string; actor: { userId; sessionId; stepUpProofId } | null; requestId; at }): Promise<{ changed: boolean }>`. It writes a capability event (`suspended | reinstated | removed | restored`) with `penalty_id`, clears the published head when leaving `active`, revokes the user's sessions with reason `creator_capability_changed`, and writes outbox `creator.capability_<suspended|reinstated|removed|restored>.v1`.
  - `setAccountAccess(tx, { userId; status: "active" | "access_suspended" | "closed"; penaltyId; actor | null; requestId; at }): Promise<{ changed: boolean }>`. It increments `authorization_version`, revokes every session with reason `account_enforcement` using the same revocation path as the `sessions_revoked` security notice (`git grep -n sessions_revoked packages/identity/src`), and writes outbox `identity.account_access_changed.v1` with `{ userId, status }`.
- Produces in `trust/src/penalty-port.ts`:
  - `createTrustRestrictionPort(input: { mode: TrustEnforcementMode })` returning `assertAllowed(tx, { userId: string; restriction: TrustRestriction; at: Date }): Promise<void>`. It locks `identity_users` `FOR SHARE`, then throws `TrustEnforcementError("restricted")` if an active restriction covers `at`. It is a no-op when the mode is `disabled`.
  - `activePenalties(tx, userId, at)`.
  - `export type TrustRestrictionPort`.
- `readCreatorStanding` returns `"suspended"` when the capability is `removed` or the account is `closed`, so the Stage A buyer cancel option and freeze apply.

**Schema (0054):**
- `trust_penalties`: columns as in spec §15. Column list:
  - `id`, `subject_user_id`, `kind`, `restriction`, `target`, `state` (`active | expired | lifted | reversed | reduced`), `reason_category`
  - `explanation_envelope jsonb not null`, `internal_note_envelope jsonb`
  - `source_case_id` (fk `trust_cases`), `source_public_report_id` (fk `public_content_reports`), `enforcement_policy_revision_id` (fk, nullable), `replaces_penalty_id` (self fk)
  - `starts_at`, `ends_at`, `ended_at`, `end_reason`, `acknowledged_at`
  - `owner_user_id`, `owner_session_id`, `step_up_proof_id uuid`, `request_id`, `version`, `created_at`

  Checks:
  - Shape by kind. A warning has no restriction, no target and no `ends_at`. A restriction needs `restriction` and no target. A suspension needs a target and no restriction. A removal needs a target, no restriction and no `ends_at`.
  - Exactly one source is set.
  - `ends_at > starts_at`.
  - `state = 'active'` ⇔ `ended_at is null`.
  - `acknowledged_at` is only allowed for warnings.

  Unique partial indexes where `state = 'active'`: `(subject_user_id, restriction)`, `(subject_user_id, target)` for suspensions, and `(subject_user_id, target)` for removals.

  A guard trigger makes identity columns immutable and allows only active → ended states, plus setting `acknowledged_at` once on a warning.
- `trust_penalty_events (id, penalty_id, action in ('applied','expired','lifted','reversed','reduced','acknowledged'), actor_user_id null, actor_session_id null, reason_envelope jsonb null, request_id, expected_version, resulting_version, occurred_at)`. Append-only via `commission_reject_history_mutation()`.
- `identity_creator_capabilities.state` adds `removed`, and `removed` requires `suspended_at`.
- `identity_creator_capability_events`:
  - `action` adds `removed` and `restored`, and `state` adds `removed`.
  - `actor_user_id`, `actor_session_id` and `step_up_proof_id` become nullable together. Actorless rows are allowed only for action `reinstated` or `restored` with `reason_code = 'penalty_expired'`.
  - New column `penalty_id uuid` (fk `trust_penalties`, nullable).
- `identity_email_handoffs.purpose` adds `enforcement_notice`.

- [ ] **Step 1: Write the failing tests**
  - Schema: `a second active suspension of the same target is rejected` (23505); `warning cannot carry ends_at`; `ending a penalty twice is rejected`; `penalty events are append-only`; `capability may become removed and back to active`; `actorless capability event only for penalty_expired`.
  - Identity port: `setAccountAccess access_suspended bumps authorization version and revokes all sessions` (old session token then fails `getTipSessionAssurance`); `setCreatorCapability removed clears the published page head`; `lockSubject reports isOwner for an active owner grant`; `readCreatorStanding is suspended for removed capability and closed account`.
  - Restriction port: `assertAllowed throws restricted inside the window and passes after ends_at`; `disabled mode never throws`; `assertAllowed waits for a concurrent writer holding the user row FOR UPDATE` (two connections: the writer inserts a restriction and holds its lock 200 ms, the checker started during the hold throws `restricted`).
- [ ] **Step 2: Run them to verify they fail.** Expected: FAIL.
- [ ] **Step 3: Implement migration 0054, the schema, the identity enforcement port, the restriction port and the standing change**
  Move the capability-event and session-revocation statements of `creator-review-service.ts:setCreatorCapability` into the identity port and make the admin service call it, so both paths share one implementation.
- [ ] **Step 4: Run the tests plus `packages/admin/tests` and `packages/identity/tests`.** Expected: PASS.
- [ ] **Step 5: Commit** — `feat(trust): add penalty records, identity enforcement and restriction checks`

---

### Task 4: Reports on packages, briefs, messages and files

**Files:**
- Modify: `packages/database/src/schema/trust-enforcement.ts`
- Create: migration `0055_increment_8_trust_reports.sql`, `packages/trust/src/report-target-port.ts`, `packages/trust/src/private-report-service.ts`, `packages/catalog/src/package-report-target.ts`, `packages/orders/src/brief-report-target.ts`, `packages/commission-files/src/thread-report-target.ts`, `apps/web/src/platform/trust-enforcement-http.ts`, routes `apps/web/src/app/api/v1/reports/route.ts` and `apps/web/src/app/api/v1/reports/challenge/route.ts`
- Modify: `packages/trust/src/report-service.ts` (export the challenge issue/verify helpers for reuse), `apps/web/src/platform/runtime.ts`, `apps/web/src/platform/oidc-command-registry.ts` (`POST /api/v1/reports` → `trust.report_submit`, not fresh)
- Test: `packages/trust/tests/private-report-service.integration.test.ts`, `packages/catalog/tests/package-report-target.integration.test.ts`, `packages/commission-files/tests/thread-report-target.integration.test.ts`, `apps/web/tests/trust-enforcement-http.test.ts`

**Interfaces:**
- Consumes: `openCase` and `recordCaseEvent` (Task 2), `TrustRestrictionPort.assertAllowed(…"reporting")` (Task 3), `readCurrentIds` (Task 1).
- Produces in `report-target-port.ts`:
  ```ts
  type TrustReportTarget = { kind: "commission_package"; packageId: string; revisionId: string }
    | { kind: "commission_brief"; orderId: string } | { kind: "commission_message"; orderId: string; messageId: string }
    | { kind: "commission_file"; orderId: string; fileId: string };
  type ResolvedReportTarget = { kind; targetId: string; orderId: string | null; contentOwnerUserId: string; packageRevisionId: string | null };
  type TrustReportTargetPort = { resolve(tx, target: TrustReportTarget, reporter: { userId: string } | null): Promise<ResolvedReportTarget | null> };
  ```
  Implementations, each returning null for anything not reportable by that reporter:
  - Catalog: the package's currently published revision, which must equal `revisionId`, is visible publicly, and is not owned by the reporter.
  - Orders: a brief can be reported only by the order's creator.
  - Commission-files: a message or file can be reported only by the other participant. Files must have context `thread` or `submission` and be attached to the order, and the reporter must not be the author or owner.
- Produces in `private-report-service.ts`: `createPrivateReportService(input: { db; mode; keyring; lookupHmacKey; challengeKey; targets: TrustReportTargetPort; restrictions: TrustRestrictionPort; policies: Pick<TrustPolicyService,"readCurrentIds">; now?; idFactory? })` returning
  - `submit(command: { requester: { kind: "authenticated"; actor: { userId; sessionId } } | { kind: "guest"; networkKeyHmac: string; challenge: { token; solution } }; target: TrustReportTarget; reason: PublicReportReason; detail: string | null; idempotencyKey: string; requestId: string }): Promise<{ accepted: true; reportReference: string; caseId: string }>`. Guests may report packages only. It is refused with `enforcement_disabled` when the mode is off.
  - `listFiledBy(userId): Promise<readonly { reportReference; targetKind; state: "received" | "closed"; createdAt }[]>`.

**Schema (0055):** `trust_reports`
- Columns: `id`, `report_reference` (`report:v2:` + 32 base64url), `target_kind`, `target_id uuid`, `order_id` (null for packages), `package_revision_id` (fk `commission_package_revisions`, packages only), `content_owner_user_id`, `reporter_user_id` (null for guests), `reporter_network_hmac` (guests only), `reason` (I3 list), `detail_envelope jsonb null`, `case_id` (fk `trust_cases`, not null), `state` (`open | closed`), `created_at`, `closed_at`.
- Unique `(target_kind, target_id, reporter_user_id)` where the reporter is non-null: one report per item per reporter. Guest duplicates are limited by the rate rule (one per network per target revision per 24 h, as I3).
- Checks: reporter XOR network; package rows have a revision and no order; other rows have an order.
- A guard trigger makes every column immutable except `state` and `closed_at` (open → closed once).

Behaviour:
- In one transaction, `submit` resolves the target, asserts `reporting` is not restricted (authenticated only), finds or opens the `report` case for `(source_type, target_id)` recording current policy IDs, inserts the report, records case event `report_added` (no actor reason), and writes outbox `trust.report_received.v1 { reportId, caseId, targetKind }`.
- Reporting your own content returns `not_available`. A second report of the same item by the same user returns `duplicate`. More than the authenticated or guest limit in 15 minutes returns `rate_limited` (HTTP 429).
- Rejections give the same response body as I3 (`REPORT_NOT_ACCEPTED`) except 429.

- [ ] **Step 1: Write the failing tests**
  - `buyer reports creator message and a report case opens with orderId`.
  - `creator reports brief once; second attempt is duplicate`.
  - `buyer cannot report own message or a brief` (both `not_available`).
  - `unrelated user gets not_available for message and file`.
  - `guest package report needs a valid challenge and binds the published revision`.
  - `two reporters on one message share one open case and add two report_added events`.
  - `reporting restriction refuses authenticated reports with restricted`.
  - `detail is stored encrypted` (raw column has no plaintext).
  - `party projections never contain reporter fields`.
  - `disabled mode refuses with enforcement_disabled`.
  - HTTP: `POST /api/v1/reports maps duplicate and not_available to 400 REPORT_NOT_ACCEPTED and rate_limited to 429`.
- [ ] **Step 2: Run them to verify they fail.** Expected: FAIL.
- [ ] **Step 3: Implement migration 0055, the targets, the service, HTTP and wiring**
  Guests use the existing proof-of-work challenge with its own HMAC context `trust-private-report-challenge`. Wire the routes with the existing `withCommissionRoute` pattern for authenticated requests and the I3 public route pattern for guests.
- [ ] **Step 4: Run the tests.** Expected: PASS.
- [ ] **Step 5: Commit** — `feat(trust): accept reports on commission packages, briefs, messages and files`

---

### Task 5: Content hides, hidden rendering and report-case evidence

**Files:**
- Modify: `packages/database/src/schema/trust-enforcement.ts`
- Create: migration `0056_increment_8_content_hides.sql`, `packages/trust/src/content-hide-port.ts`, `packages/trust/src/content-hide-service.ts`
- Modify:
  - Thread rendering and file grants: `packages/commission-files/src/ports.ts` (declare `CommissionContentHidePort`), `packages/commission-files/src/thread-port.ts` (`describeMessages` adds `hidden: boolean` and sets `text: null` when hidden; `describeAttachedFiles` availability adds `"hidden"`), `packages/commission-files/src/file-service.ts` (`downloadGrant` refuses hidden files with `not_available`; `caseDownloadGrant` still serves them).
  - Catalog packages: `packages/catalog/src/commission-packages.ts` (`listPublic` omits held packages; `getIntakePackage` refuses them with `not_available`; `getWorkspace` marks them `hidden: true`).
  - Orders projections: `packages/orders/src/ports.ts` (`availability` union adds `"hidden"`).
  - Evidence: `apps/web/src/platform/case-evidence.ts` (report evidence sections).
  - Wiring: `apps/web/src/platform/runtime.ts`.
- Test: `packages/trust/tests/content-hide-service.integration.test.ts`, `apps/web/tests/content-hide-read.integration.test.ts`, `packages/catalog/tests/commission-packages.integration.test.ts` (extend)

**Interfaces:**
- Consumes: report cases (Task 4), `effectiveEnforcementDeadline` (Task 1).
- Produces in `content-hide-port.ts`: `createContentHideReadPort()` returning
  - `hiddenIds(tx, kind: "commission_message" | "commission_file" | "commission_package", ids: readonly string[]): Promise<ReadonlySet<string>>`
  - `activeHide(tx, kind, id): Promise<{ hideId: string; hiddenAt: Date } | null>`

  `commission-files` and `catalog` declare structurally identical port types.
- Produces in `content-hide-service.ts`: `createContentHideService(input: { db; mode; keyring; lookupHmacKey; consumeStepUpProof; applicationRevision; fence: { lockCreatorFence(tx, userId): Promise<void> } (wired to `lockCommissionCreator`); now?; idFactory? })` returning
  - `hide(command: OwnerCase & { reason: string }): Promise<{ hideId: string }>`, action class `owner.trust_hide`
  - `restore(command: OwnerCase & { hideId: string; reason: string }): Promise<void>`, action class `owner.trust_restore`
  - `closeReportCase(command: OwnerCase & { resolution: "dismissed" | "actioned"; reason: string }): Promise<void>`, action class `owner.trust_report_close`

  `OwnerCase = { owner; stepUpProofId; idempotencyKey; requestId; caseId; expectedCaseVersion: number }`.

**Schema (0056):** `trust_content_hides`
- Columns: `id`, `case_id` (fk, report cases only), `target_kind` (`commission_message | commission_file | commission_package`; briefs cannot be hidden), `target_id`, `order_id` (null for packages), `content_owner_user_id`, `hidden_at`, `hidden_by_user_id`, `hidden_by_session_id`, `reason_envelope`, `request_id`, `released_at`, `released_by_user_id` (null when released by appeal), `release_kind` (`owner_restore | appeal_reversed`), `release_request_id`.
- Unique active `(target_kind, target_id)` where `released_at is null`.
- A guard trigger allows only the release fields to change, and only once.

Behaviour:
- `hide` takes `fence.lockCreatorFence(content owner)`, so a checkout of a hidden package either commits first or is refused. It records case event `content_hidden` and writes outbox `trust.content_hidden.v1 { hideId, caseId, targetKind }`.
- `restore` records `content_restored`.
- `closeReportCase` resolves the case and closes all its reports. `actioned` requires at least one hide or penalty linked to the case, otherwise `invalid_transition`; `dismissed` requires none.
- A brief-source case accepts only `closeReportCase`, plus penalties from Task 6.
- Evidence sections for report cases:
  - Message: the message plus 20 messages before and after, by thread sequence.
  - File: the file plus the message or submission carrying it.
  - Brief: the brief plus its reference files.
  - Package: the reported revision's public fields.
  - Each read writes the access log, and the owner sees hidden originals marked `hidden: true`.

- [ ] **Step 1: Write the failing tests**
  - `hidden message renders without text for both parties and keeps author and time`.
  - `hidden file is listed as hidden and downloadGrant refuses it while caseDownloadGrant in an open case serves it`.
  - `hidden package disappears from listPublic and getIntakePackage refuses even the old revision`.
  - `creator workspace shows the package as hidden`.
  - `restore makes content visible again`.
  - `brief cannot be hidden` (`invalid_request`).
  - `actioned close without an action is invalid_transition`.
  - `report_context returns at most 20 messages each side and logs access`.
  - `hidden text never appears in outbox payloads`.
  - `hide replay with the same idempotency key does not consume a second proof`.
- [ ] **Step 2: Run them to verify they fail.** Expected: FAIL.
- [ ] **Step 3: Implement migration 0056, the hide port and service, the read-side changes and the evidence sections**
- [ ] **Step 4: Run the tests plus `packages/commission-files/tests`, `packages/catalog/tests` and `apps/web/tests/case-evidence.integration.test.ts`.** Expected: PASS.
- [ ] **Step 5: Commit** — `feat(trust): hide reported content and serve report-case evidence`

---

### Task 6: Penalties: apply, lift, effects and commit-time restrictions

**Files:**
- Create: `packages/trust/src/penalty-service.ts`, `packages/resolutions/src/removal-freeze.ts`
- Modify:
  - Commit-time checks: `packages/orders/src/order-service.ts` (`request`, `accept`, `quote` call restrictions after `participants`), `packages/orders/src/ports.ts` (optional `restrictions` port), `packages/catalog/src/commission-packages.ts` (`getIntakePackage` asserts the creator's `commission_intake`), `packages/resolutions/src/dispute-service.ts` (opening asserts the buyer's `dispute_opening`), `packages/trust/src/report-service.ts` (I3 authenticated reports assert `reporting`).
  - Legacy capability action (P1): `packages/admin/src/creator-review-service.ts`.
  - Wiring: `apps/web/src/platform/runtime.ts`, `apps/web/src/platform/oidc-command-registry.ts` (`/api/v1/admin/cases/{id}/actions` allows `hide`, `restore`, `close_report`, `penalty`; `/api/v1/admin/penalties/{id}/lift` → `owner.trust_penalty_lift`).
- Test: `packages/trust/tests/penalty-service.integration.test.ts`, `packages/trust/tests/penalty-effects.integration.test.ts`, `apps/web/tests/restriction-commit-race.integration.test.ts`, `packages/admin/tests/creator-review-service.integration.test.ts` (extend)

**Interfaces:**
- Consumes: the identity enforcement port and restriction port (Task 3), cases (Task 2), hides (Task 5).
- Produces in `resolutions/src/removal-freeze.ts`: `createRemovalFreezePort(input: ExitPorts & { mode: "disabled" | "enabled" })` returning `freezeForRemoval(tx, { creatorUserId; actor: { userId; sessionId }; requestId; at }): Promise<{ closedOrders: number }>`. The caller holds the creator fence. It reuses `closeSuspendedPaidOrder` for every live order, and throws `resolution_disabled` when live orders exist and the mode is disabled.
- Produces in `penalty-service.ts`: `createPenaltyService(input: { db; mode; keyring; lookupHmacKey; consumeStepUpProof; applicationRevision; fence; identity: IdentityEnforcementPort-shaped; freeze: RemovalFreezePort-shaped; policies; notices?: EnforcementNoticePort (Task 7); now?; idFactory? })` returning
  - `apply(command: { owner; stepUpProofId; idempotencyKey; requestId; subjectUserId: string; source: { caseId: string } | { publicReportId: string }; kind: TrustPenaltyKind; restriction?: TrustRestriction; target?: TrustPenaltyTarget; endsAt?: string | null; reasonCategory: TrustPenaltyReason; explanation: string; internalNote?: string; freezeFulfilment?: boolean }): Promise<{ penaltyId: string }>`, action class `owner.trust_penalty_apply`
  - `lift(command: { owner; stepUpProofId; idempotencyKey; requestId; penaltyId: string; reason: string }): Promise<void>`, action class `owner.trust_penalty_lift`
  - `end(tx, { penaltyId; state: "expired" | "lifted" | "reversed" | "reduced"; actor | null; requestId; at; reason: string | null }): Promise<void>`, an internal export used by Tasks 8 and 9
  - `recomputeStanding(tx, subjectUserId, { actor; requestId; at; penaltyId }): Promise<void>`
  - `acknowledgeWarning(command: { actor; penaltyId; idempotencyKey; requestId }): Promise<void>`
  - `listForSubject(userId)`
  - `listActive(filter)` for the owner.

Rules:
- `apply` validation:
  - Takes `fence.lockCreatorFence(subject)`, then `identity.lockSubject` (row locks).
  - Refuses an owner subject (`not_authorized`).
  - Refuses a subject who is not a party to the source (P2), with `not_available`.
  - Validates the shape by kind (Task 3 checks), and requires `endsAt` to be in the future and at most 3,650 days ahead.
- `apply` effects in the same transaction:
  - Restriction: none beyond the row.
  - Creator suspension: capability `suspended`. If the command sets the optional `freezeFulfilment: true` (spec §15 "optional freeze"), it also calls `freezeForRemoval` in the same transaction.
  - Account suspension: access `access_suspended`.
  - Creator removal: capability `removed` plus `freezeForRemoval`.
  - Account removal: access `closed`; if a capability exists, also capability `removed` plus `freezeForRemoval`.
- `apply` also records case event `penalty_applied` when the source case is open, writes an admin audit row (`afterState` holds IDs, kind and dates; never the explanation), and writes outbox `trust.penalty_applied.v1 { penaltyId, subjectUserId, kind }`.
- A second active suspension or removal of the same target returns `duplicate`.
- `recomputeStanding` derives the required capability and access state from all active penalties (removal > suspension > active) and calls `setCreatorCapability`/`setAccountAccess` only on change. It runs after every `end`, so overlapping penalties never reinstate early.
- Restrictions are enforced at:
  - `commission_intake`: the creator, in `getIntakePackage`, which covers request, quote, fixed acceptance and quote acceptance.
  - `commission_buying`: the buyer, in `request` and buyer `accept`.
  - `dispute_opening`: the buyer, in dispute opening; responding and statements stay allowed.
  - `reporting`: both report services.

  Refusal codes: `restricted` maps to `commissionFail("not_available")` on buyer-facing order commands. Buyer-facing messages do not reveal the creator's restriction (public pages already show only "tạm ngưng nhận đơn").
- Legacy capability action (P1): when the mode is `enabled`, `setCreatorCapability` with `suspend` throws `use_penalty`, and `reinstate` is refused if the current suspension came from a penalty (the latest capability event has a non-null `penalty_id`).

- [ ] **Step 1: Write the failing tests**
  - `restriction blocks only its capability` (`commission_buying` blocks `request` but not messages).
  - `creator suspension hides page and revokes sessions`.
  - `account suspension closes all sessions and readCreatorStanding becomes suspended`.
  - `removal of a creator with two live paid orders closes both with full refund obligations`.
  - `removal is refused with resolution_disabled when live orders exist and resolution is disabled`.
  - `ending one of two suspensions keeps the subject suspended`.
  - `lift restores access and the creator must republish` (published head stays null).
  - `owner subject is refused`.
  - `subject must be party to the source case`.
  - `explanation and internal note are encrypted and absent from audit and outbox`.
  - `replay returns the penalty without a second proof`.
  - `legacy suspend is refused with use_penalty when enforcement is enabled`.
  - Race (`restriction-commit-race`): `checkout racing a commission_buying restriction either commits first or is refused` (two connections, 20 iterations, never a committed order created after the restriction's commit timestamp); `dispute opening racing dispute_opening restriction` (same property).
- [ ] **Step 2: Run them to verify they fail.** Expected: FAIL.
- [ ] **Step 3: Implement the penalty service, removal freeze port, commit-time checks, legacy guard and owner HTTP actions**
- [ ] **Step 4: Run the tests plus `packages/orders/tests`, `packages/resolutions/tests`, `packages/catalog/tests` and `packages/admin/tests`.** Expected: PASS.
- [ ] **Step 5: Commit** — `feat(trust): apply, lift and enforce penalties at command commit`

---

### Task 7: Signed help links and the enforcement notice email

**Files:**
- Modify: `packages/database/src/schema/trust-enforcement.ts`
- Create: migration `0057_increment_8_help_links.sql`, `packages/trust/src/help-link-service.ts`, `packages/identity/src/enforcement-notice-port.ts`, `apps/web/src/platform/help-link-http.ts`, route handlers `apps/web/src/app/help/locked/session/route.ts`, `apps/web/src/app/help/locked/link-request/route.ts`
- Modify: `packages/trust/src/penalty-service.ts` (issue a link and queue the notice for account-level suspension and removal), `apps/worker/src/security-email.ts` (subject and content for `enforcement_notice`; `safePawketLink` accepts a fragment), `packages/observability/src/metrics.ts` (purpose label)
- Test: `packages/trust/tests/help-link-service.integration.test.ts`, `apps/worker/tests/security-email.test.ts` (extend), `apps/web/tests/help-link-http.test.ts`

**Interfaces:**
- Produces in `enforcement-notice-port.ts`: `createEnforcementNoticePort(input: { keyring })` returning `queue(tx, { userId; penaltyId; token: string; kind: "suspension" | "removal"; endsAt: Date | null; at: Date }): Promise<void>`. It reads the primary verified address and calls `queueSecurityEmailHandoff` with purpose `enforcement_notice`, `secret: token` and `templateData { kind, endsAt }`. With no verified address it records `recordSecurityEmailAttentionRequired`.
- Produces in `help-link-service.ts`: `createHelpLinkService(input: { db; mode; lookupHmacKey; notices; now?; idFactory?; randomBytes? })` returning
  - `issue(tx, { userId; penaltyId; at }): Promise<{ token: string }>`, internal: a 32-byte random token (base64url), stored as `sha256:v1:` hash, revoking earlier links for that penalty.
  - `openSession(command: { token: string; networkKeyHmac: string }): Promise<{ sessionToken: string; penaltyId: string; expiresAt: Date }>`
  - `readSession(sessionToken): Promise<{ userId; penaltyId; canAppeal: boolean; readOnlyUntil: Date } | null>`
  - `requestLink(command: { email: string; networkKeyHmac: string }): Promise<void>`, which always resolves the same way.

**Schema (0057):**
- `trust_help_links (id, token_hash unique, user_id, penalty_id fk, issued_at, appeal_until, read_until, revoked_at)`. `read_until` = penalty `created_at` + 90 days. `appeal_until` is informative only; the check at use time calls `effectiveEnforcementDeadline(created_at + 14 d)`.
- `trust_help_sessions (id, session_hash unique, link_id fk, user_id, penalty_id, created_at, expires_at = created_at + 30 min check, revoked_at)`.
- `trust_help_link_requests (id, network_key_hmac, address_hmac, outcome in ('issued','ignored','rate_limited'), created_at, expires_at <= created_at + 24 h)`.

Behaviour:
- `openSession` refuses revoked, unknown or past-`read_until` tokens, and links whose penalty is no longer active and was not reversed or reduced within the read window, all with `not_available`. The response body is the same in every case.
- The cookie is set by the route: `pawket_help=<sessionToken>; Path=/help/locked; HttpOnly; Secure; SameSite=Strict; Max-Age=1800`.
- `requestLink` canonicalises the email. It issues a fresh link and email only when the canonical primary verified address belongs to a user with an active account-level suspension or removal, and only within that penalty's read window. It applies the P5 limits and always returns `204`.
- Email content (Vietnamese), subject "Thông báo về tài khoản Pawket":
  - The penalty kind and end date, if any.
  - The sentence "Bạn có thể xem chi tiết và gửi kháng nghị một lần trong 14 ngày."
  - A button "Xem thông báo và kháng nghị" pointing to `${APP_BASE_URL}/help/locked#t=<token>`.
  - No explanation text in the email, because the email path carries no encrypted free text.

- [ ] **Step 1: Write the failing tests**
  - `account suspension queues one enforcement_notice handoff with the token only in the secret envelope`.
  - `creator-capability suspension sends no email`.
  - `openSession returns a 30-minute session for a fresh token`.
  - `revoked, expired and foreign tokens are refused without revealing the case`.
  - `resend revokes earlier links for the penalty`.
  - `requestLink answers identically for unknown, active-account and locked emails` (same resolved value, handoff only for locked).
  - `requestLink limits to 3 per address per day and 10 per network per hour`.
  - `session cannot be used after expires_at`.
  - Worker: `renders enforcement_notice with a fragment link and no explanation text`.
  - HTTP: `session route sets the cookie with Path=/help/locked, HttpOnly, Secure, SameSite=Strict` and `link-request always returns 204`.
- [ ] **Step 2: Run them to verify they fail.** Expected: FAIL.
- [ ] **Step 3: Implement migration 0057, the services, the email template and the route handlers**
- [ ] **Step 4: Run the tests plus `apps/worker/tests`.** Expected: PASS.
- [ ] **Step 5: Commit** — `feat(trust): send enforcement notices with signed help-center links`

---

### Task 8: Appeals and appeal review

**Files:**
- Modify: `packages/database/src/schema/trust-enforcement.ts`
- Create: migration `0058_increment_8_appeals.sql`, `packages/trust/src/appeal-service.ts`, routes `apps/web/src/app/api/v1/help/appeals/route.ts`, `apps/web/src/app/help/locked/appeal/route.ts`
- Modify: `packages/trust/src/case-service.ts` (`appeal_source` section), `apps/web/src/platform/case-evidence.ts`, `apps/web/src/platform/oidc-command-registry.ts` (`/api/v1/help/appeals` → `trust.appeal_submit`; case action `decide_appeal` → `owner.trust_appeal_decide`), `apps/web/src/platform/runtime.ts`
- Test: `packages/trust/tests/appeal-service.integration.test.ts`, `apps/web/tests/trust-enforcement-http.test.ts` (extend)

**Interfaces:**
- Consumes: the penalty service `end`, `recomputeStanding` and `apply` internals (Task 6); hide release (Task 5); the help session (Task 7); `effectiveEnforcementDeadline` (Task 1).
- Produces: `createAppealService(input: { db; mode; keyring; lookupHmacKey; consumeStepUpProof; applicationRevision; penalties; hides; helpLinks; fence; identity; now?; idFactory? })` returning
  - `submit(command: { appellant: { kind: "session"; actor } | { kind: "help_session"; sessionToken: string }; target: { penaltyId: string } | { hideId: string }; statement: string; idempotencyKey; requestId }): Promise<{ appealId: string; caseId: string }>`
  - `decide(command: { owner; stepUpProofId; idempotencyKey; requestId; caseId; expectedCaseVersion; decision: "upheld" | "reduced" | "reversed"; reasoning: string; replacement?: { kind: "restriction" | "suspension"; restriction?; target?; endsAt: string | null } }): Promise<void>`, action class `owner.trust_appeal_decide`
  - `listForUser(userId)`

**Schema (0058):** `trust_appeals`
- Columns: `id`, `appellant_user_id`, `penalty_id` (fk, nullable), `hide_id` (fk, nullable; exactly one of the two), `statement_envelope`, `submitted_via` (`session | help_link`), `case_id` (fk), `state` (`open | upheld | reduced | reversed`), `reasoning_envelope`, `decided_at`, `decided_by_user_id`, `version`, `created_at`.
- Unique `(penalty_id)` and unique `(hide_id)`: one appeal per action, ever.
- A guard trigger allows only open → a terminal state, setting reasoning, decider and time together.

Rules:
- Who may appeal:
  - Penalties of kind restriction, suspension or removal, by their subject.
  - Hides, by the content owner.
  - Warnings are refused with `invalid_request`.
- The deadline is `effectiveEnforcementDeadline(action_at + 14 d)`. After it, `window_closed`.
- A help-session appellant may appeal only the session's penalty.
- `submit` opens an `appeal` case:
  - Its `order_id` is the original case's order, or null.
  - It records both current policy IDs.
  - The action stays in force.
  - Outbox `trust.appeal_submitted.v1 { appealId, caseId }`. The original reporter is never notified.
- `decide` requires `reasoning`. Effects in one transaction:
  - `reversed` ends a penalty as `reversed` and runs `recomputeStanding`, or releases a hide with `release_kind 'appeal_reversed'`.
  - `reduced` (penalties only) ends the original as `reduced` and applies the replacement. The replacement has `replaces_penalty_id`, the same source, and an explanation copied from the reasoning. It must be strictly milder: a lower kind, or the same kind with an earlier `endsAt`.
  - `upheld` changes nothing.
  - The case resolves with the decision.
  - Owner audit row.
- Freeze closures from a reversed removal are not undone (spec §12).

- [ ] **Step 1: Write the failing tests**
  - `subject appeals a suspension once; a second appeal is duplicate`.
  - `warning appeal is invalid_request`.
  - `appeal after 14 days is window_closed and an enforcement pause extends the window by resume plus 48 hours`.
  - `help-session appellant can appeal only the linked penalty`.
  - `reversed suspension reinstates capability but the page stays unpublished`.
  - `reduced suspension to restriction keeps the subject restricted and unsuspended`.
  - `reduced replacement must be milder` (same kind with a later end is `invalid_request`).
  - `reversed hide shows the message again`.
  - `appeal_source evidence shows the original case evidence and logs access`.
  - `statement and reasoning are encrypted`.
  - `reversing a removal does not reopen frozen orders`.
- [ ] **Step 2: Run them to verify they fail.** Expected: FAIL.
- [ ] **Step 3: Implement migration 0058, the appeal service, the HTTP routes and the evidence section**
- [ ] **Step 4: Run the tests.** Expected: PASS.
- [ ] **Step 5: Commit** — `feat(trust): accept appeals and record appeal decisions`

---

### Task 9: Worker enforcement scan, readiness, alert and runbook

**Files:**
- Create: `packages/trust/src/enforcement-maintenance.ts`, `apps/worker/src/trust-enforcement-config.ts`, `ops/runbooks/trust-enforcement.md`
- Modify: `apps/worker/src/worker-runtime.ts`, `apps/worker/src/worker-health.ts` (`trustEnforcementScan: "up" | "down" | "not_configured"`), `apps/worker/src/index.ts`, `ops/alerts/<the file holding PawketCommissionResolutionScanStale>` (add `PawketTrustEnforcementScanStale` with a `runbook` annotation), `apps/web/tests/increment-three-acceptance.playwright.ts` (readiness expectation gains `trustEnforcementScan: "up"`), the worker health tests
- Test: `packages/trust/tests/enforcement-maintenance.integration.test.ts`, `apps/worker/tests/worker-health.test.ts` (extend)

**Interfaces:**
- Consumes: penalty `end` and `recomputeStanding` (Task 6), help tables (Task 7), `recordEnforcementModeTransition` (Task 1).
- Produces: `createEnforcementMaintenance(input: { db; penalties; now?; batch?: number })` returning `runOnce(): Promise<{ expired: number; purgedSessions: number; purgedRequests: number }>`.

Behaviour:
- Each run, every 60 seconds like the resolution scan:
  - Records the mode transition.
  - Expires active penalties with `ends_at <= now` (`FOR UPDATE SKIP LOCKED`, one transaction per penalty, actorless event, `recomputeStanding` with reason `penalty_expired`).
  - Deletes help sessions past `expires_at`.
  - Deletes help-link request rows past `expires_at`.
  - Revokes help links past `read_until`.
- One failing penalty does not abort the batch; it is counted and logged by ID. This fixes the Stage A deferred minor for this scan only.
- Expiry runs even when the mode is `disabled` (P6).
- Readiness: `not_configured` only when no database is configured. The maximum age is 180 seconds, as for the resolution scan.

- [ ] **Step 1: Write the failing tests**
  - `expired restriction ends and the actorless event is recorded`.
  - `expiring a creator suspension restores active capability unless another suspension is active`.
  - `a failing penalty does not stop the others` (inject a failure on one ID).
  - `scan is idempotent across two runs`.
  - `sessions and request rows past expiry are deleted`.
  - `disabled mode still expires penalties and records a pause`.
  - Worker health: `trustEnforcementScan becomes down after 180 seconds without success`.
- [ ] **Step 2: Run them to verify they fail.** Expected: FAIL.
- [ ] **Step 3: Implement the maintenance, worker wiring, readiness key, alert and runbook**
  The runbook covers: what the switch gates, how to read the queue, expiry behaviour, help-link support (resend only through the form; the owner never sends tokens by hand), and rollback (forward-only once a penalty exists).
- [ ] **Step 4: Run the tests and `corepack pnpm alerts:validate`.** Expected: PASS; alert count one higher than before (38 → 39).
- [ ] **Step 5: Commit** — `feat(worker): expire penalties and clean up help-center sessions`

---

### Task 10: Party screens: report dialogs, hidden content, my cases and warning banner

**Files:**
- Create: `apps/web/src/ui/trust/{trust-client.ts,report-dialog.tsx,hidden-content.tsx,enforcement-banner.tsx,penalty-card.tsx,appeal-form.tsx}`, routes `apps/web/src/app/api/v1/help/warnings/[penaltyId]/acknowledge/route.ts`
- Modify: `apps/web/src/ui/commissions/commission-thread.tsx`, `submission-card.tsx`, `commission-detail.tsx` (brief report action for the creator), `commission-pages.tsx` (package report for public packages, reusing `app/creators/[handle]/report-proof.ts` for guests), `apps/web/src/ui/help/my-cases.tsx`, `apps/web/src/app/help/cases/page.tsx`, `apps/web/src/platform/resolution-http.ts` (`myCases` adds `reportsFiled`, `penalties`, `hides`, `appeals`), and the pages that show the banner: `/help/cases`, `/commissions`, `/creator/commissions`, `/creator`
- Test: `apps/web/tests/trust-ui.test.tsx`, `apps/web/tests/my-cases-anonymity.test.tsx`, `apps/web/tests/trust-client.test.ts`

**Interfaces:**
- Consumes: HTTP from Tasks 4, 6, 7 and 8.
- Produces: `trustClient` zod schemas `reportResultSchema`, `myTrustCasesSchema`, plus label maps `penaltyKindLabels`, `restrictionLabels`, `appealStateLabels`, `reportStateLabels`.

Copy (final wording settled in the Task 13 copy audit):

| Key | Vietnamese |
| --- | --- |
| Report action | "Báo cáo" |
| Report dialog title | "Báo cáo nội dung" |
| Report reasons | Reuse the I3 labels |
| Report success | "Đã gửi báo cáo. Pawket sẽ xem xét; người bị báo cáo không biết bạn là ai." |
| Hidden message | "Tin nhắn này đã bị Pawket ẩn vì vi phạm quy định cộng đồng." |
| Hidden file | "Tệp này đã bị Pawket ẩn vì vi phạm quy định cộng đồng." |
| Penalty kinds | "Cảnh cáo", "Hạn chế", "Tạm khóa", "Gỡ bỏ" |
| Restriction labels | "Nhận đơn commission", "Đặt commission", "Mở khiếu nại", "Gửi báo cáo" |
| Appeal button | "Kháng nghị" |
| Appeal form note | "Bạn chỉ được kháng nghị một lần, trong 14 ngày. Biện pháp vẫn có hiệu lực trong lúc Pawket xem xét." |
| Warning banner | "Tài khoản của bạn đã nhận một cảnh cáo." with button "Tôi đã hiểu" |
| Reports filed states | "Đã nhận", "Đã xử lý" |

Rules:
- "My cases" shows the user's own reports with status only, never the outcome against the other person.
- Penalties and hides on the user's own content are shown with their explanation and an appeal button until the effective deadline.
- Appeals are shown with their status and reasoning once decided.
- The reported party never sees reports or reporter data (Review Focus 5).
- The report action never appears on the actor's own content, or on briefs for the buyer.
- While `TRUST_ENFORCEMENT_MODE=disabled`, report actions, warning banners and the trust sections of "my cases" are not rendered, and the routes refuse with `enforcement_disabled` (spec §21). Hidden-content notices still render, because hides made while enabled stay in force.

- [ ] **Step 1: Write the failing tests**
  - `report action shows on the other participant's message only`.
  - `hidden message renders the notice and no text`.
  - `hidden file has no download or preview link`.
  - `my cases lists penalty with explanation and appeal until the deadline`.
  - `appeal form enforces 4,000 code points`.
  - `warning banner disappears after acknowledge`.
  - `my-cases-anonymity: reported user's projection and rendered HTML contain no reporter id, role or report reference`.
  - `client schemas reject unknown penalty kinds`.
- [ ] **Step 2: Run them to verify they fail.** Expected: FAIL.
- [ ] **Step 3: Implement the components, routes and page changes** following the existing `ui/resolutions` patterns (Card, StatusBanner, Field, async-state).
- [ ] **Step 4: Run the tests.** Expected: PASS.
- [ ] **Step 5: Commit** — `feat(web): let parties report, see hidden content and appeal`

---

### Task 11: Help center: policies and locked-account pages

**Files:**
- Create: `apps/web/src/app/help/locked/page.tsx` (fragment exchange), `apps/web/src/app/help/locked/case/page.tsx`, `apps/web/src/app/help/locked/resend/page.tsx`, `apps/web/src/ui/trust/locked-case.tsx`
- Modify: `apps/web/src/app/help/page.tsx`, `apps/web/src/ui/help/help-policy.tsx` (three policies: commission and refund, community rules, enforcement and appeals; each shows "Chưa được công bố" when unpublished; a link "Tài khoản bị khóa?" to `/help/locked/resend`)
- Test: `apps/web/tests/help-locked.test.tsx`, `apps/web/tests/help-policy.test.tsx` (extend)

Behaviour:
- `/help/locked` is a client page. It reads `location.hash`, removes the fragment with `history.replaceState`, POSTs `{ token }` to `/help/locked/session`, then navigates to `/help/locked/case`. On failure it shows "Liên kết không còn hiệu lực." with a link to the resend page.
- `/help/locked/case` reads the `pawket_help` cookie server-side through `readSession`. It shows the penalty notice (kind, explanation, start and end, policy version link), the appeal form while `canAppeal`, otherwise the appeal status, and a sign-out-style "Kết thúc phiên" that clears the cookie. It never renders the app navigation for signed-in users.
- `/help/locked/resend` has one email field. On submit it always shows "Nếu email này thuộc một tài khoản đang bị khóa, Pawket đã gửi liên kết mới."
- `/help` policy pages stay readable regardless of switches. Locked pages return the expired-link state while the mode is `disabled`.

- [ ] **Step 1: Write the failing tests**
  - `landing removes the fragment before posting`.
  - `case page without a cookie shows the expired-link state`.
  - `case page shows appeal form only while canAppeal`.
  - `resend shows the same confirmation for every email`.
  - `help lists three policies and marks unpublished ones`.
- [ ] **Step 2: Run them to verify they fail.** Expected: FAIL.
- [ ] **Step 3: Implement the pages and components**
- [ ] **Step 4: Run the tests.** Expected: PASS.
- [ ] **Step 5: Commit** — `feat(web): add community policies and locked-account help pages`

---

### Task 12: Owner screens: report and appeal cases, penalties and policies

**Files:**
- Create: `apps/web/src/ui/trust/{penalty-form.tsx,report-case-panel.tsx,appeal-case-panel.tsx,penalties-tab.tsx,policy-publisher.tsx}`, `apps/web/src/app/admin/policies/page.tsx`, routes `apps/web/src/app/api/v1/admin/penalties/route.ts`, `apps/web/src/app/api/v1/admin/penalties/[penaltyId]/lift/route.ts`, `apps/web/src/app/api/v1/admin/policies/route.ts`
- Modify: `apps/web/src/ui/cases/{case-queue,case-detail,evidence-tabs,case-client}.tsx/.ts`, `apps/web/src/app/admin/cases/page.tsx` (tab "Biện pháp"), `apps/web/src/app/admin/content-reports/content-report-workbench.tsx` ("Áp dụng biện pháp" for the creator, source `publicReportId`), `apps/web/src/platform/case-http.ts`, `apps/web/src/platform/oidc-command-registry.ts` (`/api/v1/admin/policies` → `owner.trust_policy_publish`)
- Test: `apps/web/tests/trust-owner-ui.test.tsx`, `apps/web/tests/case-http.test.ts` (extend), `apps/web/tests/case-client.test.ts` (extend)

Behaviour:
- Queue filters add "Báo cáo" and "Kháng nghị".
- The report case panel shows the reported item summary, the reports (reason, time, reporter identity visible to the owner only), evidence tabs (`report_context`, `package_revision` or `brief`), Hide/Restore, "Áp dụng biện pháp", and Close with dismissed/actioned.
- The appeal case panel shows the original action, the appellant's statement, `appeal_source` evidence, and the decision form (upheld/reduced/reversed, reasoning, replacement for reduced).
- The penalty form picks the subject from the source's parties, then kind, restriction or target, optional end date, reason category, explanation and internal note. It shows the effects in plain Vietnamese before submitting (for example "Tạm khóa tài khoản sẽ đăng xuất người dùng khỏi mọi phiên").
- The penalties tab lists active penalties with "Gỡ biện pháp".
- `/admin/policies` shows the current revision per kind, a textarea (≤ 16,000) and Publish with step-up.
- Owner timestamps use `formatTipTime`, which also fixes the Stage A raw-ISO minor on the new screens.
- While `TRUST_ENFORCEMENT_MODE=disabled`, the new queue kinds, panels, penalties tab and `/admin/policies` publish button are hidden and their routes refuse. Existing I3 content-report triage and Stage A case screens are unchanged.

- [ ] **Step 1: Write the failing tests**
  - `queue shows report and appeal kinds`.
  - `report panel hides Hide for brief cases`.
  - `penalty form offers only parties of the source`.
  - `reduced decision requires a milder replacement`.
  - `policy publisher sends expectedRevisionNumber`.
  - `content report workbench offers a penalty for the creator`.
  - `case-http maps use_penalty, duplicate and resolution_disabled to readable errors`.
- [ ] **Step 2: Run them to verify they fail.** Expected: FAIL.
- [ ] **Step 3: Implement the components, routes and registry entries**
- [ ] **Step 4: Run the tests.** Expected: PASS.
- [ ] **Step 5: Commit** — `feat(web): add owner screens for reports, penalties, appeals and policies`

---

### Task 13: End-to-end journeys, regression baselines, copy audit and docs

**Files:**
- Create: `apps/web/tests/trust-enforcement.playwright.ts`
- Modify: `apps/web/playwright.increment-six.config.ts` (include it), `apps/web/playwright.config.ts` (`testIgnore` adds `"trust-enforcement.playwright.ts"`), `apps/web/tests/increment-six-global-setup.ts` (set `TRUST_ENFORCEMENT_MODE=enabled` for that project and seed one synthetic `trust_policy_revisions` row per kind with `approval_kind = 'synthetic'`), the UI-regression baselines (win32) for the changed `/help` footer and owner navigation, `ops/runbooks/commission-resolution.md` (cross-link), `README.md` only if it lists switches
- Local docs (never committed): `docs/plans/2026-10-10-increment-8-community-rules-draft.md` (Vietnamese community rules and enforcement and appeals drafts for the owner), and updates to `docs/progress/current-status.md`, `docs/audits/open-findings.md` (copy audit results) and `docs/decisions/active-decisions.md` (P1–P9 as confirmed)

Journeys, each a test:
- `buyer reports a creator message, owner hides it, creator appeals, owner reverses, message visible again`.
- `guest reports a public package, owner hides it, package disappears from the creator page and checkout refuses`.
- `owner suspends a buyer account from a dispute case; the notice email link opens the locked case page; the buyer appeals; owner upholds; old link after resend shows the expired state`.
- `commission_buying restriction blocks a new request with the generic message and lifts after the owner lifts it`.

- [ ] **Step 1: Write the journeys and make them fail first** (run before enabling the switch in global setup, expecting `enforcement_disabled`).
- [ ] **Step 2: Enable the switch in setup and run** `corepack pnpm test:browser:increment-six` with the CI environment from `.github/workflows/verify.yml`. Expected: all increment-six tests pass, including the 4 new ones.
- [ ] **Step 3: Run `corepack pnpm test:ui-regression`**; refresh only the baselines whose diff was viewed and explained.
- [ ] **Step 4: Copy audit.** Every new Vietnamese string is checked for tone, consistency with Stage A labels, and no blame wording in hidden-content notices. Results and open copy decisions go to `docs/audits/open-findings.md`.
- [ ] **Step 5: Full local verification:** `corepack pnpm lint`, `corepack pnpm -r --if-present typecheck`, `corepack pnpm test`, integration suite, `corepack pnpm build`, `corepack pnpm alerts:validate`, `corepack pnpm compose:validate`, `corepack pnpm docker:context:validate`, `corepack pnpm exec playwright test --config apps/web/playwright.increment-three.config.ts` (readiness expectation). Expected: all green.
- [ ] **Step 6: Commit** — `test(web): cover trust and safety journeys end to end`

---

## Execution notes

- Recommended execution is the same as Stage A: subagent-driven, Codex implements each task with no git writes, Claude reviews each task against this plan and the spec, runs the named suites, and commits. A whole-branch review follows Task 13, then a PR to `main`. Merging, enabling `TRUST_ENFORCEMENT_MODE` and publishing policy texts each need separate owner approval.
- Rulings made during execution go into `docs/decisions/active-decisions.md` (only the ones that bind later work) and the status file. No separate ledger file (docs rule of 2026-10-09).
- Release: expand-only migrations 0052–0058; worker before web; the switch ships disabled. Once any penalty exists, rollback is forward-only (stated in the runbook and PR body).

## 16. Gaps found while planning (not in this plan)

- No publishing path exists for the commission and refund policy (`commission_policy_revisions` rows come only from migrations and tests). Publishing it as `owner_reviewed` needs a small separate plan, because a new revision affects package `policyRevisionId` binding (I6).
- R31 (`COMMISSION_FULFILLMENT_MODE=enabled` must not run with `COMMISSION_RESOLUTION_MODE=disabled` once paid orders exist) is not enforced at start-up. `resolveIncrementEightEnv` already refuses payments without both.
