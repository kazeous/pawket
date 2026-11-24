# Audit CAT-1 — Showcase Holds Cover Their Images: Fix Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A creator can no longer bring back a showcase the owner hid, either by deleting and re-creating it or by putting
its image in another showcase.

**Architecture:** A showcase hold keeps its current key (the source showcase id plus the reported publication revision).
Its coverage is extended, by a read-time join, to the images that showcase had in the reported revision. The trust module
answers "which of these images are held?" through one new method on the existing `VisibilityReadPort`. Catalog publish
refuses a draft that uses a held image, and the public read model drops held images everywhere they appear. No
migration.

**Tech Stack:** TypeScript, PostgreSQL 18 with Drizzle, Vitest (PostgreSQL integration).

**Status:** approved by the owner as written on 2026-11-24, with C1–C4 as recommended (recorded in
`docs/decisions/active-decisions.md`).

**Source:** finding CAT-1 (High) of the local pre-deployment code audit (2026-11-14/15, at `5070998`). The report
is the untracked file `D:\GitHub\pawket\docs\AUDIT_REPORT.md` (§2 row, §2.1 re-check, §3 details, §6.2 item 7). This plan
restates what the build needs, so the report is not required to build it.

**Base:** build on a branch cut from `main` after PR #64 (Increment 14) merges. Line numbers below are from that state,
read on `claude/i14-creator-identity` at `a6ddf17`. Increment 14 adds the `identityVerified` check to `publish`
(`catalog-service.ts:586-587`) and to the public read model (`public-catalog-query.ts:175-178`). This fix sits after both
checks and does not touch them.

## 0. Root cause

A visibility hold row (`public_visibility_holds`) targets `('showcase', sourceShowcaseId)` and records the reported
`publication_revision_id`. Every check that uses it compares only ids:

- `readHolds` / `readHoldsBatch` (`packages/trust/src/triage-service.ts:542-572`) return the held ids among the showcase ids
  the caller passes in.
- `publish` (`packages/catalog/src/catalog-service.ts:619-622`) passes the ids of the showcases still in the draft. It
  refuses only if one of those ids is held.
- `removeShowcase` (`:542-548`) has no hold check. `upsertShowcase` checks new images only for owner and state
  (`validateNewMediaReferences`, `:321-336`).
- The public read model (`packages/catalog/src/public-catalog-query.ts:182-201`) filters showcases by source id. Media
  serving (`isDerivativePublic`, `:450-464`) uses that read model.

The image itself is never bound to the hold. The trust retention port even keeps it out of media cleanup, so it stays
`ready`. Two bypasses follow:

1. **Delete and re-create.** The owner hides showcase S, which holds image A. The creator removes S, creates S2 with
   `media: [A]` (A is owned and ready), and publishes. The draft has no held id, so publish succeeds. S2 and
   `/media/A/large` are public again.
2. **Reuse in another showcase.** If A is also in showcase B, or the creator adds A to B, B shows A publicly and A is
   served. Hiding S never hid A.

The workbench UI only ever adds freshly uploaded images, so both bypasses need hand-made API requests. The honest path is
to remove S and publish. That path never touches the new rule.

## 1. The fix

**What a hold binds to.** A showcase hold now binds two identities:

- **The showcase lineage (unchanged).** The source showcase id survives edits and later revisions, so an edited S stays
  held.
- **The images (new).** These are the asset ids in `creator_publication_media` of S's row in the hold's own revision:
  `hold.publication_revision_id = showcase.revision_id` and `hold.target_id = showcase.source_showcase_id`. Asset ids are
  immutable and owner-bound, so they survive remove-and-recreate and reuse. The set is fixed to the revision the owner
  reviewed. An image the creator added to S after the report is hidden with S, but it is not held by itself.

The binding is derived by a join at read time. Nothing new is stored. The existing indexes serve the join:
`creator_publication_media_asset_showcase_idx` on `(asset_id, publication_showcase_id)` and
`public_visibility_holds_active_target_uidx` on `(target_type, target_id)` where the hold is not released. Page holds
stay as they are, because a page hold already refuses every publish and hides the whole page, and a creator has only one
page. When the owner restores the hold, the images are released with it.

**How each path refuses held content.**

