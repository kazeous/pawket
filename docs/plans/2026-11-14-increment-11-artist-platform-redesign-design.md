# Increment 11 — artist-platform redesign: look, art-first public pages, browse (design)

Status: **approved by the owner on 2026-11-14** (in conversation, "Duyệt spec"). No implementation plan exists yet;
no product code may be written until a plan is approved.
Owner decisions below were made in conversation on 2026-11-14. Items marked **(agent call)** were filled in by the
agent; they were accepted with the approval and the owner may still change them. Section 8 lists what remains open.

The increment number and the names "R1–R3" are an agent call.

## 1. Intent and why

The owner's words: the current interface "has nothing that says artist platform like VGen or the other competitors".
The reference sites named by the owner are VGen (vgen.co), Pipipen (pipipen.com) and Draw Market (draw.market).

What is true today:

- The identity is a deliberate workbench: `tokens.css` describes it as "warm paper, studio ink, creator utility"
  (beige paper, ink-black buttons, cobalt accent, Chivo and Be Vietnam Pro).
- Public surfaces show almost no artwork. The home page is two paragraphs of text with stale copy. `/creators` cards
  are text only (the directory item carries an avatar thumb that is not even rendered). Commission package cards show
  title, price and status. Artwork appears only on the creator page, as a vertical list of showcase sections.

What the three references share:

1. Cards are led by artwork; text under the image is reduced to artist, title, price and an open/closed badge.
2. Visitors browse listings (commission services, artworks), not only artists.
3. Artist directories show a strip of each artist's work.
4. The artist page has a banner, an avatar and tabs.
5. The listing page is two columns: gallery on the left, a pinned price panel on the right, terms as short tiles.

Why now: the wave 1 switch-on (publishing, `manual_only` tips, trust enforcement) is the first time people outside
the project see creator pages. The owner chose to redesign before that moment.

## 2. Owner decisions (2026-11-14)

| # | Decision |
|---|---|
| D1 | Redesign Pawket's UI/UX. This replaces the active decision "shadcn adopted incrementally … without redesigning the existing visual identity". |
| D2 | The effort includes the social features the references have (reviews, follow, bookmarks), not only look and layout. |
| D3 | It is split into separate increments in this order: **I11** new look plus art-first public pages and browse (this document); **I12** bookmarks and follow; **I13** reviews and sold counts. General chat stays out unless the owner reverses "no general direct messaging". |
| D4 | I11 is built **before** the wave 1 switch-on. I12 and I13 come after go-live. Wave 1 moves back by the time I11 takes. |
| D5 | Tone: **A, "Đêm studio"** — dark surfaces, amber accent (chosen over a bright candy tone and over keeping the warm paper colours). |
| D6 | Creator page layout: **profile column** — profile, tip action and commission list pinned on the left, artwork on the right (chosen over a banner-header layout). |
| D7 | Home page and package page as shown in the mockups: home at wave 1 is artworks and artists; at wave 2 a commission grid is added; the package page is two columns with a pinned price panel. |
| D8 | Build approach 1: re-theme the whole site through tokens first, then rebuild the public pages; commission browse sits behind the commission switch. |

Effect on decisions already in force (recorded in `docs/decisions/active-decisions.md` on approval):

- "Discovery: … No ranking, feeds, follows, likes or full-text search" (Increment 3) is **partly superseded**: I11 adds a
  newest-first artwork feed and a commission package browse; I12 will add follows and bookmarks. **Still in force:** no
  ranking (ordering is chronological or by handle only) and no full-text search.
- "Catalog entries are portfolio showcases, never products or payment entry points" **stays in force**: an artwork tile
  never carries a price or an order action.
- "UI copy is Vietnamese; project docs are English" stays in force.

## 3. Goals, non-goals, anti-goals

Goals

- G1. Every public surface leads with artwork.
- G2. One dark identity on every screen: public pages, account, creator workspace, owner pages.
- G3. The design works with commissions off (wave 1) and on (wave 2) without a second redesign; commission UI appears
  with the switch.
- G4. Money, dispute and trust flows behave exactly as before. Only presentation changes.
- G5. Accessibility holds on the dark theme: no serious or critical axe violation, visible keyboard focus, no horizontal
  overflow at 375 px.

