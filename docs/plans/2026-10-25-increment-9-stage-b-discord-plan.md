# Increment 9 Stage B — Discord Direct Messages Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

Status: B1–B8 owner-confirmed 25/10/2026 as recommended ("I approve your recommendation for decisions"; recorded in `docs/decisions/active-decisions.md`). Build approved 25/10/2026: the owner asked for the Codex build prompt. Execution is subagent-driven, one task per round: Codex implements one task with no git writes; Claude reviews it, verifies it and commits it on `claude/i9-stage-b-discord` (from `793b591`) before the next task starts.

**Goal:** A signed-in user can link a Discord account from `/settings/notifications`, choose which notice categories also arrive as a Discord direct message, and receive a minimal DM (category, one generic line, a Pawket link) for those notices, behind `NOTIFICATIONS_DISCORD_MODE=disabled`.

**Architecture:** Stage B extends `@pawket/notifications` with a `discord/` folder: a fetch-based Discord REST client, a link service (OAuth with `state` and PKCE, server join, token revocation), a delivery enqueuer called from the Stage A materializer and reminder transactions, and a sender the worker runs every 5 seconds. Three new tables hold links, link attempts and deliveries. Email and in-app behaviour do not change; Discord is an extra channel that can be lost without affecting any domain or Stage A state.

**Tech Stack:** TypeScript, Next.js 16 App Router, Drizzle ORM and drizzle-kit, PostgreSQL 18, BullMQ/Valkey worker, Vitest, Playwright, zod, Node global `fetch`, Discord HTTP API v10.

