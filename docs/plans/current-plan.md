# Pawket — current plan

Consolidated 2026-10-09. Replaces about 30 specs and implementation plans for increments 1–8 Stage A, all of which
are built and merged (the code, migrations and tracked runbooks are now the record). Status and open gates live in
[../progress/current-status.md](../progress/current-status.md).

## Product boundary (changed by the owner on 2026-11-21)

Creator-commerce platform for artists: creator pages, tips and commissions in the first release; merchandise is deferred.
Vietnam-first (VND, domestic bank transfer, VietQR). Payments do not depend on Stripe or a payment gateway.

**Target model (Increment 15, `2026-11-21-pawket-merchant-model-design.md`):** Pawket is the seller of commissions. Buyers pay
commissions and tips into Pawket's dedicated company account; SePay on that account confirms automatically. Creators are
Pawket's service providers, accrue an earnings balance (money Pawket owes them, never a wallet) and request withdrawals to
their own verified account. Pawket deducts a percentage fee, withholds tax by the accountant's rule and pays refunds. No real
money flows under this model until the lawyer and accountant sign off and database backups run.

**Interim model (in force until Increment 15 is switched on, and for every order or tip locked as `direct`):** Pawket never
holds funds; buyers pay the artist directly; the artist confirms manually (per-creator SePay stays inert); refunds go from
the artist to the buyer; free. The creator-funded receiving-account verification deposit is the one inbound flow to Pawket
in both models.

**Creator identity (Increment 14):** creators (Vietnamese individuals, household businesses, foreign artists) are verified
electronically before approval and before listing, as the E-commerce Law requires. Built behind `CREATOR_IDENTITY_MODE`. By
owner decision 2026-11-24 it stays disabled at go-live until the legal review and provider contract are done (Jira PAW-150).

`2026-08-23-pawket-mvp-foundation-design.md` stays as the umbrella design for I9 and I10; its §2.2 custody and fee non-goals,
§3 platform role and §21 monetization are superseded by the merchant-model design.

## Remaining work

### Increment 8 Stage B — trust and safety (approved 2026-10-10; merged as PR #40 on 2026-10-12)

Plan: `2026-10-10-increment-8-stage-b-trust-safety-plan.md` (13 tasks; owner decisions P1–P9 in its §0).

Source: `2026-10-07-increment-8-disputes-refunds-moderation-discovery-design.md` §4, §14–§16, §17 (additions), §20, §22, §23.
As in I7, the Stage B plan is written after Stage A merged, using what Stage A built (it has).

- Reports on public commission packages, commission briefs, thread messages (with 20 messages of context either side)
  and thread/submission files; hide actions; reporter anonymity.
- Penalty ladder for any account (warning, restriction, suspension, removal); restriction checks at command commit;
  `removed` creator capability; account `closed` effects.
- Appeals (once, within 14 days, of restrictions, suspensions, removals and content hides; warnings and rulings are final);
  appeal review by the owner.
- Help-center additions: community rules, enforcement and appeals policy, reports filed, penalties, appeals; signed-link
  access (30-minute session, one case only) for locked accounts; enforcement-notice email.
- Testing: report a message, hide it, appeal reversed; report a package; locked account appealing through the signed link;
  Vietnamese copy audit of every new screen.
- Design constraints inherited from Stage A (see `../decisions/active-decisions.md`): resolutions module, case-scoped staff
  access with access log, owner-only reviewer with per-action permissions, lock order creator-then-user (never the commission
  fence after the user row).

### Increment 8 gates not closed by I8

I9 notifications accepted; policy text published and legally reviewed; I6 artist terms and paid-order retention;
I5 provider evidence and the testing backlog; owner approval to enforce file retention; final production audit; per-switch approval.

### Increment 9 — notifications (spec and Stage A plan approved 2026-10-12; Stage A merged as PR #41 on 2026-10-23; Stage B plan drafted 2026-10-25, B1–B8 confirmed and build approved the same day; Stage B merged as PR #43 and deployed 2026-10-25 with `NOTIFICATIONS_DISCORD_MODE` disabled)

