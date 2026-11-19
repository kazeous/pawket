# Increment 11 R2 — art-first public pages: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

Status: **approved by the owner as written, 2026-11-19** ("Duyệt plan R2"), including the seven agent calls and the copy
table below. Built 2026-11-19 on `claude/i11-r2-public-pages`; five corrections were added to this plan during the build, four from Codex's preflights
(a third migration-count test, the escaped lookup pattern, two more browser tests and the enabled-list unit test).

**Goal:** Rebuild Pawket's public pages around artwork: a home page with new artworks and new artists, an `/artworks`
feed, artist directory rows with artwork thumbnails, a creator page in the profile-column layout with tabs, and one page
per artwork. All of it shows only while `CREATOR_PUBLISHING_MODE` is `general_audience`.

**Architecture:** Three read-only queries are added to the catalog module's `createPublicCatalogQuery`. Each one finds
candidates in SQL and then runs them through the existing `loadEffectiveBatch`, so every current visibility rule (active
creator, current published revision, moderation holds, ready media, publishing mode) applies unchanged. One add-only
index supports the feed. The web app gains a small set of server components under `apps/web/src/ui/public/` that both
the public creator page and the creator's private preview render.

**Tech Stack:** Next.js 16 App Router (server components), Drizzle over PostgreSQL 18, Vitest (unit and integration),
Playwright with axe, pnpm 11 via Corepack.

