import { randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";

import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, expect, test } from "vitest";

import {
  COMMISSION_POLICY_BOOTSTRAP_ID, commissionPackageRevisions, commissionPackages, creatorCommissionSettings, creatorHandleClaims, creatorPages,
  createDatabase, identityUsers, type PawketDatabase,
} from "@pawket/database";
import { createCatalogService, createPublicCatalogQuery, type CreatorSeed, type MediaReference, type ReadyMedia } from "../src/index.js";
import { createCommissionPackageService } from "../src/commission-packages.js";

// Switch-off rehearsal for CREATOR_PUBLISHING_MODE (wave 1): general_audience -> disabled -> general_audience with live-shaped published data.
const databaseUrl = process.env.TEST_DATABASE_URL;
if (!databaseUrl) throw new Error("TEST_DATABASE_URL is required for catalog integration tests");
const schemaName = `catalog_switch_off_${process.pid}_${Date.now()}`;
const migrationsDirectory = new URL("../../database/migrations/", import.meta.url);
const at = new Date("2026-10-30T05:00:00.000Z");
const commandFingerprintKey = new Uint8Array(32).fill(41);
let db: PawketDatabase;
let closeDatabase: (() => Promise<void>) | undefined;

const capabilities = new Map<string, CreatorSeed["capabilityState"]>();
const media = new Map<string, ReadyMedia>();
const seedFor = (userId: string): CreatorSeed | null => {
  const capabilityState = capabilities.get(userId);
  return capabilityState ? { userId, capabilityState, capabilityVersion: 1, identityVerified: true, approvedRevisionId: randomUUID(), displayName: "Seed", introduction: "Seed intro" } : null;
};
const creatorSeeds = {
  async getCreatorSeed(_database: unknown, userId: string): Promise<CreatorSeed | null> { return seedFor(userId); },
  async getCreatorSeeds(_database: unknown, userIds: readonly string[]) { return new Map(userIds.map((userId) => [userId, seedFor(userId)] as const)); },
};
const mediaCatalog = {
  async resolveReadyAssets(_database: unknown, ownerUserId: string, references: readonly MediaReference[]) {
    return new Map(references.flatMap((reference) => {
      const asset = media.get(reference.assetId);
      return asset?.ownerUserId === ownerUserId && asset.purpose === reference.purpose ? [[asset.assetId, asset] as const] : [];
    })) as ReadonlyMap<string, ReadyMedia>;
  },
  async resolveReadyAssetsBatch(_database: unknown, requests: readonly { ownerUserId: string; references: readonly MediaReference[] }[]) {
    return new Map(requests.map((request) => [request.ownerUserId, new Map(request.references.flatMap((reference) => {
      const asset = media.get(reference.assetId);
      return asset?.ownerUserId === request.ownerUserId && asset.purpose === reference.purpose ? [[asset.assetId, asset] as const] : [];
    })) as ReadonlyMap<string, ReadyMedia>] as const));
  },
};
const visibility = {
  async readHolds() { return { pageHeld: false, heldShowcaseIds: new Set<string>() }; },
  async readHoldsBatch(_database: unknown, requests: readonly { pageId: string }[]) {
    return new Map(requests.map((request) => [request.pageId, { pageHeld: false, heldShowcaseIds: new Set<string>() }] as const));
  },
  async readHeldAssetIds() { return new Set<string>(); },
};
function composition(publishingMode: "disabled" | "general_audience") {
  const common = { db, creatorSeeds, mediaCatalog, visibility, publishingMode } as const;
  return { service: createCatalogService({ ...common, commandFingerprintKey, now: () => at }), query: createPublicCatalogQuery(common) };
}
function actor(userId: string) { return { userId, sessionId: "session-switch-off", primaryAuthenticatedAt: at }; }
function readyMedia(ownerUserId: string, purpose: MediaReference["purpose"]): ReadyMedia {
  return { assetId: randomUUID(), ownerUserId, purpose, derivatives: {
    thumb: { derivativeId: randomUUID(), width: 384, height: 300 }, display: { derivativeId: randomUUID(), width: 1280, height: 1000 }, large: { derivativeId: randomUUID(), width: 2400, height: 1800 } } };
}

beforeAll(async () => {
  const root = createDatabase(databaseUrl);
  await root.db.execute(sql.raw(`create schema "${schemaName}"`));
  await root.close();
  const connection = createDatabase(`${databaseUrl}?options=-csearch_path%3D${schemaName},public`);
  db = connection.db; closeDatabase = connection.close;
  for (const migration of (await readdir(migrationsDirectory)).filter((entry) => entry.endsWith(".sql")).sort()) {
    for (const statement of (await readFile(new URL(migration, migrationsDirectory), "utf8")).split("--> statement-breakpoint")) if (statement.trim()) await db.execute(sql.raw(statement));
  }
}, 60_000);
afterAll(async () => {
  await closeDatabase?.();
  const root = createDatabase(databaseUrl);
  await root.db.execute(sql.raw(`drop schema if exists "${schemaName}" cascade`));
  await root.close();
});

