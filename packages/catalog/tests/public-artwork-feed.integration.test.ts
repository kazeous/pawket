import { Buffer } from "node:buffer";
import { randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";

import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";

import { createDatabase, identityUsers, type PawketDatabase } from "@pawket/database";
import {
  createCatalogService,
  createPublicCatalogQuery,
  type CreatorSeed,
  type Discipline,
  type MediaReference,
  type ReadyMedia,
} from "../src/index.js";

const databaseUrl = process.env.TEST_DATABASE_URL;
if (!databaseUrl) throw new Error("TEST_DATABASE_URL is required for catalog integration tests");

const schemaName = `public_artwork_feed_${process.pid}_${Date.now()}`;
const migrationsDirectory = new URL("../../database/migrations/", import.meta.url);
const commandFingerprintKey = new Uint8Array(32).fill(37);
let db: PawketDatabase;
let closeDatabase: (() => Promise<void>) | undefined;

const t1 = new Date("2026-08-30T05:00:00.000Z");
const t2 = new Date("2026-08-30T05:00:01.000Z");
const t3 = new Date("2026-08-30T05:00:02.000Z");
let clock = t1;

const capabilities = new Map<string, CreatorSeed["capabilityState"]>();
const identityVerification = new Map<string, boolean>();
const media = new Map<string, ReadyMedia>();
const pageHoldIds = new Set<string>();
const showcaseHoldIds = new Set<string>();
let visibilityBatches = 0;

function seed(userId: string): CreatorSeed | null {
  const capabilityState = capabilities.get(userId);
  const identityVerified = identityVerification.get(userId) ?? true;
  return capabilityState ? {
    userId, capabilityState, capabilityVersion: 1, approvedRevisionId: randomUUID(),
    identityVerified,
    displayName: "Seed", introduction: "Seed intro",
  } : null;
}

const creatorSeeds = {
  async getCreatorSeed(_database: unknown, userId: string) {
    return seed(userId);
  },
  async getCreatorSeeds(_database: unknown, userIds: readonly string[]) {
    return new Map(userIds.map((userId) => [userId, seed(userId)] as const));
  },
};

function resolveAssets(ownerUserId: string, references: readonly MediaReference[]) {
  return new Map(references.flatMap((reference) => {
    const asset = media.get(reference.assetId);
    return asset?.ownerUserId === ownerUserId && asset.purpose === reference.purpose ? [[asset.assetId, asset] as const] : [];
  }));
}

const mediaCatalog = {
  async resolveReadyAssets(_database: unknown, ownerUserId: string, references: readonly MediaReference[]) {
    return resolveAssets(ownerUserId, references);
  },
  async resolveReadyAssetsBatch(_database: unknown, requests: readonly { ownerUserId: string; references: readonly MediaReference[] }[]) {
    return new Map(requests.map(({ ownerUserId, references }) => [ownerUserId, resolveAssets(ownerUserId, references)] as const));
  },
};

function holds(pageId: string, showcaseIds: readonly string[]) {
  return { pageHeld: pageHoldIds.has(pageId), heldShowcaseIds: new Set(showcaseIds.filter((id) => showcaseHoldIds.has(id))) };
}

const visibility = {
  async readHolds(_database: unknown, pageId: string, _revisionId: string, showcaseIds: readonly string[]) {
    return holds(pageId, showcaseIds);
  },
  async readHoldsBatch(_database: unknown, requests: readonly { pageId: string; revisionId: string; showcaseIds: readonly string[] }[]) {
    visibilityBatches += 1;
    return new Map(requests.map(({ pageId, showcaseIds }) => [pageId, holds(pageId, showcaseIds)] as const));
  },
  async readHeldAssetIds() { return new Set<string>(); },
};

function composition(publishingMode: "disabled" | "general_audience" = "general_audience") {
  const common = { db, creatorSeeds, mediaCatalog, visibility, publishingMode };
  return {
    service: createCatalogService({ ...common, commandFingerprintKey, now: () => clock }),
    query: createPublicCatalogQuery(common),
  };
}

function actor(userId: string) {
  return { userId, sessionId: "session-artwork-feed", primaryAuthenticatedAt: clock };
}

function readyMedia(ownerUserId: string, purpose: MediaReference["purpose"]): ReadyMedia {
  const asset = {
    assetId: randomUUID(), ownerUserId, purpose,
    derivatives: {
      thumb: { derivativeId: randomUUID(), width: 384, height: 300 },
      display: { derivativeId: randomUUID(), width: 1280, height: 1000 },
      large: { derivativeId: randomUUID(), width: 2400, height: 1800 },
    },
  };
  media.set(asset.assetId, asset);
  return asset;
}

async function publishCreator(handle: string, options: {
  showcases?: number;
  disciplines?: readonly Discipline[];
  mediaPerShowcase?: readonly number[];
} = {}) {
  const userId = `feed-${handle}-${randomUUID()}`;
  capabilities.set(userId, "active");
  await db.insert(identityUsers).values({
    id: userId, name: handle, email: `${userId}@example.test`, canonicalEmail: `${userId}@example.test`,
    emailVerified: true, emailVerifiedAt: clock, emailVerificationProvenance: "password_email_challenge", createdAt: clock, updatedAt: clock,
  });
  const { service } = composition();
  const { pageId } = await service.initialize({ userId, requestId: `initialize-${handle}` });
  const owner = { actor: actor(userId), pageId };
  let version = (await service.claimHandle({
    ...owner, expectedVersion: 1, idempotencyKey: `claim-${handle}`, requestId: `claim-${handle}`, handle,
  })).draftVersion;
  const avatar = readyMedia(userId, "avatar");
  const cover = readyMedia(userId, "cover");
  version = (await service.saveDraft({
    ...owner, expectedVersion: version, idempotencyKey: `draft-${handle}`, requestId: `draft-${handle}`,
    draft: {
      displayName: `Creator ${handle}`, introduction: `Introduction for ${handle}`,
      primaryDiscipline: "illustration", secondaryDisciplines: [], avatarAssetId: avatar.assetId, coverAssetId: cover.assetId,
    },
  })).draftVersion;

  const showcaseAssets: ReadyMedia[][] = [];
  for (let position = 0; position < (options.showcases ?? 1); position += 1) {
    const assets = Array.from({ length: options.mediaPerShowcase?.[position] ?? 1 }, () => readyMedia(userId, "showcase"));
    showcaseAssets.push(assets);
    version = (await service.upsertShowcase({
      ...owner, expectedVersion: version,
      idempotencyKey: `showcase-${handle}-${position}`, requestId: `showcase-${handle}-${position}`,
      showcase: {
        position, title: `${handle} work ${position}`, description: "Public work",
        discipline: options.disciplines?.[position] ?? "illustration", contentLabel: "general_audience", externalUrl: null,
        media: assets.map(({ assetId }, index) => ({ assetId, alternativeText: `${handle} image ${position}-${index}` })),
      },
    })).draftVersion;
  }
  const workspace = await service.getWorkspace({ actorUserId: userId, pageId });
  const published = await service.publish({
    ...owner, expectedVersion: version, idempotencyKey: `publish-${handle}`, requestId: `publish-${handle}`,
  });
  return { ...published, userId, showcaseIds: workspace.showcases.map(({ id }) => id), showcaseAssets, avatar };
}

beforeAll(async () => {
  const root = createDatabase(databaseUrl);
  await root.db.execute(sql.raw(`create schema "${schemaName}"`));
  await root.close();
  const connection = createDatabase(`${databaseUrl}?options=-csearch_path%3D${schemaName},public`);
  db = connection.db;
  closeDatabase = connection.close;
  for (const filename of (await readdir(migrationsDirectory)).filter((entry) => entry.endsWith(".sql")).sort()) {
    const migration = await readFile(new URL(filename, migrationsDirectory), "utf8");
    for (const statement of migration.split("--> statement-breakpoint")) {
      if (statement.trim()) await db.execute(sql.raw(statement));
    }
  }
});

afterAll(async () => {
  await closeDatabase?.();
  const root = createDatabase(databaseUrl);
  await root.db.execute(sql.raw(`drop schema if exists "${schemaName}" cascade`));
  await root.close();
});

beforeEach(() => {
  clock = t1;
  capabilities.clear();
  identityVerification.clear();
  media.clear();
  pageHoldIds.clear();
  showcaseHoldIds.clear();
  visibilityBatches = 0;
});

test("hides an active creator's page and artwork across public reads until identity passes", async () => {
  const handle = "identity-gated-artist";
  const { pageId, revisionId, userId, showcaseIds, showcaseAssets } = await publishCreator(handle);
  const { query } = composition();
  const directoryQuery = { discipline: null, handlePrefix: handle, cursor: null, limit: 24 } as const;
  const feedQuery = { discipline: null, cursor: null, limit: 24 } as const;
  const target = { targetType: "page", targetId: pageId, publicationRevisionId: revisionId } as const;
  identityVerification.set(userId, false);

  expect(await query.resolvePublicCreator(handle)).toEqual({ kind: "not_found" });
  expect((await query.listPublicCreators(directoryQuery)).items).toEqual([]);
  expect((await query.listPublicArtworks(feedQuery)).items).toEqual([]);
  expect(await query.listLatestArtworks()).toEqual([]);
  expect(await query.listNewestCreators()).toEqual([]);
  expect(await query.listSitemapCreators()).toEqual([]);
  expect(await query.resolveVisibleReportTarget(db, target)).toBeNull();
  expect(await query.isDerivativePublic(db, showcaseAssets[0]![0]!.assetId, "display")).toBe(false);

  identityVerification.set(userId, true);
  expect(await query.resolvePublicCreator(handle)).toMatchObject({ kind: "visible", page: { pageId, showcases: [{ sourceShowcaseId: showcaseIds[0] }] } });
  expect((await query.listPublicCreators(directoryQuery)).items).toMatchObject([{ pageId }]);
  expect((await query.listPublicArtworks(feedQuery)).items).toMatchObject([{ sourceShowcaseId: showcaseIds[0] }]);
  expect(await query.listLatestArtworks()).toMatchObject([{ sourceShowcaseId: showcaseIds[0] }]);
  expect(await query.listNewestCreators()).toMatchObject([{ pageId }]);
  expect(await query.listSitemapCreators()).toMatchObject([{ canonicalHandle: handle }]);
  expect(await query.resolveVisibleReportTarget(db, target)).toMatchObject({ pageId });
  expect(await query.isDerivativePublic(db, showcaseAssets[0]![0]!.assetId, "display")).toBe(true);
});

test("lists artworks newest first by first publication", async () => {
  const a = await publishCreator("first-artist", { showcases: 2 });
  clock = t2;
  const b = await publishCreator("second-artist", { mediaPerShowcase: [2] });

  const { items, nextCursor } = await composition().query.listPublicArtworks({ discipline: null, cursor: null, limit: 24 });
  expect(items.map(({ sourceShowcaseId }) => sourceShowcaseId)).toEqual([b.showcaseIds[0], ...a.showcaseIds.toSorted().reverse()]);
  expect(items[0]).toEqual({
    sourceShowcaseId: b.showcaseIds[0], title: "second-artist work 0", discipline: "illustration", firstPublishedAt: t2,
    image: {
      assetId: b.showcaseAssets[0]![0]!.assetId, alternativeText: "second-artist image 0-0",
      thumb: { width: 384, height: 300 }, display: { width: 1280, height: 1000 },
    },
    creator: {
      pageId: b.pageId, canonicalHandle: "second-artist", displayName: "Creator second-artist",
      avatar: { assetId: b.avatar.assetId, width: 384, height: 300 },
    },
  });
  expect(nextCursor).toBeNull();
});

test("republishing does not move an artwork", async () => {
  const a = await publishCreator("republished-artist", { showcases: 2 });
  clock = t2;
  const b = await publishCreator("newer-artist");
  clock = t3;
  const { service, query } = composition();
  const republished = await service.publish({
    actor: actor(a.userId), pageId: a.pageId, expectedVersion: a.draftVersion,
    idempotencyKey: "republish-artist", requestId: "republish-artist",
  });
  expect(republished.revisionId).not.toBe(a.revisionId);

  const { items } = await query.listPublicArtworks({ discipline: null, cursor: null, limit: 24 });
  expect(items.map(({ sourceShowcaseId }) => sourceShowcaseId)).toEqual([b.showcaseIds[0], ...a.showcaseIds.toSorted().reverse()]);
  expect(items.map(({ firstPublishedAt }) => firstPublishedAt)).toEqual([t2, t1, t1]);
});

test("filters by the showcase discipline, not the creator's", async () => {
  const artist = await publishCreator("mixed-discipline", { showcases: 2, disciplines: ["illustration", "painting"] });
  const { query } = composition();
  const { items } = await query.listPublicArtworks({ discipline: "painting", cursor: null, limit: 24 });
  expect(items.map(({ sourceShowcaseId, discipline }) => ({ sourceShowcaseId, discipline }))).toEqual([
    { sourceShowcaseId: artist.showcaseIds[1], discipline: "painting" },
  ]);
});

test("leaves out held showcases, held pages, suspended creators, media-less showcases, and everything when disabled", async () => {
  const artist = await publishCreator("partially-visible", { showcases: 3, mediaPerShowcase: [1, 1, 0] });
  const heldPage = await publishCreator("page-held");
  const suspended = await publishCreator("creator-suspended");
  showcaseHoldIds.add(artist.showcaseIds[1]!);
  pageHoldIds.add(heldPage.pageId);
  capabilities.set(suspended.userId, "suspended");

  const feed = { discipline: null, cursor: null, limit: 24 } as const;
  const { items } = await composition().query.listPublicArtworks(feed);
  expect(items.map(({ sourceShowcaseId }) => sourceShowcaseId)).toEqual([artist.showcaseIds[0]]);
  expect(await composition("disabled").query.listPublicArtworks(feed)).toEqual({ items: [], nextCursor: null });
});

test("pages by 24 with a stable cursor and rejects bad input", async () => {
  const discipline = "comics";
  const idsByCreator: string[][] = [];
  for (const [index, count] of [12, 12, 3].entries()) {
    clock = new Date(t1.getTime() + index);
    const creator = await publishCreator(`paged-artist-${index}`, { showcases: count, disciplines: Array<Discipline>(count).fill(discipline) });
    idsByCreator.unshift(creator.showcaseIds.toSorted().reverse());
  }
  const expectedIds = idsByCreator.flat();
  const { query } = composition();
  const feed = { discipline, cursor: null, limit: 24 } as const;
  const first = await query.listPublicArtworks(feed);
  expect(first.items.map(({ sourceShowcaseId }) => sourceShowcaseId)).toEqual(expectedIds.slice(0, 24));
  expect(first.nextCursor).toEqual(expect.any(String));
  const last = await query.listPublicArtworks({ ...feed, cursor: first.nextCursor });
  expect(last.items.map(({ sourceShowcaseId }) => sourceShowcaseId)).toEqual(expectedIds.slice(24));
  expect(last.nextCursor).toBeNull();

  await expect(query.listPublicArtworks({ ...feed, limit: 23 as 24 })).rejects.toMatchObject({ code: "INVALID_QUERY" });
  await expect(query.listPublicArtworks({ ...feed, discipline: "nope" as Discipline })).rejects.toMatchObject({ code: "INVALID_QUERY" });
  const tampered = Buffer.from(JSON.stringify(["a1", "2026-08-30T05:00:00Z", expectedIds[23]])).toString("base64url");
  const outOfRange = Buffer.from(JSON.stringify(["a1", "0000-01-01T00:00:00.000Z", expectedIds[23]])).toString("base64url");
  for (const cursor of ["nope", tampered, outOfRange, `${first.nextCursor}=`]) {
    await expect(query.listPublicArtworks({ ...feed, cursor })).rejects.toMatchObject({ code: "INVALID_CURSOR" });
  }
}, 15_000);

test("caps each request at 96 candidates and still advances across an all-held stretch", async () => {
  const discipline = "photography";
  const idsByCreator: string[][] = [];
  for (const [index, count] of [12, 12, 2].entries()) {
    clock = new Date(t1.getTime() + index);
    const creator = await publishCreator(`budget-visible-${index}`, { showcases: count, disciplines: Array<Discipline>(count).fill(discipline) });
    idsByCreator.unshift(creator.showcaseIds.toSorted().reverse());
  }
  let expectedCursor = "";
  for (const [index, count] of [4, ...Array<number>(8).fill(12)].entries()) {
    clock = new Date(t2.getTime() + index);
    const creator = await publishCreator(`budget-hidden-${index}`, { showcases: count, disciplines: Array<Discipline>(count).fill(discipline) });
    pageHoldIds.add(creator.pageId);
    if (index === 1) {
      expectedCursor = Buffer.from(JSON.stringify(["a1", clock.toISOString(), creator.showcaseIds.toSorted()[0]])).toString("base64url");
    }
  }

  const { query } = composition();
  const feed = { discipline, cursor: null, limit: 24 } as const;
  const first = await query.listPublicArtworks(feed);
  expect(first).toEqual({ items: [], nextCursor: expectedCursor });
  expect(visibilityBatches).toBe(2);

  const second = await query.listPublicArtworks({ ...feed, cursor: first.nextCursor });
  expect(second.nextCursor).toEqual(expect.any(String));
  const third = await query.listPublicArtworks({ ...feed, cursor: second.nextCursor });
  expect(second.items).toHaveLength(24);
  expect(third.items).toHaveLength(2);
  expect([...second.items, ...third.items].map(({ sourceShowcaseId }) => sourceShowcaseId)).toEqual(idsByCreator.flat());
  expect(third.nextCursor).toBeNull();
}, 30_000);

test("home artworks: at most 8, at most 2 per creator, newest first", async () => {
  // Earlier tests leave publication rows in this schema, including a 96-candidate stretch.
  const homeStart = new Date("2026-08-31T05:00:00.000Z");
  clock = homeStart;
  await publishCreator("home-c");
  clock = new Date(homeStart.getTime() + 1);
  await publishCreator("home-b");
  clock = new Date(homeStart.getTime() + 2);
  await publishCreator("home-a", { showcases: 4 });

  const { query } = composition();
  const first = await query.listLatestArtworks();
  expect(first.map(({ creator }) => creator.canonicalHandle)).toEqual(["home-a", "home-a", "home-b", "home-c"]);

  for (let index = 0; index < 6; index += 1) {
    clock = new Date(homeStart.getTime() + 3 + index);
    await publishCreator(`home-extra-${index}`, { showcases: 3 });
  }
  const full = await query.listLatestArtworks();
  expect(full.map(({ creator }) => creator.canonicalHandle)).toEqual([
    "home-extra-5", "home-extra-5", "home-extra-4", "home-extra-4",
    "home-extra-3", "home-extra-3", "home-extra-2", "home-extra-2",
  ]);
}, 15_000);

test("newest creators: four by first publication, republish does not bump, hidden excluded", async () => {
  const handles = ["newest-cutoff", "newest-republished", "newest-middle", "newest-second", "newest-first", "newest-hidden"];
  const creators = [];
  for (const [index, handle] of handles.entries()) {
    clock = new Date(t1.getTime() + index);
    creators.push(await publishCreator(handle, { showcases: 0 }));
  }
  pageHoldIds.add(creators[5]!.pageId);
  clock = t3;
  const { service, query } = composition();
  const republished = creators[1]!;
  await service.publish({
    actor: actor(republished.userId), pageId: republished.pageId, expectedVersion: republished.draftVersion,
    idempotencyKey: "republish-newest", requestId: "republish-newest",
  });

  const items = await query.listNewestCreators();
  expect(items.map(({ canonicalHandle }) => canonicalHandle)).toEqual([
    "newest-first", "newest-second", "newest-middle", "newest-republished",
  ]);
});

test("directory items carry the avatar and up to four artwork thumbnails, skipping held and media-less showcases", async () => {
  const artist = await publishCreator("directory-artist", { showcases: 7, mediaPerShowcase: [2, 1, 0, 1, 1, 1, 1] });
  showcaseHoldIds.add(artist.showcaseIds[1]!);

  const { query } = composition();
  const { items } = await query.listPublicCreators({ discipline: null, handlePrefix: "directory-artist", cursor: null, limit: 24 });
  expect(items).toHaveLength(1);
  expect(items[0]).toMatchObject({
    avatarThumbDerivativeId: artist.avatar.derivatives.thumb.derivativeId,
    avatar: { assetId: artist.avatar.assetId, width: 384, height: 300 },
  });
  expect(items[0]!.artworkThumbs).toEqual([0, 3, 4, 5].map((position) => ({
    assetId: artist.showcaseAssets[position]![0]!.assetId,
    alternativeText: `directory-artist image ${position}-0`,
    thumb: { width: 384, height: 300 },
    display: { width: 1280, height: 1000 },
  })));
});

test("all three return nothing while publishing is disabled", async () => {
  await publishCreator("disabled-artist");

  const { query } = composition("disabled");
  expect(await query.listLatestArtworks()).toEqual([]);
  expect(await query.listNewestCreators()).toEqual([]);
  expect(await query.listPublicCreators({ discipline: null, handlePrefix: "disabled-artist", cursor: null, limit: 24 }))
    .toEqual({ items: [], nextCursor: null });
});

test("readPublicPages returns visible pages only and rejects more than 48 ids", async () => {
  const visible = await publishCreator("batch-visible", { showcases: 2 });
  const held = await publishCreator("batch-held");
  const suspended = await publishCreator("batch-suspended");
  pageHoldIds.add(held.pageId);
  capabilities.set(suspended.userId, "suspended");
  showcaseHoldIds.add(visible.showcaseIds[1]!);
  const ids = [held.pageId, visible.pageId, suspended.pageId, randomUUID(), visible.pageId];
  const { query } = composition();

  const pages = await query.readPublicPages(ids);
  expect([...pages.keys()]).toEqual([visible.pageId]);
  expect(pages.get(visible.pageId)?.showcases.map(({ sourceShowcaseId }) => sourceShowcaseId)).toEqual([visible.showcaseIds[0]]);
  expect(pages.get(visible.pageId)?.avatar?.assetId).toBe(visible.avatar.assetId);
  expect(await composition("disabled").query.readPublicPages(ids)).toEqual(new Map());
  await expect(query.readPublicPages(Array<string>(49).fill(visible.pageId))).rejects.toMatchObject({ code: "INVALID_QUERY" });
  await expect(query.readPublicPages([visible.pageId, "invalid"])).rejects.toMatchObject({ code: "INVALID_QUERY" });
});