Non-goals (I11)

- Reviews, ratings, sold counts, follow, bookmarks (I12, I13); general chat; full-text search; ranking or "trending";
  shop or merchandise; a light-theme toggle; email template redesign; new image derivative sizes; reworking the layout
  of creator workspace, order, case or owner screens (they receive the new tokens only); adult content.

Anti-goals (the increment fails if any of these happens, even if it looks right)

- Fake social proof: placeholder ratings, counters or disabled buttons for features that do not exist.
- Any change to payment instruction content or order, the QR payload, the exact-text fallback, or which seller bank
  fields are shown and where.
- An artwork tile becoming a payment entry point.
- A browse page exposing unpublished, hidden, suspended or former-revision content, or being reachable while
  `CREATOR_PUBLISHING_MODE` is `disabled`.
- Commission UI visible on any public page while `COMMISSION_INTAKE_MODE` is `disabled`.
- Removing or hiding a report affordance that exists today.

## 4. Constraints from the current code

- **Styling.** Root `tokens.css` → `apps/web/src/ui/tokens.css` → `apps/web/src/app/globals.css` (about 1,650 lines of
  legacy classes such as `.site-frame`, `.work-surface`, `.button-link`, `.eyebrow`) plus shadcn components (Base UI,
  Tailwind v4). The shadcn semantic variables are mapped onto Pawket tokens at the end of `globals.css` (`@theme inline`
  and the `:root` block after it). There is no hard-coded colour in `globals.css`, and none in TSX outside
  `components/ui`. Legacy pages rely on browser defaults; the shadcn base reset is scoped to `[data-slot]` trees.
- **Fonts.** Self-hosted `@fontsource` Chivo and Be Vietnam Pro. Vietnamese glyph coverage is mandatory for any font.
- **Tests bound to the look.** `ui-regression.playwright.ts` (19 full-page snapshots, `win32` only, `maxDiffPixels: 0`
  for all but one), `resolution-ui.playwright.ts` (2 element snapshots; 21 files in total), `ui-foundation.playwright.ts` (`toHaveCSS` on
  heights, borders and outlines), axe in 39 places failing on serious or critical violations, and suites that write
  screenshots into `docs/audits/`.
- **Public catalog** (`packages/catalog/src/public-catalog-query.ts`). `resolvePublicCreator`; `listPublicCreators`
  (limit 24, cursor, closed discipline filter, handle prefix, ordered by handle, bounded candidate scan); a
  `creator_discovery_projections` table backs the directory. Published media has `thumb`, `display` and `large`
  derivatives bounded by 384, 1280 and 2400 px boxes. `/media/{assetId}/{variant}` serves a derivative only when a
  published revision references it. A creator has at most 12 showcases, each with at most 4 media.
- **Publication model.** `creator_publication_revisions.publishedAt` is per revision. There is no stored
  first-publication time per showcase; it can be derived as the earliest `publishedAt` among revisions that contain the
  same `sourceShowcaseId`. Commission packages have `commission_package_revisions.publishedAt`.
- **Commissions.** `GET /api/v1/public/creators/{handle}/commissions` returns at most 12 packages with `showcaseId`,
  `terms`, `accepting`, `capacityAvailable`. There is no cross-creator package listing.
- **Switches.** `CREATOR_PUBLISHING_MODE`, `TIP_PAYMENTS_MODE`, `COMMISSION_INTAKE_MODE`, `TRUST_ENFORCEMENT_MODE`.
  I11 enables none of them.
- **Reports.** Page and showcase report forms on the creator page; a report dialog on packages.
- **QR.** `qrcode.react` renders black on white with a four-module margin. It stays exactly so.
- **Framework.** Next.js 16 with breaking changes; `apps/web/AGENTS.md` requires reading
  `node_modules/next/dist/docs/` before writing code.
- **Process.** `AGENTS.md`: approved spec, approved plan, then build; a push may deploy; no switch is enabled without
  recorded owner approval.

## 5. Approaches considered

1. **Re-theme through tokens first, then rebuild public pages (chosen, D8).** One change turns every screen dark with
   its layout intact; later changes rebuild the public pages. Never two colour systems; each unit deploys alone;
   workspace and owner screens get the new look without a rewrite. Cost: payment and dispute screens change appearance
   shortly before go-live and must be re-checked by tests and by eye.
