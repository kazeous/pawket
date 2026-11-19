# reyuuGAMES Account branding

Users see "reyuuGAMES Account". The account-domain cutover targets authentik 2026.8.4 at
`https://account.reiyuu.com`. Use the [account-domain section of the Reiyuu Account cutover runbook](reiyuu-account-cutover.md#same-instance-account-domain-change) for the Pawket database and OIDC steps.

## Preconditions

- The authentik server and worker both mount persistent `/data` and
  `/templates` volumes. Authentik stores local uploads in `/data/media` and
  serves them through short-lived `/files` URLs. Both containers need access to
  the email templates.
- Record the current brands before changing anything:
  `ak shell -c "from authentik.brands.models import Brand; [print(b.domain, b.default, repr(b.branding_title), b.branding_logo, b.branding_favicon, repr(b.branding_custom_css)) for b in Brand.objects.all()]"`
  Continue only if there is exactly one default brand and no other brand
  whose domain matches `account.reiyuu.com`, because a matching brand would
  take precedence. The blueprint replaces `branding_custom_css`: merge any
  existing rules into `reyuugames-brand-v1.yaml` first. Keep this output for
  rollback.

## Apply

1. For a new installation, upload the logo and favicon in
   `deploy/authentik/media/public/reyuugames/` through **Customization > Files**.
   Use `reyuugames/reyuu-account-logo.png` and `reyuugames/favicon-64.png` for
   the brand's file-picker values. The production brand already uses these
   values. The hostname change alone requires no brand update.
2. Confirm `https://account.reiyuu.com/static/dist/assets/reyuugames/reyuu-account-logo.png`
   returns 200 with `Content-Type: image/png`. Authentik serves this path from
   the existing read-only mount at `/web/dist/assets/reyuugames`.
   The live presentation bundle comes from `ops/authentik/branding` in vFurst.
   Back up and update the logo URL in its `email/base.html` and both
   `reyuugames/*.html` templates on the shared `/templates` mount.
   The matching Pawket HTML templates use the same URL.
   Render the dedicated and default emails in the server and worker using
   the bundle's `verify.py` after applying the update.
3. Set the sender display name on the server and worker, keeping the existing
   address: `AUTHENTIK_EMAIL__FROM=reyuuGAMES Account <existing-address>`.
   Redeploy authentik. Never put SMTP credentials in Git.
4. Re-apply `pawket-flows-v1.yaml`, then `pawket-enrollment-v1.yaml`, in the
   same way as at cutover. Then apply `reyuugames-brand-v1.yaml`.
   Re-applying keeps the Turnstile secret (`state: created`) and the SMTP
   selection.

## Verify

Use a private window and a synthetic account, never a real user's.

- Sign-in, sign-up and reset pages, plus `/if/user/`: tab title, heading, logo
  and favicon show reyuuGAMES. No "authentik" is visible, including the flow
  footer.
- Sign-up and reset emails arrive from "reyuuGAMES Account" with the
  reyuuGAMES subject, logo and link. Nothing mentions authentik, and each link
  completes its flow.
- A new TOTP enrollment appears as "reyuuGAMES Account" in the authenticator
  app.
- Pawket `/sign-in` and `/settings/security` name the reyuuGAMES account.

## Rollback

Restore the recorded brand fields, set the previous `AUTHENTIK_EMAIL__FROM`
and restore the previous template files. If the Pawket flow changes are also
rolled back, re-apply the previous revisions of the two Pawket blueprints. Those use
authentik's built-in templates, so they validate even without `/templates`.

## After every authentik upgrade

authentik's own default blueprints reset the default flows' titles to
"Welcome to authentik!" whenever an upgrade changes them, so re-apply
`reyuugames-brand-v1.yaml` and open `https://account.reiyuu.com/` in a
private window. The footer rule `:host(ak-brand-links) li:last-child` depends
on authentik's internal markup, and custom templates depend on the
`/templates` lookup. Recheck the footer, the template listing and one test
email. Known residue
that cannot be changed without replacing authentik internals: cookie and
storage names, the logo's alt text ("authentik Logo"), the static error page
footer (`if/error.html`), startup/outage pages, the admin interface, and
authenticator entries enrolled before the rename.
