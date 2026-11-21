# Astralyth Account branding

The shared account portal runs on Authentik at `https://account.astralyth.org`.
Use the [Astralyth Account cutover](reiyuu-account-cutover.md#astralyth-account-domain-change)
for Pawket's database and OIDC steps.

## Install

1. Record Authentik's active Brand and verify one default applies to the Astralyth hostname. Keep
   the presentation snapshot and template backups on the existing persistent volumes for recovery.
2. Install the shared [vFurst presentation bundle](https://github.com/kazeous/vFurst/tree/staging/ops/authentik/branding)
   on the existing `/templates` and public static mounts. The bundle sets the Brand title and
   wordmark, in-flow and fallback pages, email subjects and templates, and the default TOTP label.
   Keep the existing mount paths and provider and stage bindings. The two Pawket blueprints in
   `deploy/authentik/` carry the same email subjects for fresh installations.
3. Set the sender display name to `Astralyth Account` in the existing `AUTHENTIK_EMAIL__FROM`
   on both runtimes. Preserve its address and the SMTP transport. Restart the server and worker.
   Check the exact HTML router host and the static wordmark and icon on the new origin.

## Verify

- In a private window, verify the new title and wordmark on sign-in, enrollment, reset and
  `/if/user/`. Check that the footer, favicon, startup and error surfaces render as expected.
- Run the bundle's synthetic mail render on both Authentik runtimes. Check the sender, subject,
  HTML and plain text, and link origin. Use a test inbox for delivery and flow completion.
- Verify the name in a fresh TOTP enrollment. Existing authenticator labels were stored on enrollment.
- Verify Pawket and vFurst freshly sign in through the new portal and their account links point there.

## Rollback and upgrades

Before cutover finalization, restore the saved presentation fields, sender and persistent files
if the account cutover rolls back. After finalization, use the saved presentation state to fix
branding on the active Astralyth domain. Recheck the bundle's verification after Authentik upgrades
because the flow templates and footer selectors depend on upstream markup.
