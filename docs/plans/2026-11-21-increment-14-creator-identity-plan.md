# Increment 14 — Creator Identity Verification Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Creators are verified electronically (Vietnamese individual, household business or foreign individual) before
submission, approval and listing, behind a provider-neutral port, with the bank account name checked against the verified
name at deposit reconciliation.

**Architecture:** A new `creator_identity_verifications` aggregate in the identity module, fed by a provider port (fake
provider for local and test; the real adapter follows owner step OS-ID-1). A new switch `CREATOR_IDENTITY_MODE`: `disabled`
keeps today's behaviour exactly; `enabled` makes verification a precondition for submission, approval, the deposit name
check and the creator ports that gate publishing, tips and commission intake. Config refuses publishing, tips or intake in
deployed environments unless identity is enabled.

**Tech Stack:** TypeScript, Next.js 16 App Router, PostgreSQL 18 with Drizzle (hand-checked migrations), Zod config,
Vitest (unit and PostgreSQL integration), Playwright.

**Spec:** `docs/plans/2026-11-21-pawket-merchant-model-design.md` §6 (approved by the owner 2026-11-21), decisions M3 and M7
in `docs/decisions/active-decisions.md`.

## 0. Plan calls for the owner to confirm

These are choices the spec left open or that this plan makes differently from the spec's wording. Each needs the owner's
"OK" with the plan approval.

- **P1 Switch semantics.** `CREATOR_IDENTITY_MODE=disabled` keeps today's behaviour (no verification step, no gates), so
  the existing suites stay valid. The legal gate moves to config: in `staging` and `production`, `CREATOR_PUBLISHING_MODE`,
  `TIP_PAYMENTS_MODE` or `COMMISSION_INTAKE_MODE` other than `disabled` is refused unless `CREATOR_IDENTITY_MODE=enabled`.
  (Spec §6.3 said applications cannot be submitted with the switch off; with P1 an application can be submitted and
  approved while the switch is off, but nothing can be displayed or sold, and once the switch is on every creator must
  have a passed verification before any public or paid action.)
  **Config gate lifted by the owner on 2026-11-24:** production goes live with identity disabled until the legal review and
  provider contract are done (Jira PAW-150). Staging and production no longer refuse publishing, tips or intake while
  identity is disabled. See `../decisions/active-decisions.md`, "Go live without creator identity verification".
- **P2 Fake provider only.** This increment ships the port and a fake provider. Config refuses `CREATOR_IDENTITY_PROVIDER=fake`
  in `staging` and `production`, so the switch cannot be enabled in production until the real adapter exists. The real
  adapter is a follow-up task written after OS-ID-1 (provider chosen and contracted); it adds one enum value and one file.
  Note from the Task 4 review: the adapter must pass only the fields Pawket needs as the stored raw result, because the
  encrypted envelope check allows about 17 KB of plaintext; eKYC payloads that embed images would fail the write and turn
  every provider retry into an error.
- **P3 Owner reveal through the existing application detail.** `GET .../detail` already needs a fresh owner step-up and
  writes an admin audit row; it now also returns the decrypted identity. No separate reveal endpoint.
- **P4 Limits.** At most 3 verification sessions per user per rolling 24 hours (provider checks are paid); a pending
  session expires after 30 minutes; starting a new session expires any pending one.
- **P5 Name mismatch.** When the owner's sender name does not match, the deposit is recorded as unmatched with reason
  `sender_name_mismatch` (refund owed, challenge stays unverified), using the existing unmatched-deposit refund path.
- **P6 Duplicate identity.** A passed result whose identity already belongs to another user's passed verification is stored
  as `failed` / `identity_in_use` and listed for the owner in the workbench ("Danh tính trùng", last 30 days).
- **P7 Minimization.** Failed, expired and superseded verifications lose their encrypted envelopes 30 days after completion,
  through the worker's existing retention scan and `RETENTION_MODE` (`report_only` only counts). Passed verifications are
  kept; their statutory period is set later with the lawyer and accountant.
- **P8 One encrypted envelope** holds the whole verified identity as JSON (one binding per verification), instead of one
  envelope per field.
- **P9 Creators approved before the switch is on** see a dashboard banner and verify through the same start flow; their
  page, packages, tips and intake stay blocked by the ports until they pass.

## Global Constraints

- Creator types, exactly: `vn_individual`, `household_business`, `foreign_individual`.
- Verified fields per type (spec §6.1): Vietnamese individual: full legal name, date of birth, personal identification
  number, residential address. Household business: business name, business registration or tax number, business address,
  plus the representative's full name, date of birth and personal identification number (and residential address).
  Foreign individual: full legal name, date of birth, nationality, passport or other official document number,
  residential address.
- Name normalization for every name comparison: NFD, strip combining marks, `đ`/`Đ` and the look-alikes `ð`/`Ð` (U+00F0/U+00D0) to `D`, uppercase, collapse
  whitespace, trim.
- Allowed account-holder names: the legal name; for a household business also the business name.
- One creator account per identity: personal ID (individuals and representatives), nationality plus document number
  (foreign individuals), business registration number (household businesses), enforced by keyed fingerprints with unique
  partial indexes over `passed` rows.
- Identity data is encrypted with the existing keyring (`encryptSensitiveField` / `decryptSensitiveField`), never logged,
  never public; creators see only a masked view; the owner sees it only through the step-up detail read.