2. **Rebuild public pages in a scoped dark theme first, re-theme the rest after go-live.** Leaves money screens
   untouched before wave 1. Cost: two identities for a while (a visitor goes from a dark creator page to a beige
   transfer page) and two token sets to maintain.
3. **Rewrite all screens on a new component system.** Cleanest end state. Dropped: it delays wave 1 the most and
   rewrites audited money flows for no user-visible gain over approach 1.

Approach 1 was chosen because colour is already centralised in tokens, which makes the re-theme small, and because it
avoids changing identity at the exact moment a buyer pays.

## 6. Design

### 6.1 Visual language (tone A)

Keep the existing token **names** so legacy CSS keeps resolving; change their **values**; add tokens only where a new
role appears. Starting values from the approved mockup (the builder tunes them to meet the contrast rules below):

| Role | Starting value |
|---|---|
| Page background | `#0f1015` |
| Card surface | `#191b23` |
| Raised or muted fill (chips, tiles, inputs) | `#242733` |
| Text | `#f3f4f8` |
| Secondary text | `#9ba1b3` |
| Hairline between surfaces | `#2b2f3b` |
| Accent (primary button fill, links, price, active chip, eyebrow) | amber `#ffc94a` |
| Text on accent | `#1a1505` |
| "Open" badge | `#b6f27a` with `#12240a` text |
| "Closed" or "paused" badge | `#2f3340` with `#c3c8d8` text |
| Card radius / control radius / pill | 14 px / 10 px / full |

Rules

- `color-scheme: dark`. The site does not follow the OS colour scheme and has no toggle.
- Primary action is an amber fill with dark text; secondary is an outlined ghost button. The shadcn `--primary` maps to
  the accent, not to ink.
- Text contrast at least 4.5:1 (3:1 for large text); input and control boundaries at least 3:1 against their
  background; the focus ring is visible on dark surfaces **and** on amber fills.
- Success, warning and error colours and their soft variants are re-derived for dark surfaces under the same rules.
- Artwork is never tinted. The only overlay allowed is a bottom caption scrim on tiles.
- Display font: **Space Grotesk** (500, 700), self-hosted through `@fontsource`, replacing Chivo. Body stays Be Vietnam
  Pro. **(agent call; it is the font the owner saw in tone A)** Vietnamese coverage must be verified in the build.
- Prices use the display font in the accent colour. Amounts keep the existing `formatVnd` output.
- Every existing token's usages are audited rather than assumed: a few rules use a text token as a fill (for example
  ink as a button background) and must move to the accent or a surface token so they do not invert on dark.

### 6.2 Shell

Header: wordmark; primary navigation; a compact artist lookup; "Tôi là nghệ sĩ"; the existing account control
(notification bell included) or "Đăng nhập".

- Navigation items: **Tác phẩm** → `/artworks`, **Commission** → `/packages` (rendered only when
  `COMMISSION_INTAKE_MODE` is `enabled`), **Nghệ sĩ** → `/creators`. Browse items are rendered only when
  `CREATOR_PUBLISHING_MODE` is `general_audience`. Route names are an **agent call**.
- The lookup field submits to the existing `/creators?handle=` prefix lookup and is labelled as a handle lookup.
  The mockup showed a free-text "search artworks or artists" field; that would be full-text search, which stays out
  (section 2). **(agent call, flagged for the owner)**
- The page context that the header centre shows today (`AppShell` `context`) moves into the page as an eyebrow or
  breadcrumb. The owner navigation shown for `context === "Owner workspace"` is kept.
- The per-page `action` link that pages pass to `AppShell` today (for example "Danh sách commission") stays available
  with the same accessible name; its placement is the builder's choice.
- The account control keeps the destinations it has today. I11 adds no new account destinations. **(agent call)**
- "Tôi là nghệ sĩ" goes where the home page's creator button goes today (`/creator/apply`).
- The lookup keeps the existing handle pattern as client-side validation, so an invalid entry is stopped in the
  browser instead of reaching the route's 404.
- In R1 the header keeps its current structure in the new colours. The new navigation arrives in R2 together with the
  routes it points to.
