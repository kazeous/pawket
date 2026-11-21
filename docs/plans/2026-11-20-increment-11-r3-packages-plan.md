# Increment 11 R3 — package card, package page, package browse: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

Status: **approved by the owner as written, 2026-11-20** ("Duyệt plan R3"), including the nine agent calls, the copy
table and the visual-pass list below.

**Goal:** Give commission packages the art-first treatment: a package card (creator page, home, `/packages`), a two-column
package page with a pinned price panel, a cross-creator `/packages` browse, a home "Gói commission đang nhận" section and a
"Commission" header link. All of it shows only while `COMMISSION_INTAKE_MODE` is `enabled` (and publishing is on).

**Architecture:** The commission package service (`packages/catalog/src/commission-packages.ts`) keeps deciding which
packages are public. Its per-creator logic in `listPublic` is extracted into one function, and a new cross-creator
listing finds candidates in SQL and runs every candidate's creator through that same function, so hides, intake pauses,
restrictions, policy and capacity rules stay identical to today's per-creator endpoint. The catalog's public query gains a
batch page reader so the web app can resolve each package's sample artwork (its linked showcase) and the artist's avatar.
No migration: first publication comes from `commission_package_revisions.published_at`, served by the existing unique
index on `(package_id, revision_number)`.

**Tech Stack:** Next.js 16 App Router (server components), Drizzle over PostgreSQL 18, Vitest (unit and integration),
Playwright with axe, pnpm 11 via Corepack.