**Spec:** `docs/plans/2026-11-14-increment-11-artist-platform-redesign-design.md` sections 6.2–6.6, 6.10–6.13. R1 is
merged (PR #59). R3 (package card, package page, `/packages`, home commission section) gets its own plan after R2 merges.

## Global Constraints

- Nothing public appears unless `loadEffectiveBatch` says the page is visible; a held showcase never appears anywhere.
- Ordering is by first publication (newest first) or by handle. No ranking, no full-text search, no view counts.
- An artwork tile never carries a price or an order action.
- No fake social proof and no placeholder for features that do not exist (ratings, follow, bookmarks).
- Every public route and section is absent (404 or not rendered) while publishing is `disabled`.
- Commission UI on public pages appears only while `COMMISSION_INTAKE_MODE` is `enabled`; tip UI only when the existing
  `PublicTip` would render a form.
- Existing report affordances stay: page report on the creator page, showcase report on each artwork page.
- No change to money, order, dispute or trust behaviour; no switch is enabled; no new environment variable.
- Migrations are add-only (one index). Query parameters are validated; an invalid one gives 404, never 500.
- Images: grids and tiles use `thumb` with a `display` `srcset`; avatars use `thumb`; banner and artwork page use
  `display`. Explicit `width`/`height`, `loading="lazy"` below the fold, `alt` from stored alternative text (`""` for
  the decorative banner).
- UI copy is Vietnamese and comes from the copy table below; docs and code comments are English.
- Before writing Next.js code read the matching guide in `apps/web/node_modules/next/dist/docs/` (`apps/web/AGENTS.md`).
- Implementers make no git writes; the reviewing session runs suites and commits. Codex cannot run Playwright or reach
  PostgreSQL from its sandbox: write those tests, say they were not run, and Claude runs them.
- Work on branch `claude/i11-r2-public-pages` (cut from `main` at `ac0a2b9`). A push may deploy; never use
  `gh pr merge --auto`; run gitleaks before pushing.

## Decisions made in this plan (agent calls, for the owner to confirm with the plan)

1. **Browse header only on public pages.** The nav (Tác phẩm, Nghệ sĩ), the handle lookup and "Tôi là nghệ sĩ" appear on
   home, `/artworks`, `/creators`, the creator page, the artwork page and the package page. Account, workspace, owner and
   order screens keep today's compact header. Reason: `AppShell` is also rendered by a client page and by prerendered
   auth pages; making it read the server environment everywhere would risk build-time failures for little gain.
2. **The header's page label becomes a breadcrumb** after the wordmark (`Pawket. / Tài khoản`), freeing the centre for
   the nav.
3. **Commission tab uses today's package list.** The compact commission list in the profile column and the new package
   card arrive with R3.
4. **Artwork pages are not added to the sitemap** in R2.
5. **Vietnamese discipline labels** are used on public pages only; workspace forms keep their current values.
6. **The private preview** renders the new creator page layout, but its tiles are not links (artwork pages have no
   preview).
7. **Home with publishing off** keeps today's headline and lede (still true before launch); only the stale availability
   strip goes.

## Copy (owner to confirm or edit)

| Where | Vietnamese |
|---|---|
| Home headline / lede (publishing on) | "Tìm nghệ sĩ cho ý tưởng của bạn." / "Chuyển khoản thẳng cho nghệ sĩ. Pawket không giữ tiền." |
| Header nav, lookup, CTA | "Tác phẩm", "Nghệ sĩ"; lookup label "Tìm nghệ sĩ theo handle", placeholder "handle", button "Tìm"; "Tôi là nghệ sĩ" |
| Home sections | "Tác phẩm mới", "Nghệ sĩ mới", link "Xem tất cả" |
| Home empty state | "Chưa có trang nghệ sĩ nào được xuất bản." + link "Mở trang nghệ sĩ của bạn" |
| `/artworks` | heading "Tác phẩm", lede "Tác phẩm mới đăng từ các nghệ sĩ trên Pawket.", chip "Tất cả", "Xem thêm tác phẩm", empty "Chưa có tác phẩm phù hợp." |
| Directory row | "Xem trang" |
| Creator page | tabs "Tác phẩm · {n}", "Commission", "Tip"; tab nav label "Nội dung trang nghệ sĩ"; button "Gửi tip"; empty works "Nghệ sĩ chưa đăng tác phẩm nào." |
| Artwork page | back link "Trang của {name}"; section "Thêm từ {name}"; report "Báo cáo tác phẩm này"; external link keeps "Mở tác phẩm ngoài Pawket" |
| Discipline labels | illustration Minh hoạ · drawing Vẽ tay · painting Hội hoạ · comics Truyện tranh · animation Hoạt hình · three_d 3D · graphic_design Thiết kế đồ hoạ · photography Nhiếp ảnh · crafts Thủ công · other Khác |

## Review Focus

1. A creator republishes their page: their artworks must keep their place in the feed, not jump to the top. Pinned in
   Task 1 (`republishing does not move an artwork`).
2. The owner holds one artwork: it must disappear from the feed, the home page, directory thumbnails, the creator page,
   and its own artwork URL must 404. Pinned in Tasks 1, 2 and 5.
3. A visitor edits `?cursor=` or `?discipline=` by hand: 404, never a 500. Pinned in Tasks 1, 4 and 6.
4. An artwork with no images: left out of the feed, home and thumbnails; on the creator page it shows as a text tile.
   Pinned in Tasks 1, 2 and 3.
5. Someone opens an artwork through a former handle: one permanent redirect to the canonical artwork URL. Pinned in
   Tasks 5 and 6.

---

### Task 1: Artwork feed query and its index

**Files:**
- Modify: `packages/database/src/schema/creator-catalog.ts` (the `creatorPublicationShowcases` index list)
- Create (generated): `packages/database/migrations/0065_increment_11_artwork_feed_index.sql`, `meta/0065_snapshot.json`,
  and the `meta/_journal.json` entry
- Modify: `packages/database/tests/creator-migrator.integration.test.ts` (five `65` → `66`),
  `payments-migrator.integration.test.ts` (one `65` → `66`),
  `public-media-schema.integration.test.ts` (length `66`; last entry `{ idx: 65, tag: "0065_increment_11_artwork_feed_index" }`;
  and the "applies the complete current migration journal" test: title `id/count 66`, both `toBe(65)` → `66`)
- Modify: `packages/catalog/src/public-catalog-query.ts`
- Create: `packages/catalog/tests/public-artwork-feed.integration.test.ts`

**Interfaces:**
- Produces, exported from `@pawket/catalog`:

```ts
export type PublicImage = Readonly<{ assetId: string; alternativeText: string;
  thumb: Readonly<{ width: number; height: number }>; display: Readonly<{ width: number; height: number }> }>;
export type PublicCreatorSummary = Readonly<{ pageId: string; canonicalHandle: string; displayName: string;
  avatar: Readonly<{ assetId: string; width: number; height: number }> | null }>; // avatar thumb dimensions
export type PublicArtworkTile = Readonly<{ sourceShowcaseId: string; title: string; discipline: Discipline;
  firstPublishedAt: Date; image: PublicImage; creator: PublicCreatorSummary }>;
export type ArtworkFeedQuery = Readonly<{ discipline: Discipline | null; cursor: string | null; limit: 24 }>;
export type PublicArtworkFeedPage = Readonly<{ items: readonly PublicArtworkTile[]; nextCursor: string | null }>;
// on the object returned by createPublicCatalogQuery:
listPublicArtworks(query: ArtworkFeedQuery): Promise<PublicArtworkFeedPage>;
```

`image` is the first media (position 0) of the showcase. A showcase with no media is never a tile.

- [ ] **Step 1: Add the index and generate the migration**

In `creatorPublicationShowcases` add `index("creator_publication_showcases_source_idx").on(table.sourceShowcaseId,
table.revisionId)`. Run `corepack pnpm --filter @pawket/database db:generate --name increment_11_artwork_feed_index`.
The generated SQL must be exactly one `CREATE INDEX`. Do not hand-edit the snapshot or journal.

- [ ] **Step 2: Update the three migrator tests to 66 migrations** and run
`corepack pnpm vitest run --config vitest.config.ts packages/database` (unit part). The integration parts run in Step 6.

- [ ] **Step 3: Write the failing integration tests**

New file with its own schema (copy the setup in `public-catalog-query.integration.test.ts` lines 24–37 and 255–269), the
exact-mode fakes for `creatorSeeds`, `mediaCatalog` and `visibility` (lines 126–194 without the spoof modes), and a
`publishCreator(handle, { showcases, disciplines, mediaPerShowcase })` helper like lines 223–253, except the
composition's `now` reads a mutable `let clock` so each publication can get its own time.

```ts
test("lists artworks newest first by first publication", ...)
  // publish A at t1 (2 showcases), B at t2 (1) → items = [B0, A0, A1] in that order (A0/A1 tie broken by id desc)
test("republishing does not move an artwork", ...)
  // A at t1, B at t2, A republished at t3 → A's artworks still after B's; firstPublishedAt of A's tiles === t1
test("filters by the showcase discipline, not the creator's", ...)
test("leaves out held showcases, held pages, suspended creators, media-less showcases, and everything when disabled", ...)
test("pages by 24 with a stable cursor and rejects bad input", ...)
  // 27 artworks → 24 + 3, no duplicates; limit 23 → INVALID_QUERY; "nope" or a re-encoded tampered cursor → INVALID_CURSOR
test("caps each request at 96 candidates and still advances across an all-held stretch", ...)
  // mirror the directory budget test at line 344 of public-catalog-query.integration.test.ts
```

- [ ] **Step 4: Run them and see them fail** —
`TEST_DATABASE_URL=<disposable postgres> corepack pnpm vitest run --config vitest.integration.config.ts packages/catalog/tests/public-artwork-feed.integration.test.ts`.
Expected: FAIL, `listPublicArtworks is not a function`.

- [ ] **Step 5: Implement `listPublicArtworks`**

Validation and limits as in `listPublicCreators`: `limit` must be 24, `discipline` must be in `DISCIPLINES`, publishing
`disabled` returns `{ items: [], nextCursor: null }`. Cursor: base64url of `JSON.stringify(["a1", isoTime, sourceShowcaseId])`,
decoded strictly like `decodeCursor` (re-encoding must reproduce the input; time must round-trip through `toISOString`).

Candidate query (the part the signature does not determine), 48 rows per batch, scan budget 96, continuation rules
copied from `listPublicCreators` lines 216–233:

```sql
select s.source_showcase_id, p.id as page_id, f.first_published_at
from creator_publication_showcases s
join creator_pages p on p.published_revision_id = s.revision_id
join creator_discovery_projections d on d.page_id = p.id and d.enabled
cross join lateral (
  select min(r.published_at) as first_published_at
  from creator_publication_showcases s2
  join creator_publication_revisions r on r.id = s2.revision_id and r.page_id = p.id
  where s2.source_showcase_id = s.source_showcase_id) f
where (:discipline is null or s.discipline = :discipline)
  and (:after_at is null or (f.first_published_at, s.source_showcase_id) < (:after_at, :after_id))
order by f.first_published_at desc, s.source_showcase_id desc
limit 48
```

Then `loadEffectiveBatch` on the batch's page ids; keep a candidate only if its page is visible, the showcase is among
`page.showcases` (held ones are already removed) and has at least one media item. Publication times are written by the
application with millisecond precision, so the ISO cursor compares exactly.

- [ ] **Step 6: Run the new tests and the catalog and database integration suites** (Claude if Codex cannot reach
PostgreSQL). Expected: all PASS. Also `corepack pnpm test`, `lint`, `typecheck`.

- [ ] **Step 7: Commit** — `feat(catalog): artwork feed by first publication with its index`

---

### Task 2: Home and directory read models

**Files:**
- Modify: `packages/catalog/src/public-catalog-query.ts`
- Modify: `packages/catalog/tests/public-artwork-feed.integration.test.ts`

**Interfaces:**
- Consumes: Task 1's types and candidate query.
- Produces:

```ts
// PublicCreatorDirectoryItem gains (avatarThumbDerivativeId stays for compatibility):
avatar: Readonly<{ assetId: string; width: number; height: number }> | null;
artworkThumbs: readonly PublicImage[]; // ≤ 4: first media of each visible showcase with media, by position
listLatestArtworks(): Promise<readonly PublicArtworkTile[]>;            // ≤ 8, ≤ 2 per creator, newest first
listNewestCreators(): Promise<readonly PublicCreatorDirectoryItem[]>;   // ≤ 4, newest first publication first
export const HOME_ARTWORK_LIMIT = 8, HOME_ARTWORKS_PER_CREATOR = 2, HOME_CREATOR_LIMIT = 4, DIRECTORY_ARTWORK_THUMBS = 4;
```

- [ ] **Step 1: Write the failing tests**

```ts
test("home artworks: at most 8, at most 2 per creator, newest first", ...)
  // A publishes 4 showcases at t3, B 1 at t2, C 1 at t1 → [A,A,B,C]; 6 creators × 3 → 8 items, no creator > 2
test("newest creators: four by first publication, republish does not bump, hidden excluded", ...)
test("directory items carry the avatar and up to four artwork thumbnails, skipping held and media-less showcases", ...)
test("all three return nothing while publishing is disabled", ...)
```

- [ ] **Step 2: Run and see them fail** (same command as Task 1). Expected: FAIL on the missing functions and fields.

- [ ] **Step 3: Implement**

`listLatestArtworks`: walk Task 1's candidate batches without a discipline, apply the per-creator cap while collecting,
stop at 8 or at the 96-candidate budget. `listNewestCreators`: candidates from
`select d.page_id, min(r.published_at) as first_published_at from creator_discovery_projections d join
creator_publication_revisions r on r.page_id = d.page_id where d.enabled group by d.page_id order by first_published_at
desc, d.page_id desc limit 48`, keyset on `(first_published_at, page_id)`, budget 96, stop at 4 visible. Directory
fields are filled in the existing `listPublicCreators` mapping from the already-loaded page; `listNewestCreators` reuses
that mapping.

- [ ] **Step 4: Run the file and the existing `public-catalog-query.integration.test.ts`.** Expected: PASS.

- [ ] **Step 5: Commit** — `feat(catalog): home artworks, newest creators and directory thumbnails`

---

### Task 3: Shared public UI and the public header

**Files:**
- Create: `apps/web/src/ui/public/discipline-labels.ts`, `public-media.ts`, `public-search.ts`, `artwork-tile.tsx`,
  `creator-row.tsx`, `discipline-chips.tsx`
- Modify: `apps/web/src/ui/app-shell.tsx`, `apps/web/src/app/globals.css`
- Test: `apps/web/tests/public-ui.test.tsx` (new, Vitest, `renderToStaticMarkup`)

**Interfaces:**
- Produces:

```ts
export const DISCIPLINE_LABELS: Readonly<Record<Discipline, string>>; // copy table above
export function publicMediaSrc(assetId: string, variant: "thumb" | "display" | "large", preview?: boolean): string;
//   "/media/{assetId}/{variant}" plus "?preview=1" when preview
export function parseArtworkSearch(raw: Record<string, string | string[] | undefined>):
  { discipline: Discipline | null; cursor: string | null } | null;   // null → caller calls notFound()
//   allowed keys: discipline, cursor; each a single string; discipline in DISCIPLINES; cursor ≤ 512 chars of [A-Za-z0-9_-]
export type CreatorTab = "works" | "commissions" | "tip";
export function parseCreatorTab(value: string | string[] | undefined, available: readonly CreatorTab[]): CreatorTab;
//   unknown, repeated or unavailable → "works"
export type TileImage = Readonly<{ src: string; srcSet?: string; width: number; height: number; alt: string }>;
export function ArtworkTile(props: { title: string; href: string | null; image: TileImage | null;
  creator?: { name: string; href: string; avatar: TileImage | null }; headingLevel: 2 | 3; eager?: boolean }): JSX.Element;
//   <article class="artwork-tile" data-artwork-tile> image (or a text block when null) and an hN title, wrapped in a
//   link when href is set; creator line when given
export function ArtworkGrid(props: { children: ReactNode; label: string }): JSX.Element; // <ul> grid, one <li> per tile
export function CreatorRow(props: { item: PublicCreatorDirectoryItem; headingLevel: 2 | 3 }): JSX.Element;
//   avatar, name link to /creators/{handle}, @handle, discipline labels, two-line intro, ≤ 4 thumbs, "Xem trang"
export function DisciplineChips(props: { basePath: string; selected: Discipline | null }): JSX.Element;
//   <nav aria-label="Lọc theo chuyên ngành"> links: "Tất cả" then every DISCIPLINES label; aria-current on the selected
// AppShell gains one optional prop:
browse?: boolean; // default false. true renders the public nav, the lookup form and "Tôi là nghệ sĩ"
```

The header becomes `wordmark [/ context] · nav (browse only) · lookup (browse only) · account control`. The lookup is
`<form role="search" action="/creators" method="get">` with a visually hidden label, `name="handle"` and
`pattern="[a-z0-9\-]{1,30}"` (browsers compile `pattern` with the `v` flag, where an unescaped `-` at the end of a class
is a syntax error and the pattern is silently ignored). At 375 px the nav and lookup wrap below the wordmark without horizontal overflow.

- [ ] **Step 1: Write the failing unit tests**

```tsx
test("labels every discipline", () => { for (const d of DISCIPLINES) expect(DISCIPLINE_LABELS[d]).toMatch(/\S/u); });
test("parseArtworkSearch accepts the two keys and rejects everything else", () => {
  expect(parseArtworkSearch({})).toEqual({ discipline: null, cursor: null });
  expect(parseArtworkSearch({ discipline: "painting" })).toEqual({ discipline: "painting", cursor: null });
  for (const bad of [{ discipline: "nope" }, { discipline: ["painting", "drawing"] }, { page: "2" }, { cursor: "a b" }])
    expect(parseArtworkSearch(bad)).toBeNull();
});
test("parseCreatorTab falls back to works", () => {
  expect(parseCreatorTab("tip", ["works", "tip"])).toBe("tip");
  for (const v of [undefined, "bogus", ["tip", "tip"], "commissions"]) expect(parseCreatorTab(v, ["works", "tip"])).toBe("works");
});
test("an artwork tile links its image and title, and never shows a price", ...)   // href, alt, width/height, no "₫"
test("a media-less tile renders its title without an <img>", ...)
test("a creator row shows at most four thumbnails with their alt text", ...)
test("AppShell shows the public nav and lookup only with browse", ...)
  // browse: links "Tác phẩm" → /artworks, "Nghệ sĩ" → /creators, form role=search action /creators; without: none of them
```

- [ ] **Step 2: Run and see them fail** — `corepack pnpm vitest run --config vitest.config.ts apps/web/tests/public-ui.test.tsx`.

- [ ] **Step 3: Implement the modules and the header**, with CSS in `globals.css` using only existing tokens: tiles 3:4
crop (`object-fit: cover`) on `--color-art-backing`, 14 px card radius, a caption scrim only at the tile bottom,
grids by `repeat(auto-fill, minmax(…))` so 375 px shows two columns. Nothing else in the header changes for pages that
do not pass `browse`.

- [ ] **Step 4: Run the unit tests, `corepack pnpm test`, `lint`, `typecheck`.** Expected: PASS.

- [ ] **Step 5: Commit** — `feat(web): public tiles, creator rows, discipline chips and the public header`

---

### Task 4: Home, the artwork feed and directory rows

**Files:**
- Modify: `apps/web/src/app/page.tsx`
- Create: `apps/web/src/app/artworks/page.tsx`
- Modify: `apps/web/src/app/creators/page.tsx`, `apps/web/src/app/creators/creator-directory.tsx`
- Modify: `apps/web/src/app/globals.css` (remove `.availability-strip` and `.creator-directory__card` rules once unused)

**Interfaces:**
- Consumes: Task 2 queries via `getPlatformRuntime().publicCatalog`; Task 3 components, `parseArtworkSearch`,
  `publicMediaSrc`, `DISCIPLINE_LABELS`, `AppShell browse`.

- [ ] **Step 1: Home.** Publishing `disabled`: today's headline, lede and two actions, availability strip removed, no
  `browse`. Publishing on: `browse`, the headline and lede from the copy table, `DisciplineChips` with
  `basePath="/artworks"`, "Tác phẩm mới" (`listLatestArtworks`, tiles link to the artwork page, `headingLevel` 3,
  the first four `eager`), "Nghệ sĩ mới" (`listNewestCreators` as `CreatorRow`s), each section with "Xem tất cả". When
  both lists are empty, show the empty state instead of both sections. A query failure renders the page without that
  section rather than failing the request.
- [ ] **Step 2: `/artworks`.** `force-dynamic`; publishing off → `notFound()`; `parseArtworkSearch` null →
  `notFound()`; `PublicCatalogQueryError` → `notFound()`. `browse`; heading, lede, chips, `ArtworkGrid` of 24 tiles,
  "Xem thêm tác phẩm" link carrying `discipline` and the next cursor. Metadata: title "Tác phẩm · Pawket", canonical
  `/artworks`, `robots: { index: false }` when publishing is off.
- [ ] **Step 3: `/creators`.** `browse`; keep the heading, the filter form and its labels exactly (tests rely on them);
  option text uses `DISCIPLINE_LABELS` with unchanged values; render `CreatorRow`s; keep "Xem thêm nhà sáng tạo". Fix the
  handle input's existing `pattern="[a-z0-9-]{0,30}"` to `[a-z0-9\-]{0,30}` (same `v`-flag issue as the header lookup).
- [ ] **Step 4: `corepack pnpm test`, `lint`, `typecheck`, `corepack pnpm --filter @pawket/web build`.** Expected: PASS.
- [ ] **Step 5: Commit** — `feat(web): art-first home, artwork feed and directory rows`

---

### Task 5: Creator page, artwork page and the private preview

**Files:**
- Create: `apps/web/src/ui/public/creator-profile.tsx`
- Modify: `apps/web/src/app/creators/[handle]/page.tsx`
- Create: `apps/web/src/app/creators/[handle]/works/[showcaseId]/page.tsx`
- Modify: `apps/web/src/app/creator/preview/page.tsx`
- Modify: `apps/web/src/ui/commissions/commission-pages.tsx` (preload option and the showcase link at line 86)
- Modify: `apps/web/src/ui/tips/public-tip.tsx` (preload option)
- Modify: `apps/web/src/app/globals.css` (remove `.creator-publication*` and `.creator-showcase*` rules once unused,
  keeping the shared `.creator-cover, .creator-avatar, …` art-backing rule's selector list valid for the stylesheet test)
- Test: `apps/web/tests/public-ui.test.tsx`

**Interfaces:**
- Produces:

```ts
export type CreatorProfileView = Readonly<{ displayName: string; handle: string | null; introduction: string;
  disciplines: readonly Discipline[]; avatar: TileImage | null; cover: TileImage | null;
  artworks: readonly Readonly<{ id: string; title: string; href: string | null; image: TileImage | null }>[] }>;
export function fromPublicPage(page: PublicCreatorPage): CreatorProfileView;            // tiles link to the artwork page
export function fromWorkspace(workspace: CatalogWorkspace): CreatorProfileView;         // preview URLs, href null
export function CreatorProfile(props: { view: CreatorProfileView; tabs?: ReactNode; aside?: ReactNode;
  children?: ReactNode }): JSX.Element;
//   banner (cover `display`, else a token gradient), profile column (avatar thumb, h1 name, @handle, discipline labels,
//   introduction, then `aside`), main column (`tabs`, then `children` or the works grid by default)
export function selectArtwork(page: PublicCreatorPage, sourceShowcaseId: string): PublicCreatorShowcase | null;
// commission-pages.tsx
export async function readPublicCommissionPackages(handle: string):
  Promise<z.infer<typeof publicPackagesSchema> | "unavailable" | null>;
//   null when intake is disabled; body moved from PublicCommissionPackages lines 66–69
PublicCommissionPackages({ handle, result? })  // fetches when result is omitted (unit tests call it with handle only)
// public-tip.tsx
export async function readPublicTipOffering(handle: string): Promise<PublicTipOffering | "unavailable" | null>;
PublicTip({ handle, offering? })
```

- [ ] **Step 1: Write the failing unit tests** in `public-ui.test.tsx`:

```tsx
test("fromPublicPage keeps position order and links each artwork", ...)
test("fromWorkspace uses preview media URLs and no links", ...)        // every src ends with "?preview=1"; href null
test("selectArtwork returns null for an id that is not on the page", ...) // includes a held showcase's id
test("the creator profile renders tabs only when given and the works grid otherwise", ...)
```

- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Creator page.** Read `tab` from `searchParams`. Available tabs: `works` always; `commissions` when
  `readPublicCommissionPackages` is `"unavailable"` or has packages; `tip` when `readPublicTipOffering` is
  `"unavailable"` or an offering. Tabs are links (`?tab=…#creator-content`) in `<nav aria-label="Nội dung trang nghệ sĩ">`
  with `aria-current="page"` on the active one; the panel is `<section id="creator-content">`. Works tab label
  "Tác phẩm · {n}". The profile column's `aside` holds "Gửi tip" (link to the tip tab, only when that tab exists) and the
  existing page `ReportForm` "Báo cáo trang này". Commission and tip panels render the existing components with the
  preloaded result. `browse`. Metadata, canonical (no `tab`), alias redirect and robots stay as today. From 960 px the
  profile column is `position: sticky` beside the main column; below that it stacks above it.
- [ ] **Step 4: Artwork page.** `force-dynamic`; publishing off → 404; resolve the creator as the creator page does
  (alias → `permanentRedirect` to `/creators/{canonical}/works/{id}`); `selectArtwork` null → 404. Render: link back
  "Trang của {name}", h1 title, discipline label, description, every media at `display` with a `large` `srcset`, the
  external link exactly as today (`rel="noopener noreferrer external"`, `referrerPolicy="no-referrer"`), the showcase
  `ReportForm` labelled "Báo cáo tác phẩm này", then "Thêm từ {name}" with up to 6 other artworks as tiles. `browse`.
  Metadata: title "{title} · {name} · Pawket", description from the showcase (fallback the introduction), canonical
  `/creators/{handle}/works/{id}`, noindex when publishing is off.
- [ ] **Step 5: Preview** renders `CreatorProfile` with `fromWorkspace`; keeps "Bản nháp riêng tư", the cover with
  `alt=""`, the avatar alt "Ảnh đại diện của {name}", and one image per artwork tile, so the existing preview tests
  (three images, none without `alt`) still hold.
- [ ] **Step 6: Package page link** at `commission-pages.tsx` line 86 points to `/creators/{handle}/works/{showcaseId}`.
- [ ] **Step 7: Run the unit tests, `corepack pnpm test` (including `trust-page-session.test.tsx`), `lint`,
  `typecheck`, web build.** Expected: PASS.
- [ ] **Step 8: Commit** — `feat(web): creator page with profile column and tabs, artwork pages, shared preview`

---

### Task 6: Browser fixture, new browser tests and existing test updates

**Files:**
- Modify: `apps/web/tests/increment-three-global-setup.ts`, `apps/web/tests/increment-three-fixture.ts`
- Modify: `apps/web/tests/increment-three-environment.ts` (add the new file to `INCREMENT_THREE_ENABLED_TESTS`) and
  `apps/web/tests/increment-three-environment.test.ts` (its exact-list assertion at line 66 gains the new file)
- Create: `apps/web/tests/public-art-pages.playwright.ts`
- Modify: `apps/web/tests/increment-three-disabled.playwright.ts`, `increment-three-acceptance.playwright.ts`,
  `tip-journey.playwright.ts`, `commission-resolution.playwright.ts`, `creator-page-management.playwright.ts`,
  `owner-tip-policy.playwright.ts`

**Interfaces:**
- Produces, from `increment-three-fixture.ts`: `feedArtistHandle = "feed-artist"`, `feedArtistName = "Feed Artist"`,
  `feedArtworks: readonly { id: string; title: string; discipline: Discipline; alt: string }[]` (two items: "Feed work
  one" illustration, "Feed work two" painting).

- [ ] **Step 1: Fixture.** In the global setup, after "Artist One", publish a second active creator the same way
  (identity user, approved application, capability, session) with handle `feed-artist`, display name "Feed Artist", an
  avatar, and the two showcases above, each with one processed copy of `syntheticPng`, published "Feed work one" first.
  Artist One's data must not change (its preview tests count images).
- [ ] **Step 2: New tests in `public-art-pages.playwright.ts`** (each at 375 and 1440, axe serious/critical = 0, no
  horizontal overflow):

```ts
test("home lists new artworks and new artists", ...)
  // headline; "Tác phẩm mới" contains link "Feed work two" → /creators/feed-artist/works/{id}; "Nghệ sĩ mới" has Feed Artist
test("the artwork feed filters by discipline and rejects bad parameters", ...)
  // /artworks shows both; chip "Hội hoạ" → includes "Feed work two", not "Feed work one" (other suites may publish more
  // artworks into this database, so never assert exact counts); ?page=2, ?discipline=nope, ?cursor=x → 404
test("a tile opens its artwork page with report and back link", ...)
  // h1 "Feed work one"; img alt; "Báo cáo tác phẩm này"; link "Trang của Feed Artist"; "Thêm từ Feed Artist" has work two
test("artwork URLs 404 for unknown ids and redirect from a former handle", ...)
  // /creators/feed-artist/works/{random uuid} → 404; /creators/former-name/works/{id} → 308 to /creators/artist-one/works/{id}
test("the creator page defaults to works and ignores an unknown tab", ...)
  // two [data-artwork-tile]; ?tab=bogus → same; tab nav present; no "Gửi tip" and no "Commission" tab while tips
  // and commission intake are off in this config (the tip and commission suites cover those tabs when on)
```

- [ ] **Step 3: Disabled config** (`increment-three-disabled.playwright.ts`): `/artworks` and
  `/creators/artist-one/works/{uuid}` return 404; home shows no "Tác phẩm mới" and no link "Tác phẩm".
- [ ] **Step 4: Update existing tests** — `increment-three-acceptance`: `section.creator-showcase h2` →
  `[data-artwork-tile] h2` (two places) and the preview avatar wait to `/media/{assetId}/thumb?preview=1`;
  `tip-journey`: `creatorPath` gains `?tab=tip`, and its layout selector lists `.creator-profile, .creator-profile__column,
  .creator-profile__main` instead of the `.creator-publication*` classes; `commission-resolution` lines 219 and 229 go to
  `?tab=commissions`; `creator-page-management` (after publishing, around line 95): the creator page still has three
  images and both alt texts and shows "Vẽ tay" instead of `drawing`; then open the "Browser showcase" tile and check, on
  the artwork page, "Hội hoạ" instead of `painting` and the "Mở tác phẩm ngoài Pawket" link with its unchanged href;
  `owner-tip-policy` line 219 goes to `/creators/${tipBrowserHandle}?tab=tip`.
- [ ] **Step 5: Codex stops here and reports.** Claude runs Task 7.

---

### Task 7: Snapshots, every suite, owner pass, records (Claude)

- [ ] **Step 1:** `corepack pnpm test`, `lint`, `typecheck`, `licenses:validate`, and the catalog and database
  integration suites against a disposable PostgreSQL. Expected: PASS.
- [ ] **Step 2:** Build, then `corepack pnpm test:ui-regression --update-snapshots`; review every changed snapshot (the
  header breadcrumb changes them); rerun without the flag.
- [ ] **Step 3:** Every browser suite with the local setup recorded in `docs/progress/current-status.md` (tooling
  notes). Expected: all PASS, including the new `public-art-pages` file.
- [ ] **Step 4:** Look at the home, `/artworks`, directory, creator page (each tab) and an artwork page at 375 and 1440
  on a local build with publishing on; then the owner's visual pass and Vietnamese copy check.
- [ ] **Step 5:** Update `docs/progress/current-status.md`, `docs/plans/current-plan.md`, `docs/README.md` (R1 merged and
  deployed at `ac0a2b9`; R2 state), gitleaks, push, open the PR. Merging is the owner's step.