- Footer keeps its content, restyled.
- At 375 px the header wraps or collapses without horizontal overflow. The pattern is the builder's choice.

### 6.3 Home `/`

```
[ Pawket.  Tác phẩm  (Commission)  Nghệ sĩ   [ handle lookup ]   Tôi là nghệ sĩ  Đăng nhập ]
  H1 headline
  one-line lede
  ( Tất cả ) ( Minh hoạ ) ( Vẽ tay ) ( Hội hoạ ) ( Truyện tranh ) …      discipline chips
  Gói commission đang nhận            Xem tất cả →     only when intake is enabled
  [art][art][art][art]                                 package cards
  Tác phẩm mới                        Xem tất cả →
  [art][art][art][art]                                 artwork tiles
  Nghệ sĩ                             Xem tất cả →
  [ avatar name tags | 4 thumbs ]  [ avatar name tags | 4 thumbs ]
```

- Publishing disabled: headline, lede and account actions only. No browse section, no navigation to browse routes.
- Publishing enabled: discipline chips link to `/artworks?discipline=…`; "Tác phẩm mới" shows the 8 newest artworks,
  at most 2 per artist so one artist cannot fill the row; the artist section shows the 4 artists whose pages were
  first published most recently and is titled "Nghệ sĩ mới" (ordering by handle would pin the same four forever);
  the commission section shows up to 8 packages that are currently accepting and exists only when intake is enabled.
  **(agent calls)**
- With no published creator yet, the sections give way to one empty state with a call to open a creator page.
- The stale "availability strip" is removed. Headline and lede copy are the owner's (section 8).

### 6.4 Artwork feed `/artworks` (new)

- A grid of artwork tiles. A tile is one published showcase: its first media cropped to 3:4, the title, the artist's
  avatar and display name. It links to the artwork page (6.6). No price, no order action.
- Filter: the closed discipline list, as chips. Pagination: cursor, "Xem thêm". Unknown query parameters return 404, as
  on `/creators`.
- Order: **first-publication time, newest first** — the earliest `publishedAt` among revisions containing the same
  source showcase — so republishing a page does not bump its artworks. **(agent call)**
- Visibility: exactly the rules `resolvePublicCreator` applies (active creator, published page, current published
  revision, nothing hidden by moderation or suspension), `general_audience` only.
- 404 while publishing is disabled.

### 6.5 Artist directory `/creators`

- Each artist is a row card: avatar, display name, `@handle`, disciplines, two lines of introduction, up to 4 artwork
  thumbs (first media of the first four showcases by position), "Xem trang".
- Filters, handle-prefix lookup, cursor pagination and ordering by handle stay as they are.
- Data: the directory item gains the avatar it already carries plus up to four cover thumbs.

### 6.6 Creator page `/creators/[handle]` (profile column, D6)

```
[ banner: cover image, or a generated gradient when there is none                    ]
┌ profile column ─────────┐  Tác phẩm · N    Commission · N    Tip
│ (avatar)                │  ─────────────
│ Display name            │  [art][art][art]
│ @handle                 │  [art][art][art]
│ (Minh hoạ) (Hội hoạ)    │
│ introduction            │
│ [ Gửi tip ]             │
│ Commission  (Đang nhận) │
│  ▫ title      350.000 ₫ │
│  ▫ title      180.000 ₫ │
│  Xem tất cả             │
│ Báo cáo trang này       │
└─────────────────────────┘
```

- Desktop: the profile column is sticky beside the content. Narrow screens: it stacks above the content.
- Tabs are server-rendered links (`?tab=works|commissions|tip`), no client state: **(agent call)**
  - **Tác phẩm** (default): artwork tiles with a title caption, three columns on desktop, two on narrow screens.
  - **Commission**: only when intake is enabled and the creator has public packages. Package cards as in 6.7.
  - **Tip**: only when the existing `PublicTip` would render a form. It contains the existing tip form, unchanged.
  - An unknown or unavailable `tab` value renders the default tab. The canonical URL stays the page without `tab`.
- "Gửi tip" in the profile column links to the tip tab and is rendered under the same condition as that tab.
- The compact commission list in the profile column shows up to three packages and a link to the commission tab, under
  the same condition as that tab.