Spec: `2026-10-12-increment-9-notifications-design.md` (decisions N1–N9). Stage A email and in-app gates money; Stage B Discord does not.
Stage B plan: `2026-10-25-increment-9-stage-b-discord-plan.md` (6 tasks). The owner confirmed its B1–B8 on 2026-10-25, including
B1: the web also holds the bot token, because the server join needs it and N9 forbids storing the user's access token (the spec said worker-only).
Email, in-app and opt-in Discord direct messages (foundation design §17). Security-critical account notices stay on verified
email. Discord carries a minimal summary and a link only, never files, private message content or receiving-account details.
Per-channel category preferences; delivery failures never change payment, order, delivery or dispute state. It is a hard gate
before real money because I8 deadline notices are dashboard-only until it ships. Needs its own discovery, spec and plan.

### Increment 10 — hardening and go-live (spec approved 2026-10-30; Stage A plan approved 2026-10-30, in build)

Spec: `2026-10-30-increment-10-hardening-go-live-design.md` (decisions H1–H11, O1–O3 settled). Stage A plan:
`2026-10-30-increment-10-stage-a-plan.md` (14 tasks in five release units A1–A5, owner steps OS-1 to OS-11). Three stages:

- **Stage A:** pgBackRest backups and WAL archive to encrypted AWS S3, an automated monthly restore check and one off-VM restore;
  Grafana Cloud metrics, the existing rules plus backup, disk and absent-metrics alerts, an outside readiness check, email and
  Discord notices; wave 1 gates (R11, R15, switch-off rehearsal, policies, owner acceptances, public media storage); read-only
  audit of I1–I4, I8 Stage B, I9 and authentik; wave 1 switch-on (publishing, `manual_only` tips, trust enforcement) and owner smoke.
- **Stage B:** per-object storage backend pointer, AWS backend config, a disabled-by-default migration job, synthetic OCI→AWS
  rehearsal against real buckets. No production files move.
- **Stage C:** wave 2 gates (commission policy, vocabulary decision, S6–S16, I6 independent review, wave 2 rows of the triage),
  read-only audit of I6–I8, commission switch-on and owner smoke with a real refund round trip.

SePay stays closed and retention enforcement stays `report_only` in both waves.

