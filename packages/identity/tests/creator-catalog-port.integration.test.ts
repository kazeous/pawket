import { randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";

import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

import {
  creatorApplicationRevisions,
  creatorApplications,
  creatorIdentityVerifications,
  identityCreatorCapabilities,
  identityUsers,
  type PawketDatabase,
} from "@pawket/database";
import { createIdentityCreatorSeedPort, createIdentityCreatorTipAccountPort, createIdentityTipBuyerAccountPort } from "../src/index.js";
import { insertPassedCreatorIdentity } from "./creator-identity-test-fixture.js";

const databaseUrl = process.env.TEST_DATABASE_URL;
if (!databaseUrl) throw new Error("TEST_DATABASE_URL is required for identity integration tests");

const schemaName = `identity_creator_catalog_port_${process.pid}_${Date.now()}`;
let verificationLookups = 0;
const client = postgres(databaseUrl, { max: 1, debug(_connection, query) {
  if (/^select .* from "creator_identity_verifications"/iu.test(query)) verificationLookups += 1;
} });
const db = drizzle(client) as PawketDatabase;
const migrationsDirectory = new URL("../../database/migrations/", import.meta.url);

async function migrate(filename: string): Promise<void> {
  const migration = await readFile(new URL(filename, migrationsDirectory), "utf8");
  for (const statement of migration.split("--> statement-breakpoint")) {
    if (statement.trim()) await client.unsafe(statement);
  }
}

beforeAll(async () => {
  await client.unsafe(`create schema "${schemaName}"`);
  await client.unsafe(`set search_path to "${schemaName}", public`);
  for (const migration of (await readdir(migrationsDirectory)).filter((entry) => entry.endsWith(".sql")).sort()) {
    await migrate(migration);
  }
});

afterAll(async () => {
  await client.unsafe("set search_path to public");
  await client.unsafe(`drop schema if exists "${schemaName}" cascade`);
  await client.end();
});

const at = new Date("2026-08-29T03:00:00.000Z");

async function seedApprovedCreator() {
  const userId = `catalog-seed-user-${randomUUID()}`;
  const applicationId = randomUUID();
  const revisionId = randomUUID();
  await db.insert(identityUsers).values({
    id: userId,
    name: "Catalog Seed Artist",
    email: `${userId}@example.test`,
    canonicalEmail: `${userId}@example.test`,
    emailVerified: true,
    emailVerifiedAt: at,
    emailVerificationProvenance: "password_email_challenge",
    createdAt: at,
    updatedAt: at,
  });
  await db.insert(creatorApplications).values({
    id: applicationId,
    userId,
    state: "approved",
    version: 3,
    currentRevisionId: revisionId,
    createdAt: at,
    updatedAt: at,
  });
  await db.insert(creatorApplicationRevisions).values({
    id: revisionId,
    applicationId,
    revisionNumber: 1,
    artistDisplayName: "Seed Artist",
    shortIntroduction: "A safe public introduction.",
    applicantEmail: "private-applicant@example.test",
    portfolioUrls: ["https://portfolio.example.test/private"],
    proposedReceivingAccountId: "receiving-account-private-reference",
    createdAt: at,
    updatedAt: at,
  });
  await db.insert(identityCreatorCapabilities).values({
    id: randomUUID(),
    userId,
    state: "active",
    version: 7,
    approvedApplicationId: applicationId,
    approvedRevisionId: revisionId,
    suspendedAt: null,
    createdAt: at,
    updatedAt: at,
  });
  return { userId, revisionId };
}

describe("Identity creator catalog seed port", () => {
  test("projects only approved public creator seed fields", async () => {
    // Break caught: Catalog obtaining a whole application revision or any applicant/payment/review data.
    const { userId, revisionId } = await seedApprovedCreator();
    const port = createIdentityCreatorSeedPort();
    const seed = await port.getCreatorSeed(db, userId);

    expect(seed).toEqual({
      userId,
      capabilityState: "active",
      capabilityVersion: 7,
      identityVerified: true,
      approvedRevisionId: revisionId,
      displayName: "Seed Artist",
      introduction: "A safe public introduction.",
    });
    expect(Object.keys(seed ?? {}).sort()).toEqual([
      "approvedRevisionId",
      "capabilityState",
      "capabilityVersion",
      "displayName",
      "identityVerified",
      "introduction",
      "userId",
    ]);
    expect(JSON.stringify(seed)).not.toContain("applicantEmail");
    expect(JSON.stringify(seed)).not.toContain("portfolio");
    expect(JSON.stringify(seed)).not.toContain("receiving");
    const batchPort = port as typeof port & { getCreatorSeeds?: (database: PawketDatabase, userIds: readonly string[]) => Promise<ReadonlyMap<string, typeof seed>> };
    expect(typeof batchPort.getCreatorSeeds).toBe("function");
    const seeds = await batchPort.getCreatorSeeds!(db, [userId, "not-a-creator"]);
    expect([...seeds.entries()]).toEqual([
      [userId, { userId, capabilityState: "active", capabilityVersion: 7, identityVerified: true, approvedRevisionId: revisionId, displayName: "Seed Artist", introduction: "A safe public introduction." }],
      ["not-a-creator", null],
    ]);
  });

  test("batches enabled identity checks and treats only passed verifications as verified", async () => {
    const { userId } = await seedApprovedCreator();
    const { userId: otherUserId } = await seedApprovedCreator();
    const enabled = createIdentityCreatorSeedPort({ identityMode: "enabled" });
    await expect(enabled.getCreatorSeed(db, userId)).resolves.toMatchObject({ identityVerified: false });
    await expect(createIdentityCreatorSeedPort({ identityMode: "disabled" }).getCreatorSeed(db, userId))
      .resolves.toMatchObject({ identityVerified: true });
    await insertPassedCreatorIdentity(db, userId, at);
    await expect(enabled.getCreatorSeed(db, userId)).resolves.toMatchObject({ identityVerified: true });
    await db.insert(creatorIdentityVerifications).values({
      id: randomUUID(), userId: otherUserId, creatorType: "vn_individual", provider: "fake", providerSessionRef: `fake_${randomUUID()}`,
      state: "pending", startedAt: at, createdAt: at, updatedAt: at,
    });

    const before = verificationLookups;
    const results = await enabled.getCreatorSeeds(db, [otherUserId, userId, "no-creator", userId]);
    expect(results.get(userId)).toMatchObject({ identityVerified: true });
    expect(results.get(otherUserId)).toMatchObject({ identityVerified: false });
    expect(results.get("no-creator")).toBeNull();
    expect(verificationLookups - before).toBe(1);
  });

  test("gates the tip recipient but still allows a verified-email buyer without creator identity", async () => {
    const { userId } = await seedApprovedCreator();
    const buyerId = randomUUID();
    await db.insert(identityUsers).values({ id: buyerId, name: "Tip buyer", email: `${buyerId}@example.test`,
      canonicalEmail: `${buyerId}@example.test`, emailVerified: true, emailVerifiedAt: at,
      emailVerificationProvenance: "password_email_challenge" });
    const recipient = createIdentityCreatorTipAccountPort({ identityMode: "enabled" });
    const buyers = createIdentityTipBuyerAccountPort();
    await db.transaction(async (tx) => {
      expect(await buyers.isActiveTipBuyerAccount(tx, buyerId)).toBe(true);
      expect(await createIdentityCreatorTipAccountPort({ identityMode: "disabled" }).isActiveTipCreatorAccount(tx, userId)).toBe(true);
      expect(await recipient.isActiveTipCreatorAccount(tx, userId)).toBe(false);
    });
    await insertPassedCreatorIdentity(db, userId, at);
    await expect(db.transaction((tx) => recipient.isActiveTipCreatorAccount(tx, userId))).resolves.toBe(true);
  });

  test("returns null when the user has no authoritative creator capability", async () => {
    // Break caught: initializing a catalog page from an application or user record without a capability grant.
    await expect(createIdentityCreatorSeedPort().getCreatorSeed(db, "not-a-creator")).resolves.toBeNull();
  });

  test("returns null when the approved revision belongs to a different application", async () => {
    // Break caught: projecting a stale or mismatched revision that does not belong to the capability's approved application.
    const userId = `mismatched-application-user-${randomUUID()}`;
    const approvedApplicationId = randomUUID();
    const approvedRevisionId = randomUUID();
    const staleApplicationId = randomUUID();
    const staleRevisionId = randomUUID();
    const at = new Date("2026-08-29T03:00:00.000Z");
    await db.insert(identityUsers).values({
      id: userId,
      name: "Mismatched Application Artist",
      email: "mismatched-application@example.test",
      canonicalEmail: "mismatched-application@example.test",
      emailVerified: true,
      emailVerifiedAt: at,
      emailVerificationProvenance: "password_email_challenge",
      createdAt: at,
      updatedAt: at,
    });
    await db.insert(creatorApplications).values([
      { id: approvedApplicationId, userId, state: "approved", version: 1, currentRevisionId: approvedRevisionId, createdAt: at, updatedAt: at },
      { id: staleApplicationId, userId, state: "approved", version: 1, currentRevisionId: staleRevisionId, createdAt: at, updatedAt: at },
    ]);
    await db.insert(creatorApplicationRevisions).values([
      { id: approvedRevisionId, applicationId: approvedApplicationId, revisionNumber: 1, artistDisplayName: "Approved Artist", shortIntroduction: "The approved profile.", createdAt: at, updatedAt: at },
      { id: staleRevisionId, applicationId: staleApplicationId, revisionNumber: 1, artistDisplayName: "Stale Artist", shortIntroduction: "A profile from another application.", createdAt: at, updatedAt: at },
    ]);
    await db.insert(identityCreatorCapabilities).values({
      id: randomUUID(), userId, state: "active", version: 1,
      approvedApplicationId, approvedRevisionId: staleRevisionId, suspendedAt: null, createdAt: at, updatedAt: at,
    });

    await expect(createIdentityCreatorSeedPort().getCreatorSeed(db, userId)).resolves.toBeNull();
  });

  test("projects a suspended capability for private remediation", async () => {
    // Break caught: hiding suspended capability state instead of letting the later private remediation flow decide it.
    const userId = `suspended-catalog-seed-user-${randomUUID()}`;
    const applicationId = randomUUID();
    const revisionId = randomUUID();
    const at = new Date("2026-08-29T03:00:00.000Z");
    await db.insert(identityUsers).values({
      id: userId, name: "Suspended Catalog Artist", email: "suspended-catalog@example.test",
      canonicalEmail: "suspended-catalog@example.test", emailVerified: true, emailVerifiedAt: at,
      emailVerificationProvenance: "password_email_challenge", createdAt: at, updatedAt: at,
    });
    await db.insert(creatorApplications).values({
      id: applicationId, userId, state: "approved", version: 2, currentRevisionId: revisionId, createdAt: at, updatedAt: at,
    });
    await db.insert(creatorApplicationRevisions).values({
      id: revisionId, applicationId, revisionNumber: 1, artistDisplayName: "Suspended Artist",
      shortIntroduction: "A public seed awaiting private remediation.", createdAt: at, updatedAt: at,
    });
    await db.insert(identityCreatorCapabilities).values({
      id: randomUUID(), userId, state: "suspended", version: 4, approvedApplicationId: applicationId,
      approvedRevisionId: revisionId, suspendedAt: at, createdAt: at, updatedAt: at,
    });

    await expect(createIdentityCreatorSeedPort().getCreatorSeed(db, userId)).resolves.toEqual({
      userId,
      capabilityState: "suspended",
      capabilityVersion: 4,
      identityVerified: true,
      approvedRevisionId: revisionId,
      displayName: "Suspended Artist",
      introduction: "A public seed awaiting private remediation.",
    });
  });
});