| Path | Change |
| --- | --- |
| Publish | After the existing hold check, ask the port about the draft's showcase image ids. Any held image → `POLICY_VIOLATION`, with no side effects, like a held showcase today. |
| Public read model (`loadEffectiveBatch`) | One port call per batch with the visible showcases' image ids. Held images are dropped from every showcase's media, so the page, artwork feed, directory thumbs, package links, report snapshots and `isDerivativePublic` all stop showing them. |
| Media route `/media/[assetId]/[variant]` | No code change. It uses `isDerivativePublic`, which uses the read model. Responses are already `no-store`. |
| Draft edits (`upsertShowcase`, `saveDraft`, `removeShowcase`) | No change. Drafts are private, and publish is the single gate. Removing a held showcase is the honest path and stays allowed. |
| Creator's private preview (`isDerivativePreviewable`) | No change. The creator still sees their own draft image. |

**Migration:** none. The journal stays at 67 entries after Increment 14's `0066`. A database trigger on
`creator_publication_media` was considered and rejected. Publish and hide already lock the same `creator_pages` row, so
they cannot race. A trigger would put the rule in SQL a second time and need a migration of its own.

## 2. Owner decisions

Each needs the owner's "OK" with the plan approval. On approval, Claude records them in
`docs/decisions/active-decisions.md` (who and when) before the build starts.

- **C1 What a showcase hide covers.** Recommended: the showcase and every image it had in the reported revision,
  wherever the creator puts that image later, until the owner restores the hold. Text is not carried over. A new
  showcase with copied text and a new image is new content and needs a new report. Alternative: also block exact copies
  of the title and description. Changing one character evades that, so it is not recommended.
- **C2 A showcase that already contains a held image.** Recommended: drop only the held image from the public page, so
  the rest of that showcase stays visible (text-only if A was its only image; the artwork feed then skips it).
  Alternative: hide the whole showcase. That is simpler to explain, but it hides work the owner never reviewed.
- **C3 Re-uploading the same picture as a new file.** Recommended: not blocked in this fix. It is deliberate evasion,
  and the owner answers it with a new report plus the I8 penalty ladder. It goes on the follow-up list. Alternative: an
  extra task that refuses a publish when a derivative's content hash equals a held image's derivative hash. That catches
  only byte-identical re-encodes, so one re-save or crop defeats it.
- **C4 No UI or copy change.** A refused publish shows today's generic `POLICY_VIOLATION` message. Only a hand-made
  request can reach the new refusal, so no new Vietnamese copy is proposed. Alternative: a dedicated error code and message,
  plus a "hidden by the owner" marker on images in the workbench, as a small extra task.

## Global Constraints

- No migration, no switch change, no UI or copy change (C4).
- Trust owns hold data. Catalog reads it only through `VisibilityReadPort`; catalog code never queries
  `public_visibility_holds`.
- Held image set = `creator_publication_media.asset_id` of the publication showcase row that has
  `revision_id = hold.publication_revision_id` and `source_showcase_id = hold.target_id`, for holds with
  `target_type = 'showcase'` and `released_at is null`. Page holds contribute nothing.
