import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

import {
  createCatalogService,
  createPublicCatalogQuery,
  type CreatorSeed,
  type IdentityCreatorSeedPort,
  type MediaCatalogPort,
  type MediaReference,
  type ReadyMedia,
} from "@pawket/catalog";
import { createDatabase, identityUsers, publicContentReports } from "@pawket/database";
import { createTriageService } from "@pawket/trust";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { afterAll, beforeAll, expect, test } from "vitest";

const databaseUrl = process.env.TEST_DATABASE_URL;
if (!databaseUrl) throw new Error("TEST_DATABASE_URL is required for held showcase media tests");

const schemaName = `catalog_held_media_${process.pid}_${Date.now()}`;
const journalSchema = `${schemaName}_journal`;
const migrationsFolder = fileURLToPath(new URL("../../../packages/database/migrations/", import.meta.url));
const admin = createDatabase(databaseUrl);
const schemaUrl = new URL(databaseUrl);
schemaUrl.searchParams.set("options", `-csearch_path=${schemaName},public`);
const { db, close } = createDatabase(schemaUrl.toString());
const at = new Date("2026-11-24T04:00:00.000Z");
const commandFingerprintKey = new Uint8Array(32).fill(38);
const variants = ["thumb", "display", "large"] as const;

beforeAll(async () => {
  await admin.db.execute(sql`create schema ${sql.identifier(schemaName)}`);
  await migrate(db, { migrationsFolder, migrationsSchema: journalSchema });
});

afterAll(async () => {
  await close();
  try {
    await admin.db.execute(sql`drop schema if exists ${sql.identifier(schemaName)} cascade`);
    await admin.db.execute(sql`drop schema if exists ${sql.identifier(journalSchema)} cascade`);
  } finally {
    await admin.close();
  }
});

async function fixture(handle: string) {
  const creatorUserId = `creator-${handle}`;
  const ownerUserId = `owner-${handle}`;
  await db.insert(identityUsers).values([creatorUserId, ownerUserId].map((id) => ({
    id,
    name: id,
    email: `${id}@example.test`,
    canonicalEmail: `${id}@example.test`,
    emailVerified: true,
    emailVerifiedAt: at,
    emailVerificationProvenance: "password_email_challenge",
    createdAt: at,
    updatedAt: at,
  })));

  const creatorSeed: CreatorSeed = {
    userId: creatorUserId,
    capabilityState: "active",
    capabilityVersion: 1,
    identityVerified: true,
    approvedRevisionId: randomUUID(),
    displayName: "Approved artist",
    introduction: "Public illustration portfolio",
  };
  const creatorSeeds: IdentityCreatorSeedPort = {
    async getCreatorSeed(_db, userId) {
      return userId === creatorUserId ? creatorSeed : null;
    },
    async getCreatorSeeds(_db, userIds) {
      return new Map(userIds.map((userId) => [userId, userId === creatorUserId ? creatorSeed : null]));
    },
  };
  const media = new Map<string, ReadyMedia>();
  const mediaCatalog: MediaCatalogPort = {
    async resolveReadyAssets(_db, ownerId, references: readonly MediaReference[]) {
      const resolved = new Map<string, ReadyMedia>();
      for (const reference of references) {
        const asset = media.get(reference.assetId);
        if (asset?.ownerUserId === ownerId && asset.purpose === reference.purpose) resolved.set(asset.assetId, asset);
      }
      return resolved;
    },
    async resolveReadyAssetsBatch(database, requests) {
      const resolved = await Promise.all(requests.map(async ({ ownerUserId, references }) => [
        ownerUserId, await mediaCatalog.resolveReadyAssets(database, ownerUserId, references),
      ] as const));
      return new Map(resolved);
    },
  };
  const holder: { triage?: ReturnType<typeof createTriageService> } = {};
  function triage() {
    if (!holder.triage) throw new Error("Trust visibility unavailable");
    return holder.triage;
  }
  const visibility: ReturnType<typeof createTriageService>["visibilityReadPort"] = {
    readHolds(database, pageId, revisionId, showcaseIds) {
      return triage().visibilityReadPort.readHolds(database, pageId, revisionId, showcaseIds);
    },
    readHoldsBatch(database, requests) {
      return triage().visibilityReadPort.readHoldsBatch(database, requests);
    },
    readHeldAssetIds(database, assetIds) {
      return triage().visibilityReadPort.readHeldAssetIds(database, assetIds);
    },
  };
  const catalogInput = { db, creatorSeeds, mediaCatalog, visibility, publishingMode: "general_audience" } as const;
  const catalog = createCatalogService({ ...catalogInput, commandFingerprintKey, now: () => at });
  const query = createPublicCatalogQuery(catalogInput);
  let triageAt = at;
  holder.triage = createTriageService({
    db,
    commandFingerprintKey,
    catalogModeration: query,
    consumeStepUpProof: async () => true,
    clock: () => new Date(triageAt),
  });

  const actor = { userId: creatorUserId, sessionId: "creator-session", primaryAuthenticatedAt: at };
  const { pageId, draftVersion } = await catalog.initialize({ userId: creatorUserId, requestId: randomUUID() });
  let version = draftVersion;
  function command() {
    return { actor, pageId, expectedVersion: version, requestId: randomUUID(), idempotencyKey: randomUUID() };
  }
  version = (await catalog.claimHandle({ ...command(), handle })).draftVersion;

  function addImage() {
    const assetId = randomUUID();
    media.set(assetId, {
      assetId,
      ownerUserId: creatorUserId,
      purpose: "showcase",
      derivatives: {
        thumb: { derivativeId: randomUUID(), width: 384, height: 300 },
        display: { derivativeId: randomUUID(), width: 1280, height: 1000 },
        large: { derivativeId: randomUUID(), width: 2400, height: 1800 },
      },
    });
    return assetId;
  }

  function ownerCommand(reportId: string, action: "hide" | "restore", expectedVersion: number) {
    return {
      ownerUserId,
      ownerSessionId: "owner-session",
      stepUpProofId: action,
      reportId,
      expectedVersion,
      reason: action === "hide" ? "Hidden after owner review" : "Restored after owner review",
      idempotencyKey: randomUUID(),
      requestId: randomUUID(),
    };
  }

  return {
    handle,
    query,
    addImage,
    async saveShowcase(position: number, assetIds: readonly string[], id?: string) {
      const saved = await catalog.upsertShowcase({
        ...command(),
        showcase: {
          id,
          position,
          title: `Illustration ${position + 1}`,
          description: "Public work",
          discipline: "illustration",
          contentLabel: "general_audience",
          externalUrl: null,
          media: assetIds.map((assetId) => ({ assetId, alternativeText: "Finished illustration" })),
        },
      });
      version = saved.draftVersion;
      const workspace = await catalog.getWorkspace({ actorUserId: creatorUserId, pageId });
      const showcase = workspace.showcases.find((item) => item.position === position);
      if (!showcase) throw new Error("Expected saved showcase in the workspace");
      return showcase.id;
    },
    async removeShowcase(showcaseId: string) {
      version = (await catalog.removeShowcase({ ...command(), showcaseId })).draftVersion;
    },
    publish() {
      return catalog.publish(command());
    },
    async hide(showcaseId: string, revisionId: string) {
      const reportId = randomUUID();
      await db.insert(publicContentReports).values({
        id: reportId,
        reportReference: `report:v1:${randomUUID().replaceAll("-", "")}`,
        targetType: "showcase",
        targetId: showcaseId,
        publicationRevisionId: revisionId,
        reason: "privacy",
        detail: null,
        reporterUserId: null,
        state: "open",
        version: 1,
        createdAt: at,
        updatedAt: at,
      });
      const { holdId } = await triage().hide(ownerCommand(reportId, "hide", 1));
      if (!holdId) throw new Error("Expected hide to create a showcase hold");
      return { reportId, holdId };
    },
    async restore({ reportId, holdId }: { reportId: string; holdId: string }) {
      triageAt = new Date(triageAt.getTime() + 1);
      await triage().restore({ ...ownerCommand(reportId, "restore", 2), holdId });
    },
  };
}