- "Báo cáo trang này" opens the existing page report form.
- **Artwork page** `/creators/[handle]/works/[showcaseId]` (new, **agent call**): all media of the showcase, title,
  discipline, description, the external link with today's `rel` and referrer policy, the existing showcase report form,
  a link back to the artist and more artworks by the same artist. It replaces the `#showcase-{id}` anchors; the package
  page link is updated. Whether it also opens as an overlay from the grid is the builder's choice; the page itself must
  exist and be server-rendered. The id in the URL is the source showcase id (the value `#showcase-{id}` and a
  package's `showcaseId` use today). A showcase that is not in the current published revision returns 404.
- The creator's own preview (`/creator/preview`) renders through the same components as the public creator page, with
  its preview media URLs, so the preview matches what will be published.
- Metadata, canonical URL, former-handle redirect and the robots rule tied to the publishing mode are unchanged; the
  artwork page gets its own title and canonical URL under the same rules.

With commissions and tips both off, the page is banner, profile, and the artwork grid. That state must look complete.

### 6.7 Package card and package page

Package card (creator page, home, `/packages`): sample artwork cropped to 3:4, status badge, title, artist, price or
"Giá theo brief", and "N ngày · N vòng sửa" when terms exist. Status comes from `accepting` and `capacityAvailable`
with today's wording.

Sample artwork is the media of the showcase the package is linked to (`showcaseId`). A package with no linked showcase
shows the artist's avatar on a neutral block. The package workbench gains one line prompting the artist to link an
artwork. **(agent call)**

Package page `/creators/[handle]/commissions/[packageId]`:

```
Artist · Commission · Package title
┌ gallery ───────────────┐  ┌ price panel (pinned) ──────────┐
│ main image             │  │ ROUTE LABEL                    │
│ [t][t][t][t]           │  │ Package title                  │
├────────────────────────┤  │ 350.000 ₫                      │
│ Mô tả                  │  │ [7 ngày][2 vòng][7 ngày][use]  │
│ Phạm vi công việc      │  │ [ Gửi yêu cầu ]                │
│ Sản phẩm bàn giao      │  │ direct-transfer note           │
│ Quyền sử dụng          │  │ (avatar) Artist   [Xem trang]  │
│ Điều khoản của nghệ sĩ │  └────────────────────────────────┘
│ Chính sách áp dụng     │
│ Báo cáo gói này        │
└────────────────────────┘
```

- **Nothing shown today is removed.** Every field `CommissionTerms` renders, the policy document, the brief
  instructions, the paused notice, the sign-in prompt and the report dialog remain. The terms and policy stay visible
  before a request can be submitted.
- The existing `CommissionRequest` form keeps its behaviour. "Gửi yêu cầu" leads to it; where the form sits is the
  builder's choice.
- The four tiles are turnaround, revision allowance, review window and a short usage label; the full usage text stays
  in its section.
- Narrow screens: one column, price panel directly under the gallery.

### 6.8 Package browse `/packages` (wave 2 only)

- Exists only when `COMMISSION_INTAKE_MODE` is `enabled`; otherwise 404 and no navigation item.
- Package cards across creators; discipline chips; cursor pagination; order by first-publication time, newest first.
  Packages that are open but not accepting are listed with their badge. A package whose discipline is not in the
  closed list appears only under "Tất cả".
- Visibility: open packages with a published revision, from active creators with a published page, honouring
  moderation hides and intake pauses exactly as the per-creator endpoint does today.
- The home commission section uses the same query.

### 6.9 Everything else

Tip receipt and payment pages, auth, settings, creator workspace, buyer and creator order pages, cases, help, policies,
notifications and owner pages receive the new tokens only. Their structure, copy and behaviour do not change. The
payment instruction block keeps its layout; the QR stays black on white with its quiet zone.

### 6.10 Images

- Grids use the `thumb` derivative and offer `display` through `srcset` for dense or large tiles; lazy loading;
  explicit dimensions; `alt` from the stored alternative text; `object-fit: cover`.
- Avatars use `thumb`; banners and the artwork page use `display`.
- Derivatives are WebP with alpha, so artwork with a transparent background would vanish into a dark surface. Every
  published image sits on a light opaque backing. (Found while planning R1, 2026-11-14.)
- The refund QR had no quiet zone; on a dark page it needs the same four-module margin and white plate as the tip QR.
  (Found while planning R1, 2026-11-14.)
- No new derivative in I11. If measured page weight is a problem, a mid-size derivative is a follow-up. **(agent call)**

### 6.11 Read-model additions

All are read-only.

1. Directory items with up to four cover thumbs.
2. A cross-creator artwork listing (discipline, cursor, limit).
3. A cross-creator public package listing (discipline, cursor, limit), wave 2.
4. Sample media for a package, resolved from its `showcaseId`.

Requirements: the same visibility predicates as today's public resolution; bounded scans in the manner of the existing
directory; validated opaque cursors; module boundaries respected (catalog owns showcases, the commission module owns
packages). If an index, projection or column is needed it must be expand-only, per the migration decision.

### 6.12 Release units

| Unit | Content | Gate |
|---|---|---|
| R1 | Tokens, font, shadcn mapping, restyled shell. Every screen dark, layouts intact. Snapshots regenerated. | None; deployable alone |
| R2 | Home, `/artworks`, directory rows, creator page with tabs, artwork page, read models 1–2. | Visible only with publishing enabled |
| R3 | Package card, package page, `/packages`, home commission section, read models 3–4. | Visible only with intake enabled |

Each unit is its own pull request. No unit changes a switch.

### 6.13 Verification

- New read models: integration tests for visibility (unpublished, suspended, hidden by moderation, former revision),
  ordering, pagination, discipline filter, limits, and parameter validation returning 404.
- Switch matrix in browser tests: publishing disabled (browse routes 404, minimal home); intake disabled (no commission
  UI on any public page, `/packages` 404); tips disabled (no tip tab or button).
- axe with no serious or critical violation and no horizontal overflow at 375 and 1440 px on every page touched.
- The 21 snapshots regenerated on `win32` and reviewed by eye before commit; `toHaveCSS` assertions updated only where
  the design changes the asserted value. The snapshot suite (`pnpm test:ui-regression`) is not part of CI; it is run
  locally on Windows for every unit.
- All existing browser suites pass, tip and commission journeys included.
- An owner visual pass on a named list of screens (sign-in, security settings, creator application, creator workspace,
  package workbench, buyer and creator order detail with the payment instruction and QR, tip receipt, dispute and
  refund panels, owner queues, help and policies, notifications). The list goes into the plan.
- A Vietnamese copy audit of every new or changed string, by the owner.

## 7. Left to the builder

Exact token values within the contrast rules; spacing; breakpoints; component decomposition; how legacy classes are
refactored or retired; the narrow-screen header pattern; the gallery interaction; whether the artwork page also opens as
an overlay; where the request form sits on the package page; loading and empty states; query implementation and any
expand-only index or projection.

## 8. Open items for the owner

1. Headline and lede copy for the home page, and the navigation labels.
2. Confirm the header lookup is a handle lookup, not free-text search (6.2). Typing an artist's display name will not
   find them. The alternatives are no header lookup at all, or full-text search as its own piece of work.
3. Confirm Space Grotesk as the display font (6.1).
4. Confirm the home page rules: "Nghệ sĩ mới" by first publication, and at most 2 artworks per artist in
   "Tác phẩm mới" (6.3).

## 9. Later increments (context only, not designed here)

- **I12 bookmarks and follow.** The card reserves the top-right corner of the artwork for a bookmark control and the
  profile column reserves a place beside "Gửi tip" for follow. Nothing is rendered there in I11.
- **I13 reviews and sold counts.** A rating line under the artist name is reserved. Reviews only become meaningful once
  real commissions complete (wave 2) and must connect to the Increment 8 report, hide and appeal machinery.

## 10. Risks

- Payment and dispute screens change appearance shortly before go-live. Mitigation: behaviour is untouched, axe and
  the full browser suites gate each unit, and the owner does a visual pass.
- `thumb` (384 px box) is soft on dense displays; `display` is heavier. Measured in R2.
- The mockups the owner approved live in a local, ignored folder
  (`.superpowers/brainstorm/731-1794649643/content/`). This document, not those files, is the record.
