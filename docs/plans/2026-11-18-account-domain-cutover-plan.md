# Reiyuu Account domain cutover implementation plan

**Goal**

Move Pawket and vFurst staff sign-in and the Authentik portal to `account.reiyuu.com` in one maintenance window. Preserve Pawket user IDs, OIDC subjects, mapping IDs, roles and business history. Retire the old authentik route before reopening public sign-in.

**Design**

[Account domain migration](current-plan.md#reiyuu-account-domain-migration). The owner directed implementation after deciding on immediate cutoff. The implementation uses the same authentik instance and keeps the Pawket callback host, OAuth client, assurance policy and signing key. Baseline revision `7b2fe52` was ready and matched the last successful Coolify production deployment when checked on 2026-11-18. Coolify reports authentik `2026.8.4`, with the old host routed to Authentik Server port `9000`. Initial DNS lookups found no record. Cloudflare now routes the new host to the Authentik origin. After the owner restarted the service, both hosts presented the expected Pawket discovery metadata and the same public signing key. The owner signed in to the new portal with TOTP. [Authentik 2026.8 proxy requirements](https://docs.goauthentik.io/releases/2026.8/#forwarded-headers-are-now-restricted-to-trusted-proxies)

| Setting | Current | At cutoff |
| --- | --- | --- |
| `OIDC_ISSUER`, web and worker | `https://account.reyuugames.com/application/o/pawket/` | `https://account.reiyuu.com/application/o/pawket/` |
| `OIDC_ACCOUNT_PORTAL_URL`, web | Old account origin | `https://account.reiyuu.com/if/user/` |
| vFurst `AUTH_AUTHENTIK_ISSUER` | `https://account.reyuugames.com/application/o/vfurst/` | `https://account.reiyuu.com/application/o/vfurst/` |
| Authentik OAuth redirects and backchannel logout | Registered on the Pawket and vFurst app hosts | Same registered URLs |

## 1. Add the operator-controlled issuer transition

- [x] Add `packages/identity/tests/oidc-issuer-change.integration.test.ts` with a real PostgreSQL test using the original cutover marker, active owner and member mappings, a live session, unfinished callback and a revocation fence. Assert dry-run leaves rows intact. Apply the forward change and prove an existing subject can mint a session for the new issuer with the same Pawket IDs. Check stale sessions and callbacks fail, previous auth state is consumed, and the old issuer and legacy credentials cannot mint a session. Test destination collision, missing owner mapping, serialized duplicate requests, a retry after an abort, and the reverse transition before public reopening.
- [x] Add `identity_oidc_issuer_changes` in `packages/database/src/schema/identity-oidc.ts`, its exports and a new Drizzle migration. Each append-only receipt records a sequence ID, operation reference, from/to issuer, release revision, operator and evidence references, and time. With the original cutover marker present, the deferred session guard uses the marker's client ID and the newest issuer transition or the original marker when there is no transition. It also checks the stored OIDC transaction against the active transition so a revoked session cannot be reactivated after either direction. Verify the additive migration with the original cutover integration suite.
- [x] Add `performOidcIssuerChange(db, input)` in `packages/identity/src/oidc-issuer-change.ts`. Validate the exact approved old/new issuer pair, unchanged client and policy revision, release revision, and a unique operation reference. A read-only dry run reports counts. Apply requires release-bound confirmation and a stopped-runtime attestation. Lock the affected identity tables, recheck inputs, validate the active/verified owner mapping and destination emptiness, then revoke scoped sessions and expire in-flight auth artifacts. Preserve historical evidence and synchronize revocation fences for the same client and unchanged subject/SID namespaces. Move the existing account rows by changing only issuer and update timestamp. Append the receipt and audit event in the same transaction. A repeated current operation returns the committed result. An older operation reference after an inverse move fails.
- [x] Add `scripts/change-oidc-issuer.ts` and package its output in `scripts/tsup.config.ts` and the web target in `Dockerfile`. Validate options and the exact image build SHA, use the existing server DB/provider configuration, and return bounded diagnostics and row counts. Finalize with a separate receipt after verifying the old route has been retired. Reject inverse operations after that receipt. Check the bundled CLI and run `pnpm verify` plus `pnpm test:browser:auth-sso` against an isolated database and synthetic IdP fixture.

## 2. Update account links and rehearse deployment

- [x] Update `scripts/probe-authentik.mjs` for the exact new origin and existing test-client path. Keep loopback and exact-origin protections. Update the `img src` in `deploy/authentik/templates/reyuugames/account_confirmation.html` and `password_reset.html`. Keep the public logo on the existing Authentik static branding mount. Update both Pawket HTML files and all three live templates in the shared vFurst presentation bundle, including its base email template. Verify the new account hostname serves the public PNG and render the templates in both containers.
- [x] Document the operator flags, evidence, maintenance and cancellation sequence in the [Reiyuu Account cutover runbook](../../ops/runbooks/reiyuu-account-cutover.md#same-instance-account-domain-change). Update the branding runbook for the new host and retain the old host as the historical identity issuer in the original cutover record.
- [ ] Confirm live provider, brand, source, relying-party and outpost settings in Authentik, trusted proxy settings on `2026.8.4`, independent owner and service access, and recoverable backups of both databases. Confirm DNS zone and Turnstile access. Prepare the new route and TLS ahead of traffic switch. Verify both hosts' signed subjects for controlled existing identities, expected audience, discovery/JWKS, real test-email paths, TOTP, new passkey and backchannel logout. Resolve any existing passkey-only users or pending inactive enrollments through an approved pre-cutoff path. Keep fixtures, tokens and private account details out of Git.

The owner approved Next.js 16.4.5 for release verification and confirmed vFurst in this window.
vFurst production health and Coolify both reported revision `3fdacd7`. Staff accounts are keyed by the
`authentik` provider and subject. Its existing Authentik provider derives the subject from a hashed user ID
on the same instance. The environment change forces staff to sign in again because the session validator
compares the issuer with runtime configuration. Portal authentication uses its own account store.
Keep the current vFurst revision for the config-only deploy and verify an existing staff user's access.

Local verification on 2026-11-18 covered 2,140 unit tests, 45 targeted PostgreSQL tests and seven synthetic
SSO browser tests. The Next.js 16.4.5 build and CLI bundle passed. The existing Authentik static logo
returned HTTP 200 with the original PNG bytes on the new domain. Isolated restores of both live
backups passed. The embedded outpost and three persisted email templates use the new domain. Both containers
rendered eight synthetic emails. On 2026-11-19 ICT the owner identified the account with only an old-domain
passkey as a disposable vFurst test identity and accepted that it may lose access. The release gate passed and
Pawket additive release `fb94991` deployed. Temporary Cloudflare rules permitted the operator to reach both
production sign-ins while an independent client was blocked. The forward change moved two Pawket mappings and
revoked two sessions. The operator opened Pawket security with an owner session on the new issuer. vFurst
revision `3fdacd7` reached the new Authentik host for fresh staff MFA. Pending operator TOTP, the pre-retirement
inverse restored both issuers and reopened public sign-ins before route retirement.

The retry completed on 2026-11-19 ICT. Start with vFurst staff verification so Pawket can stay public while the
owner completes TOTP. vFurst `3fdacd7` opened its platform console and Pawket `fb94991` opened its security page
with a new owner session. The forward receipt moved two Pawket mappings under `reyuu-domain-20261119-retry-1-forward`.
The old HTML and both old discoveries returned 503 while their DNS record still resolved. Both new discoveries
returned 200 with exact issuers. The finalized receipt `reyuu-domain-20261119-retry-1-final` was written at 02:05 ICT.
Cloudflare removed the old A record and the old Turnstile hostname. Independent public checks returned 200 for both
sign-in pages, health matched both revisions and automatic deployment settings were restored. The overlay source
merged as vFurst `887b263`. Live delivery of a test email, enrollment of a new passkey and live backchannel logout
were outside the observed production smoke. The release verification included synthetic SSO, and the server and
worker rendered template previews.

A follow-up check confirmed the old hostname returned NXDOMAIN and its Coolify and Traefik routes were gone.
The Pawket worker was recreated on `fb94991` to clear a stale portal URL inherited by the old container.
The new worker was healthy and no environment values referenced the old hostname.

## 3. Switch production in the approved window

- [x] Pin the checked production base and verified release. Set Coolify to manual deployments and deploy the additive migration with the old env. Verify readiness and revision. Confirm proxy and OAuth source callbacks are ready for the new host. Drain authenticated writes and stop web/worker. Use the verified one-off release image on the Pawket database network to dry-run the CLI, check counts and owner continuity, and apply the forward change.
- [x] Configure the new issuer and portal in Coolify, sync Pawket web/worker and provision revised Authentik email templates. Set the vFurst issuer and redeploy its currently running revision in the same window. Keep public sign-in paused while Pawket and vFurst health/revision and owner-driven controlled sign-ins run. On failure while the old route is still installed, drain the candidate and apply the rehearsed inverse under a new operation reference, restore the previous settings for both apps and the Authentik templates, then verify owner access.
- [x] Move the branded HTML Traefik router to the new host and remove the old Coolify domain before reopening public sign-in, then retire the old DNS and old upstream/Turnstile references as applicable. Check the old hostname with a browser HTML request and an OIDC discovery request while its DNS still resolves. Confirm the new one presents the expected TLS and issuer. Write the finalization receipt and reopen public sign-in. Handle subsequent failures on the new domain with a compatible release or forward fix. Update the live account-system row in `docs/progress/current-status.md` after the switch. The repo's normal health/revision checks and owner-driven smoke apply to this rollout. Full production audit coverage follows the increment schedule.