**Spec:** `docs/plans/2026-10-12-increment-9-notifications-design.md` (owner-approved 12/10/2026), Stage B: §2 N6 and N9, §3 Stage B, §5.2, §11, §12, §15, §16 Stage B row. Builds on the merged Stage A (`docs/plans/2026-10-12-increment-9-stage-a-notifications-plan.md`, PR #41) and its binding rulings in `docs/decisions/active-decisions.md` (P1–P9, R7–R14).

## 0. Decisions (B1–B8, owner-confirmed 25/10/2026 as recommended)

Reading the spec against the merged code and current Discord documentation found places where the spec conflicts with itself or with Discord, or is silent. Each row has a recommended default that the tasks assume.

| # | Question | Recommended default |
| --- | --- | --- |
| B1 | Where does the bot token live? §15 says "worker-only", but adding a user to the server needs the bot token **and** the user's access token in one call, and N9 forbids storing the access token, so the worker cannot do the join. | The web also holds the bot token. It uses it only for the join at link time and the "send a test message" button. The worker uses it for DMs. The web already holds the database credentials and the PII keyring, so this adds little risk. The client secret stays web-only. After the join, the access token is revoked (stronger than discarding it). *Alternative:* drop `guilds.join` and show an invite link instead. That keeps the bot token worker-only but changes N9 and adds a manual step for users. |
| B2 | Where are Discord category choices stored? In `notification_preferences` a row means "off", but Discord must default to off. | On the link row, as `categories text[]` (opt-in). Unlinking deletes the choices, and a new link starts with every category off. The email opt-out rows are unchanged. |
| B3 | Which categories can go to Discord? | `orders`, `messages`, `deliveries`, `disputes_refunds` only. Excluded: `moderation` (§15: enforcement notices never go to Discord), `owner_queue` (§3: owner notices go only in-app and by email), `account` (security), and `tips`. Tips are excluded because a guest can create tip requests freely: tip DMs would let anyone make the bot DM a creator over and over, and Discord could block the bot for it. |
| B4 | Which link does a DM carry? Deep links contain order and case UUIDs, and §15 forbids order references on Discord. | Always `{APP_BASE_URL}/notifications` (the inbox). The test message links to `/settings/notifications`. |
| B5 | Where are OAuth `state` and the PKCE verifier kept between start and callback? | A third Stage B table, `notification_discord_link_attempts`, modelled on `identity_oidc_transactions`: hashed state, hashed browser binding, encrypted verifier, 10-minute expiry, claimed before Pawket contacts Discord. PKCE S256 is always sent. Discord documents PKCE only for its Social SDK, not for the web authorization-code grant, so the owner's rehearsal confirms Discord accepts it. |
| B6 | Can one Discord account link to two Pawket accounts? | No. A Discord account links to at most one Pawket account. A second Pawket account trying the same Discord account gets `in_use`: nothing is stored and it is not added to the server. |
| B7 | How are DMs paced and retried? | Delivery rows are written in the same transaction as the notice, only for an active link with that category on. One worker loop sends at most 10 per run, one run every 5 s (at most 2 DMs per second; production runs one worker). A 429 waits `retry_after` and pauses the loop. Error 50007 marks the link `unreachable` and skips that user's pending deliveries. Other failures get 5 attempts, with backoff doubling from 60 s to a cap of 1 h. Deliveries more than 24 h late, and message DMs more than 1 h past due, are dropped, never sent as a backlog. Message DMs follow §8: due 15 min after the item opens, dropped if the item is read first, at most one per order per hour. The link row also caches the user's DM channel id, so each DM channel is opened once, as Discord's warning asks. That is one more stored field than §15's "id and display name only". |
| B8 | What does the switch need? | `NOTIFICATIONS_DISCORD_MODE=enabled` requires `NOTIFICATIONS_MODE=enabled`. Web refuses to start with it enabled unless all four Discord settings are present; the worker needs only the bot token. `NOTIFICATIONS_DISCORD_API_ORIGIN` (test fake) is refused in `staging` and `production`. |

### Discord facts re-verified 25/10/2026 (spec §15 asked for this)

- Create DM ([docs](https://docs.discord.com/developers/resources/user)) still warns that DMs "should generally be initiated by a user action" and that opening many DMs quickly can get a bot rate limited or blocked. Under this plan, DMs go only to users who linked and opted in per category; each user's DM channel is opened once and cached; the rate stays at 2 per second or less.
- Error 50007 is "Cannot send messages to this user" ([codes](https://docs.discord.com/developers/topics/opcodes-and-status-codes)). Discord's docs still do not state the shared-server requirement; third-party sources agree it holds. A user can also turn off DMs from members of a server, which gives 50007 even when the server is shared, so settings show that fix. **Re-checked in production 2026-10-25:** with DMs from server members turned off Discord answers 50278 ("Cannot send messages to this user due to having no mutual guilds"), not 50007; PR #45 handles both the same way.
- Add Guild Member ([docs](https://docs.discord.com/developers/resources/guild)): `PUT /guilds/{guild}/members/{user}` with a Bot token from the same application and the user's `guilds.join` token. The bot must already be in the server and have `CREATE_INSTANT_INVITE`. Responses: 201 added, 204 already a member. With Membership Screening on, new members are added as pending, so the owner keeps screening off.
- OAuth2 ([docs](https://docs.discord.com/developers/topics/oauth2)): authorize at `https://discord.com/oauth2/authorize`; token at `https://discord.com/api/oauth2/token`, form-encoded, client authenticated by HTTP Basic; revoke at `/api/oauth2/token/revoke` (this also revokes any other tokens from the same grant). `state` is supported and recommended. PKCE is not described for the code grant (B5).
- Rate limits ([docs](https://docs.discord.com/developers/topics/rate-limits)): 50 requests per second per bot. A 429 body has `retry_after` (seconds, float) and `global`. Responses with status 401, 403 or 429 count toward 10,000 invalid requests per 10 minutes; going over gets the IP temporarily banned. So the loop stops on 401 and never retries a 403.
- Create Message ([docs](https://docs.discord.com/developers/resources/message)): `content` up to 2000 characters, `allowed_mentions: { "parse": [] }` suppresses all mentions, flag `SUPPRESS_EMBEDS` is `1 << 2`. The current page no longer says a bot must connect to the Gateway once before sending. The rehearsal's test message proves it either way; the runbook covers the fallback.

## Global Constraints

- No git writes by the implementer. Claude reviews, verifies against the real suites, and commits. Branch: `claude/i9-stage-b-discord` from `main` (`793b591` or later). Never commit the local `README.md` or `ops/clamav/clamd.conf` changes.
- New switch `NOTIFICATIONS_DISCORD_MODE` (`disabled` | `enabled`), default `disabled`, in `packages/config/src/increment-nine.ts`. Web and worker in `compose.prod.yaml` and `.env.example` set `disabled`.
- Disabled means: no Discord rows written, no sender built, `/settings/notifications` shows no Discord UI, every `/api/v1/notifications/discord/*` route returns 404 `{ code: "not_available" }`, the preferences GET has no `discord` key, and a PUT with `channel: "discord"` is 400 `invalid_request`. Stage A email and in-app behave exactly as today in both modes.
- Settings: `NOTIFICATIONS_DISCORD_CLIENT_ID` and `NOTIFICATIONS_DISCORD_GUILD_ID` (snowflake `^[0-9]{17,20}$`), `NOTIFICATIONS_DISCORD_CLIENT_SECRET` (16–256 characters, no whitespace or control characters), `NOTIFICATIONS_DISCORD_BOT_TOKEN` (50–200 characters, `^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$`), `NOTIFICATIONS_DISCORD_API_ORIGIN` (optional URL). Empty strings count as absent, as `optionalProviderValue` in `increment-two.ts` does. Do not use the retired name `DISCORD_CLIENT_SECRET` (`server-env.test.ts` asserts it stays retired). Compose gives web all four and gives the worker only the bot token. Compose uses `${VAR:-}` for every Discord setting, never `${VAR:?}`, so a deploy with the switch off needs none of them.
- Secrets and tokens never appear in rows, outbox payloads, logs, metrics, errors or HTTP responses. Stored Discord data is exactly: Discord user id, display name, cached DM channel id, categories, link state and reason, last test time.
- Discord endpoints: authorize `{origin}/oauth2/authorize`, token `{origin}/api/oauth2/token`, revoke `{origin}/api/oauth2/token/revoke`, REST `{origin}/api/v10`. `origin` is `https://discord.com` unless the local/test override is set. Redirect URI is exactly `{APP_BASE_URL}/api/v1/notifications/discord/callback`. Scopes are exactly `identify guilds.join`. Every request sends `User-Agent: DiscordBot ({APP_BASE_URL}, 1)` and times out after 10 s.
- `DISCORD_CATEGORIES = ["orders","messages","deliveries","disputes_refunds"] as const` (B3).
- DM body is exactly `{ content, allowed_mentions: { parse: [] }, flags: 4 }`. `content` is built only by `renderDiscordMessage` (Task 4).
- Fixed values (`NOTIFICATION_DISCORD_POLICY`): `linkAttemptMs: 600_000`, `linkAttemptRetentionMs: 3_600_000`, `testSpacingMs: 60_000`, `sendIntervalMs: 5_000`, `sendBatch: 10`, `leaseMs: 30_000`, `maxAttempts: 5`, `retryBaseMs: 60_000`, `retryMaxMs: 3_600_000`, `retryAfterMinMs: 1_000`, `retryAfterMaxMs: 3_600_000`, `unauthorizedPauseMs: 300_000`, `staleAfterMs: 86_400_000`, `requestTimeoutMs: 10_000`, `healthMaxAgeMs: 60_000`. Message timing reuses Stage A `digestDelayMs` and `digestSpacingMs`.
- Link, unlink, category changes and the test message are ordinary signed-in actions (no step-up). POST, PUT and DELETE keep the Stage A origin rules. The callback is a cross-site top-level GET from discord.com, so it skips the origin check; `state`, the browser-binding cookie and the session together authenticate it.
- Migration `0061_increment_9_discord.sql`, expand-only. Never edit 0000–0060.
- New readiness key `discordDelivery` goes into the expectation in `apps/web/tests/increment-three-acceptance.playwright.ts`. The new browser spec goes in `testMatch` of `apps/web/playwright.increment-six.config.ts` and in `testIgnore` of `apps/web/playwright.config.ts`.
- UI and DM copy is Vietnamese; docs and code comments are English.

Test commands (as in Stage A):

- Unit: `corepack pnpm exec vitest run --config vitest.config.ts <file>`
- Integration: `TEST_DATABASE_URL=postgresql://pawket:pawket_dev_only@127.0.0.1:5432/pawket_test corepack pnpm exec vitest run --config vitest.integration.config.ts <file>`
- Type check: `corepack pnpm -r --if-present typecheck`

## Review Focus

1. **Linking the wrong Discord account (OAuth CSRF).** A callback carrying another person's `state`, or arriving in a different session or browser, must link nothing. Otherwise an attacker could have a victim's notices sent to the attacker's DMs. Tested in Task 3 (`a callback from another session links nothing`, `a callback without the matching browser binding links nothing`, `a replayed callback links nothing and does not call Discord again`).
2. **A queued DM after the user changed their mind.** If the user unlinks, turns the category off, closes the account or reads the message item while a delivery is pending, nothing is sent. Tested in Task 5 (`unlink before send skips not_linked`, `category turned off before send skips`, `closed account skips`, `reading a message item before it is due skips read_before_send`).
3. **Discord degraded.** A 429 storm or a revoked bot token must not burn deliveries or hammer Discord into an invalid-request ban. Tested in Task 5 (`429 defers by retry_after, keeps the attempt count and pauses the sender`, `401 pauses five minutes, keeps the delivery pending and sends nothing else`, `other 4xx fails without retry`).
4. **Duplicate DMs.** Two runs, or a crash between send and record, must not double-send concurrently; a crash may cause one repeat (at-least-once). Tested in Task 5 (`two concurrent runs send each delivery once`, `an expired lease is retried`).
5. **Switch flip.** Re-enabling after a day off sends no backlog. Disabling while deliveries are pending sends nothing. Tested in Task 5 (`deliveries more than 24 hours late are skipped stale`, `disabled sender sends nothing`) and Task 4 (`no delivery while Discord is disabled`).

---

## File map

| Area | Create | Modify |
| --- | --- | --- |
| Config | `packages/config/tests/increment-nine-compose.test.ts` | `packages/config/src/increment-nine.ts`, `packages/config/src/index.ts`, `packages/config/tests/increment-nine.test.ts`, `compose.prod.yaml`, `.env.example` |
| Database | migration `0061_increment_9_discord.sql`, `packages/database/tests/notifications-discord-schema.integration.test.ts` | `packages/database/src/schema/notifications.ts`, `packages/database/src/schema/index.ts`, `packages/database/src/index.ts` |
| Notifications | `packages/notifications/src/discord/{policy,client,link-service,copy,delivery,sender}.ts` | `packages/notifications/src/{index,policy,materializer,maintenance}.ts` |
| Test support | `scripts/testing/fake-discord-server.mjs` | — |
| Worker | — | `apps/worker/src/{notification-wiring,worker-runtime,worker-health,index}.ts`, `packages/observability/src/metrics.ts`, `ops/alerts/pawket.rules.yml`, `ops/alerts/pawket.rules.test.yml`, `ops/runbooks/notifications.md` |
| Web | `apps/web/src/app/api/v1/notifications/discord/{link,callback,test}/route.ts`, `apps/web/src/ui/notifications/discord-link-panel.tsx` | `apps/web/src/platform/{notification-http,runtime}.ts`, `apps/web/src/app/settings/notifications/page.tsx`, `apps/web/src/ui/notifications/{notification-preferences.tsx,notification-client.ts}` |
| Tests | `apps/web/tests/notifications-discord.playwright.ts`, unit and integration files named per task | `apps/web/tests/notification-http.test.ts`, `apps/web/playwright.config.ts`, `apps/web/playwright.increment-six.config.ts`, `apps/web/tests/increment-three-acceptance.playwright.ts` |

---

### Task 1: Switch, settings and tables

**Files:**
- Create: `packages/config/tests/increment-nine-compose.test.ts`, migration `0061_increment_9_discord.sql`, `packages/database/tests/notifications-discord-schema.integration.test.ts`, `packages/notifications/src/discord/policy.ts`
- Modify: `packages/config/src/increment-nine.ts`, `packages/config/src/index.ts` (pass `APP_ENV`), `packages/config/tests/increment-nine.test.ts`, `compose.prod.yaml`, `.env.example`, `packages/database/src/schema/{notifications,index}.ts`, `packages/database/src/index.ts`, `packages/notifications/src/{index,policy}.ts`

**Interfaces:**
- Produces in `increment-nine.ts`: the six settings in Global Constraints added to `incrementNineEnvShape`; `type NotificationsDiscordMode = "disabled" | "enabled"`; `resolveIncrementNineEnv(parsed & { COMMISSION_PAYMENTS_MODE; APP_ENV })` additionally refuses `NOTIFICATIONS_DISCORD_MODE=enabled` without `NOTIFICATIONS_MODE=enabled` (field `NOTIFICATIONS_DISCORD_MODE`, reason `requires NOTIFICATIONS_MODE=enabled`) and refuses `NOTIFICATIONS_DISCORD_API_ORIGIN` when `APP_ENV` is `staging` or `production` (reason `is only allowed in local and test`). Whether the secrets are present is checked by service wiring (Tasks 3 and 5), the same way as SMTP.
- Produces in `schema/notifications.ts`: `DISCORD_CATEGORIES`; `DISCORD_UNREACHABLE_REASONS = ["dm_closed","server_join_failed","account_missing"] as const`; `DISCORD_DELIVERY_STATES = ["pending","sending","sent","skipped","failed"] as const`; `DISCORD_DELIVERY_FAILURES = ["unreachable","rejected","retry_limit","not_linked","category_off","account_closed","read_before_send","stale"] as const`; tables `notificationDiscordLinks`, `notificationDiscordLinkAttempts`, `notificationDiscordDeliveries`.
- Produces in `discord/policy.ts`: `NOTIFICATION_DISCORD_POLICY` (frozen, values in Global Constraints); `type NotificationsDiscordMode` declared locally; `type DiscordCategory`; `type DiscordUnreachableReason`; `isDiscordCategory(value: unknown): value is DiscordCategory`. `NotificationError` codes gain `"rate_limited"`.

**Schema (0061):**
- `notification_discord_links`: `user_id text pk fk identity_users restrict`, `discord_user_id text not null unique` (snowflake check), `display_name text not null check char_length between 1 and 100`, `state text not null check in ('active','unreachable')`, `unreachable_reason text null check in DISCORD_UNREACHABLE_REASONS`, `categories text[] not null default '{}' check (categories <@ array['orders','messages','deliveries','disputes_refunds']::text[])`, `dm_channel_id text null` (snowflake check), `last_test_at`, `linked_at not null`, `updated_at not null`. Check: `(state = 'unreachable') = (unreachable_reason is not null)`.
- `notification_discord_link_attempts`: `id uuid pk`, `user_id text fk identity_users restrict`, `session_id text not null check char_length between 1 and 200`, `state_hash text not null unique`, `browser_binding_hash text not null`, `verifier_envelope jsonb not null`, `created_at`, `expires_at` (check `> created_at`), `claimed_at null`. Index (`expires_at`).
- `notification_discord_deliveries`: `id uuid pk`, `notification_id uuid not null unique fk notifications on delete cascade`, `user_id text fk identity_users restrict`, `state text check in DISCORD_DELIVERY_STATES`, `attempts int not null default 0 check between 0 and 10`, `available_at not null`, `lease_expires_at null`, `sent_at null`, `failure_code null check in DISCORD_DELIVERY_FAILURES`, `created_at`, `updated_at`. Checks: `(state = 'sending') = (lease_expires_at is not null)`, `(state = 'sent') = (sent_at is not null)`, `(state in ('skipped','failed')) = (failure_code is not null)`. Index (`available_at`) where `state in ('pending','sending')`. Index (`user_id`, `sent_at`) where `sent_at is not null`.

- [ ] **Step 1: Write the failing tests**
  - `increment-nine.test.ts`: `Discord mode defaults to disabled`; `Discord mode requires NOTIFICATIONS_MODE=enabled`; `the API origin override is refused in staging and production`; `empty Discord settings count as absent`; `a malformed bot token is refused without echoing it` (use the existing `expectSafeValidationError` style).
  - `increment-nine-compose.test.ts`: `web and worker ship NOTIFICATIONS_DISCORD_MODE disabled`; `only web receives the client id, client secret and guild id`; `no Discord setting uses required interpolation`.
  - `notifications-discord-schema.integration.test.ts`: `one link per Discord account` (23505); `categories outside the Discord list are refused` (`'{moderation}'` raises 23514); `unreachable needs a reason and active refuses one`; `a sending delivery needs a lease`; `deleting a notification deletes its delivery`; `attempt state hashes are unique`.
- [ ] **Step 2: Run them to verify they fail.** Expected: FAIL (settings and tables missing).
- [ ] **Step 3: Implement the settings, constants, schema and migration 0061** (`corepack pnpm --filter @pawket/database db:generate --name increment_9_discord`, then rename to `0061_increment_9_discord.sql` as earlier increments did).
- [ ] **Step 4: Run the tests, `corepack pnpm compose:validate` and `corepack pnpm docker:context:validate`.** Expected: PASS.
- [ ] **Step 5: Commit** — `feat(notifications): add the Discord notifications switch and tables`

---

### Task 2: Discord REST client and fake Discord server

**Files:**
- Create: `packages/notifications/src/discord/client.ts`, `scripts/testing/fake-discord-server.mjs`, `packages/notifications/tests/discord-client.test.ts`

**Interfaces:**
- Produces in `client.ts`:
  - `createDiscordClient(input: { origin: string; appBaseUrl: string; botToken: string; clientId?: string; clientSecret?: string; fetch?: typeof fetch; timeoutMs?: number }): DiscordClient`. The OAuth methods throw `NotificationError("dependency_unavailable")` when `clientId` or `clientSecret` is missing (the worker builds the client without them).
  - `DiscordClient = { authorizeUrl(i: { state: string; codeChallenge: string; redirectUri: string }): string; exchangeCode(i: { code: string; codeVerifier: string; redirectUri: string }): Promise<DiscordResult<{ accessToken: string }>>; currentUser(accessToken: string): Promise<DiscordResult<{ id: string; displayName: string }>>; addGuildMember(i: { guildId: string; userId: string; accessToken: string }): Promise<DiscordResult<{ added: boolean }>>; revokeToken(accessToken: string): Promise<DiscordResult<null>>; openDm(discordUserId: string): Promise<DiscordResult<{ channelId: string }>>; sendMessage(channelId: string, content: string): Promise<DiscordResult<null>> }`.
  - `DiscordResult<T> = { ok: true; value: T } | { ok: false; failure: DiscordFailure }`; `DiscordFailure = { kind: "rate_limited"; retryAfterMs: number; global: boolean } | { kind: "unauthorized" } | { kind: "cannot_dm" } | { kind: "unknown_channel" } | { kind: "unknown_user" } | { kind: "too_many_servers" } | { kind: "banned" } | { kind: "rejected"; status: number; code: number | null } | { kind: "unavailable" }`.
- Produces in `fake-discord-server.mjs`: `startFakeDiscordServer({ port = 0 } = {}): Promise<{ origin: string; requests: RecordedRequest[]; failNext(route: string, response: { status: number; body?: object; headers?: Record<string,string> }): void; close(): Promise<void> }>`. Routes: `GET /oauth2/authorize` (302 to `redirect_uri` with `code=FAKE-CODE-<n>&state=<state>`, or `error=access_denied` when scripted), `POST /api/oauth2/token` (returns `access_token: "FAKE-ACCESS-TOKEN-MARKER-<n>"`, `refresh_token: "FAKE-REFRESH-TOKEN-MARKER"`, `token_type: "Bearer"`, `expires_in: 604800`, `scope: "identify guilds.join"`), `POST /api/oauth2/token/revoke`, `GET /api/v10/users/@me`, `PUT /api/v10/guilds/:guild/members/:user` (201, then 204 for a repeat), `POST /api/v10/users/@me/channels`, `POST /api/v10/channels/:channel/messages`. When run as `node scripts/testing/fake-discord-server.mjs --port <n>` it also serves `GET /__fake/health`, `GET /__fake/requests` and `POST /__fake/fail-next` (for Playwright).

Classification, in this order: status 429 → `rate_limited`, with `retryAfterMs` taken from body `retry_after` (seconds) or the `Retry-After` header and clamped to `retryAfterMinMs..retryAfterMaxMs`, and `global` from body `global` or `X-RateLimit-Global`. Then by JSON `code`: 50007 `cannot_dm`, 10003 `unknown_channel`, 10013 `unknown_user`, 30001 `too_many_servers`, 40007 `banned`. Then status 401 → `unauthorized`; other 4xx → `rejected`; 5xx, network errors, timeouts and unparseable bodies → `unavailable`. Display name: `global_name` when it is a non-empty string, else `username`; control characters stripped, trimmed, at most 100 characters.

- [ ] **Step 1: Write the failing tests** in `discord-client.test.ts`, against the fake:
  - `authorizeUrl carries response_type code, the client id, scope "identify guilds.join", state, an S256 challenge and the exact redirect URI`
  - `exchangeCode posts form data with HTTP Basic client auth, the code, the redirect URI and the verifier`
  - `currentUser prefers global_name, falls back to username and strips control characters`
  - `addGuildMember sends "Bot <token>" and the access token, and reports 201 as added and 204 as already a member`
  - `revokeToken posts the token with token_type_hint access_token`
  - `sendMessage posts exactly { content, allowed_mentions: { parse: [] }, flags: 4 }`
  - `classifies 429 with retry_after seconds and the global flag, clamped to 1 s..1 h`
  - `classifies 50007, 10003, 10013, 30001, 40007, 401, another 4xx, 5xx and a timeout`
  - `every request sends User-Agent "DiscordBot (<appBaseUrl>, 1)"`
  - `no result or thrown error contains the bot token, client secret or access token` (stringify every result and error from the cases above)
- [ ] **Step 2: Run them to verify they fail.** Expected: FAIL.
- [ ] **Step 3: Implement the client and the fake server.**
- [ ] **Step 4: Run the tests.** Expected: PASS.
- [ ] **Step 5: Commit** — `feat(notifications): add a Discord API client and a local fake Discord server`

---

### Task 3: Link service and Discord HTTP routes

**Files:**
- Create: `packages/notifications/src/discord/link-service.ts`, `packages/notifications/tests/discord-link.integration.test.ts`, `apps/web/src/app/api/v1/notifications/discord/link/route.ts` (POST, DELETE), `.../discord/callback/route.ts` (GET), `.../discord/test/route.ts` (POST)
- Modify: `apps/web/src/platform/notification-http.ts`, `apps/web/src/platform/runtime.ts`, `apps/web/tests/notification-http.test.ts` (the row at ~117 that sends `channel: "discord"` stays a refusal only while Discord is disabled), `packages/observability/src/metrics.ts` (`discord_link` outcomes: `linked`, `unreachable`, `cancelled`, `expired`, `in_use`, `failed`, `revoke_failed`, `test_sent`, `test_failed`), `packages/notifications/src/index.ts`

**Interfaces:**
- Consumes: `DiscordClient` (Task 2); tables and `NOTIFICATION_DISCORD_POLICY` (Task 1); `hashOpaqueToken`, `encryptSensitiveField` and `decryptSensitiveField` from `@pawket/security` (verifier binding `{ recordType: "notification_discord_link_attempt", recordId, fieldName: "verifier" }`).
- Produces: `createDiscordLinkService(input: { db; mode: NotificationsDiscordMode; keyring: EncryptionKeyring; client: DiscordClient | null; guildId: string | null; redirectUri: string; now?: () => Date; random?: (bytes: number) => string }): DiscordLinkService` with
  - `start(actor: { userId: string; sessionId: string }): Promise<{ authorizationUrl: string; browserBinding: string }>`. State, verifier and binding are 32 random bytes each, base64url.
  - `complete(input: { actor: { userId; sessionId } | null; state: string | null; code: string | null; error: string | null; browserBinding: string | null }): Promise<DiscordLinkResult>`, where `DiscordLinkResult = "linked" | "unreachable" | "cancelled" | "expired" | "in_use" | "failed"`.
  - `read(userId): Promise<DiscordLinkView>`, where `DiscordLinkView = { state: "unlinked" } | { state: "active" | "unreachable"; displayName: string; reason: DiscordUnreachableReason | null; categories: Record<DiscordCategory, boolean>; testAvailableAt: string | null }`.
  - `unlink(userId): Promise<void>`; `setCategory(userId, i: { category: DiscordCategory; enabled: boolean; at: Date }): Promise<void>`; `sendTest(userId): Promise<DiscordLinkView>`.
  - Every method throws `NotificationError("not_available")` while disabled.

`complete` does these steps in order:
1. No actor, or no attempt row matching the state hash, binding hash, user and session that is unclaimed and unexpired → `expired`. A match is claimed (`claimed_at = now`) and committed before Discord is contacted.
2. `error` present → `cancelled`.
3. Exchange the code, then read `/users/@me`. A failure → `failed`.
4. If the Discord id is linked to another Pawket user → revoke the token, return `in_use`.
5. `addGuildMember`. Success → `active`. `too_many_servers` or `banned` → `unreachable` with reason `server_join_failed`. Any other failure → revoke the token, `failed`, nothing stored.
6. Revoke the token. Best effort: a failure records `revoke_failed` and the link continues.
7. Upsert the link: insert with `categories '{}'`; on a re-link, update id, name, state and reason, set `dm_channel_id` to null, and keep `categories`. A 23505 on `discord_user_id` → `in_use`. Return `linked` or `unreachable`.

The access token exists only in local variables.

`sendTest`:
1. Requires a link (`invalid_request` otherwise). `last_test_at` within `testSpacingMs` → `NotificationError("rate_limited")`.
2. Write `last_test_at` and commit first, so a failed test is throttled too.
3. Open the DM (use the cached channel, or open one and cache it). On `unknown_channel`, reopen once. Send the test message.
4. Outcomes: success → `active` with no reason. `cannot_dm` → `unreachable dm_closed`. `unknown_user` → `unreachable account_missing`. Any other failure → `dependency_unavailable`, and the link state is unchanged.

`setCategory` requires a link and a Discord category; it adds or removes the array element idempotently.

HTTP (extend `createNotificationHttpHandlers` with `discord: DiscordLinkService`; `run` gains `DELETE`):
- `discordStart` `POST /api/v1/notifications/discord/link`, body exactly `{}` → 200 `{ authorizationUrl }`. Sets the binding cookie `pawket.discord` (`__Host-pawket.discord` when secure) with `Max-Age=600; Path=/; HttpOnly; SameSite=Lax`, plus `Secure` when secure, following `oidc-http.ts`.
- `discordUnlink` `DELETE` on the same path → 204.
- `discordCallback` `GET /api/v1/notifications/discord/callback`. Reads only `code`, `state` and `error`, and skips the origin check. Always answers 303 to `/settings/notifications?discord=<result>` with `Cache-Control: no-store` and `Referrer-Policy: no-referrer`, and clears the binding cookie. Never echoes the code or state.
- `discordTest` `POST /api/v1/notifications/discord/test`, body `{}` → 200 `{ discord: DiscordLinkView }`; `rate_limited` → 429 `{ code: "rate_limited" }`.
- Preferences: GET adds `discord: DiscordLinkView` while enabled. PUT also accepts `{ channel: "discord", category: DiscordCategory, enabled }` while enabled.
- `runtime.ts`: while enabled, builds the client from the four settings and the origin. A missing setting throws at startup with the field names only.

- [ ] **Step 1: Write the failing tests**
  - `discord-link.integration.test.ts` (fake server plus database): `start stores a hashed state and an encrypted verifier and returns an authorization URL`; `a full link stores the id, display name and active state with no categories`; `no access or refresh token is stored anywhere` (scan `row_to_json(t)::text` of the three Stage B tables and `system_outbox` for `FAKE-ACCESS-TOKEN-MARKER` and `FAKE-REFRESH-TOKEN-MARKER`, and assert the fake recorded one revoke); `a callback from another session links nothing`; `a callback without the matching browser binding links nothing`; `a replayed callback links nothing and does not call Discord again`; `an expired attempt links nothing`; `access_denied gives cancelled`; `a Discord account linked to another Pawket user gives in_use and no server join`; `a join refused with 30001 links as unreachable server_join_failed`; `a join refused with 50001 stores nothing and gives failed`; `relinking keeps categories and clears the cached DM channel`; `unlink deletes the link`; `setCategory adds and removes idempotently and refuses moderation`; `sendTest succeeds and restores an unreachable link`; `sendTest with 50007 marks dm_closed`; `a second sendTest within 60 seconds is rate_limited`; `disabled mode throws not_available`.
  - `notification-http.test.ts`: `Discord routes return 404 when Discord is disabled`; `start refuses a cross-site origin and a non-empty body`; `start sets an HttpOnly SameSite=Lax binding cookie`; `callback accepts a cross-site navigation and answers 303 to /settings/notifications?discord=<result> with no-store and a cleared cookie`; `preferences GET includes discord only when enabled`; `PUT accepts a Discord category when enabled and refuses moderation`; `test returns 429 rate_limited`.
- [ ] **Step 2: Run them to verify they fail.** Expected: FAIL.
- [ ] **Step 3: Implement the service, handlers, routes and runtime wiring.**
- [ ] **Step 4: Run the tests and `corepack pnpm --filter @pawket/web build`.** Expected: PASS and a clean build.
- [ ] **Step 5: Commit** — `feat(notifications): link a Discord account for direct messages`

---

### Task 4: DM copy and delivery rows from notices

**Files:**
- Create: `packages/notifications/src/discord/copy.ts`, `packages/notifications/src/discord/delivery.ts`, `packages/notifications/tests/discord-enqueue.integration.test.ts`, `packages/notifications/tests/discord-copy-leak.test.ts`
- Modify: `packages/notifications/src/materializer.ts`, `packages/notifications/src/maintenance.ts`, `apps/worker/src/notification-wiring.ts` (pass `env.NOTIFICATIONS_DISCORD_MODE`), `packages/notifications/src/index.ts`

**Interfaces:**
- Produces in `copy.ts`: `renderDiscordMessage(input: { category: DiscordCategory; actionRequired: boolean; appBaseUrl: string }): string` and `renderDiscordTestMessage(appBaseUrl: string): string`. Format: line 1 `**Pawket · {label}**`, line 2 `{line}`, with ` Việc này cần bạn xử lý.` appended when `actionRequired`; line 3 `{appBaseUrl}/notifications`. The test message is `**Pawket · Tin thử**`, then `Discord đã được liên kết. Bạn sẽ nhận thông báo Pawket tại đây theo nhóm bạn chọn.`, then `{appBaseUrl}/settings/notifications`. Draft copy, settled in the Task 6 copy audit:
  - `orders`: "Đơn đặt vẽ" / "Bạn có cập nhật mới về đơn đặt vẽ."
  - `messages`: "Tin nhắn" / "Bạn có tin nhắn mới trong một đơn đặt vẽ."
  - `deliveries`: "Bản nháp" / "Bạn có cập nhật mới về bản nháp."
  - `disputes_refunds`: "Khiếu nại và hoàn tiền" / "Bạn có cập nhật mới về khiếu nại hoặc hoàn tiền."
- Produces in `delivery.ts`: `enqueueDiscordDelivery(tx: PawketTransaction, input: { notificationId: string; userId: string; category: NotificationCategory; availableAt: Date; at: Date }): Promise<boolean>`. It inserts only when `category` is a Discord category and the user's link is `active` with that category in `categories`; `on conflict (notification_id) do nothing`.
- Changes: `createNotificationMaterializer`, `createNotificationMaintenance` and `writeNotice` take `discord?: NotificationsDiscordMode` (default `"disabled"`). `writeNotice` enqueues with `availableAt = at` after a created item, whatever happens to its email. `collapseMessage` enqueues with `availableAt = at + digestDelayMs` only when it inserted a new item (collapsed messages add none).

- [ ] **Step 1: Write the failing tests**
  - `discord-copy-leak.test.ts`: for every Discord category × `actionRequired`, the content is under 2000 characters, ends with `{appBaseUrl}/notifications`, and contains no UUID (`/[0-9a-f]{8}-[0-9a-f]{4}-/i`), no `@everyone`, `@here` or `<@`, and none of the Stage A markers (`MARKER-MESSAGE-BODY`, `MARKER-FILE.png`, `9704229999999999`, `MARKER-REPORTER`, `MARKER-OWNER-REASON`, `MARKER-DISPLAY-NAME`); `renderDiscordMessage refuses a non-Discord category`.
  - `discord-enqueue.integration.test.ts`: `no delivery while Discord is disabled`; `an active link with orders on gets one delivery per order notice`; `a new link with no categories gets no delivery`; `an unreachable link gets no delivery`; `moderation, owner_queue, tips and account notices never get a delivery` (link with all four Discord categories on; one notice of each excluded category); `a message item gets one delivery due 15 minutes later and collapsed messages add none`; `a reminder notice gets a delivery`; `replaying an event adds no second delivery`; `an action-required notice with Discord on still queues its email`; `a closed account gets no delivery`.
- [ ] **Step 2: Run them to verify they fail.** Expected: FAIL.
- [ ] **Step 3: Implement the copy, the enqueuer and the materializer and maintenance hooks.**
- [ ] **Step 4: Run the tests and the existing `packages/notifications/tests` suites.** Expected: PASS, and Stage A results unchanged.
- [ ] **Step 5: Commit** — `feat(notifications): queue Discord direct messages for opted-in categories`

---

### Task 5: Sender, worker loop, retention, readiness, alert and runbook

**Files:**
- Create: `packages/notifications/src/discord/sender.ts`, `packages/notifications/tests/discord-sender.integration.test.ts`, `packages/notifications/tests/discord-retention.integration.test.ts`
- Modify: `packages/notifications/src/maintenance.ts` (retention), `apps/worker/src/notification-wiring.ts`, `apps/worker/src/worker-runtime.ts`, `apps/worker/src/worker-health.ts`, `apps/worker/src/index.ts`, `packages/observability/src/metrics.ts` (operation `discord`: `sent`, `deferred`, `skipped`, `failed`, `retried`, `rate_limited`, `unauthorized`; worker scan `discord_delivery`), `ops/alerts/pawket.rules.yml` and `pawket.rules.test.yml` (`PawketDiscordDeliveryStale`, same shape as `PawketNotificationScanStale`, runbook `ops/runbooks/notifications.md`), `ops/runbooks/notifications.md`, `apps/web/tests/increment-three-acceptance.playwright.ts` (`discordDelivery: "not_configured"`), worker health and startup tests

**Interfaces:**
- Consumes: `DiscordClient` (Task 2), `renderDiscordMessage` (Task 4).
- Produces: `createDiscordSender(input: { db; mode: NotificationsDiscordMode; client: DiscordClient | null; appBaseUrl: string; now?: () => Date; batch?: number; onFailure?: (f: { deliveryId: string } | { kind: "unauthorized" }) => void })`, returning `runOnce(): Promise<DiscordSendResult>`, where `DiscordSendResult = { sent: number; deferred: number; skipped: number; failed: number; retried: number; pausedUntil: Date | null; pauseReason: "rate_limited" | "unauthorized" | null }`. The pause is held in the sender instance; while paused, or while disabled, `runOnce` sends nothing.
- Worker: `DiscordWorkerConfiguration = { mode; createSender(db, onFailure) }` on `StartWorkerOptions.discord`. The worker builds the client with only the bot token and refuses to start with the switch enabled and no token.

Per delivery, up to `batch` per run, one at a time:
1. **Claim** (own transaction, `FOR UPDATE SKIP LOCKED`, oldest `available_at` first). A row qualifies when `state = 'pending'` and `available_at <= now`, or when `state = 'sending'` and `lease_expires_at <= now`. Read the notice, the link and the user's `access_status`, then check in order:
   - account closed → `skipped account_closed`;
   - no link → `skipped not_linked`;
   - link `unreachable` → `skipped unreachable`;
   - category not in `categories` → `skipped category_off`;
   - message item (`collapse_key` not null): read → `skipped read_before_send`; more than `digestSpacingMs` past due → `skipped stale`; another delivery of that user and collapse key sent within `digestSpacingMs` → `available_at = that sent_at + digestSpacingMs` (deferred);
   - other notice more than `staleAfterMs` past due → `skipped stale`;
   - `attempts >= maxAttempts` → `failed retry_limit`;
   - otherwise mark it `sending`, add one to `attempts`, set `lease_expires_at = now + leaseMs`.
2. **Send** outside any transaction: use the cached DM channel, or `openDm` and cache the channel id, then `sendMessage`.
3. **Record** with an ownership guard (`id`, `state = 'sending'`, the claimed `attempts`):
   - ok → `sent`;
   - `rate_limited` → back to `pending`, attempts minus one, `available_at = now + retryAfterMs`, pause the sender for the same time, stop the run;
   - `unauthorized` → back to `pending`, attempts minus one, `available_at = now + unauthorizedPauseMs`, pause, report `{ kind: "unauthorized" }`, stop the run;
   - `cannot_dm` → `failed unreachable`, link `unreachable dm_closed`, and the user's other pending deliveries `skipped unreachable`;
   - `unknown_user` → the same with reason `account_missing`;
   - `unknown_channel` → clear `dm_channel_id`, back to `pending` with `available_at = now`;
   - `rejected` → `failed rejected`;
   - `unavailable` → `failed retry_limit` at `maxAttempts`, else `pending` with `available_at = now + min(retryBaseMs × 2^(attempts−1), retryMaxMs)` (retried).

A database error on one delivery is counted, reported by `deliveryId`, and the batch continues.

- Retention (in the Stage A `retention()` step, whichever Discord mode is set): delete attempts with `expires_at < now − linkAttemptRetentionMs`, and links whose user is `closed`, at most one batch of each per pass. Deliveries go with their items by cascade.
- Worker loop: every `sendIntervalMs`, one run in flight, drained on shutdown, same shape as `runNotificationMaintenanceIfDue`. Health `discordDelivery: "up" | "down" | "not_configured"`: `not_configured` while disabled; `up` when a run completed within `healthMaxAgeMs` and the sender is not paused as `unauthorized`; otherwise `down`. Overall readiness does not depend on it (R13).
- Runbook (new "Discord (Stage B)" section):
  - what the switch gates;
  - owner setup: create the application and bot (no privileged intents); invite the bot to the chosen server with only Create Instant Invite (permissions `1`); keep Membership Screening off; register the exact redirect URI; set the four settings in Coolify with build-time availability, as for `OIDC_*`, before the change that enables the switch;
  - the rehearsal: link, test message, one real notice;
  - reading metrics and the stale alert;
  - 401 means a revoked or rotated bot token: rotate it in both services;
  - the invalid-request ban: never loop on 401 or 403;
  - if the first test message fails with 40001, connect the bot to the Gateway once;
  - disabling is safe at any time.

- [ ] **Step 1: Write the failing tests**
  - `discord-sender.integration.test.ts` (fake server plus database): `sends a due delivery once and caches the DM channel`; `two concurrent runs send each delivery once` (two connections; the fake counts messages); `an expired lease is retried`; `429 defers by retry_after, keeps the attempt count and pauses the sender`; `401 pauses five minutes, keeps the delivery pending and sends nothing else`; `50007 marks the link dm_closed, fails the delivery and skips the user's other pending deliveries`; `10003 clears the cached channel and the retry opens a new DM`; `5xx retries with doubling backoff and fails after five attempts`; `other 4xx fails without retry`; `unlink before send skips not_linked`; `category turned off before send skips`; `closed account skips`; `reading a message item before it is due skips read_before_send`; `a second message burst within the hour is deferred to one hour after the last DM`; `deliveries more than 24 hours late are skipped stale`; `a message delivery more than an hour past due is skipped stale`; `disabled sender sends nothing`; `a failing delivery does not stop the batch`; `sends at most 10 per run`.
  - `discord-retention.integration.test.ts`: `attempts are deleted an hour after expiry`; `links of closed accounts are deleted`; `deletion is batched`.
  - Worker: `discordDelivery is not_configured while disabled and down after 60 seconds without success`; `the worker refuses to start Discord delivery without a bot token`; `startWorker builds no sender while disabled`.
- [ ] **Step 2: Run them to verify they fail.** Expected: FAIL.
- [ ] **Step 3: Implement the sender, retention, worker wiring, readiness, metrics, alert and runbook.**
- [ ] **Step 4: Run the tests, `apps/worker/tests`, `corepack pnpm alerts:validate` and the increment-three readiness test.** Expected: PASS; one more alert than before.
- [ ] **Step 5: Commit** — `feat(worker): send Discord direct messages with rate limits and retries`

---

### Task 6: Settings UI, browser journeys, copy audit and docs

**Files:**
- Create: `apps/web/src/ui/notifications/discord-link-panel.tsx`, `apps/web/tests/notifications-discord.playwright.ts`
- Modify: `apps/web/src/app/settings/notifications/page.tsx` (reads `searchParams.discord`; values outside the six results are ignored), `apps/web/src/ui/notifications/notification-preferences.tsx` (a Discord switch in each Discord category card; muted "Không gửi qua Discord" on moderation and owner queue; tips and account cards unchanged), `apps/web/src/ui/notifications/notification-client.ts` (add `DELETE`), `apps/web/playwright.increment-six.config.ts` (a `webServer` entry `node ../../scripts/testing/fake-discord-server.mjs --port 4191`, URL `http://127.0.0.1:4191/__fake/health` (corrected in review from 4190, which Node fetch blocks as a Fetch-standard bad port); port 4181 gets `NOTIFICATIONS_DISCORD_MODE: "enabled"`, `NOTIFICATIONS_DISCORD_API_ORIGIN: "http://127.0.0.1:4191"` and fixed fake settings; 4182 stays disabled; the spec goes in `testMatch`), `apps/web/playwright.config.ts` (`testIgnore`), UI-regression baselines for `/settings/notifications` if covered, `ops/runbooks/notifications.md` (cross-check)
- Local docs (never committed): `docs/progress/current-status.md`, `docs/audits/open-findings.md` (copy audit), `docs/decisions/active-decisions.md` (B1–B8 as confirmed and any binding execution rulings)

**Interfaces:**
- Consumes: the Task 3 routes and `DiscordLinkView`.
- Panel states:
  - **Unlinked:** a short explanation that Pawket will add the user to its Discord server so the bot can message them, and that messages contain only the notice group and a link. Button "Liên kết Discord".
  - **Active:** "Đã liên kết với {displayName}", "Gửi tin thử" (disabled until `testAvailableAt`), "Hủy liên kết", and a note that unlinking does not remove them from the server, which they can leave themselves.
  - **Unreachable:** the fix for the reason. `dm_closed`: allow direct messages from members of the Pawket server, then press "Gửi tin thử". `server_join_failed` and `account_missing`: link again.
  - **After the callback:** a status line for each result in `?discord=`.

Journeys, each a test:
- `link, choose orders, send a test message, unlink` (through the fake: the authorize redirect returns to the callback; the fake records one DM whose content has no UUID).
- `a test message refused with 50007 shows the direct-message fix` (scripted through `/__fake/fail-next`).
- `the Discord panel is absent when Discord is disabled` (port 4182).

- [ ] **Step 1: Write the journeys and run them with Discord disabled on 4181.** Expected: FAIL (no panel; routes 404).
- [ ] **Step 2: Enable Discord for 4181 in the config and run `corepack pnpm test:browser:increment-six`** with the CI environment from `.github/workflows/verify.yml`. Expected: all increment-six tests pass, including the three new ones.
- [ ] **Step 3: Run `corepack pnpm test:ui-regression`.** Refresh only baselines whose diff was viewed and explained.
- [ ] **Step 4: Copy audit.** Check the DM copy, test message, panel and status lines for tone, consistency with the Stage A labels, and no private content. Record results and open copy decisions in `docs/audits/open-findings.md`.
- [ ] **Step 5: Full local verification:** `corepack pnpm lint`, `corepack pnpm -r --if-present typecheck`, `corepack pnpm test`, the integration suite, `corepack pnpm build`, `corepack pnpm alerts:validate`, `corepack pnpm compose:validate`, `corepack pnpm docker:context:validate`, `corepack pnpm exec playwright test --config apps/web/playwright.increment-three.config.ts`. Expected: all green.
- [ ] **Step 6: Commit** — `feat(web): let users link Discord and choose Discord notifications`

---

## Execution notes

- Execution matches I8 and Stage A (owner confirmed 25/10/2026): subagent-driven, one task per round. Codex implements one task with no git writes; Claude reviews it against this plan and the spec, runs the named suites and commits it before the next task starts. A whole-branch review follows Task 6, then a PR to `main`. Merging and enabling `NOTIFICATIONS_DISCORD_MODE` each need separate owner approval. Enabling also needs the §15 owner steps, the runbook rehearsal and `NOTIFICATIONS_MODE` already enabled.
- Release: expand-only migration 0061; worker before web; the switch ships disabled. Rollback is a compatible image; Stage B rows can stay.
- Rulings made during execution go into `docs/decisions/active-decisions.md` (only those that bind later work) and the status file. No separate ledger.

## Gaps found while planning (not in this plan)

- The spec's "bot token worker-only" (§15) and "preferences rows with channel `discord`" (§5.2) are replaced by B1 and B2 (confirmed 25/10/2026). The spec text is left as approved; these rows record the change.
- Pending deliveries for a user whose link becomes `unreachable` are dropped, not replayed after a successful test message. A fixed link only receives notices created after the fix.
- Tip notices on Discord (B3) would need abuse controls on guest tip creation first; deferred.