- Port input: at most 2,400 unique UUIDs (48 pages × 50 references, the read model's largest batch). An empty input returns
  an empty set without a query. A non-array, a non-UUID or more than 2,400 unique ids throws
  `TriageServiceError("POLICY_VIOLATION")`.
- Fail closed. In publish, a malformed answer → `POLICY_VIOLATION`, and a thrown error aborts the transaction as today. In
  the read model, a malformed answer or a thrown error makes the whole batch invisible (the existing `return result` /
  `catch` paths).
- Process (owner rule of 2026-11-21): Codex implements and commits each task on the build branch; Claude reviews each
  task against this plan and re-runs its checks. Run gitleaks before any push. Never `gh pr merge --auto`.

## Review Focus

- **Restore releases the image.** After the owner restores the hold on S, A can be published and served again (Task 1,
  and Task 2's end-to-end test).
- **A report on an older revision.** The report names R1, where S had A; the creator already replaced A with C in R2.
  The hold covers A, not C. C stays hidden only while it sits in S (Task 1).
- **Duplicates.** The same image twice in one draft, or many pages in one batch, give one deduplicated port call (Task 2).
- **Malformed port answers.** An extra id, a Proxy, an array instead of a Set, or a throw all fail closed in publish and
  in public reads (Task 2).
- **Unchanged page holds and avatars.** A page hold still hides the page and holds no images. Avatar and cover assets
  are never reported held by a showcase hold (Task 1).

---

## File structure

| File | Responsibility |
| --- | --- |
| `packages/trust/src/triage-service.ts` | New `readHeldAssetIds` on `visibilityReadPort` |
| `packages/catalog/src/catalog-ports.ts` | `VisibilityReadPort.readHeldAssetIds` type |
| `packages/catalog/src/runtime-boundary.ts` | `readHeldAssetSet` answer validation, shared by publish and reads |
| `packages/catalog/src/catalog-service.ts` | Publish refuses held images |
| `packages/catalog/src/public-catalog-query.ts` | Read model drops held images |
| `apps/web/src/platform/runtime.ts` | Wiring |
| Test fakes (Task 2 list) | Add the new port method |
| `apps/web/tests/catalog-held-media.integration.test.ts` (new) | End-to-end regression of both bypasses with the real trust port |

---

### Task 1: Trust answers which images are held

**Files:**
- Modify: `packages/trust/src/triage-service.ts` (add `readHeldAssetIds` beside `readHolds`, `:542-572`; add it to
  `visibilityReadPort`)
- Test: `packages/trust/tests/visibility-port.integration.test.ts`

**Interfaces:**
- Produces: `visibilityReadPort.readHeldAssetIds(database: PawketDatabase | PawketTransaction, assetIds: readonly string[]): Promise<ReadonlySet<string>>`
  returns a new native `Set` holding the input ids that an active showcase hold covers.

- [ ] **Step 1: Write the failing tests** (the file already seeds page `pageId`, revision `revisionId`, showcase
  `showcaseId` with `showcaseAssetId`, and `avatarAssetId`, `coverAssetId`, `unprotectedAssetId`):

```ts
test("a showcase hold covers the images of its reported revision", async () => {
  // Break caught: a creator re-creates a hidden showcase or reuses its image elsewhere (CAT-1).
  const reportId = await report("showcase");
  await service().hide(hideCommand(reportId));
  await expect(port().readHeldAssetIds(connection.db, [showcaseAssetId, unprotectedAssetId, avatarAssetId, coverAssetId]))
    .resolves.toEqual(new Set([showcaseAssetId]));
});

test("a page hold, a released hold and an empty input hold no images", async () => { /* page hide → empty set;
  showcase hide then restore (stepUpProofId "restore", expectedVersion 2, holdId from the hide result, fresh idempotency
  key and request id) → empty set; readHeldAssetIds(db, []) → empty set */ });

test("a hold covers the reported revision's images, not a later revision's", async () => { /* beforeAll also seeds
  revision R2 (revision_number 2) with a publication showcase row for the same showcaseId holding unprotectedAssetId;
  report and hide against revisionId (R1) → readHeldAssetIds([showcaseAssetId, unprotectedAssetId]) equals
  Set([showcaseAssetId]) */ });

test("rejects malformed input", async () => {
  for (const input of [["not-a-uuid"], Array.from({ length: 2_401 }, () => randomUUID()), "x" as unknown as string[]]) {
    await expect(port().readHeldAssetIds(connection.db, input)).rejects.toMatchObject({ code: "POLICY_VIOLATION" });
  }
});
```

`port()` is `service().visibilityReadPort`.

- [ ] **Step 2: Run to verify failure:** `pnpm test:integration packages/trust/tests/visibility-port.integration.test.ts` → FAIL
  (`readHeldAssetIds` is not a function).
- [ ] **Step 3: Implement** `readHeldAssetIds`. Validate with `Array.isArray`, `validUuid` and the 2,400 cap on the
  deduplicated ids. Return `new Set()` for empty input. Query with `selectDistinct({ assetId: creatorPublicationMedia.assetId })`
  from `creatorPublicationMedia`, inner join `creatorPublicationShowcases` on the showcase id, and inner join
  `publicVisibilityHolds` on `targetType = 'showcase'`, `targetId = sourceShowcaseId`, `publicationRevisionId = revisionId`
  and `releasedAt is null`. Filter with `inArray(creatorPublicationMedia.assetId, ids)`. Add a comment naming the cap's
  origin.
- [ ] **Step 4: Run** the file → PASS, then `pnpm test:integration packages/trust` → PASS.
- [ ] **Step 5: Commit**: `feat(trust): report which images an active showcase hold covers`.

### Task 2: Catalog refuses and hides held images

**Files:**
- Modify: `packages/catalog/src/catalog-ports.ts` (`VisibilityReadPort`, `:85-96`), `packages/catalog/src/runtime-boundary.ts`,
  `packages/catalog/src/catalog-service.ts` (`publish`, after `:622`), `packages/catalog/src/public-catalog-query.ts`
  (`loadEffectiveBatch`, between `:190` and `:191`), `apps/web/src/platform/runtime.ts` (`visibilityReadPort`, `:286-295`)
- Modify (fakes gain `async readHeldAssetIds() { return new Set<string>(); }` unless a test needs more):
  `apps/web/tests/{creator-tip-settings.integration.test.ts,increment-three-global-setup.ts (two fakes),increment-four-global-setup.ts,increment-six-global-setup.ts,tip-confirmation.integration.test.ts,tip-creation.integration.test.ts}`,
  `packages/admin/tests/creator-publication-suspension.integration.test.ts`,
  `packages/catalog/tests/{public-artwork-feed,public-catalog-query,public-package-browse,publication,switch-off-rehearsal}.integration.test.ts`.
  `pnpm typecheck` lists any fake this list misses.
- Create: `apps/web/tests/catalog-held-media.integration.test.ts` (end-to-end regression with the real trust port)
- Test: `packages/catalog/tests/publication.integration.test.ts`, `packages/catalog/tests/public-catalog-query.integration.test.ts`

**Interfaces:**
- Consumes: Task 1's `readHeldAssetIds`.
- Produces: `VisibilityReadPort.readHeldAssetIds(db, assetIds: readonly string[]): Promise<ReadonlySet<string>>`.
  `readHeldAssetSet(value: unknown, requestedIds: readonly string[]): ReadonlySet<string> | null` in `runtime-boundary.ts`
  returns null unless `readExactNativeStringSet(value)` succeeds and every member is in `requestedIds`.

The end-to-end test uses the real `createCatalogService`, `createPublicCatalogQuery` (`@pawket/catalog`) and
`createTriageService` (`@pawket/trust`), wired the way `runtime.ts` does it. A holder object breaks the trust ↔ catalog
cycle, and the catalog `visibility` forwards all three port methods to `triage.visibilityReadPort`. The file follows the
schema-per-run pattern of `packages/trust/tests/visibility-port.integration.test.ts` (Drizzle `migrate` into a fresh
schema) and seeds an `identity_users` row each for the creator and the owner. Fakes are allowed only for:
- creator seeds: active, `identityVerified: true`;
- the media catalog: an in-memory `ReadyMedia` map with `resolveReadyAssets` and `resolveReadyAssetsBatch`, as in
  `public-catalog-query.integration.test.ts`;
- the triage step-up proof: always accepted.

Triage's `catalogModeration` forwards to the query's `resolveVisibleReportTarget` and `readRevisionTarget`. Reports are
inserted into `public_content_reports` the way the trust test does (`state: "open"`, `version: 1`). Hide and restore then
go through the real triage service.

- [ ] **Step 1: Write the failing publish tests.** The harness gains a `heldAssetIds` option, a `heldAssetMode`
  (`"extra_id" | "proxy" | "array" | "throws"`) and a recorder of each call's input.
  - `publish refuses a re-created showcase that reuses a held image`: publish S[A]; add A to `heldAssetIds`;
    `removeShowcase(S)`; `upsertShowcase` of a new showcase with `media: [A]` resolves; `publish` rejects
    `{ code: "POLICY_VIOLATION" }`; `authoritativePublication` equals its value before the publish.
  - `publish refuses a draft whose other showcase still holds a held image`: draft S[A], B[A, C]; hold A; remove S;
    publish → `POLICY_VIOLATION`; edit B to `[C]` → publish resolves.
  - `publish asks once with the draft's deduplicated showcase image ids`: draft B[A, C] and D[A] → the recorder holds
    exactly one call with the ids of A and C. Avatar and cover are never passed.
  - `test.each(["extra_id", "proxy", "array", "throws"])("publish fails closed when the held-image answer is %s")`:
    rejects, and `authoritativePublication` is unchanged.
- [ ] **Step 2: Write the failing read-model tests.** The fake gains an `assetHoldIds` set, a `providerCalls.visibilityAssets`
  counter and the same four modes. Update any exact `providerCalls` assertion for the new key.
  - `a held image is dropped from every showcase that reuses it and is not served`: publish S[A] and B[A, C]; hold A
    (S not held). `resolvePublicCreator` shows S with `media: []` and B with only C; `isDerivativePublic(A, v)` is false
    for `thumb`, `display` and `large`; `isDerivativePublic(C, "large")` is true; `resolveVisibleReportTarget` for B gives
    `mediaAssetIds: [C]`. With A as B's only image, B is listed with `media: []` and `listPublicArtworks` has no tile
    for B.
  - `one held-image read per batch`: `readPublicPages` of three published pages → `providerCalls.visibilityAssets === 1`.
  - `test.each(["extra_id", "proxy", "array", "throws"])("a %s held-image answer hides the batch")`:
    `resolvePublicCreator` → `{ kind: "not_found" }`, and `isDerivativePublic` for a visible image → false.
- [ ] **Step 3: Write the failing end-to-end tests** in `catalog-held-media.integration.test.ts`:
  - `a hidden showcase cannot come back by delete and re-create (CAT-1)`: publish S[A] and T[C]; report S and hide it;
    remove S; create S2 with `[A]` → the draft save resolves; publish → `POLICY_VIOLATION`. `resolvePublicCreator` shows T
    only, and `isDerivativePublic(A, "large")` is false. Remove S2 → publish resolves, and A is still not public. Restore
    the hold, then create S3 with `[A]` → publish resolves and `isDerivativePublic(A, "large")` is true.
  - `a hidden showcase's image cannot be shown through another showcase (CAT-1)`: publish S[A] and B[A, C]; hide S.
    Public B shows only C; `isDerivativePublic(A, v)` is false for all three variants. Remove S and publish →
    `POLICY_VIOLATION`, because B still holds A. Edit B to `[C]` → publish resolves.
  - `adding a held image to an existing showcase is refused at publish (CAT-1)`: publish S[A] and T[C]; hide S; remove S;
    edit T to `[C, A]` → publish `POLICY_VIOLATION`.
- [ ] **Step 4: Run to verify failure:** `pnpm test:integration packages/catalog/tests/publication.integration.test.ts packages/catalog/tests/public-catalog-query.integration.test.ts apps/web/tests/catalog-held-media.integration.test.ts`
  → FAIL. The end-to-end tests fail at the first expected `POLICY_VIOLATION`, because publish still succeeds: that is the
  audit's bypass reproduced.
- [ ] **Step 5: Implement.**
  - Port type and `readHeldAssetSet`.
  - `publish`: after the existing hold check, take the unique asset ids of `mediaRows`. If there are any, read them with
    `input.visibility.readHeldAssetIds(tx, ids)` and validate with `readHeldAssetSet`. Null or non-empty →
    `fail("POLICY_VIOLATION")`.
  - `loadEffectiveBatch`: after `heldChecked`, collect the unique asset ids of media rows in the not-held showcases of
    every context, and make one port call if there are any. A null answer → `return result`. In `mediaContexts`, filter
    `visibleMedia` to drop held asset ids; `visibleShowcases` is unchanged (C2).
  - `runtime.ts`: forward `readHeldAssetIds` like `readHolds`.
  - Fakes.
- [ ] **Step 6: Run** `pnpm typecheck`, `pnpm test`, and `pnpm test:integration packages/catalog packages/admin apps/web` → PASS.
- [ ] **Step 7: Commit**: `fix(catalog): refuse and hide images covered by a showcase hold`.

### Task 3: Whole-fix verification and docs

**Files:**
- Modify: `docs/progress/current-status.md` (next action 2, testing record, follow-ups), `docs/plans/current-plan.md`
  (status of the CAT-1 line)

- [ ] **Step 1: Run the whole suite:** `pnpm verify` (lint, typecheck, unit, integration, build) → PASS.
  `pnpm test:browser`, `pnpm test:browser:increment-four` and `pnpm test:browser:increment-six` → PASS unchanged. These
  cover the edited fakes and the owner hide/restore flow in `public-content-reporting.playwright.ts`.
- [ ] **Step 2: Docs.**
  - `current-status.md`: mark next action 2 built, with the verified counts. Add C3's deferred hash check and C1's
    text-copy residual to the follow-ups.
  - `current-plan.md`: change the plan line to built.
  - Add a fix-status note under CAT-1 in the local `D:\GitHub\pawket\docs\AUDIT_REPORT.md`. It is untracked; do not
    commit it.
- [ ] **Step 3: Run gitleaks** on the branch, then commit: `docs: record the CAT-1 fix and verification`.

## 3. Not in this fix

- Re-upload of the same picture as a new asset (C3) and copied showcase text (C1): follow-ups.
- A refusal when a held image is added to a draft, and a workbench marker for held images: drafts are private and the UI
  cannot reuse an image (C4).
- CAT-5 (a page hold has no path to a corrected republish), CAT-2 (per-target report cap) and CAT-3 (owner queue paging):
  separate audit findings, not gates in the 2026-11-21 switch-on order.