- 18 or older is evaluated on the verified date of birth (the representative's for a household business), with the
  existing `parseCreatorDateOfBirth`.
- Vietnamese for UI copy (copy table in Task 9); English for code, docs and errors.
- Compose: new variables use `${VAR:-}` (never `:?`), because Coolify makes them runtime-only.
- Migration number `0066`; the journal count assertion in
  `packages/database/tests/public-media-schema.integration.test.ts` moves from 66 to 67.
- Never push with `gh pr merge --auto`; no switch is enabled by this increment.

## Review Focus

- Duplicate or replayed provider callbacks, and a result arriving for a session that already expired: idempotent, no state
  change after a terminal state (Task 4).
- Bank statements print names uppercase without diacritics and with odd spacing: "ĐẶNG  thị ánh" must match
  "DANG THI ANH" (Task 3, Task 7).
- `CREATOR_IDENTITY_MODE=disabled` must behave exactly like today: submit without verification, ports ungated, reconcile
  without a sender name (Tasks 6–8).
- The buyer tip port shares code with the creator tip port; a buyer without any identity must still be able to tip when the
  mode is enabled (Task 8).
- A creator who already passed tries to start again, or a second account tries the same identity: refused, owner sees the
  duplicate (Task 4).

---

## File structure

| File | Responsibility |
| --- | --- |
| `packages/config/src/increment-fourteen.ts` (new) | Switch, provider and secret settings; deployed-environment gate |
| `packages/database/src/schema/creator-identity.ts` (new) | `creator_identity_verifications` table |
| `packages/database/migrations/0066_increment_14_creator_identity.sql` (new) | Table, revision column, unmatched reason |
| `packages/identity/src/creator-identity-policy.ts` (new) | Types, identity parsing, name normalization, fingerprints, masking |
| `packages/identity/src/creator-identity-provider.ts` (new) | Provider port types and errors |
| `packages/identity/src/fake-creator-identity-provider.ts` (new) | Signed fake provider for local and test |
| `packages/identity/src/creator-identity-service.ts` (new) | Start, accept result, status, reads, minimization |
| `packages/identity/src/creator-identity-http.ts` (new) | Applicant status/start, webhook, fake result handlers |
| `packages/identity/src/creator-application-service.ts` | Submit requires a passed identity when enabled |
| `packages/identity/src/creator-catalog-port.ts`, `creator-standing-port.ts` | Identity gates for catalog, tips, orders |
| `packages/admin/src/creator-review-service.ts` | Approval check, identity in detail, duplicates list |
| `packages/payments/src/verification-deposit-service.ts` | Sender name check at reconciliation |
| `packages/catalog/src/catalog-service.ts`, `public-catalog-query.ts`, `catalog-ports.ts` | Respect `identityVerified` |
| `apps/web/src/platform/runtime.ts` | Wiring |
| `apps/web/src/app/...` | Routes, fake provider page, apply step, dashboard banner, owner panels |
| `apps/web/playwright.increment-fourteen.config.ts`, `apps/web/tests/creator-identity.playwright.ts` (new) | Browser suite with the mode enabled |

---

### Task 1: Config switch

**Files:**
- Create: `packages/config/src/increment-fourteen.ts`
- Modify: `packages/config/src/index.ts` (schema spread, resolver call after `resolveIncrementNineEnv`, error class in the
  catch list, `ServerEnv`), `packages/config/package.json` (export `./increment-fourteen`), `compose.prod.yaml` (web and
  worker), `.github/workflows/verify.yml` (top-level env)
- Test: `packages/config/tests/increment-fourteen.test.ts`; update `packages/config/tests/config-check.test.ts` if it pins
  the full env

**Interfaces:**
- Produces: `incrementFourteenEnvShape`, `type CreatorIdentityMode = "disabled" | "enabled"`,
  `type CreatorIdentityProviderName = "fake"`, `resolveIncrementFourteenEnv(parsed, appEnv)`, `IncrementFourteenConfigError`;
  `ServerEnv` gains `CREATOR_IDENTITY_MODE`, `CREATOR_IDENTITY_PROVIDER?`, `CREATOR_IDENTITY_WEBHOOK_SECRET?`.

- [ ] **Step 1: Write the failing tests**

```ts
describe("increment fourteen config", () => {
  it("defaults to disabled", () => expect(resolve({}).CREATOR_IDENTITY_MODE).toBe("disabled"));
  it("requires provider and secret when enabled", () => expect(() => resolve({ CREATOR_IDENTITY_MODE: "enabled" }))
    .toThrow("CREATOR_IDENTITY_MODE requires CREATOR_IDENTITY_PROVIDER and CREATOR_IDENTITY_WEBHOOK_SECRET"));
  it("requires the keyring when enabled", () => expect(() => resolve({ ...enabled, PII_ACTIVE_KEY_ID: undefined }))
    .toThrow("CREATOR_IDENTITY_MODE requires the validated encryption keyring and lookup HMAC key"));
  it("refuses the fake provider when deployed", () => expect(() => resolve(enabled, "production"))
    .toThrow("CREATOR_IDENTITY_PROVIDER fake is allowed only in local and test"));
  it.each(["CREATOR_PUBLISHING_MODE", "TIP_PAYMENTS_MODE", "COMMISSION_INTAKE_MODE"])("gates %s in production", (field) =>
    expect(() => resolve({ [field]: field === "CREATOR_PUBLISHING_MODE" ? "general_audience" : field === "TIP_PAYMENTS_MODE" ? "manual_only" : "enabled" }, "production"))
      .toThrow("CREATOR_IDENTITY_MODE must be enabled before publishing, tips or commission intake in deployed environments"));
  it("does not gate local and test", () => expect(resolve({ CREATOR_PUBLISHING_MODE: "general_audience" }, "test").CREATOR_IDENTITY_MODE).toBe("disabled"));
});
```

`resolve` is a local helper calling `resolveIncrementFourteenEnv` with a valid keyring and the three other modes
`disabled` unless overridden; `enabled` = `{ CREATOR_IDENTITY_MODE: "enabled", CREATOR_IDENTITY_PROVIDER: "fake",
CREATOR_IDENTITY_WEBHOOK_SECRET: "x".repeat(32) }`.

- [ ] **Step 2: Run to verify failure** — `pnpm test packages/config/tests/increment-fourteen.test.ts` → FAIL (module missing).
- [ ] **Step 3: Implement** `increment-fourteen.ts` in the style of `increment-five.ts`: `CREATOR_IDENTITY_MODE`
  `z.enum(["disabled","enabled"]).default("disabled")`; `CREATOR_IDENTITY_PROVIDER` optional `z.enum(["fake"])`;
  `CREATOR_IDENTITY_WEBHOOK_SECRET` optional string 32–4096, no whitespace or control characters. The resolver receives
  `CREATOR_PUBLISHING_MODE`, `TIP_PAYMENTS_MODE`, `COMMISSION_INTAKE_MODE` and the PII key fields; "deployed" means
  `appEnv` is `staging` or `production`. Wire into `index.ts`.
- [ ] **Step 4: Compose and CI** — add `CREATOR_IDENTITY_MODE: disabled` to web and worker in `compose.prod.yaml`, and
  `CREATOR_IDENTITY_PROVIDER: ${CREATOR_IDENTITY_PROVIDER:-}` and `CREATOR_IDENTITY_WEBHOOK_SECRET: ${CREATOR_IDENTITY_WEBHOOK_SECRET:-}`
  to web **and worker** (corrected after the Task 1 review: the worker parses the same config, so with the mode enabled it
  refuses to start without both values); add `CREATOR_IDENTITY_MODE: disabled` to the top-level env of `verify.yml`. Run `pnpm compose:validate` → ok.
- [ ] **Step 5: Run** `pnpm test packages/config` → PASS.
- [ ] **Step 6: Commit** — `feat(config): add the creator identity switch`.

### Task 2: Database

**Files:**
- Create: `packages/database/src/schema/creator-identity.ts`, `packages/database/migrations/0066_increment_14_creator_identity.sql`,
  `packages/database/migrations/meta/0066_snapshot.json` (generated)
- Modify: `packages/database/src/schema/index.ts` (export), `packages/database/src/schema/creator-applications.ts`
  (`identityVerificationId`), `packages/database/src/schema/payments.ts` (unmatched reason),
  `packages/database/migrations/meta/_journal.json` (generated), journal count 66 → 67 in
  `packages/database/tests/public-media-schema.integration.test.ts`
- Test: `packages/database/tests/creator-identity-schema.integration.test.ts`

**Interfaces:**
- Produces: `creatorIdentityVerifications` table object; `creatorApplicationRevisions.identityVerificationId`
  (`uuid`, nullable, references `creator_identity_verifications.id`, restrict); unmatched reason `sender_name_mismatch`.

Table `creator_identity_verifications`: `id uuid pk`; `user_id text not null` → `identity_users.id` restrict;
`creator_type text` in the three types; `provider text` matching `^[a-z][a-z0-9_]{1,31}$`; `provider_session_ref text not null`
unique; `provider_result_ref text` unique nullable; `state text default 'pending'` in `pending, passed, failed, expired,
superseded`; `failure_reason text` in `provider_rejected, identity_in_use, session_expired`; `assurance text` ≤ 200;
`identity_envelope jsonb`; `raw_result_envelope jsonb`; `person_fingerprint text`; `business_fingerprint text`;
`started_at, completed_at, minimized_at, created_at, updated_at timestamptz`. Use the `envelopeCheck` and `hmacCheck`
helpers the way `schema/tips.ts` does.

Constraints (each a named check or index):
- `pending`: `completed_at`, `provider_result_ref`, `failure_reason`, `identity_envelope`, fingerprints all null.
- `passed`: `completed_at`, `provider_result_ref`, `identity_envelope`, `person_fingerprint` not null; `failure_reason` and
  `minimized_at` null; `business_fingerprint` not null exactly when `creator_type = 'household_business'`.
- `failed`: `completed_at` and `failure_reason` (`provider_rejected` or `identity_in_use`) not null; `identity_envelope` null.
- `expired`: `completed_at` not null, `failure_reason = 'session_expired'`, `identity_envelope` null.
- `superseded`: `completed_at` not null, `failure_reason` null, `identity_envelope` not null or `minimized_at` not null.
- `minimized_at` not null implies both envelopes null.
- Unique partial indexes: `(person_fingerprint) where state='passed'`; `(business_fingerprint) where state='passed' and
  business_fingerprint is not null`; `(user_id) where state='passed'`; `(user_id) where state='pending'`. Plain index
  `(user_id, started_at)`.

- [ ] **Step 1: Write the failing schema test** asserting: a pending row inserts; a passed row without
  `identity_envelope` is rejected by the passed check; two passed rows with the same `person_fingerprint` for different users
  violate the unique index; a second pending row for the same user violates the pending index; a household-business passed
  row without `business_fingerprint` is rejected; `payments_unmatched_deposits` accepts reason `sender_name_mismatch`.
- [ ] **Step 2: Run** `pnpm test:integration packages/database/tests/creator-identity-schema.integration.test.ts` → FAIL.
- [ ] **Step 3: Write the schema**, then `pnpm --filter @pawket/database db:generate --name increment_14_creator_identity`;
  check the generated SQL contains every constraint above and rename the file to `0066_increment_14_creator_identity.sql`
  if needed, keeping the journal tag in step.
- [ ] **Step 4: Run** the new test and `pnpm test:integration packages/database` → PASS (journal count 67).
- [ ] **Step 5: Commit** — `feat(database): add creator identity verifications`.

### Task 3: Identity policy, provider port and fake provider

**Files:**
- Create: `packages/identity/src/creator-identity-policy.ts`, `packages/identity/src/creator-identity-provider.ts`,
  `packages/identity/src/fake-creator-identity-provider.ts`; export all three from `packages/identity/src/index.ts`
- Test: `packages/identity/tests/creator-identity-policy.test.ts`, `packages/identity/tests/fake-creator-identity-provider.test.ts`

**Interfaces:**
- Produces:
  - `type CreatorIdentityMode = "disabled" | "enabled"` (the identity package's own copy, structurally equal to the config
    type, because `@pawket/identity` does not depend on `@pawket/config`; Tasks 4, 6 and 8 import it from `@pawket/identity`)
  - `type CreatorType = "vn_individual" | "household_business" | "foreign_individual"`
  - `type VerifiedIdentity = Readonly<{ creatorType: CreatorType; legalName: string; dateOfBirth: string; residentialAddress: string;
    personalIdNumber: string | null; nationality: string | null; documentNumber: string | null; businessName: string | null;
    businessRegistrationNumber: string | null; businessAddress: string | null }>`
  - `parseVerifiedIdentity(value: unknown): VerifiedIdentity` (throws `CreatorIdentityPolicyError("invalid_identity")`)
  - `normalizeIdentityName(value: string): string`
  - `identityHolderNames(identity: VerifiedIdentity): readonly string[]` (normalized)
  - `identityFingerprints(identity: VerifiedIdentity, key: Uint8Array): { person: string; business: string | null }`
  - `type MaskedIdentity = Readonly<{ creatorType: CreatorType; legalName: string; idSuffix: string; businessName: string | null }>`;
    `maskIdentity(identity: VerifiedIdentity): MaskedIdentity`
  - `type IdentityProviderResult = Readonly<{ providerSessionRef: string; providerResultRef: string; outcome: "passed" | "rejected"; identity: unknown; assurance: string }>`
  - `interface CreatorIdentityProvider { readonly name: string; startSession(input: { verificationId: string; creatorType: CreatorType; returnUrl: string }): Promise<{ redirectUrl: string; providerSessionRef: string }>; parseResult(input: { rawBody: string; headers: Headers }): IdentityProviderResult }`
  - `class CreatorIdentityProviderSignatureError extends Error`
  - `createFakeCreatorIdentityProvider(input: { appBaseUrl: string; webhookSecret: string }): CreatorIdentityProvider` (name `"fake"`)
  - `signFakeIdentityResult(secret: string, rawBody: string): string`

Field rules for `parseVerifiedIdentity`: `legalName` 2–100 characters; `dateOfBirth` `YYYY-MM-DD` and a real date;
`residentialAddress` 5–300; `vn_individual` and `household_business`: `personalIdNumber` `^\d{12}$`; `household_business`
also `businessName` 2–200, `businessRegistrationNumber` `^[0-9A-Z-]{6,20}$`, `businessAddress` 5–300;
`foreign_individual`: `nationality` `^[A-Z]{2}$` and not `VN`, `documentNumber` `^[A-Z0-9]{5,20}$`, `personalIdNumber` null.
Fields not belonging to the type must be null. Fingerprint values: `VN:<personalIdNumber>` with context
`creator-identity-person`, `F:<nationality>:<documentNumber>` with the same context, `<businessRegistrationNumber>` with
context `creator-identity-business`, all through `createLookupHmac`. Masking: each word of the legal name keeps its first
letter followed by `•••`; `idSuffix` is the last 3 characters of the personal ID or document number.

Fake provider: `startSession` returns `providerSessionRef = "fake_" + verificationId` and
`redirectUrl = ${appBaseUrl}/creator/identity/fake?session=<ref>&type=<creatorType>`. `parseResult` requires header
`x-pawket-fake-signature` equal to lowercase hex HMAC-SHA256 of the raw body with the secret (constant-time compare), and a
JSON body `{ sessionRef, resultRef, outcome, identity, assurance }`.

`normalizeIdentityName` body (fixed by the spec):

```ts
export function normalizeIdentityName(value: string): string {
  return value.normalize("NFD").replace(/\p{M}/gu, "").replace(/[đĐðÐ]/gu, "D").toUpperCase().replace(/\s+/gu, " ").trim();
}
```

- [ ] **Step 1: Write the failing tests**

```ts
it("normalizes bank-statement names", () => {
  expect(normalizeIdentityName("  Đặng   thị Ánh ")).toBe("DANG THI ANH");
  expect(normalizeIdentityName("ĐẶNG THỊ ÁNH")).toBe(normalizeIdentityName("dang thi anh"));
});
it("allows the business name for a household business", () =>
  expect(identityHolderNames(hkd)).toEqual(["NGUYEN VAN AN", "HO KINH DOANH AN STUDIO"]));
it("rejects fields from another type", () =>
  expect(() => parseVerifiedIdentity({ ...vnIndividual, nationality: "JP" })).toThrow("invalid_identity"));
it("rejects a foreign identity with nationality VN", () =>
  expect(() => parseVerifiedIdentity({ ...foreign, nationality: "VN" })).toThrow("invalid_identity"));
it("fingerprints the same person identically and businesses separately", () => {
  expect(identityFingerprints(vnIndividual, key).person).toBe(identityFingerprints({ ...vnIndividual, legalName: "Khác Tên" }, key).person);
  expect(identityFingerprints(hkd, key).business).not.toBeNull();
});
it("masks", () => expect(maskIdentity(vnIndividual)).toEqual({ creatorType: "vn_individual", legalName: "N••• V••• A•••", idSuffix: "789", businessName: null }));
it("fake provider rejects a bad signature", () =>
  expect(() => fake.parseResult({ rawBody, headers: new Headers({ "x-pawket-fake-signature": "00" }) })).toThrow(CreatorIdentityProviderSignatureError));
it("fake provider accepts its own signature", () =>
  expect(fake.parseResult({ rawBody, headers: new Headers({ "x-pawket-fake-signature": signFakeIdentityResult(secret, rawBody) }) }).outcome).toBe("passed"));
```

Fixtures: `vnIndividual` (legal name "Nguyễn Văn An", ID `001234567789`), `hkd` (representative "Nguyễn Văn An", business
"Hộ kinh doanh An Studio"), `foreign` (nationality `JP`, document `TK1234567`).

- [ ] **Step 2: Run** `pnpm test packages/identity/tests/creator-identity-policy.test.ts packages/identity/tests/fake-creator-identity-provider.test.ts` → FAIL.
- [ ] **Step 3: Implement** the three files to the interfaces above.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `feat(identity): add creator identity policy and provider port`.

### Task 4: Identity verification service

**Files:**
- Create: `packages/identity/src/creator-identity-service.ts` (export from `index.ts`)
- Test: `packages/identity/tests/creator-identity-service.integration.test.ts`

**Interfaces:**
- Consumes: Task 2 table; Task 3 policy and provider.
- Produces:
  - `createCreatorIdentityService(input: { db: PawketDatabase; keyring: EncryptionKeyring; lookupHmacKey: Uint8Array; provider: CreatorIdentityProvider; mode: CreatorIdentityMode; appBaseUrl: string; idFactory?: () => string; now?: () => Date })` returning:
    - `start(command: { userId: string; creatorType: CreatorType }): Promise<{ verificationId: string; redirectUrl: string }>`
    - `acceptProviderResult(command: { rawBody: string; headers: Headers }): Promise<{ verificationId: string; state: "passed" | "failed" | "expired" }>`
    - `getOwnStatus(userId: string): Promise<CreatorIdentityStatus>`
    - `minimizeStale(at: Date, apply: boolean): Promise<number>`
  - Standalone reads (used by other modules inside their transactions):
    - `readPassedCreatorIdentity(tx: PawketTransaction | PawketDatabase, input: { userId: string; keyring: EncryptionKeyring }): Promise<{ verificationId: string; identity: VerifiedIdentity } | null>`
    - `hasPassedCreatorIdentity(tx: PawketTransaction | PawketDatabase, userId: string): Promise<boolean>`
    - `readCreatorIdentityForOwner(tx: PawketTransaction, input: { verificationId: string; keyring: EncryptionKeyring }): Promise<{ creatorType: CreatorType; state: string; verifiedAt: Date | null; identity: VerifiedIdentity | null } | null>`
  - `type CreatorIdentityStatus = Readonly<{ mode: CreatorIdentityMode; state: "none" | "pending" | "passed" | "failed" | "expired"; creatorType: CreatorType | null; failureReason: "provider_rejected" | "identity_in_use" | "session_expired" | null; masked: MaskedIdentity | null; verifiedAt: Date | null; startsRemainingToday: number }>`
  - `class CreatorIdentityError extends Error { code: "identity_disabled" | "not_eligible" | "start_limit" | "provider_signature" | "unknown_session" }`

Rules:
- `start`: refuse `identity_disabled` unless mode is `enabled`. Eligible when the user has no `passed` row and either has an
  application in `draft` or `changes_requested`, or has an `active` creator capability; otherwise `not_eligible`. Count
  rows with `started_at` in the last 24 hours; 3 or more → `start_limit`. In one transaction: expire any `pending` row of
  the user (`expired`, `session_expired`), insert the new `pending` row with the provider's session ref. Call
  `provider.startSession` with `returnUrl = ${appBaseUrl}/creator/apply` before the insert, passing the pre-generated id.
- `acceptProviderResult`: parse (signature error → `provider_signature`); lock the row by `provider_session_ref`
  (missing → `unknown_session`). If the row is not `pending`, return its current state unchanged (replays and late results
  never change a terminal row). A `pending` row older than 30 minutes becomes `expired` and the result is ignored.
  `rejected` → `failed` / `provider_rejected`. `passed` → `parseVerifiedIdentity`; a parse failure or a `creatorType`
  different from the row's → `failed` / `provider_rejected`. Compute fingerprints; if another user's `passed` row shares
  either fingerprint → `failed` / `identity_in_use`. Otherwise mark the user's previous `passed` row `superseded`, then set
  this row `passed` with the encrypted identity envelope (binding `creator_identity_verification` / `identity`) and
  fingerprints. Always store `raw_result_envelope` (binding `creator_identity_verification` / `raw_result`) and
  `provider_result_ref`, `assurance`, `completed_at`.
- `getOwnStatus`: latest row by `started_at`; `masked` only for `passed`; `mode` from input.
- `minimizeStale`: rows in `failed`, `expired`, `superseded` with `completed_at` older than 30 days and `minimized_at` null;
  when `apply` is true null both envelopes and set `minimized_at`; return the count either way.

- [ ] **Step 1: Write the failing integration tests** (fake provider, real database):
  - `start` refuses when the mode is disabled, when the user has no draft application or capability, and on the 4th start in 24 hours;
  - a second `start` expires the first pending row;
  - a passed result stores a decryptable identity and `getOwnStatus` returns the masked view;
  - delivering the same signed result twice returns the same state and writes nothing new;
  - a result for a session older than 30 minutes leaves the row `expired`;
  - a second user passing with the same personal ID ends `failed` / `identity_in_use`;
  - a result whose identity type differs from the session's type ends `failed` / `provider_rejected`;
  - `start` after a pass is `not_eligible`;
  - `minimizeStale(at, false)` counts and changes nothing; `minimizeStale(at, true)` nulls envelopes of a 31-day-old failed row only.
- [ ] **Step 2: Run** `pnpm test:integration packages/identity/tests/creator-identity-service.integration.test.ts` → FAIL.
- [ ] **Step 3: Implement** `creator-identity-service.ts`.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `feat(identity): add the creator identity verification service`.

### Task 5: HTTP routes, fake provider page and wiring

**Files:**
- Create: `packages/identity/src/creator-identity-http.ts`; routes
  `apps/web/src/app/api/v1/creator-identity/route.ts` (GET status),
  `apps/web/src/app/api/v1/creator-identity/sessions/route.ts` (POST start),
  `apps/web/src/app/api/v1/webhooks/creator-identity/route.ts` (POST provider result),
  `apps/web/src/app/api/v1/dev/creator-identity/fake-result/route.ts` (POST, fake provider only),
  page `apps/web/src/app/creator/identity/fake/page.tsx`
- Modify: `apps/web/src/platform/runtime.ts` (build provider and service; expose `creatorIdentityHandlers`;
  pass `CREATOR_IDENTITY_MODE` wherever later tasks need it), `apps/worker/src/index.ts` (register `minimizeStale` in the
  existing retention maintenance; `apply` = `RETENTION_MODE === "enforce"`)
- Test: `packages/identity/tests/creator-identity-http.test.ts`

**Interfaces:**
- Consumes: Task 4 service.
- Produces: `createCreatorIdentityHttpHandlers(input: { service; sessions: <same session dependency as createCreatorApplicationHttpHandlers>; fakeProvider: { webhookSecret: string } | null })`
  returning `{ status(request), start(request), webhook(request), fakeResult(request) }`.

Behaviour: mirror `creator-application-http.ts` for sign-in, same-origin and error mapping. `start` body `{ creatorType }`;
response `{ verificationId, redirectUrl }`; errors map to 409 with `{ error: code }` (`start_limit` 429). `webhook` reads
the raw body once, returns 204 on any accepted delivery (including replays), 401 on `provider_signature`, 404 on
`unknown_session`; never echoes identity data. `fakeResult` exists only when `fakeProvider` is non-null (404 otherwise),
requires the signed-in user to own the session, builds the body from the form (outcome and the identity fields), signs it
with `signFakeIdentityResult` and calls `service.acceptProviderResult`, then redirects to `/creator/apply`. The fake page
pre-fills test data per creator type and shows two buttons (copy table, Task 9).

- [ ] **Step 1: Write the failing handler tests**: status requires sign-in (401); start maps `start_limit` to 429; webhook
  returns 401 for a bad signature and 204 for a replay; `fakeResult` is 404 when the fake provider is not configured; no
  response body contains the personal ID.
- [ ] **Step 2: Run** `pnpm test packages/identity/tests/creator-identity-http.test.ts` → FAIL.
- [ ] **Step 3: Implement** handlers, routes, page and wiring.
- [ ] **Step 4: Run** the test and `pnpm typecheck` → PASS.
- [ ] **Step 5: Commit** — `feat(web): add creator identity routes and the fake provider`.

### Task 6: Application submission, approval and owner detail

**Files:**
- Modify: `packages/identity/src/creator-application-service.ts`, `packages/admin/src/creator-review-service.ts`,
  `packages/admin/src/creator-review-http.ts`, route `apps/web/src/app/api/v1/admin/creator-identity/duplicates/route.ts` (new),
  `apps/web/src/platform/runtime.ts`
- Test: `packages/identity/tests/creator-application.integration.test.ts`, `packages/admin/tests/creator-review.integration.test.ts`

**Interfaces:**
- Consumes: `readPassedCreatorIdentity`, `readCreatorIdentityForOwner` (Task 4).
- Produces: `CreatorApplicationServiceInput.identityMode: CreatorIdentityMode`; `ServiceInput.identityMode` in the review
  service; `getDetail(...)` result gains `identity: { creatorType; state; verifiedAt; identity: VerifiedIdentity | null } | null`;
  `listIdentityDuplicates(): Promise<ReadonlyArray<{ userId: string; creatorType: CreatorType; attemptedAt: Date }>>`.

Rules when `identityMode` is `enabled` (unchanged behaviour when `disabled`):
- `submit`: `readPassedCreatorIdentity` → none → `CreatorApplicationPolicyError("identity_unverified")`. The date of birth
  is the verified one (the draft's `dateOfBirth` is not required and is ignored); the 18+ rule and `dobEnvelope` use it; the
  revision stores `identityVerificationId`.
- `saveDraft`: `dateOfBirth` optional.
- `revalidateApproval`: the revision's `identityVerificationId` must point to a `passed` row of the applicant →
  otherwise `CreatorReviewError("identity_unverified")`.
- `getDetail`: when the revision has `identityVerificationId`, return `readCreatorIdentityForOwner` and add
  `identityRevealed: true` to the existing audit row's `afterState`.
- `listIdentityDuplicates`: `failed` / `identity_in_use` rows completed in the last 30 days, newest first, no identity data.

- [ ] **Step 1: Write the failing tests**: with the mode enabled, submit without a pass fails `identity_unverified`; submit
  after a pass stores `identityVerificationId` and the verified date of birth even when the draft has another date; a verified
  person under 18 fails `underage`; approval fails `identity_unverified` after the verification was superseded; `getDetail`
  returns the decrypted identity and writes `identityRevealed: true`; with the mode disabled the existing submit and approval
  tests pass unchanged.
- [ ] **Step 2: Run** `pnpm test:integration packages/identity/tests/creator-application.integration.test.ts packages/admin/tests/creator-review.integration.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `feat(identity): require a passed identity to submit and approve creators`.

### Task 7: Sender name check at deposit reconciliation

**Files:**
- Modify: `packages/payments/src/verification-deposit-service.ts`, the reconcile HTTP handler in
  `packages/payments/src/payments-http.ts`, `packages/identity/src/creator-identity-service.ts` (port factory),
  `apps/web/src/platform/runtime.ts`, `apps/web/src/app/admin/creator-applications/owner-workbench.tsx` (field and notice),
  `apps/web/src/app/admin/creator-applications/owner-feedback.ts` (notice copy)
- Test: the existing verification-deposit integration test file in `packages/payments/tests` (find with
  `grep -l "reconcile" packages/payments/tests/*.integration.test.ts`)

**Interfaces:**
- Produces: `createCreatorIdentityHolderNamePort(input: { keyring: EncryptionKeyring })` →
  `{ senderNameMatches(tx: PawketTransaction, applicantUserId: string, senderName: string): Promise<boolean> }` (false when
  there is no passed identity); `VerificationDepositServiceInput.identity: { mode: CreatorIdentityMode; holderNames: <that port> }`;
  `reconcile` command gains `senderName?: string`.

Rules when the mode is `enabled`: `senderName` is required (2–100 characters after trim, else "Receipt facts are
invalid") and its `createLookupHmac` (context `deposit-sender-name`) joins the idempotency fingerprint. After the candidate
challenge is locked and before a receipt is created, if `senderNameMatches` is false the transfer is recorded through the
existing unmatched-deposit path with reason `sender_name_mismatch` (resolution `refund_required`, liability `pending`) and
the challenge stays as it was. When `disabled`, `senderName` is ignored.

- [ ] **Step 1: Write the failing tests**: enabled + matching uppercase name without diacritics → matched receipt;
  enabled + other name → unmatched `sender_name_mismatch`, challenge not verified; enabled + missing name → error;
  household business accepts the business name; disabled + no name → today's result.
- [ ] **Step 2: Run** the test file → FAIL.
- [ ] **Step 3: Implement**; workbench form adds the optional field "Tên người gửi (theo sao kê)" (`senderName`) and the
  notice for `sender_name_mismatch`.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `feat(payments): check the deposit sender name against the verified identity`.

### Task 8: Creator gates for listing, tips and intake

**Files:**
- Modify: `packages/identity/src/creator-catalog-port.ts`, `packages/identity/src/creator-standing-port.ts`,
  `packages/catalog/src/catalog-ports.ts`, `packages/catalog/src/catalog-service.ts` (publish path near line 250 and the
  public read near line 319), `packages/catalog/src/public-catalog-query.ts` (near lines 124 and 193),
  `apps/web/src/platform/runtime.ts`
- Test: `packages/identity/tests/creator-catalog-port.integration.test.ts`, `packages/identity/tests/enforcement-port.integration.test.ts`
  (standing), a catalog integration test for publish (existing file under `packages/catalog/tests` that covers publishing)

**Interfaces:**
- Produces: `createIdentityCreatorSeedPort(options?: { identityMode?: CreatorIdentityMode })`, `CreatorSeed.identityVerified: boolean`
  (always true when the mode is disabled or omitted); `createCreatorStandingPort(options?: { identityMode?: CreatorIdentityMode })`;
  `createIdentityCreatorTipAccountPort(options?: { identityMode?: CreatorIdentityMode })`; `createIdentityTipBuyerAccountPort()`
  stays ungated (it must not call the gated creator check).

Rules when `enabled`: the seed sets `identityVerified` from `hasPassedCreatorIdentity`; catalog publish refuses with
`IDENTITY_UNVERIFIED` and public reads treat an unverified creator like a non-active one (not found, excluded from lists);
the standing port returns `"none"` for an active creator without a pass (after its existing locks, same lock order); the
creator tip-account port returns false without a pass.

- [ ] **Step 1: Write the failing tests**: enabled + no pass → seed `identityVerified: false`, publish fails
  `IDENTITY_UNVERIFIED`, public page not found, standing `"none"`, tip creator account false; enabled + pass → all as today;
  enabled + buyer without identity → buyer tip account true; disabled → all as today.
- [ ] **Step 2: Run** the three test files → FAIL.
- [ ] **Step 3: Implement** and wire the mode in `runtime.ts`.
- [ ] **Step 4: Run** → PASS, then `pnpm test:integration packages/catalog packages/identity` → PASS.
- [ ] **Step 5: Commit** — `feat(identity): gate listing, tips and intake on a passed identity`.

### Task 9: UI and browser suite

**Files:**
- Modify: `apps/web/src/app/creator/apply/page.tsx` (identity step; hide the date-of-birth field when the mode is enabled),
  `apps/web/src/app/creator/page.tsx` (banner, P9), `apps/web/src/app/admin/creator-applications/owner-workbench.tsx`
  (identity panel in the detail view; duplicates list in the queue tab), `package.json` (script
  `test:browser:increment-fourteen`), `.github/workflows/verify.yml` (job running it with `CREATOR_IDENTITY_MODE=enabled`,
  `CREATOR_IDENTITY_PROVIDER=fake`, a 32-character test secret)
- Create: `apps/web/playwright.increment-fourteen.config.ts` (copy the base config's web server, set the three variables),
  `apps/web/tests/creator-identity.playwright.ts`

Copy (Vietnamese, exact):

| Key | Text |
| --- | --- |
| Step heading | Xác minh danh tính |
| Step intro | Theo Luật Thương mại điện tử, Pawket phải xác minh danh tính người bán trước khi trang và commission của bạn được hiển thị. |
| Type label | Bạn đăng ký với tư cách |
| Type `vn_individual` | Cá nhân (có CCCD Việt Nam) |
| Type `household_business` | Hộ kinh doanh |
| Type `foreign_individual` | Cá nhân nước ngoài |
| Start button | Bắt đầu xác minh |
| Pending | Đang chờ kết quả xác minh. |
| Passed | Đã xác minh: {maskedName} ({idSuffix}) |
| Failed `provider_rejected` | Xác minh không thành công. Bạn có thể thử lại. |
| Failed `identity_in_use` | Danh tính này đã được dùng cho một tài khoản creator khác. |
| Expired | Phiên xác minh đã hết hạn. Vui lòng bắt đầu lại. |
| Start limit | Bạn đã bắt đầu xác minh 3 lần trong 24 giờ. Vui lòng thử lại sau. |
| Submit blocked | Bạn cần xác minh danh tính trước khi gửi hồ sơ. |
| Dashboard banner | Bạn cần xác minh danh tính để trang, gói commission và nhận tip được hiển thị. |
| Owner panel heading | Danh tính đã xác minh |
| Owner duplicates heading | Danh tính trùng (30 ngày) |
| Reconcile field | Tên người gửi (theo sao kê) |
| Reconcile mismatch notice | Tên người gửi không khớp với danh tính đã xác minh. Giao dịch được ghi là chưa khớp và cần hoàn trả. |
| Fake page heading | Nhà cung cấp xác minh (giả lập) |
| Fake pass button | Xác minh thành công |
| Fake reject button | Từ chối xác minh |

- [ ] **Step 1: Write the failing browser test** `creator-identity.playwright.ts`: an applicant picks "Hộ kinh doanh",
  starts, passes on the fake page, sees the masked passed line, and the date-of-birth field is absent; submit succeeds; a
  second applicant rejected on the fake page sees the retry message; the owner opens the application detail after step-up
  and sees the business name and representative's name; an axe check on the apply page has no violations.
- [ ] **Step 2: Run** `pnpm test:browser:increment-fourteen` → FAIL.
- [ ] **Step 3: Implement** the UI.
- [ ] **Step 4: Run** the new suite → PASS; run `pnpm test:browser` (base suites, mode disabled) → PASS unchanged.
- [ ] **Step 5: Commit** — `feat(web): add the creator identity step and owner panels`.

### Task 10: Whole-increment verification and docs

**Files:**
- Modify: `docs/progress/current-status.md` (Increment 14 row and next actions), `ops/runbooks/go-live.md` (the identity
  switch and its provider prerequisite; added after the Task 8 review: switching the mode on at once hides every creator
  approved before Increment 14 who has no pass, meaning their page, artworks, packages, tip offering and new commission
  orders, until they verify, so tell those creators before the switch and check the count of approved creators without a
  pass), `docs/plans/current-plan.md` (status line), `ops/runbooks/unmatched-deposits.md`
  (added after the Task 7 review: the `sender_name_mismatch` reason, and that a mistyped sender name followed by a correct
  re-entry leaves an earlier unmatched row for the same bank transaction, which is resolved without sending a second refund)

- [ ] **Step 1: Run** `pnpm verify` → lint, typecheck, unit, integration and build all pass.
- [ ] **Step 2: Run** every browser suite in CI order (`pnpm test:browser`, increment four, five, six, auth-sso,
  increment fourteen, UI regression) → PASS; regenerate snapshots only for the apply page and owner workbench if they changed,
  and review them.
- [ ] **Step 3: Run gitleaks** on the branch before pushing (memory: CI scans full history).
- [ ] **Step 4: Update the docs** listed above with the verified counts and the remaining owner step OS-ID-1 (lawyer reads
  the official texts; provider chosen and contracted; real adapter task follows).
- [ ] **Step 5: Policy text (spec §6.4)** — draft, in Vietnamese, the identity-processing paragraphs for the privacy notice
  and the creator terms (purpose, fields per creator type, provider disclosure, retention, owner-only access) and give them
  to the owner in the pull request description for publication on `/admin/policies`; no new file under `docs/`.
- [ ] **Step 6: Commit** — `docs: record Increment 14 build and verification`.
