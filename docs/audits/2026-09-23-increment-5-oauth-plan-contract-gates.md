# Increment 5 — OAuth implementation-plan contract gates

Date: 2026-09-23, Asia/Saigon. Environment: public official SePay documentation.
Scope: bounded independent review for the approved OAuth/readback product direction.
No account access, provider contact, app registration, credentials, API execution,
production mutation or product-code change occurred.

The owner's approval of OAuth and automatic reconciliation is accepted. The items
below are provider facts to establish, not requests to choose OAuth again. A draft
implementation plan can describe the complete delivery and its fail-closed gates.
This review does not convert public documentation into a successful integration
test or relax the approved design's protocol protections.

## Findings from current primary sources

### Authorization and PKCE — unresolved protocol evidence

SePay documents an authorization-code flow using `state`, an exact registered
redirect, and server-side client-secret token exchange at
`https://my.sepay.vn/oauth/token`. The parameter tables do not establish
`code_challenge`, `code_challenge_method`, `code_verifier`, or mandatory PKCE S256.
The bounded official-site searches also found no OAuth PKCE contract. This is an
absence of evidence, not proof that SePay rejects PKCE. [Authorization flow](https://developer.sepay.vn/vi/sepay-oauth2/luong-xac-thuc)

**Adapter decision:** make verified S256 support a gate for enabling real OAuth
initiation/exchange. Keep one-time state bound to the initiating actor, session,
connection attempt, environment and exact redirect. Do not silently remove PKCE
after an error or treat an ignored challenge as successful protection. A later
authorized contract test must reject an incorrect verifier and a missing verifier,
in addition to accepting the correct one; a happy-path round trip alone is weak
evidence. If SePay cannot provide the required protection, record the specific
protocol delta for security/product review rather than presenting owner approval
of OAuth as acceptance of that delta.

### Revocation — local disconnect is implementable; remote revoke is not specified

The overview describes access revocation generically, but provides no per-grant
revocation endpoint or request/response contract. [OAuth overview](https://developer.sepay.vn/vi/sepay-oauth2/tong-quan)
The registration page describes deleting the whole application and thereby
revoking all its tokens. That operation is not a creator disconnect API. It also
states that SePay must approve/create the application. [Application registration](https://developer.sepay.vn/vi/sepay-oauth2/dang-ky-ung-dung)

**Adapter decision:** always revoke local use atomically, advance the connection
revision, fence queued/in-flight work and stop future credential use. Represent
remote revocation as unverified until its supported procedure is established;
never invent `/oauth/revoke`, report remote success after only a local change, or
delete the shared app to disconnect one creator. Confirm whether a documented
creator dashboard procedure is the supported per-grant revocation mechanism and
what happens to existing access and refresh tokens. Bank Hub link-token revocation
is a different product and supplies no OAuth grant-revocation proof.

### Stable tenant/account identity — the two read scopes do not yet prove it

With `bank-account:read`, the bank-account API lists company-owned records and
returns numeric account IDs, bank code/BIN, account number and active status.
Its sample does not expose a company ID or promise globally stable account IDs
across grant changes, re-adding a bank connection or repeated imports.
[Bank-account API](https://developer.sepay.vn/vi/sepay-oauth2/tai-khoan-ngan-hang)

`GET /api/v1/company` requires `company` plus Admin/SuperAdmin. The detailed page
also assigns that same scope to `PATCH /api/v1/company/configurations`.
Consequently requesting `company` is a scope/privilege expansion, even if Pawket
only intends GET calls. The overview's plural `/companies` example also differs
from this detailed singular route. Do not probe either with an unapproved scope.
[Company API](https://developer.sepay.vn/vi/sepay-oauth2/cong-ty)

`/api/v1/me` needs `profile` and returns a user ID; that ID does not establish the
company identity required by this design. [User API](https://developer.sepay.vn/vi/sepay-oauth2/nguoi-dung)
The token example labels `sub` as a user ID and cautions against relying on decoded
claims for authentication. It offers no independently verifiable tenant identity
contract. [Access-token guide](https://developer.sepay.vn/vi/sepay-oauth2/access-token)

**Adapter decision:** continue requesting only `bank-account:read` and
`transaction:read`. Do not derive tenant identity from an unverified JWT, a creator
supplied company number, a new Pawket connection ID, or an account label. Ask SePay
for a stable, provider-authenticated namespace available under these read scopes;
an immutable globally scoped provider account identity could satisfy the account
namespace if its guarantees are explicit and verified. Until then the connection
cannot pass the provider-binding/automatic-settlement gate. If the provider truly
requires additional privilege, document the exact capability and privacy delta
for an owner decision; do not silently broaden consent. Preserve the receiving
account fingerprint and cutover history regardless of grant/reconnection changes.

### Refresh rotation — response rotation exists; race/reuse semantics remain open

The quick-start says each refresh returns a new access/refresh pair. It does not
establish when the old refresh token becomes invalid, reuse detection, grace
periods, concurrent-refresh behavior, request idempotency or response-loss
recovery. Its bank-account response example also differs in envelope/field names
from the detailed account API. Both are reasons to pin real adapter fixtures,
not to accept arbitrary shapes. [OAuth quick-start](https://developer.sepay.vn/vi/sepay-oauth2/bat-dau-nhanh)

**Adapter decision:** serialize refresh for each grant across web/worker instances
with a persisted lease and credential generation, and atomically replace the
encrypted pair using a generation/revision compare-and-swap. No stale refresh
result may resurrect a paused/disconnected grant. Bound an API retry after 401;
403 must not trigger scope escalation. A response-loss/unknown refresh outcome
enters a bounded reconnect-required path unless the provider proves a safe retry
contract. Never replay an old token indefinitely. Local concurrency tests can
prove Pawket's fences, but cannot establish SePay's rotation semantics.

### Numeric transaction identity and exact readback — mapping still needs proof

The OAuth list endpoint is `https://my.sepay.vn/api/v1/transactions`; it requires
`transaction:read`. It exposes numeric transaction/account IDs, account/date/bank
reference/amount filters and pagination. The detailed page describes incoming
and outgoing amounts as floats in VND. It supplies no concrete transaction-detail
route despite introductory wording about details. [OAuth transaction API](https://developer.sepay.vn/vi/sepay-oauth2/giao-dich)

The webhook documentation calls `id` a transaction integer stable through retry
and replay. It does not expressly bind that ID to the OAuth list's identity or
guarantee uniqueness across company/environment/import lifetimes.
[Webhook integration](https://developer.sepay.vn/vi/sepay-webhooks/tich-hop-webhook)

**Adapter decision:** use the documented bounded list API, not an invented detail
endpoint or v2 UUID cast. Retain provider IDs losslessly; reject unsafe/lossy
numeric parsing. Normalize decimal money exactly to integer VND only when it is
positive, integral and representable within Pawket's bounds; reject fractions or
rounding. Require incoming-only API evidence, exact destination/reference/amount,
and complete bounded pagination. Do not infer a canonical ID from matching fields.

Before automatic confirmation, establish webhook-to-OAuth ID correspondence,
identity namespace, replay/reconnect stability, company-switch behavior and the
provider's repeated-import semantics. A controlled synthetic fixture proves one
example; it does not alone establish global uniqueness. Deduplication must survive
connection replacement and prevent one underlying transfer funding two intents.
Ambiguous/incomplete results remain pending/reviewable, never successful matches.

## What the implementation plan may do now

The approved product choices are settled: scoped OAuth readback, automatic exact
matching, account cutover without offline fallback for provider-bound tips,
filtered intake, and explicit exceptions. Draft the implementation sequence and
tests against those choices, keeping provider-specific operations behind adapters
and disabled production gates. Mocks must be labelled as Pawket fixtures, never
provider-validated contracts.

Once implementation is separately authorized, local schemas, state machines,
ports, durable ingress, concurrency fences, fake-provider tests and disabled UI
can technically be built without a real SePay account. This is not permission
from this audit to start code or claim provider readiness. The current design
section 5 expressly says to resolve the missing PKCE/revocation contract before
plan approval. Therefore the complete plan remains a draft while that evidence
is absent; do not silently move that condition to deployment. A separately
authorized, explicitly bounded local-only work package would need to name that
boundary rather than imply the full OAuth plan is approved.

Provider app approval, supported protocol/scopes and authorized test credentials
are external prerequisites. Provider contact, app registration and live/test
provider mutation are not authorized by this planning request. The deferred
complete-testing and production-activation gates remain open independently.

## Evidence needed to close the gates

| Gate | Acceptable evidence | Result while unresolved |
| --- | --- | --- |
| PKCE | Provider contract plus authorized S256 negative/positive tests | OAuth adapter cannot be enabled; plan protocol gate open |
| Grant revocation | Exact supported per-grant API or verified creator procedure, token effects and failure handling | Local disconnect only; remote status unverified; plan protocol gate open |
| Read-only stable namespace | Provider-authenticated tenant/account identity under approved read scopes and lifecycle guarantees | Account cannot become automation-ready |
| Canonical transaction identity | Cross-surface mapping/namespace contract plus replay, reconnect and repeated-import evidence | No automatic/provider-reviewed confirmation |
| Refresh recovery | Rotation/reuse/timeout contract plus fenced concurrency tests | Fail closed to reconnect on an ambiguous refresh |
| Adapter schema/environment | Authorized fixtures for the actual OAuth app, bank/VA and isolated test/live behavior | No production adapter readiness claim |

All recommendations preserve direct creator receipts and contain no refund,
custody, payout, broad bank-feed ingestion or automatic provider configuration.
