# Pawket Agent Operating Agreement

## Project intent

Pawket is a creator-commerce platform for artists. Its first-release product surface is creator pages, tips, and commissions (merchandise is deferred). Payments do not depend on Stripe or a payment gateway. By owner decision (2026-11-21, `docs/plans/2026-11-21-pawket-merchant-model-design.md`) the target model is Pawket as merchant: buyers pay commissions and tips into Pawket's dedicated company account, SePay on that account confirms payments, and creators accrue an earnings balance they withdraw to their own verified account. Until Increment 15 is switched on, the interim direct model applies: buyers pay the artist's own QR details directly.

## Working phase: one increment at a time (discovery, spec, plan, build)

Increments 1–8 Stage A are built and merged with every commerce switch disabled; Increment 8 Stage B, 9 and 10 remain (see `docs/plans/current-plan.md`). Each increment runs discovery, an approved spec, an approved plan, then build.

- Do not implement product code until the increment's design and plan have been reviewed and explicitly approved by the project owner.
- Before approval, work only on discovery, product boundaries, architecture options, specifications, plans, progress notes, and audits.
- Never enable a commerce switch without the owner's recorded approval. By owner decision (2026-10-07), production audits are deferred to the very end, after every increment; until then each deploy gets only the usual health and revision check.
- Ask for approval before moving from an approved specification to an implementation plan, and again before beginning implementation when the approved plan requires a material product choice.
- Prefer the smallest viable scope and record deferred ideas instead of silently expanding the MVP.

## Project documentation

- Store working project material under `docs/`. Read `docs/README.md` first; it indexes everything.
- Each section has one living file. Update it in place instead of adding per-task notes, handoffs, ledgers, logs or PR-body drafts:
  - `docs/progress/current-status.md`: where `main` and production are, increment table, next actions, open owner steps, testing backlog, follow-ups.
  - `docs/plans/current-plan.md`: product boundary and remaining work. Approved specs and implementation plans sit beside it and are kept after their increment is built and merged, for the final audit and later fixes (owner decision 2026-10-12).
  - `docs/audits/open-findings.md`: production audit coverage and open findings, with environment, revision, time, evidence and severity. Keep local and production results separate.
  - `docs/decisions/active-decisions.md`: product and architecture decisions still in force, with rationale. Drop superseded or finished ones.
- Record meaningful product decisions in `active-decisions.md` before implementation, and say who decided and when.
- Delete other finished material (notes, ledgers, drafts that were published) when an increment completes; keep specs and plans. Keep the folder small; no raw verification logs, screenshots or CI dumps (`docs/audits/` itself must stay, because tracked Playwright tests write screenshots there).
- Write specs, plans, audits and decisions in English; Vietnamese only for UI/UX copy.
- Before deleting uncommitted material under `docs/`, take a zip backup outside the repo first; Git cannot recover untracked files or uncommitted edits.
- Owner decision (2026-10-29): the repository is private, and `docs/` and this `AGENTS.md` are tracked in Git. Keep secrets, personal payment data, production exports, generated audit screenshots and local agent workspaces out of commits. Never force-add ignored files.

## Git and go-live authorization

- The project owner explicitly authorizes agents to create focused commits and push them to the configured upstream branch without requesting confirmation for every commit or push.
- A push may trigger the owner's go-live system and production build. Treat every push as a deployment-affecting operation.
- Before pushing, verify the current branch, upstream, diff, and relevant checks. Do not push unrelated user changes, secrets, local-only artifacts, or known-broken work.
- Keep commits narrow, descriptive, and reversible. Do not rewrite shared history or force-push unless the project owner explicitly requests it for that specific operation.
- If verification fails, production impact is uncertain, or the remote/branch does not match the expected target, stop and report the blocker rather than pushing.

## Parallel local and production audit

- After an authorized product change is pushed and deployed, local verification and production audit may proceed in parallel.
- Keep local and production findings separate under `docs/audits/`, with environment, revision/commit, time, evidence, and severity recorded.
- Production auditing is read-only unless the project owner explicitly authorizes a production mutation.
- A successful production build is not proof of correctness; verify critical user flows independently.

## Security and privacy boundaries

- Never commit secrets, credentials, private keys, payment tokens, raw webhook secrets, personal payment data, or production exports.
- Never expose a seller's private banking data beyond the fields they explicitly publish for receiving payment.
- Creator balances under the merchant model are money Pawket owes the creator, never a wallet: no top-ups, no user-to-user transfers, no spending on Pawket, withdrawals only to the creator's own proven account. No merchant switch turns on before the lawyer, accountant, backup and bank-account gates in the merchant-model design pass.
- Do not invent other custody, escrow, stored-value or automatic fund movement beyond the approved merchant-model design. Any such change requires a separate legal, compliance, security, and product review.
- Creator identity data (identification numbers, addresses, verified names) is encrypted, owner-only, revealed with step-up and logged, and never public.
- Treat payment confirmation as untrusted input until the approved design defines verification and reconciliation behavior.
- Prefer least privilege, explicit authorization, auditable state transitions, and idempotent payment-event processing.

## Change discipline

- Preserve user-authored and unrelated workspace changes.
- Do not run destructive Git or filesystem operations without explicit authorization.
- Record meaningful product decisions before implementation.
- Verify work in proportion to risk before declaring it complete or pushing it.