test("a hidden showcase cannot come back by delete and re-create (CAT-1)", async () => {
  const catalog = await fixture("held-media-recreated");
  const held = catalog.addImage();
  const clean = catalog.addImage();
  const original = await catalog.saveShowcase(0, [held]);
  const other = await catalog.saveShowcase(1, [clean]);
  const { revisionId } = await catalog.publish();
  const hold = await catalog.hide(original, revisionId);
  await catalog.removeShowcase(original);
  const recreated = await catalog.saveShowcase(0, [held]);
  expect(recreated).not.toBe(original);
  await expect(catalog.publish()).rejects.toMatchObject({ code: "POLICY_VIOLATION" });
  expect(await catalog.query.resolvePublicCreator(catalog.handle)).toMatchObject({
    kind: "visible", page: { showcases: [{ sourceShowcaseId: other }] },
  });
  expect(await catalog.query.isDerivativePublic(db, held, "large")).toBe(false);
  await catalog.removeShowcase(recreated);
  await expect(catalog.publish()).resolves.toMatchObject({ revisionNumber: 2 });
  expect(await catalog.query.isDerivativePublic(db, held, "large")).toBe(false);

  await catalog.restore(hold);
  await catalog.saveShowcase(0, [held]);
  await expect(catalog.publish()).resolves.toMatchObject({ revisionNumber: 3 });
  expect(await catalog.query.isDerivativePublic(db, held, "large")).toBe(true);
});

test("a hidden showcase's image cannot be shown through another showcase (CAT-1)", async () => {
  const catalog = await fixture("held-media-shared");
  const held = catalog.addImage();
  const clean = catalog.addImage();
  const original = await catalog.saveShowcase(0, [held]);
  const other = await catalog.saveShowcase(1, [held, clean]);
  const { revisionId } = await catalog.publish();
  await catalog.hide(original, revisionId);
  const publicCreator = await catalog.query.resolvePublicCreator(catalog.handle);
  const heldDerivatives = await Promise.all(variants.map((variant) => catalog.query.isDerivativePublic(db, held, variant)));

  await catalog.removeShowcase(original);
  await expect(catalog.publish()).rejects.toMatchObject({ code: "POLICY_VIOLATION" });
  expect(publicCreator).toMatchObject({
    kind: "visible", page: { showcases: [{ sourceShowcaseId: other, media: [{ assetId: clean }] }] },
  });
  expect(heldDerivatives).toEqual([false, false, false]);
  await catalog.saveShowcase(1, [clean], other);
  await expect(catalog.publish()).resolves.toMatchObject({ revisionNumber: 2 });
});

test("adding a held image to an existing showcase is refused at publish (CAT-1)", async () => {
  const catalog = await fixture("held-media-existing");
  const held = catalog.addImage();
  const clean = catalog.addImage();
  const original = await catalog.saveShowcase(0, [held]);
  const other = await catalog.saveShowcase(1, [clean]);
  const { revisionId } = await catalog.publish();
  await catalog.hide(original, revisionId);
  await catalog.removeShowcase(original);
  await catalog.saveShowcase(1, [clean, held], other);
  await expect(catalog.publish()).rejects.toMatchObject({ code: "POLICY_VIOLATION" });
});
