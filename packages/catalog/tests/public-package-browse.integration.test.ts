import { Buffer } from "node:buffer";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";

import * as schema from "@pawket/database";
import { createEncryptionKeyring, createLookupHmac, encryptSensitiveField } from "@pawket/security";
import { createCommissionPackageService, type PublicCommissionPackage } from "../src/commission-packages.js";
import type { CreatorSeed } from "../src/catalog-ports.js";
import type { Discipline } from "../src/catalog-policy.js";
import { createPublicCatalogQuery } from "../src/public-catalog-query.js";

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required");
const parsed = new URL(url);
if (!["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname) || !/test|ci/iu.test(parsed.pathname)) {
  throw new Error("Package browse requires a dedicated local test database");
}
const name = `package_browse_${process.pid}_${Date.now()}`;
const journal = `${name}_journal`;
const client = postgres(url, { max: 4, connection: { search_path: `${name},public` }, onnotice: () => undefined });
const db = drizzle(client, { schema });

const at = new Date("2026-10-01T03:00:00Z");
const publishedAt = (offset: number) => new Date(at.getTime() + offset * 1000);
const sessionId = "synthetic-package-browse-session";
const key = new Uint8Array(32).fill(73);
const policy = {
  revisionId: randomUUID(), revisionNumber: 2, document: "Synthetic commission policy",
  checksum: `sha256:${"a".repeat(64)}`, acceptsOrders: true,
};
const terms = {
  amountVnd: 50_000, turnaroundDays: 7, revisionAllowance: 2, reviewWindowDays: 7,
  scope: "Portrait", deliverables: "PNG", usageRights: "Personal", artistTerms: "Synthetic terms",
};
const browse = { discipline: null, cursor: null, limit: 24 } as const;

type PackageSeed = {
  title: string;
  publishedAt?: Date;
  revisions?: readonly { publishedAt: Date; discipline?: string }[];
  discipline?: string;
  route?: schema.CommissionDraftDocument["route"];
  state?: "draft" | "open" | "paused" | "archived";
  showcaseId?: string;
  policyRevisionId?: string;
};
type VisibleCreator = { pageId: string; creatorUserId: string; canonicalHandle: string; displayName: string };
const creatorsByPublication = new Map<string, VisibleCreator>();
const hiddenPackages = new Set<string>();
const hiddenPages = new Set<string>();
const hiddenShowcases = new Set<string>();
const pausedCreators = new Set<string>();
const restrictedCreators = new Set<string>();
const receivingAccounts = new Map<string, string>();

beforeAll(async () => {
  await client.unsafe(`create schema "${name}"`);
  await migrate(db, { migrationsFolder: fileURLToPath(new URL("../../database/migrations/", import.meta.url)), migrationsSchema: journal });
  await db.insert(schema.commissionPolicyRevisions).values({
    id: policy.revisionId, revisionNumber: policy.revisionNumber, document: policy.document, approvalKind: "synthetic",
    checksum: policy.checksum, source: "synthetic-package-browse", effectiveAt: at, createdAt: at,
  });
}, 60_000);
afterAll(async () => {
  await client.unsafe(`drop schema if exists "${name}" cascade`);
  await client.unsafe(`drop schema if exists "${journal}" cascade`);
  await client.end();
}, 30_000);
beforeEach(async () => {
  await db.update(schema.creatorDiscoveryProjections).set({ enabled: false }).where(eq(schema.creatorDiscoveryProjections.enabled, true));
  creatorsByPublication.clear();
  hiddenPackages.clear();
  hiddenPages.clear();
  hiddenShowcases.clear();
  pausedCreators.clear();
  restrictedCreators.clear();
  receivingAccounts.clear();
});

async function seedUser(displayName: string) {
  const userId = randomUUID();
  const email = `${userId}@example.invalid`;
  await db.insert(schema.identityUsers).values({ id: userId, name: displayName, email, canonicalEmail: email, createdAt: at, updatedAt: at });
  return userId;
}

async function seedCreator(handle: string, packages: readonly PackageSeed[], options: {
  settingsEnabled?: boolean | null; capacityLimit?: number; published?: boolean;
} = {}) {
  const pageId = randomUUID();
  const publicationId = randomUUID();
  const displayName = `Artist ${handle}`;
  const userId = await seedUser(displayName);
  await db.insert(schema.creatorPages).values({ id: pageId, userId, initializedFromRevisionId: randomUUID(), createdAt: at, updatedAt: at });
  await db.insert(schema.creatorPublicationRevisions).values({
    id: publicationId, pageId, revisionNumber: 1, canonicalHandle: handle, displayName, shortIntroduction: "Synthetic artist",
    primaryDiscipline: "illustration", secondaryDisciplines: [], actorUserId: userId, actorSessionId: sessionId,
    expectedDraftVersion: 1, requestId: randomUUID(), publishedAt: at,
  });
  if (options.published !== false) {
    await db.update(schema.creatorPages).set({ publishedRevisionId: publicationId }).where(eq(schema.creatorPages.id, pageId));
  }
  await db.insert(schema.creatorHandleClaims).values({ id: randomUUID(), pageId, normalizedHandle: handle, kind: "canonical", claimedAt: at });
  await db.insert(schema.creatorDiscoveryProjections).values({
    pageId, revisionId: publicationId, canonicalHandle: handle, displayName, shortIntroduction: "Synthetic artist",
    disciplines: ["illustration"], revisionAt: at, enabled: true,
  });
  if (options.settingsEnabled !== null) {
    await db.insert(schema.creatorCommissionSettings).values({
      creatorUserId: userId, enabled: options.settingsEnabled ?? true, capacityLimit: options.capacityLimit ?? 3, createdAt: at, updatedAt: at,
    });
  }
  creatorsByPublication.set(publicationId, { pageId, creatorUserId: userId, canonicalHandle: handle, displayName });

  const seeded = [];
  for (const [index, entry] of packages.entries()) {
    const id = randomUUID();
    const route = entry.route ?? "custom_quote";
    const state = entry.state ?? "open";
    const policyRevisionId = entry.policyRevisionId ?? policy.revisionId;
    const draft = {
      title: entry.title, description: "Public description", discipline: entry.discipline ?? "illustration", route,
      briefInstructions: "Describe the artwork", terms: route === "custom_quote" ? null : { ...terms, policyRevisionId },
      showcaseId: entry.showcaseId ?? null,
    };
    const createdAt = new Date(at.getTime() - packages.length + index);
    await db.insert(schema.commissionPackages).values({ id, creatorUserId: userId, pageId, draft, createdAt, updatedAt: createdAt });
    let revisionId: string | undefined;
    if (state !== "draft") {
      const revisions = entry.revisions ?? [{ publishedAt: entry.publishedAt ?? at }];
      for (const [revisionIndex, revision] of revisions.entries()) {
        revisionId = randomUUID();
        await db.insert(schema.commissionPackageRevisions).values({
          ...draft, id: revisionId, packageId: id, creatorUserId: userId, revisionNumber: revisionIndex + 1,
          discipline: revision.discipline ?? draft.discipline, policyRevisionId, actorSessionId: sessionId,
          requestId: randomUUID(), publishedAt: revision.publishedAt,
        });
      }
      await db.update(schema.commissionPackages).set({ state, publishedRevisionId: revisionId, version: 2, updatedAt: at })
        .where(eq(schema.commissionPackages.id, id));
    }
    seeded.push({ id, revisionId });
  }
  return { pageId, userId, handle, displayName, packages: seeded };
}

function catalog(overrides: Partial<Parameters<typeof createCommissionPackageService>[0]> = {}) {
  return createCommissionPackageService({
    db, applicationRevision: "synthetic-package-browse", lookupHmacKey: key,
    intakeMode: "enabled", paymentsMode: "manual_only", publishingMode: "general_audience", now: () => at,
    contentHides: {
      hiddenIds: async (_tx, _kind, ids) => new Set(ids.filter((id) => hiddenPackages.has(id))),
      activeHide: async (_tx, _kind, id) => hiddenPackages.has(id) ? { hideId: id, hiddenAt: at } : null,
    },
    restrictions: {
      assertAllowed: async () => undefined,
      isRestricted: async (_tx, { userId }) => restrictedCreators.has(userId),
    },
    intakeFence: {
      isIntakePaused: async (_tx, userId) => pausedCreators.has(userId),
      describe: async (_tx, userId) => ({ paused: pausedCreators.has(userId), overdue: [] }),
    },
    policy: { readCurrent: async () => policy },
    identity: { lockCreator: async () => ({ sessionExpiresAt: publishedAt(60) }) },
    receivingAccount: {
      getCurrentTipReceivingAccount: async (_tx, userId) => {
        const accountVersionId = receivingAccounts.get(userId);
        return accountVersionId ? { accountVersionId } : null;
      },
    },
    visibility: {
      resolveVisibleReportTarget: async (_tx, target) => {
        const creator = creatorsByPublication.get(target.publicationRevisionId);
        if (!creator || hiddenPages.has(creator.pageId) ||
          (target.targetType === "showcase" && hiddenShowcases.has(target.targetId))) return null;
        return { ...creator, target, showcaseTitle: target.targetType === "showcase" ? "Sample" : null, mediaAssetIds: [] };
      },
    },
    ...overrides,
  });
}

async function reserveOnlySlot(artist: Awaited<ReturnType<typeof seedCreator>>) {
  const buyerUserId = await seedUser("Synthetic buyer");
  const creatorUserId = artist.userId;
  const { id: packageId, revisionId: packageRevisionId } = artist.packages[0]!;
  const accountVersionId = randomUUID();
  const orderId = randomUUID();
  const intentId = randomUUID();
  const expiresAt = publishedAt(86_400);
  const keyring = createEncryptionKeyring({ activeKeyId: "test", keys: { test: key } });
  const envelope = <R extends string, F extends string>(recordType: R, recordId: string, fieldName: F) =>
    encryptSensitiveField({ keyring, plaintext: "Synthetic fixture", binding: { recordType, recordId, fieldName } });
  const hash = () => createLookupHmac({ key, context: "synthetic-package-browse", value: randomUUID() });
  const requestId = randomUUID();
  const policyRevisionId = policy.revisionId;

  await db.insert(schema.paymentsReceivingAccountOnboarding).values({
    id: accountVersionId, onboardingId: randomUUID(), applicantUserId: creatorUserId, version: 1,
    bankBin: "970436", bankName: "Synthetic bank", maskedSuffix: "•••• 0000", accountFingerprint: hash(),
    accountNumberEnvelope: envelope("payments_receiving_account", accountVersionId, "account_number"),
    accountHolderLabelEnvelope: envelope("payments_receiving_account", accountVersionId, "account_holder_label"),
    proofState: "verified", proofVerifiedAt: at, createdAt: at, updatedAt: at,
  });
  await db.transaction(async (tx) => {
    await tx.insert(schema.commissionOrders).values({
      id: orderId, creatorUserId, buyerUserId, packageId, packageRevisionId: packageRevisionId!, route: "fixed_immediate",
      state: "awaiting_payment", amountVnd: terms.amountVnd, acceptedAt: at, expiresAt, createdAt: at, updatedAt: at,
    });
    await tx.insert(schema.commissionBriefs).values({
      orderId, textEnvelope: envelope("commission_briefs", orderId, "text"), linksEnvelope: envelope("commission_briefs", orderId, "links"),
      buyerSessionId: sessionId, requestId, createdAt: at,
    });
    await tx.insert(schema.commissionAcceptances).values([
      { id: randomUUID(), orderId, actorUserId: buyerUserId, actorSessionId: sessionId, role: "buyer", packageRevisionId: packageRevisionId!, policyRevisionId, requestId, acceptedAt: at },
      { id: randomUUID(), orderId, actorUserId: creatorUserId, actorSessionId: sessionId, role: "creator", packageRevisionId: packageRevisionId!, policyRevisionId, requestId, acceptedAt: at },
    ]);
    await tx.insert(schema.commissionTermsSnapshots).values({
      orderId, packageRevisionId: packageRevisionId!, policyRevisionId, amountVnd: terms.amountVnd, turnaroundDays: terms.turnaroundDays,
      revisionAllowance: terms.revisionAllowance, reviewWindowDays: terms.reviewWindowDays,
      scopeEnvelope: envelope("commission_terms_snapshots", orderId, "scope"), deliverablesEnvelope: envelope("commission_terms_snapshots", orderId, "deliverables"),
      usageRightsEnvelope: envelope("commission_terms_snapshots", orderId, "usage_rights"), artistTermsEnvelope: envelope("commission_terms_snapshots", orderId, "artist_terms"),
      buyerAcceptedAt: at, creatorAcceptedAt: at, createdAt: at,
    });
    await tx.insert(schema.commissionReservations).values({ orderId, creatorUserId, reservedAt: at });
    await tx.insert(schema.commissionEvents).values({ id: randomUUID(), orderId, orderVersion: 1, type: "awaiting_payment", requestId, occurredAt: at });
    await tx.insert(schema.paymentIntents).values({
      id: intentId, purpose: "commission", commissionOrderId: orderId, creatorUserId, amountVnd: terms.amountVnd,
      referenceHash: hash(), referenceEnvelope: envelope("payment_intents", intentId, "transfer_reference"),
      destinationEnvelope: envelope("payment_intents", intentId, "destination"), accountVersionId, abuseKeyHash: hash(),
      expiresAt, requestId, createdAt: at, updatedAt: at,
    });
  });
  receivingAccounts.set(creatorUserId, accountVersionId);
}

test("requires a passed creator identity across the public package lists", async () => {
  const artist = await seedCreator("identity-artist", [{ title: "Identity-gated package" }]);
  const packageId = artist.packages[0]!.id;
  const seed: CreatorSeed = {
    userId: artist.userId, capabilityState: "active", capabilityVersion: 1, identityVerified: false,
    approvedRevisionId: randomUUID(), displayName: artist.displayName, introduction: "Synthetic artist",
  };
  let identityVerified = seed.identityVerified;
  function seedFor(userId: string) {
    return userId === seed.userId ? { ...seed, identityVerified } : null;
  }
  const visibility = createPublicCatalogQuery({
    db, publishingMode: "general_audience",
    creatorSeeds: {
      async getCreatorSeed(_db, userId) { return seedFor(userId); },
      async getCreatorSeeds(_db, userIds) { return new Map(userIds.map((userId) => [userId, seedFor(userId)])); },
    },
    mediaCatalog: {
      async resolveReadyAssets() { return new Map(); },
      async resolveReadyAssetsBatch(_db, requests) { return new Map(requests.map(({ ownerUserId }) => [ownerUserId, new Map()])); },
    },
    visibility: {
      async readHolds() { return { pageHeld: false, heldShowcaseIds: new Set() }; },
      async readHoldsBatch(_db, requests) {
        return new Map(requests.map(({ pageId }) => [pageId, { pageHeld: false, heldShowcaseIds: new Set<string>() }]));
      },
      async readHeldAssetIds() { return new Set<string>(); },
    },
  });
  const service = catalog({ visibility });
  const readPackageIds = async () => [
    (await service.listPublicPackages(browse)).items.map(({ package: item }) => item.id),
    (await service.listAcceptingPackages()).map(({ package: item }) => item.id),
    (await service.listPublic(artist.handle)).map(({ id }) => id),
  ];

  expect(await readPackageIds()).toEqual([[], [], []]);
  expect((await visibility.readPublicPages([artist.pageId])).has(artist.pageId)).toBe(false);

  identityVerified = true;
  expect(await readPackageIds()).toEqual([[packageId], [packageId], [packageId]]);
  expect((await visibility.readPublicPages([artist.pageId])).has(artist.pageId)).toBe(true);
});

test("lists packages newest first by first publication; a new revision does not move a package", async () => {
  const first = await seedCreator("first-artist", [{ title: "Republished", revisions: [{ publishedAt: at }, { publishedAt: publishedAt(2) }] }]);
  const second = await seedCreator("second-artist", [{ title: "New package", publishedAt: publishedAt(1) }]);

  const { items, nextCursor } = await catalog().listPublicPackages(browse);
  expect(items.map(({ package: entry, firstPublishedAt }) => [entry.id, entry.revisionId, firstPublishedAt])).toEqual([
    [second.packages[0]!.id, second.packages[0]!.revisionId, publishedAt(1)],
    [first.packages[0]!.id, first.packages[0]!.revisionId, at],
  ]);
  expect(nextCursor).toBeNull();
});

test("filters by the published revision's discipline; a legacy non-closed discipline appears only unfiltered", async () => {
  const artist = await seedCreator("discipline-artist", [
    { title: "Painting", discipline: "illustration", revisions: [{ publishedAt: at }, { publishedAt: publishedAt(3), discipline: "painting" }] },
    { title: "Illustration", publishedAt: publishedAt(1) },
    { title: "Legacy", discipline: "legacy-discipline", publishedAt: publishedAt(2) },
  ]);
  const service = catalog();
  const ids = async (discipline: Discipline | null) => (await service.listPublicPackages({ ...browse, discipline })).items.map(({ package: entry }) => entry.id);
  expect(await ids("painting")).toEqual([artist.packages[0]!.id]);
  expect(await ids("illustration")).toEqual([artist.packages[1]!.id]);
  expect(await ids(null)).toEqual([artist.packages[2]!.id, artist.packages[1]!.id, artist.packages[0]!.id]);
});

test("every listed item equals the creator's listPublic entry", async () => {
  const showcaseId = randomUUID();
  const obscuredShowcase = randomUUID();
  const artist = await seedCreator("mixed-artist", [
    { title: "Open with art", showcaseId }, { title: "Held art", showcaseId: obscuredShowcase },
    { title: "Hidden package" }, { title: "Paused package", state: "paused" }, { title: "Draft package", state: "draft" },
    { title: "Archived package", state: "archived" }, { title: "Old policy", policyRevisionId: schema.COMMISSION_POLICY_BOOTSTRAP_ID },
    { title: "Immediate without account", route: "fixed_immediate" }, { title: "Approval without account", route: "fixed_approval" },
  ]);
  const paused = await seedCreator("paused-intake", [{ title: "Paused intake" }]);
  const restricted = await seedCreator("restricted-intake", [{ title: "Restricted intake" }]);
  const hidden = await seedCreator("hidden-page", [{ title: "Hidden page" }]);
  const unpublished = await seedCreator("unpublished-page", [{ title: "Unpublished page" }], { published: false });
  const disabled = await seedCreator("disabled-settings", [{ title: "Disabled settings" }], { settingsEnabled: false });
  const noSettings = await seedCreator("missing-settings", [{ title: "Missing settings" }], { settingsEnabled: null });
  const atCapacity = await seedCreator("full-capacity", [{ title: "Full capacity", route: "fixed_immediate" }], { capacityLimit: 1 });
  await reserveOnlySlot(atCapacity);
  hiddenPackages.add(artist.packages[2]!.id);
  hiddenPages.add(hidden.pageId);
  hiddenShowcases.add(obscuredShowcase);
  pausedCreators.add(paused.userId);
  restrictedCreators.add(restricted.userId);

  const expected = new Map<string, Partial<PublicCommissionPackage>>([
    [artist.packages[0]!.id, { accepting: true, capacityAvailable: true, showcaseId }],
    [artist.packages[1]!.id, { accepting: true, capacityAvailable: true, showcaseId: null }],
    [artist.packages[3]!.id, { accepting: false, capacityAvailable: true }],
    [artist.packages[6]!.id, { accepting: false, capacityAvailable: true, policy: null }],
    [artist.packages[7]!.id, { accepting: false, capacityAvailable: true }],
    [artist.packages[8]!.id, { accepting: true, capacityAvailable: true }],
    [paused.packages[0]!.id, { accepting: false, capacityAvailable: true }],
    [restricted.packages[0]!.id, { accepting: false, capacityAvailable: true }],
    [disabled.packages[0]!.id, { accepting: false, capacityAvailable: true }],
    [noSettings.packages[0]!.id, { accepting: false, capacityAvailable: false }],
    [atCapacity.packages[0]!.id, { accepting: true, capacityAvailable: false }],
  ]);
  const service = catalog();
  const { items } = await service.listPublicPackages(browse);
  expect(items.map(({ package: entry }) => entry.id).sort()).toEqual([...expected.keys()].sort());
  for (const { package: entry } of items) expect(entry).toMatchObject(expected.get(entry.id)!);
  for (const creator of [artist, paused, restricted, hidden, unpublished, disabled, noSettings, atCapacity]) {
    const entries = items.filter(({ creator: entry }) => entry.canonicalHandle === creator.handle);
    for (const item of entries) {
      expect(item.creator).toEqual({ pageId: creator.pageId, canonicalHandle: creator.handle, displayName: creator.displayName });
    }
    const byId = (a: { id: string }, b: { id: string }) => a.id.localeCompare(b.id);
    expect(entries.map(({ package: entry }) => entry).sort(byId)).toEqual((await service.listPublic(creator.handle)).sort(byId));
  }
  for (const unavailablePolicy of [null, { ...policy, acceptsOrders: false }]) {
    const gated = catalog({ policy: { readCurrent: async () => unavailablePolicy } });
    const { items: gatedItems } = await gated.listPublicPackages(browse);
    const perCreator = await gated.listPublic(artist.handle);
    const entry = gatedItems.find(({ package: current }) => current.id === artist.packages[0]!.id)?.package;
    expect(entry).toEqual(perCreator.find((current) => current.id === artist.packages[0]!.id));
    expect(entry).toMatchObject({ accepting: false, policy: unavailablePolicy ? { revisionId: policy.revisionId } : null });
  }
}, 30_000);

test("returns nothing while intake or publishing is disabled", async () => {
  await seedCreator("enabled-artist", [{ title: "Visible when both modes are on" }]);
  expect((await catalog().listPublicPackages(browse)).items).toHaveLength(1);
  expect(await catalog().listAcceptingPackages()).toHaveLength(1);
  for (const service of [catalog({ intakeMode: "disabled" }), catalog({ publishingMode: "disabled" })]) {
    expect(await service.listPublicPackages(browse)).toEqual({ items: [], nextCursor: null });
    expect(await service.listAcceptingPackages()).toEqual([]);
  }
});

test("pages by 24 with a stable cursor and rejects bad input", async () => {
  const expectedIds: string[] = [];
  for (const [index, count] of [12, 12, 3].entries()) {
    const artist = await seedCreator(`paged-artist-${index}`, Array.from({ length: count }, (_, number) => ({ title: `Package ${number}` })));
    expectedIds.push(...artist.packages.map(({ id }) => id));
  }
  expectedIds.sort().reverse();
  const service = catalog();
  const first = await service.listPublicPackages(browse);
  const cursor = Buffer.from(JSON.stringify(["p1", at.toISOString(), expectedIds[23]])).toString("base64url");
  expect(first.nextCursor).toBe(cursor);
  const second = await service.listPublicPackages({ ...browse, cursor: first.nextCursor });
  expect(first.items.map(({ package: entry }) => entry.id)).toEqual(expectedIds.slice(0, 24));
  expect(second.items.map(({ package: entry }) => entry.id)).toEqual(expectedIds.slice(24));
  expect(second.nextCursor).toBeNull();

  await expect(service.listPublicPackages({ ...browse, limit: 23 as 24 })).rejects.toMatchObject({ code: "invalid_request" });
  await expect(service.listPublicPackages({ ...browse, discipline: "nope" as Discipline })).rejects.toMatchObject({ code: "invalid_request" });
  const tampered = Buffer.from(JSON.stringify(["p1", "2026-10-01T03:00:00Z", expectedIds[23]])).toString("base64url");
  const wrongTag = Buffer.from(JSON.stringify(["a1", at.toISOString(), expectedIds[23]])).toString("base64url");
  for (const invalid of ["nope", tampered, wrongTag, `${cursor}=`]) {
    await expect(service.listPublicPackages({ ...browse, cursor: invalid })).rejects.toMatchObject({ code: "invalid_request" });
  }
}, 15_000);

test("caps each request at 48 candidates and advances across a hidden stretch", async () => {
  const visible = await seedCreator("oldest-visible", [{ title: "Visible" }]);
  let expectedCursor = "";
  for (let index = 1; index <= 4; index += 1) {
    const time = publishedAt(index);
    const creator = await seedCreator(`budget-hidden-${index}`, Array.from({ length: 12 }, (_, number) => ({ title: `Hidden ${number}`, publishedAt: time })));
    hiddenPages.add(creator.pageId);
    if (index === 1) {
      const smallestId = creator.packages.map(({ id }) => id).sort()[0];
      expectedCursor = Buffer.from(JSON.stringify(["p1", time.toISOString(), smallestId])).toString("base64url");
    }
  }
  const service = catalog();
  const first = await service.listPublicPackages(browse);
  expect(first).toEqual({ items: [], nextCursor: expectedCursor });
  expect(await service.listAcceptingPackages()).toEqual([]);

  const second = await service.listPublicPackages({ ...browse, cursor: first.nextCursor });
  expect(second.items.map(({ package: entry }) => entry.id)).toEqual([visible.packages[0]!.id]);
  expect(second.nextCursor).toBeNull();
}, 30_000);

test("home packages: accepting only, at most 8, at most 2 per creator", async () => {
  const expectedIds = [];
  for (let index = 0; index < 5; index += 1) {
    const artist = await seedCreator(`home-artist-${index}`, [
      { title: "Paused", state: "paused", publishedAt: publishedAt(4 * index + 3) },
      { title: "First", publishedAt: publishedAt(4 * index + 2) },
      { title: "Second", publishedAt: publishedAt(4 * index + 1) },
      { title: "Over the cap", publishedAt: publishedAt(4 * index) },
    ]);
    expectedIds.unshift(artist.packages[1]!.id, artist.packages[2]!.id);
  }
  const items = await catalog().listAcceptingPackages();
  expect(items.map(({ package: entry }) => entry.id)).toEqual(expectedIds.slice(0, 8));
  expect(items.every(({ package: entry }) => entry.accepting)).toBe(true);
}, 15_000);