**Re-sequenced by the owner on 2026-11-21** (`../decisions/active-decisions.md`, "Full switch-on before the rest of Increment
10"): the two waves become one switch deploy of every product switch, SePay ingress included (`sepay_optional` payments),
retention still `report_only`. It follows I11 R3 and the CAT-1 fix; backups and the read-only audit are no longer gates before
it, and policies are published after it. The remaining Stage A owner steps, Stage B and the Stage C audit come after the
switch-on. The settings presence check and the `config-check` dry run still gate the deploy.

### Increment 11 — artist-platform redesign (done 2026-11-25: R1 PR #59, R2 PR #60 and R3 PR #63 merged and live)

Spec: `2026-11-14-increment-11-artist-platform-redesign-design.md` (owner decisions D1–D8, recorded in
`../decisions/active-decisions.md`). By owner decision D4 it is built **before** the wave 1 switch-on, so wave 1 (I10 Stage A,
A5) waits for it.

- **R1:** re-theme every screen through tokens (dark "Đêm studio" tone, amber accent, Space Grotesk display font), restyled
  shell, visual snapshots regenerated. Layouts unchanged. Deployable alone.
- **R2:** art-first public pages: home, `/artworks` feed, artist directory rows with artwork thumbs, creator page in the
  profile-column layout with tabs, a page per artwork, and the read models behind them. Visible only with publishing enabled.
- **R3:** package card, two-column package page, `/packages` browse and the home commission section. Visible only with
  commission intake enabled. Built 2026-11-21 and merged as PR #63 (`e08ae95`).

Behaviour of money, dispute and trust flows does not change; no switch is enabled by this increment.

### Increment 14 — creator identity verification (spec and P1–P9 plan approved 2026-11-21; built and verified locally 2026-11-24)

Spec: `2026-11-21-pawket-merchant-model-design.md` §6. Built **before** the full switch-on (a gate added to the 2026-11-21
switch-on decision). Creator type (Vietnamese individual, household business, foreign individual); electronic verification
through a provider-neutral port with a fake provider for tests; verified fields encrypted, owner-only reveal with step-up and
an access log; one creator account per verified identity; the bank account name check uses the sender name the owner reads
from the bank statement at deposit reconciliation; publishing, listing, tips and orders require a passed verification. The
switch defaults to disabled.

Local verification at `83cff5c` on `claude/i14-creator-identity` passed lint, typecheck, 2,299 unit tests, 1,998 integration
tests and build. Browser passes in CI order were 19 + 3 + 23 base, 25 Increment 4, 7 auth SSO, 6 Increment 5, 55 Increment 6,
4 Increment 14 and 22 UI regression. Gitleaks found zero leaks across 431 commits. The branch awaits merge.

**Owner decision 2026-11-24:** production goes live with `CREATOR_IDENTITY_MODE=disabled`, with no verification step and no
collection of creator identity data, until the owner has done the legal review and signed the provider contract. The P1
config gate is lifted, so identity no longer gates the full switch-on.

The rest is tracked as Jira PAW-150 ("Later — not scheduled"):
- owner step OS-ID-1: the lawyer reads the official texts of Law 122/2025 and Decree 248/2026, and the owner selects and
  contracts the identity provider;
- the real adapter;
- the retention choice;
- switching identity on.

Increment 15's merchant switches still wait for it.

### Increment 15 — Pawket as merchant (spec approved 2026-11-21; after the full switch-on; plan after Increment 14)

Spec: `2026-11-21-pawket-merchant-model-design.md` §7. `payment_model` locked per order and tip; merchant payments into the
dedicated company account with one platform SePay connection (PAY-1 to PAY-3 fixed for it); on-time judged by bank time,
everything else becomes a Pawket transfer refund; append-only creator earnings ledger with holds; creator withdrawals
(mandatory second factor) paid manually by the owner and reconciled by SePay outgoing events; percentage fee and deduction
preview; PIT withholding rule per creator type; Pawket-paid refunds; creator service contract; accountant exports. Gates
before any merchant switch: G-L1 to G-L4 (lawyer, accountant, privacy), G-O1 dedicated account and SePay verified, G-O2
database backups with a verified restore, G-O3 per-switch approvals.

### Increments 12 and 13 — social features (owner decision D2/D3, 2026-11-14; after go-live; no spec yet)

- **I12:** bookmarks and follow.
- **I13:** reviews and sold counts; must connect to the Increment 8 report, hide and appeal machinery.

### Reiyuu Account domain migration

Historical Authentik rollout. Current AstralythID operations are recorded in `D:/docs/runbooks/astralythid-production-cutover.md`.

The cutover completed on 2026-11-19 ICT. See the [implementation and production verification record](2026-11-18-account-domain-cutover-plan.md).

Move the account portal and Pawket's OIDC issuer from `account.reyuugames.com` to `account.reiyuu.com` on the
same authentik instance. Preserve each account's authentik subject, Pawket mapping ID, Pawket user ID, roles,
and business history. The proposal keeps the reyuuGAMES Account name and uses a maintenance window for a
single-issuer cutover. Pawket sessions will be revoked and users will sign in again. The owner decided on
2026-11-18 to stop serving authentik on the old hostname during the cutover and reopen public sign-in only on
the new hostname. See [active decisions](../decisions/active-decisions.md#accounts-and-authentication).

**Why a coordinated cutover.** Authentik 2026.8.4 builds its issuer from the request origin and application slug.
Pawket verifies that exact issuer and requires discovery endpoints and the account portal on its origin. Login
looks up existing identities by issuer and subject. With an env-only switch the lookup misses existing accounts,
and a matching email makes the callback fail with an identity conflict. Migration `0036_oidc_cutover.sql` also pins new
sessions to the original issuer and client in the immutable cutover marker. A portal-only alias would leave the
old OIDC issuer in service and require a separate change to Pawket's portal-origin validation. A staged move of
both URLs satisfies the domain change with one active issuer for Pawket. [Authentik 2026.8.4 issuer source](https://raw.githubusercontent.com/goauthentik/authentik/version/2026.8.4/authentik/providers/oauth2/models.py#L344-L357)

#### Pawket change inventory

| Area | Proposed change |
| --- | --- |
| Coolify deployment config | Set `OIDC_ISSUER=https://account.reiyuu.com/application/o/pawket/` for web and worker and `OIDC_ACCOUNT_PORTAL_URL=https://account.reiyuu.com/if/user/` for web. The current slug and trailing slash were verified in Coolify and discovery. `compose.prod.yaml` already passes these variables. Retain the existing client ID, secret and policy revision (`pawket-v1` in the blueprint). The callback and backchannel stay on the Pawket host under `/api/v1/auth/oidc/callback` and `/api/v1/auth/oidc/backchannel-logout`. |
| Database and operator command | Add a migration under `packages/database/migrations/` and reflect the active provider record in `packages/database/src/schema/identity-oidc.ts`. Update the session guard to read the single active issuer/client, falling back to the original marker until an explicit switch. Preserve the original marker, deferred session integrity check and legacy-credential guards. Add the change operation under `packages/identity/src/`, with a CLI under `scripts/`, packaged via `scripts/tsup.config.ts` and `Dockerfile`. Use `oidc-cutover.ts` and `oidc-session-store.ts` for transaction and revocation behavior. |
| Runtime and tests | `packages/config/src/oidc.ts` already derives sign-up and callback URLs, and `packages/identity/src/oidc-protocol.ts` already checks the configured issuer. Keep exact issuer, same-origin discovery and RS256 validation. Cover the issuer change in PostgreSQL integration tests alongside `packages/identity/tests/oidc-cutover.integration.test.ts` and use the existing OIDC browser suite. Keep `.env.example` and CI on synthetic values. Pawket's `APP_BASE_URL`, `AUTH_TRUSTED_ORIGINS` and UI brand copy have no change in this proposal. |
| Probe, email assets and docs | Update `scripts/probe-authentik.mjs` together across its CSP, approved issuer origin, default test issuer and portal URL. Update the absolute logo URLs in `deploy/authentik/templates/reyuugames/{account_confirmation,password_reset}.html` and install those HTML templates in authentik. The button URL in HTML and text is generated by authentik from the flow request. Update `ops/runbooks/authentik-branding.md` and document this issuer move separately from the original SSO activation procedure in the [Reiyuu Account cutover runbook](../../ops/runbooks/reiyuu-account-cutover.md). Update `docs/progress/current-status.md` after the switch and record owner decisions in `docs/decisions/active-decisions.md` before build. |

#### Rollout and recovery

1. **Confirm live dependencies before scheduling.** Coolify reports authentik 2026.8.4 on the old hostname.
   The live proxy, provider settings and relying-party inventory still need operator confirmation. Record the exact
   old issuer metadata. Confirm UUID subject mode, existing client, per-provider issuer mode, signing key, policies,
   strict callback and Back-channel logout settings. Inventory other relying parties, OAuth sources (such as
   Discord or Google if enabled), outposts and monitors that reference the old hostname. Move affected consumers
   in time for the same cutoff and confirm readiness before removing the old route. [Authentik OAuth sources](https://docs.goauthentik.io/users-sources/sources/protocols/oauth/)
2. **Prepare authentik and an MFA path.** Add DNS and TLS and route the new hostname to the same server and database.
   Preserve the public HTTPS scheme and host at the proxy. Verify which brand matches the new hostname, including
   the existing logo, favicon and default flows. Authorize `account.reiyuu.com` in the enrollment Turnstile widget
   for preflight. Register new source callback URLs with upstream platforms where used. Confirm password plus TOTP
   access for the owner and authentik administrator beforehand. Version 2026.8.4 uses the request hostname as the
   WebAuthn RP ID. Users with old-domain passkeys need an existing permitted factor or an approved recovery path
   before the cutoff. They can then sign in and enroll a new passkey on `account.reiyuu.com`. The new hostname
   requires a fresh browser session.
   [Proxy headers](https://docs.goauthentik.io/install-config/reverse-proxy/) · [Brand matching](https://docs.goauthentik.io/customize/branding/) · [Turnstile hostnames](https://developers.cloudflare.com/turnstile/additional-configuration/hostname-management/) · [WebAuthn RP ID in 2026.8.4](https://raw.githubusercontent.com/goauthentik/authentik/version/2026.8.4/authentik/stages/authenticator_webauthn/utils.py)
3. **Rehearse on isolated data and a test client.** Verify new-host discovery, authorization, token endpoint and
   JWKS on the exact new origin, PKCE S256, RS256, and the assurance claim. Compare signed `sub` values for the
   same controlled owner and member identities on both hosts, and check the expected `aud` for each test client.
   Test owner and returning-user continuity, a fresh registration, verification and password reset in a real test
   inbox, TOTP, new passkey enrollment and step-up, lease renewal and backchannel revocation. Authentik 2026.8.4
   sends the issuer stored with the token when it dispatches backchannel logout. Verify that a new-host login
   yields logout evidence for the new issuer. Exercise conflicts, partial failure, retry and stale callback/session
   rejection. Rehearse cancelling the switch before the old route is removed and recovering on the new domain after
   it is removed. Confirm a usable backup of both systems and rehearse recovery before cutover.
   [Authentik 2026.8.4 logout dispatch](https://raw.githubusercontent.com/goauthentik/authentik/version/2026.8.4/authentik/providers/oauth2/signals.py)
4. **Prepare outstanding email flows.** Links generated on the old hostname stop working at cutoff. Users can
   request a new password-reset link on `account.reiyuu.com`. Verify the recovery path for users who have started
   enrollment and are still inactive before removing the old route. `pawket-enrollment-v1.yaml` creates the account
   before sending email and blocks a second signup with that address. Allow affected enrollments to finish before
   cutoff or rehearse an approved way to reissue verification for the same pending account from the new hostname.
   Preserve the existing email proof and activation requirements. [Authentik 2026.8.4 email link generation](https://raw.githubusercontent.com/goauthentik/authentik/version/2026.8.4/authentik/stages/email/stage.py)
5. **Switch Pawket in one window after approval.** Prepare the compatible release with Coolify on manual deploy and
   the old OIDC config. Drain authenticated traffic and stop old web/worker instances before changing active provider
   state. Run the packaged operator command from a one-off release container with database access. Dry-run it with
   the exact old/new pair and expected owner mapping. Refuse on an unexpected active provider, missing owner or
   destination mapping collision. In one locked transaction, revoke affected sessions, invalidate pending callbacks,
   step-up proofs, commands and owner invites, clear pending verifier and command payloads, and preserve the relevant
   revocation fences in the target issuer namespace. Move only the selected authentik mappings in place by issuer,
   preserving subject and IDs, and switch the active provider with an audit record. A repeated approved apply must
   verify the recorded result.
   Apply the new Coolify env pair and restart web/worker in sync with public auth still paused. Deploy the revised
   email templates to the authentik server and worker mounts. Check health and revision per the repo deploy policy.
   The owner drives the cutover smoke on controlled identities for existing owner/member sign-in, portal, step-up and
   logout. Before reopening public auth, stop routing the old hostname to authentik at the proxy and remove obsolete
   old-host entries from Turnstile and upstream providers. Verify cached DNS for the old hostname cannot reach
   authentik through that route. Retire the old DNS record as appropriate. Protocol endpoints and signed links on
   the old host should terminate there. Full production audit coverage stays scheduled at the end of the increments.
6. **Cancel before route removal or recover on the new domain.** If checks fail before removing the old route, keep
   public auth paused and, if the switch committed, reverse the mapping move and active-provider change in one
   transaction. Restore the old env pair and templates, verify health, revision and a fresh owner login, and reschedule.
   Once the old route is removed, keep `account.reiyuu.com` as the sole public issuer. If a subsequent check fails,
   pause affected sign-in and restore operation with a compatible release or fix on the new issuer. Preserve account
   mappings, audit and commerce history, and prior session revocations in either recovery path.

**Implementation.** The owner directed implementation on 2026-11-18 after confirming the immediate cutoff.
Use the [implementation plan](2026-11-18-account-domain-cutover-plan.md) for the exact issuer pair, verification steps
and production prerequisites.

### Astralyth Account cutover

Historical Authentik rollout. Current AstralythID operations are recorded in `D:/docs/runbooks/astralythid-production-cutover.md`.

**Owner approval (2026-11-20 ICT).** Move the shared account service to `account.astralyth.org` and use
**Astralyth Account** on account surfaces. At preflight, discovery and the public RSA signing key matched for Pawket and
vFurst on both hostnames. Pawket `8d0fc02` was ready and still linked to `account.reiyuu.com`. vFurst `03a7542` was
healthy at `vfurst.astralyth.org` and its login page already uses Astralyth Account. The new Authentik portal
still served the old title and wordmark. [vFurst domain release](https://github.com/kazeous/vFurst/pull/58)

**Design.** Use the existing Authentik database, OAuth clients, signing policy and subjects. Preserve Pawket user
and mapping IDs, roles and business history. Authorize the exact second transition from
`https://account.reiyuu.com/application/o/pawket/` to `https://account.astralyth.org/application/o/pawket/`
through the existing offline CLI. Give each transition its own finalization boundary. The first forward move must
start at the existing finalized Reiyuu receipt. A retry after rollback must start at the recorded inverse of the
Astralyth move. The inverse is available only immediately after the second forward move and before finalization.
The original move stays closed. Reuse the append-only receipt table, active-issuer session guard, lock, owner and
destination checks, revision attestation and confirmation strings. This requires no schema migration. A Coolify
env-only move fails issuer-bound identity lookup. Updating account rows outside the CLI would bypass session
invalidation and the receipt.

**Release and cutover checklist**

- [x] In `packages/identity/src/oidc-issuer-change.ts`, add the exact second pair and check the preceding receipt
  under the existing lock. Extend the PostgreSQL issuer tests from a finalized first cutover through the second
  forward, retry, inverse and finalization. Verify stale callbacks and sessions fail, account IDs and roles persist,
  a retired inverse and other issuers are rejected, and repeat confirmations are idempotent.
- [x] Update Pawket sign-in, register, security, owner link, reauthentication and account error copy in `apps/web`.
  Update the controlled probe origin, the Authentik email templates and blueprints, and the operational runbooks.
  Use the vFurst repository's current shared branding bundle for the live install. Update visible text, title,
  mail sender and subjects, the new TOTP enrollment label, and HTML startup/error pages. Use a text wordmark
  while studio artwork is pending. Keep the stable mounted template paths and the existing provider and stage IDs.
  Verify the Pawket build, OIDC browser tests, PostgreSQL integration tests, and shared proxy and template checks.
- [x] Before pausing sign-in, confirm the current live Coolify issuer and pinned candidate revisions, restore fresh
  Pawket and Authentik backups off production, and check exact provider subjects, audiences, redirects and logout
  callbacks for both apps. Verify the Astralyth route, the new Turnstile widget in Astralyth Studios, external-source
  callbacks, sender and wordmark URL.
  Check usable MFA for active accounts and reissue or complete pending verification where needed. Rehearse the
  owner smoke path and inverse. Confirm vFurst's live issuer and staff login on Astralyth.
- [x] Deploy the compatible Pawket release with its current issuer. Pause sign-in, drain and stop Pawket web and
  worker, dry-run the packaged CLI, and apply using the attested release and approved evidence reference. Set
  `OIDC_ISSUER=https://account.astralyth.org/application/o/pawket/` on web and worker and
  `OIDC_ACCOUNT_PORTAL_URL=https://account.astralyth.org/if/user/` on web. Switch both keys of the existing
  Authentik CAPTCHA stage to the managed Astralyth Studios widget. Keep the previous values in restricted backup
  storage for rollback. Install the Authentik branding bundle on both runtimes. Verify both app revisions and
  fresh owner/staff login, roles and account management.
  Restore the old values and run the recorded inverse if validation fails before route retirement.
- [x] After successful smoke, remove the `account.reiyuu.com` account route and obsolete account DNS, Turnstile
  and upstream references for the retired host. Verify public HTML and discovery on both hosts, finalize the
  second receipt, reopen public login and restore automatic deploys. Record production evidence and any owner
  follow-ups in [current status](../progress/current-status.md).

**Production outcome (2026-11-20 ICT).** Pawket `5b1780a` and vFurst `5e18380` passed health and revision checks.
The owner verified both sign-ins. The Pawket issuer transaction moved two account mappings and revoked two
sessions. An isolated restore passed for each database. Authentik 2026.8.5 served the Astralyth title and wordmark,
rendered eight email variants per runtime, and served the Astralyth Studios Turnstile site key to anonymous
registration and recovery. The old route returned 503 while DNS still resolved. The finalization receipt was written at
06:01 ICT, then the temporary ingress rule was disabled and webhook deploys were restored. Both authoritative
nameservers now return NXDOMAIN for the old hostname.

Live email delivery, completion of a real Turnstile challenge, passkey enrollment and logout delivery remain
unexercised in production. See the [account follow-ups](../progress/current-status.md#authentik-and-account-follow-ups).

### Later, not scheduled

Moderator role and case assignment; tip refunds and late tip payments; adult content (stays behind a disabled flag until a
dedicated Vietnam legal, compliance, privacy and moderation review); phone/SMS verification; AWS SES as mail provider;
merchandise; buyer payments from abroad; cross-border creator payouts (foreign artists need a Vietnamese account until then);
bank disbursement APIs for automatic payouts; VAT e-invoice provider integration; creator subscriptions and paid promotion;
multipart uploads if single-PUT of 250 MiB proves unreliable.

## Process rules that still apply

AGENTS.md governs: no product code before an approved spec and plan; a push may deploy to production; production audits are
read-only and run at the end; local and production findings are recorded separately. Owner's working pattern for builds:
subagent-driven, Codex implements with no git writes, Claude reviews, verifies and commits; every task is verified against
the real suites, not against a handoff's claims.

## Files kept in this folder

- `2026-08-23-pawket-mvp-foundation-design.md`: umbrella design; source for I9 and I10.
- `2026-10-07-increment-8-disputes-refunds-moderation-discovery-design.md`: approved I8 spec (built and merged; kept for the final audit).
- `2026-10-10-increment-8-stage-b-trust-safety-plan.md`: I8 Stage B plan (built and merged as PR #40; kept for the final audit).
- `2026-10-07-increment-8-commission-refund-policy-draft.md`: Vietnamese policy text awaiting owner edits, publication and legal review.
- `2026-10-12-increment-9-notifications-design.md`: approved I9 spec; source for the Stage A and Stage B plans.
- `2026-10-12-increment-9-stage-a-notifications-plan.md`: I9 Stage A plan (9 tasks, P1–P9), owner-approved 2026-10-12.
- `2026-10-25-increment-9-stage-b-discord-plan.md`: I9 Stage B plan (6 tasks, B1–B8 confirmed 2026-10-25), build approved 2026-10-25.
- `2026-10-30-increment-10-hardening-go-live-design.md`: approved I10 spec (H1–H11, O1–O3), owner-approved 2026-10-30.
- `2026-10-30-increment-10-stage-a-plan.md`: I10 Stage A plan (14 tasks), owner-approved 2026-10-30.
- `2026-11-14-increment-11-artist-platform-redesign-design.md`: approved I11 spec (D1–D8), owner-approved 2026-11-14.
- `2026-11-14-increment-11-r1-retheme-plan.md`: I11 R1 plan (5 tasks: tokens, font, legacy rules, QR plate, snapshots and verification), owner-approved 2026-11-14; built 2026-11-19, merged as PR #59 (`ac0a2b9`).
- `2026-11-21-pawket-merchant-model-design.md`: approved spec for Increments 14 (creator identity) and 15 (Pawket as merchant), M1–M9, owner-approved 2026-11-21.
- `2026-11-21-increment-14-creator-identity-plan.md`: Increment 14 plan (10 tasks, plan calls P1–P9), approved by the owner 2026-11-21.
- `2026-11-19-increment-11-r2-public-pages-plan.md`: I11 R2 plan (7 tasks: artwork feed query and index, home and directory read models, shared public UI and header, home/feed/directory pages, creator and artwork pages with the shared preview, browser tests, verification), approved by the owner 2026-11-19; merged as PR #60 (`8d0fc02`).
- `2026-11-20-increment-11-r3-packages-plan.md`: I11 R3 plan (6 tasks: cross-creator package listing and batch page reader, package card and Commission header link, `/packages` with the home and creator-page commission surfaces, two-column package page, browser tests, verification), approved by the owner 2026-11-20; merged as PR #63 (`e08ae95`).
- `2026-11-24-cat-1-showcase-hold-fix-plan.md`: audit CAT-1 fix plan (3 tasks: held-image read in trust, publish refusal and public filtering in catalog with an end-to-end regression, verification; owner calls C1–C4), approved by the owner as written 2026-11-24; merged as PR #65 (`1889d8a`) and live in production 2026-11-25.