**Spec:** `docs/plans/2026-11-14-increment-11-artist-platform-redesign-design.md` sections 6.2, 6.3, 6.6, 6.7, 6.8, 6.11
(read models 3–4), 6.12 (R3), 6.13. R1 (PR #59) and R2 (PR #60) are merged and live.

## Global Constraints

- Commission UI never appears on a public page while `COMMISSION_INTAKE_MODE` is `disabled`; `/packages` is a 404 then and
  also while `CREATOR_PUBLISHING_MODE` is `disabled`.
- A package is public on `/packages` and home exactly when today's `listPublic(handle)` would return it, with the same
  `accepting`, `capacityAvailable`, `showcaseId` and `policy` values.
- Nothing the package page shows today is removed: every `CommissionTerms` field, the policy document, the brief
  instructions, the paused notice, the sign-in prompt, the report dialog, "Xem tác phẩm tham khảo" and "Xem commission của
  bạn". Terms and policy stay visible before the request form.
- `CommissionRequest`, `CommissionTerms`, the request flow, money, order, dispute and trust behaviour do not change. No
  switch, environment variable or migration.
- Status wording is today's: "Tạm ngưng nhận đơn", "Đang nhận yêu cầu", "Đã hết suất", "Nhận yêu cầu · chưa giữ suất".
- Ordering is by first publication, newest first. No ranking, no full-text search, no sold counts or ratings.
- Query parameters are validated; an invalid one gives 404, never 500.
- Images as in R2: tiles use `thumb` with `display` at 2x (`publicTileImage`), avatars `thumb`, the package gallery's main
  image `display` with `large` at 2x; explicit dimensions; `alt` from stored text (`""` for decorative avatars).
- UI copy is Vietnamese and comes from the copy table below; docs and code comments are English.
- Before writing Next.js code read the matching guide in `apps/web/node_modules/next/dist/docs/` (`apps/web/AGENTS.md`).
- Implementers make no git writes; the reviewing session runs suites and commits. Codex cannot run Playwright or reach
  PostgreSQL from its sandbox: write those tests, say they were not run, and Claude runs them.
- Work on branch `claude/i11-r3-packages` (cut from `main` at `8d0fc02`). A push may deploy; never use
  `gh pr merge --auto`; run gitleaks before pushing.

## Decisions made in this plan (agent calls, for the owner to confirm with the plan)

1. **The per-package report button leaves the creator page.** Cards link to the package page, which keeps its report
   dialog ("Báo cáo"); that is where the trust browser test reports a package today. Same move as R2 made for showcases.
2. **The request form stays below the terms** in the main column. "Gửi yêu cầu" in the price panel is a link to it
   (`#commission-request`). The form's acceptance line says the terms are "ở trên", which stays true.
   Owner decision in the visual pass (2026-11-21, "Yes, show the badge"): when the package is not accepting, the price
   panel shows the status badge ("Tạm ngưng nhận đơn", today's wording) instead of "Gửi yêu cầu".
3. **The fourth price-panel tile is "Quyền sử dụng" with a link to the full section** (the terms card that holds it, so
   the shared `CommissionTerms` component needs no anchor). Usage rights are free text; there is no short label to show.
4. **The cross-creator listing reuses the per-creator evaluation**, one short transaction per creator with today's locks,
   cached per request. To bound the cost: batches of 24 candidates and at most 48 candidates per request.
5. **Home shows accepting packages only** (up to 8, at most 2 per artist); `/packages` also lists open packages that are not
   accepting, with their badge (spec 6.8).
6. **The header gets "Commission" between "Tác phẩm" and "Nghệ sĩ"** through a new `browseCommissions` prop; `AppShell`
   still reads no environment. A small server helper gives pages both values.
7. **Cards on the creator page omit the artist line** (it is the artist's own page); home and `/packages` show it.
8. **The package gallery is server-rendered:** the linked showcase's first image large, the others as small links to the
   artwork page. No client-side gallery. A package with no linked (visible) showcase shows the artist's avatar on a
   neutral block, on the card and in the gallery.
9. **`/packages` is not added to the sitemap** in R3.

## Copy (owner to confirm or edit)

| Where | Vietnamese |
|---|---|
| Header nav | "Commission" (→ `/packages`) |
| Home section | "Gói commission đang nhận", link "Xem tất cả" |
| `/packages` | heading "Gói commission", lede "Gói nhận vẽ từ các nghệ sĩ trên Pawket. Bạn chuyển khoản thẳng cho nghệ sĩ.", chip "Tất cả", "Xem thêm gói", empty "Chưa có gói commission phù hợp." |
| Card | status (today's wording), price or "Giá theo brief", terms line "{n} ngày · {m} vòng sửa" |
| Creator page | tab "Commission · {n}"; profile column heading "Commission", badge "Đang nhận" (when any package is accepting), link "Xem tất cả" |
| Package page | trail "{artist} · Commission"; tiles "{n} ngày" / "thực hiện", "{m} vòng" / "sửa", "{k} ngày" / "duyệt bản giao", "Quyền sử dụng" / "Xem chi tiết"; button "Gửi yêu cầu"; note "Bạn chuyển khoản thẳng cho nghệ sĩ khi đơn được xác nhận. Pawket không giữ tiền."; artist row link "Xem trang" |
| Package workbench | hint under the artwork field: "Gói có tác phẩm gắn kèm sẽ dùng ảnh của tác phẩm đó trên thẻ gói và trang gói." |

## Owner visual pass (spec 6.13)

Home with intake on; `/packages` (all, one discipline, empty); creator page Commission tab and profile column; package page
for a fixed-price package, a custom-quote package and a paused one, signed in and signed out; package workbench with the
new hint; the same pages with intake off. Each at 375 and 1440 px.

## Review Focus

1. A package hidden by the owner, a suspended or restricted artist, or a paused intake: `/packages` and home must agree
   with the per-creator endpoint item for item. Pinned in Task 1 (`every listed item equals the creator's listPublic entry`).
2. Intake switched off with publishing on: no Commission link, no home section, no commission tab, `/packages` 404. Pinned
   in Tasks 2 and 5.
3. A hand-edited `?cursor=` or `?discipline=` on `/packages`: 404, never 500. Pinned in Tasks 1, 3 and 5.
4. A package linked to an artwork that is later held or removed: the card and gallery fall back to the avatar, never a
   broken image. Pinned in Tasks 1 and 2.
5. A custom-quote package (no terms): "Giá theo brief", no terms line, no tiles, and the page still shows the brief
   instructions and policy. Pinned in Tasks 2 and 4.

---

### Task 1: Cross-creator package listing and the batch page reader

**Files:**
- Create: `packages/catalog/src/keyset-cursor.ts`
- Modify: `packages/catalog/src/public-catalog-query.ts` (artwork cursor uses the shared module; add `readPublicPages`)
- Modify: `packages/catalog/src/commission-packages.ts`
- Modify: `packages/catalog/src/index.ts` (exports)
- Create: `packages/catalog/tests/public-package-browse.integration.test.ts`
- Modify: `packages/catalog/tests/public-artwork-feed.integration.test.ts` (one `readPublicPages` test)

**Interfaces:**
- Produces:

```ts
// keyset-cursor.ts
export function encodeTimeCursor(tag: string, at: Date, id: string): string;  // base64url of JSON [tag, iso, id]
export function decodeTimeCursor(tag: string, value: string): { at: Date; id: string } | null;
//   null unless: valid JSON array of 3, first === tag, iso round-trips through toISOString, no year 0000 or
//   expanded year, id is a UUID, and re-encoding reproduces `value` exactly (the rules decodeArtworkCursor has today)
// commission-packages.ts
export type PublicCommissionPackage = /* exactly the element type listPublic returns today, now named and exported */;
export type PublicPackageListItem = Readonly<{ package: PublicCommissionPackage;
  creator: Readonly<{ pageId: string; canonicalHandle: string; displayName: string }>; firstPublishedAt: Date }>;
export type PackageBrowseQuery = Readonly<{ discipline: Discipline | null; cursor: string | null; limit: 24 }>;
export const PUBLIC_PACKAGE_BATCH_SIZE = 24, PUBLIC_PACKAGE_SCAN_BUDGET = 48, HOME_PACKAGE_LIMIT = 8,
  HOME_PACKAGES_PER_CREATOR = 2;
// on the object createCommissionPackageService returns:
listPublicPackages(query: PackageBrowseQuery): Promise<Readonly<{ items: readonly PublicPackageListItem[];
  nextCursor: string | null }>>;   // bad limit/discipline/cursor → commissionFail("invalid_request")
listAcceptingPackages(): Promise<readonly PublicPackageListItem[]>;  // accepting only, ≤ 8, ≤ 2 per creator
// public-catalog-query.ts, on the object createPublicCatalogQuery returns:
readPublicPages(pageIds: readonly string[]): Promise<ReadonlyMap<string, PublicCreatorPage>>;
//   visible pages only (loadEffectiveBatch); > 48 ids or a non-UUID → PublicCatalogQueryError("INVALID_QUERY");
//   publishing disabled → empty map
```

- [ ] **Step 1: Write the failing integration tests** in the new file. Copy the setup of
  `commission-packages.integration.test.ts` lines 14–21 and its service construction (lines 53–57), with fakes for
  `contentHides`, `restrictions`, `intakeFence` and `visibility` that read in-memory sets, and a
  `seedCreator(handle, packages)` helper that inserts the user, page, publication revision, canonical claim,
  `creator_discovery_projections` row (`enabled: true`), commission settings and, per package, its revisions with given
  `publishedAt` values, `discipline`, `route` and `state`.

```ts
test("lists packages newest first by first publication; a new revision does not move a package", ...)
test("filters by the published revision's discipline; a legacy non-closed discipline appears only unfiltered", ...)
test("every listed item equals the creator's listPublic entry", ...)
  // mix: hidden package, paused intake, restricted creator, paused package, draft and archived packages, hidden page,
  // policy mismatch; for every creator, items filtered to that creator deep-equal listPublic(handle)
test("returns nothing while intake or publishing is disabled", ...)
test("pages by 24 with a stable cursor and rejects bad input", ...)
  // 27 packages over 3 creators → 24 + 3, no duplicates; limit 23, discipline "nope", cursor "nope" or re-encoded
  // tampered → rejects with { code: "invalid_request" }
test("caps each request at 48 candidates and advances across a hidden stretch", ...)
test("home packages: accepting only, at most 8, at most 2 per creator", ...)
```

  In `public-artwork-feed.integration.test.ts`: `test("readPublicPages returns visible pages only and rejects more than
  48 ids", ...)`.
- [ ] **Step 2: Run them and see them fail** (`TEST_DATABASE_URL=<disposable postgres, name containing test>`; run
  `corepack pnpm --filter @pawket/database db:migrate` against it first) —
  `corepack pnpm vitest run --config vitest.integration.config.ts packages/catalog/tests/public-package-browse.integration.test.ts`.
  Expected: FAIL, `listPublicPackages is not a function`.
- [ ] **Step 3: Implement.** Move the body of `listPublic` after the handle and mode checks into
  `async function publicPackagesOf(tx, page: { id: string; userId: string }, expectedHandle: string)` returning
  `{ creator: { pageId, canonicalHandle, displayName }, packages: PublicCommissionPackage[] } | null`; `listPublic` calls it
  and returns `packages` (its behaviour and the existing tests unchanged). Move the artwork cursor onto
  `keyset-cursor.ts` (tag `"a1"`, behaviour unchanged). Candidate query, 24 per batch, budget 48, continuation rules as in
  `listPublicArtworks`:

```sql
select p.id as package_id, p.page_id, p.creator_user_id, d.canonical_handle, f.first_published_at
from commission_packages p
join commission_package_revisions r on r.id = p.published_revision_id
join creator_discovery_projections d on d.page_id = p.page_id and d.enabled
cross join lateral (select min(r2.published_at) as first_published_at
  from commission_package_revisions r2 where r2.package_id = p.id) f
where p.state in ('open', 'paused')
  and (:discipline is null or r.discipline = :discipline)
  and (:after_at is null or (f.first_published_at, p.id) < (:after_at, :after_id))
order by f.first_published_at desc, p.id desc
limit 24
```

  For each distinct creator in a batch, run `publicPackagesOf` in its own `input.db.transaction` (cache the result for the
  request); keep a candidate only if its package id is in that creator's result. Cursor tag `"p1"`.
  `listAcceptingPackages` walks the same candidates without a discipline, keeps `accepting === true`, applies the
  per-creator cap while collecting, and stops at 8 or at the budget.
- [ ] **Step 4: Run the new file, the existing `commission-packages`, `package-report-target`,
  `public-catalog-query` and `public-artwork-feed` integration files** (Claude if Codex cannot reach PostgreSQL); also
  `corepack pnpm test`, `lint`, `typecheck`. Expected: all PASS.
- [ ] **Step 5: Commit** — `feat(catalog): cross-creator package listing and batch page reader`

---

### Task 2: Package card, art resolution and the Commission header link

**Files:**
- Create: `apps/web/src/ui/public/package-card.tsx`, `apps/web/src/ui/public/browse-props.ts`
- Modify: `apps/web/src/ui/app-shell.tsx`, `apps/web/src/app/globals.css`
- Modify: `apps/web/src/ui/commissions/commission-pages.tsx` (use `packageStatusLabel` instead of its inline wording)
- Test: `apps/web/tests/public-packages-ui.test.tsx` (new, Vitest, `renderToStaticMarkup`)

**Interfaces:**
- Consumes: `PublicCreatorPage`, `PublicImage` (`@pawket/catalog`); `TileImage`, `publicTileImage`, `publicMediaSrc` (R2).
- Produces:

```ts
export type PackageSummary = Readonly<{ id: string; title: string;
  route: "fixed_immediate" | "fixed_approval" | "custom_quote";
  terms: Readonly<{ amountVnd: number; turnaroundDays: number; revisionAllowance: number }> | null;
  showcaseId: string | null; accepting: boolean; capacityAvailable: boolean }>;
export function packageStatusLabel(p: Pick<PackageSummary, "accepting" | "capacityAvailable" | "route">): string;
export function packagePriceLabel(p: Pick<PackageSummary, "terms">): string;      // formatVnd(amount) | "Giá theo brief"
export function packageTermsLine(p: Pick<PackageSummary, "terms">): string | null; // "{n} ngày · {m} vòng sửa" | null
export function packageArt(page: PublicCreatorPage | undefined, showcaseId: string | null):
  Readonly<{ image: TileImage | null; avatar: TileImage | null }>;
//   image: first media of the visible showcase with that sourceShowcaseId (publicTileImage), else null;
//   avatar: page avatar thumb with alt "", else null
export type PackageCardView = Readonly<{ href: string; title: string; status: string; accepting: boolean;
  price: string; termsLine: string | null; image: TileImage | null; avatar: TileImage | null;
  creator?: Readonly<{ name: string; href: string }> }>;
export function toPackageCard(input: { handle: string; displayName: string; pkg: PackageSummary;
  page: PublicCreatorPage | undefined; withCreator: boolean }): PackageCardView;  // href /creators/{handle}/commissions/{id}
export function PackageCard(props: { card: PackageCardView; headingLevel: 2 | 3 }): JSX.Element;
//   <article class="package-card" data-package-card>: 3:4 art (image, else avatar on a neutral block, else the block),
//   status badge, title link, creator line when given, price, terms line; no report button
// browse-props.ts (server only)
export function browseProps(): Readonly<{ browse: boolean; browseCommissions: boolean }>;
//   browse = publishing is general_audience; browseCommissions = browse && intake is enabled
// AppShell gains: browseCommissions?: boolean  — "Commission" → /packages between "Tác phẩm" and "Nghệ sĩ",
//   rendered only when browse && browseCommissions
```

- [ ] **Step 1: Write the failing unit tests:**

```tsx
test("status wording matches today's four labels", ...)
  // not accepting → "Tạm ngưng nhận đơn"; capacity → "Đang nhận yêu cầu"; fixed_immediate full → "Đã hết suất";
  // other full → "Nhận yêu cầu · chưa giữ suất"
test("price and terms line for fixed and custom-quote packages", ...)
  // 350000 → "350.000 ₫" and "7 ngày · 2 vòng sửa"; terms null → "Giá theo brief" and null
test("packageArt uses the linked visible showcase and falls back to the avatar", ...)
  // showcaseId of a held (absent) showcase or null → image null, avatar present
test("a package card links to the package page and has no report button", ...)
test("the creator line appears only when requested", ...)
test("AppShell shows the Commission link only with browse and browseCommissions", ...)
```

- [ ] **Step 2: Run and see them fail** —
  `corepack pnpm vitest run --config vitest.config.ts apps/web/tests/public-packages-ui.test.tsx`.
- [ ] **Step 3: Implement** the module, the header link and card CSS in `globals.css` (existing tokens only; same 3:4
  frame, radius and art backing as `.artwork-tile`; the badge uses the accent for accepting and `--color-muted` otherwise).
- [ ] **Step 4: Run the unit tests, `corepack pnpm test`, `lint`, `typecheck`.** Expected: PASS.
- [ ] **Step 5: Commit** — `feat(web): package card, package art and the Commission header link`

---

### Task 3: `/packages`, the home commission section and the creator page's commission surfaces

**Files:**
- Create: `apps/web/src/app/packages/page.tsx`
- Modify: `apps/web/src/app/page.tsx`, `apps/web/src/app/artworks/page.tsx`, `apps/web/src/app/creators/page.tsx`,
  `apps/web/src/app/creators/[handle]/page.tsx`, `apps/web/src/app/creators/[handle]/works/[showcaseId]/page.tsx`
  (each uses `{...browseProps()}` instead of a literal `browse`)
- Modify: `apps/web/src/ui/commissions/commission-pages.tsx` (`PublicCommissionPackages` renders cards),
  `apps/web/src/ui/public/creator-profile.tsx` (only if the profile list needs a slot beyond `aside`)
- Modify: `apps/web/src/ui/commissions/package-workbench.tsx` (one hint line)
- Modify: `apps/web/tests/trust-page-session.test.tsx`: the panel no longer has report buttons (the "several public
  packages" test expects 0 buttons and keeps its no-alert, no-polling assertions; "identity failure" now only checks the
  packages still render); the guest, own-package, authenticated-retry and `invalid_request` report tests render the
  exported `PublicPackageReport` directly instead of going through the panel. The panel stops calling `authenticate`.
- Modify: `apps/web/src/app/globals.css`
- Test: `apps/web/tests/public-packages-ui.test.tsx`

**Interfaces:**
- Consumes: Task 1 `listPublicPackages`, `listAcceptingPackages`, `readPublicPages`, `PublicPackageListItem`
  (via `getPlatformRuntime().commissionCatalog` and `.publicCatalog`); Task 2 module; R2 `parseArtworkSearch`,
  `DisciplineChips`, `ArtworkGrid`.
- Produces: `PublicCommissionPackages({ handle, result?, page? })` — `page` is the visible `PublicCreatorPage` for art;
  when packages exist it renders `<section data-commission-surface aria-label="Gói commission">` with an `h2`
  "Commission" and an `ArtworkGrid` of `PackageCard`s (`withCreator: false`, `headingLevel` 3); `"unavailable"` keeps
  today's alert; per-package report buttons are gone (decision 1).

- [ ] **Step 1: Write the failing unit tests:** `test("the creator commission panel renders cards without report
  buttons and keeps the unavailable alert", ...)`, `test("the workbench shows the artwork hint under the artwork
  field", ...)`.
- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: `/packages`.** `force-dynamic`; 404 unless `browseProps().browseCommissions`; `parseArtworkSearch` null
  → 404; a `CommissionError` with code `invalid_request` → 404. Heading, lede, `DisciplineChips basePath="/packages"`,
  24 cards with the creator line (`readPublicPages` once for the page's creators), "Xem thêm gói" carrying `discipline`
  and the cursor, the empty state. Metadata: title "Gói commission · Pawket", canonical `/packages`, noindex when off.
- [ ] **Step 4: Home.** When `browseCommissions`, before "Tác phẩm mới": "Gói commission đang nhận" with up to 8 cards
  from `listAcceptingPackages` (creator line on) and "Xem tất cả" → `/packages`; left out when empty or when the query
  fails. The publishing-off home is unchanged.
- [ ] **Step 5: Creator page.** Tab label "Commission · {n}" ({n} = packages listed). The profile column, under the
  same condition as the tab and only when the result is a list: heading "Commission", the "Đang nhận" badge when any
  package is accepting, up to three rows (title link to the package page, price), "Xem tất cả" →
  `?tab=commissions#creator-content`. The commission tab passes `page` to `PublicCommissionPackages`.
- [ ] **Step 6: Workbench hint** under "Tác phẩm tham khảo trên trang của bạn" (a `FieldDescription`).
- [ ] **Step 7: Run the unit tests, `corepack pnpm test`, `lint`, `typecheck`.** Expected: PASS.
- [ ] **Step 8: Commit** — `feat(web): package browse, home commission section and creator commission surfaces`

---

### Task 4: Two-column package page

**Files:**
- Create: `apps/web/src/ui/commissions/public-package-page.tsx` (moves `PublicCommissionPackagePage` out of
  `commission-pages.tsx`; `PublicPackageReport` moves with it)
- Modify: `apps/web/src/ui/commissions/commission-pages.tsx`,
  `apps/web/src/app/creators/[handle]/commissions/[packageId]/page.tsx` (import), `apps/web/src/app/globals.css`,
  `apps/web/tests/trust-page-session.test.tsx` (import `PublicPackageReport` from its new file)
- Test: `apps/web/tests/public-packages-ui.test.tsx`

**Interfaces:**
- Consumes: Task 2 module; `publicCatalog.resolvePublicCreator(handle)` for the page (art and avatar); `browseProps`.
- Produces: `PublicCommissionPackagePage({ handle, packageId })` with the same data path and failure handling as today.

Layout (spec 6.7): trail "{artist} · Commission"; main column: gallery (linked showcase's first image at `display` with
`large` 2x, other images as `thumb` links to `/creators/{handle}/works/{showcaseId}`, or the avatar block), the
description, brief instructions, the "Nội dung và điều khoản" card with `CommissionTerms` unchanged, "Xem tác phẩm tham
khảo", the report dialog, the paused notice, then `id="commission-request"` holding the request form or the sign-in prompt,
then "Xem commission của bạn". Price panel (sticky from 60rem, under the gallery below that): route label, `h1` title,
price, the four tiles when terms exist (the fourth links to `#package-terms`, an id the page puts on the "Nội dung và
điều khoản" card, which holds the usage section; `CommissionTerms` itself does not change), "Gửi yêu cầu" → `#commission-request`,
the direct-transfer note, the artist row (avatar, name, "Xem trang").

- [ ] **Step 1: Write the failing unit tests** with the data fetches mocked:
  `test("terms, policy and brief instructions render before the request anchor", ...)`,
  `test("a custom-quote package shows Giá theo brief and no tiles", ...)`,
  `test("the page has exactly one report trigger", ...)`.
- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement** the move and the layout. Today's headings, labels and the form's position after the terms
  stay, so the commission browser journeys keep their selectors.
- [ ] **Step 4: Run the unit tests, `corepack pnpm test`, `lint`, `typecheck`.** Expected: PASS.
- [ ] **Step 5: Commit** — `feat(web): two-column package page with a pinned price panel`

---

### Task 5: Browser tests

**Files:**
- Create: `apps/web/tests/public-layout-check.ts` (move `expectAccessibleLayout` out of `public-art-pages.playwright.ts`,
  adding `[data-package-card]` and `.package-panel` to its selector list; update that file's import)
- Create: `apps/web/tests/commission-browse.playwright.ts`
- Modify: `apps/web/playwright.increment-six.config.ts` (`testMatch` gains the new file), and any unit test that pins that
  list exactly

- [ ] **Step 1: New tests** (port 4181 has intake on, 4182 off; 375 and 1440; axe and the layout check):

```ts
test("the packages page lists the fixture's packages with status and price", ...)
  // the three fixture packages; custom quote shows "Giá theo brief"; chip "Minh hoạ" keeps them; ?discipline=nope,
  // ?cursor=x, ?page=2 → 404
test("home shows accepting packages and the header links to /packages", ...)
test("the creator page shows the commission tab and the profile list", ...)
  // tab "Commission · 3"; three cards; profile list rows ≤ 3 and "Xem tất cả"
test("the package page keeps terms before the request and one report button", ...)
test("with intake off there is no commission UI and /packages is a 404", ...)   // port 4182
```

- [ ] **Step 2:** Codex stops here and reports. Claude runs every suite in Task 6.

---

### Task 6: Snapshots, every suite, owner pass, records (Claude)

- [ ] **Step 1:** `corepack pnpm test`, `lint`, `typecheck`, `licenses:validate`, catalog and database integration suites.
- [ ] **Step 2:** Build, then every browser suite with the local setup in `docs/progress/current-status.md`; the UI
  regression suite (snapshots change only if the shell changed; review any change by eye).
- [ ] **Step 3:** Screenshots of the owner visual pass list above, including a card with sample art (seed a linked
  showcase locally if no fixture has one); the owner's visual pass and Vietnamese copy check.
- [ ] **Step 4:** Update `docs/progress/current-status.md`, `docs/plans/current-plan.md`, `docs/README.md`; gitleaks;
  push; open the PR. Merging is the owner's step.