test("a published page, its showcases and packages stop being served when publishing turns off and return unchanged when it turns back on", async () => {
  const handle = `switchoff-${randomUUID().slice(0, 6)}`; const userId = `switch-off-${randomUUID()}`; capabilities.set(userId, "active");
  await db.insert(identityUsers).values({ id: userId, name: handle, email: `${userId}@example.test`, canonicalEmail: `${userId}@example.test`,
    emailVerified: true, emailVerifiedAt: at, emailVerificationProvenance: "password_email_challenge", createdAt: at, updatedAt: at });
  const { service } = composition("general_audience");
  const initialized = await service.initialize({ userId, requestId: `initialize-${handle}` });
  let version = (await service.claimHandle({ actor: actor(userId), pageId: initialized.pageId, expectedVersion: 1, idempotencyKey: `claim-${handle}`, requestId: `claim-${handle}`, handle })).draftVersion;
  const avatar = readyMedia(userId, "avatar"); const cover = readyMedia(userId, "cover"); const work = readyMedia(userId, "showcase");
  for (const asset of [avatar, cover, work]) media.set(asset.assetId, asset);
  version = (await service.saveDraft({ actor: actor(userId), pageId: initialized.pageId, expectedVersion: version, idempotencyKey: `draft-${handle}`, requestId: `draft-${handle}`,
    draft: { displayName: `Creator ${handle}`, introduction: "Introduction", primaryDiscipline: "illustration", secondaryDisciplines: [], avatarAssetId: avatar.assetId, coverAssetId: cover.assetId } })).draftVersion;
  version = (await service.upsertShowcase({ actor: actor(userId), pageId: initialized.pageId, expectedVersion: version, idempotencyKey: `showcase-${handle}`, requestId: `showcase-${handle}`,
    showcase: { position: 0, title: `${handle} work`, description: "Public work", discipline: "illustration", contentLabel: "general_audience", externalUrl: null, media: [{ assetId: work.assetId, alternativeText: "Work" }] } })).draftVersion;
  const published = await service.publish({ actor: actor(userId), pageId: initialized.pageId, expectedVersion: version, idempotencyKey: `publish-${handle}`, requestId: `publish-${handle}` });
  // A published package on the same page.
  const packageId = randomUUID(); const packageRevisionId = randomUUID();
  const draft = { title: "Portrait", description: "Public description", discipline: "illustration", route: "custom_quote" as const, briefInstructions: "Describe", terms: null, showcaseId: null };
  await db.insert(creatorCommissionSettings).values({ creatorUserId: userId, enabled: true, capacityLimit: 3, createdAt: at, updatedAt: at });
  await db.insert(commissionPackages).values({ id: packageId, creatorUserId: userId, pageId: initialized.pageId, draft, createdAt: at, updatedAt: at });
  await db.insert(commissionPackageRevisions).values({ id: packageRevisionId, packageId, creatorUserId: userId, revisionNumber: 1, ...draft,
    policyRevisionId: COMMISSION_POLICY_BOOTSTRAP_ID, actorSessionId: "session-switch-off", requestId: randomUUID(), publishedAt: at });
  await db.update(commissionPackages).set({ state: "open", publishedRevisionId: packageRevisionId, version: 2 }).where(eq(commissionPackages.id, packageId));

  const packages = (mode: "disabled" | "general_audience") => createCommissionPackageService({
    db, applicationRevision: "synthetic-switch-off", lookupHmacKey: new Uint8Array(32).fill(43), intakeMode: "enabled", paymentsMode: "manual_only", publishingMode: mode,
    policy: { readCurrent: async () => ({ revisionId: COMMISSION_POLICY_BOOTSTRAP_ID, revisionNumber: 1, document: "Synthetic commission policy", checksum: "synthetic", acceptsOrders: true }) },
    identity: { lockCreator: async () => ({ sessionExpiresAt: new Date(at.getTime() + 60_000) }) }, receivingAccount: { getCurrentTipReceivingAccount: async () => null },
    visibility: composition(mode).query, now: () => at });
  const directory = { discipline: "illustration" as const, handlePrefix: handle, cursor: null, limit: 24 as const };
  const readPage = async (mode: "disabled" | "general_audience") => composition(mode).query.resolvePublicCreator(handle);
  const claimsBefore = await db.select().from(creatorHandleClaims).where(eq(creatorHandleClaims.pageId, initialized.pageId));

  const before = await readPage("general_audience");
  expect(before).toMatchObject({ kind: "visible", page: { canonicalHandle: handle, showcases: [{ title: `${handle} work` }] } });
  expect((await composition("general_audience").query.listPublicCreators(directory)).items.map((item) => item.canonicalHandle)).toEqual([handle]);
  expect(await packages("general_audience").listPublic(handle)).toHaveLength(1);
  const [pageBefore] = await db.select().from(creatorPages).where(eq(creatorPages.id, initialized.pageId));
  expect(pageBefore?.publishedRevisionId).toBe(published.revisionId);

  // Turned off: nothing is served, but nothing is deleted or unpublished.
  expect(await readPage("disabled")).toEqual({ kind: "not_found" });
  expect(await composition("disabled").query.listPublicCreators(directory)).toEqual({ items: [], nextCursor: null });
  expect(await packages("disabled").listPublic(handle)).toEqual([]);
  const [pageOff] = await db.select().from(creatorPages).where(eq(creatorPages.id, initialized.pageId));
  expect(pageOff?.publishedRevisionId).toBe(published.revisionId);
  expect(await db.select().from(creatorHandleClaims).where(eq(creatorHandleClaims.pageId, initialized.pageId))).toEqual(claimsBefore);

  // Turned back on: the same revision is served again, unchanged.
  expect(await readPage("general_audience")).toEqual(before);
  expect((await composition("general_audience").query.listPublicCreators(directory)).items.map((item) => item.canonicalHandle)).toEqual([handle]);
  expect(await packages("general_audience").listPublic(handle)).toHaveLength(1);
  const [pageAfter] = await db.select().from(creatorPages).where(eq(creatorPages.id, initialized.pageId));
  expect(pageAfter?.publishedRevisionId).toBe(published.revisionId);
}, 30_000);
