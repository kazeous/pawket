import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

import { createDatabase, creatorApplications, creatorIdentityVerifications, identityUsers } from "@pawket/database";
import { createEncryptionKeyring, decryptSensitiveField } from "@pawket/security";
import { eq, inArray } from "drizzle-orm";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";

import {
  createCreatorIdentityHolderNamePort,
  createCreatorIdentityService,
  createFakeCreatorIdentityProvider,
  CreatorIdentityProviderPayloadError,
  hasPassedCreatorIdentity,
  minimizeStaleCreatorIdentities,
  readCreatorIdentityForOwner,
  readPassedCreatorIdentity,
  signFakeIdentityResult,
  type CreatorIdentityMode,
  type VerifiedIdentity,
} from "../src/index.js";

const databaseUrl = process.env.TEST_DATABASE_URL;
if (!databaseUrl) throw new Error("TEST_DATABASE_URL is required for creator identity service tests");
const parsed = new URL(databaseUrl);
if (!["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname) || !/test|ci/iu.test(parsed.pathname)) {
  throw new Error("Creator identity service tests require a dedicated local test database");
}

const schemaName = `creator_id_service_${process.pid}_${Date.now()}`;
const journalSchema = `${schemaName}_journal`;
const admin = postgres(databaseUrl, { max: 2, onnotice: () => undefined });
parsed.searchParams.set("search_path", `${schemaName},public`);
parsed.searchParams.set("client_min_messages", "warning");
const { db, close } = createDatabase(parsed.href);

beforeAll(async () => {
  await admin`create schema ${admin(schemaName)}`;
  await migrate(db, {
    migrationsFolder: fileURLToPath(new URL("../../database/migrations/", import.meta.url)),
    migrationsSchema: journalSchema,
  });
}, 30_000);

beforeEach(async () => {
  await db.delete(creatorIdentityVerifications);
});

afterAll(async () => {
  await close();
  await admin`drop schema if exists ${admin(schemaName)} cascade`;
  await admin`drop schema if exists ${admin(journalSchema)} cascade`;
  await admin.end();
}, 30_000);

const baseTime = new Date("2026-11-21T12:00:00.000Z");
const minute = 60_000;
const day = 24 * 60 * minute;
const appBaseUrl = "https://pawket.example.test";
const webhookSecret = "synthetic-identity-webhook-key-01";
const keyring = createEncryptionKeyring({ activeKeyId: "test-v1", keys: { "test-v1": new Uint8Array(32).fill(1) } });
const lookupHmacKey = new Uint8Array(32).fill(2);

const person = {
  creatorType: "vn_individual",
  legalName: "Nguyễn Văn An",
  dateOfBirth: "2000-02-29",
  residentialAddress: "123 Đường Mẫu, Hà Nội",
  personalIdNumber: "001234567789",
  nationality: null,
  documentNumber: null,
  businessName: null,
  businessRegistrationNumber: null,
  businessAddress: null,
} satisfies VerifiedIdentity;

const household = {
  ...person,
  creatorType: "household_business",
  businessName: "Hộ kinh doanh An Studio",
  businessRegistrationNumber: "HKD-001234",
  businessAddress: "456 Đường Mẫu, Hà Nội",
} satisfies VerifiedIdentity;

function testService(mode: CreatorIdentityMode = "enabled", idFactory?: () => string) {
  let at = baseTime;
  const service = createCreatorIdentityService({
    db, appBaseUrl, keyring, lookupHmacKey, mode, idFactory, now: () => at,
    provider: createFakeCreatorIdentityProvider({ appBaseUrl, webhookSecret }),
  });
  return { service, setElapsed: (ms: number) => { at = new Date(baseTime.getTime() + ms); } };
}

async function createUser(applicationState: "draft" | "changes_requested" | null = "draft") {
  const userId = randomUUID();
  const email = `${userId}@example.test`;
  await db.insert(identityUsers).values({ id: userId, name: "Synthetic creator", email, canonicalEmail: email });
  if (applicationState) {
    await db.insert(creatorApplications).values({
      id: randomUUID(), userId, state: applicationState, createdAt: baseTime, updatedAt: baseTime,
    });
  }
  return userId;
}

function signed(rawBody: string) {
  return { rawBody, headers: new Headers({ "x-pawket-fake-signature": signFakeIdentityResult(webhookSecret, rawBody) }) };
}

function delivery(verificationId: string, identity: unknown = person, outcome: "passed" | "rejected" = "passed") {
  return signed(JSON.stringify({
    sessionRef: `fake_${verificationId}`, resultRef: `result-${verificationId}`, outcome, identity, assurance: "synthetic",
  }));
}

async function readRow(id: string) {
  const [row] = await db.select().from(creatorIdentityVerifications).where(eq(creatorIdentityVerifications.id, id));
  if (!row) throw new Error("Missing verification fixture");
  return row;
}

describe("creator identity verification service", () => {
  test.each([
    { identity: person, senderName: "NGUYEN VAN AN" },
    { identity: household, senderName: "HO KINH DOANH AN STUDIO" },
  ])("matches the statement sender against the passed $identity.creatorType identity", async ({ identity, senderName }) => {
    const { service } = testService();
    const applicantUserId = await createUser();
    const { verificationId } = await service.start({ userId: applicantUserId, creatorType: identity.creatorType });
    expect(await service.acceptProviderResult(delivery(verificationId, identity))).toEqual({ verificationId, state: "passed" });
    const holderNames = createCreatorIdentityHolderNamePort({ keyring });
    await db.transaction(async (tx) => {
      await expect(holderNames.senderNameMatches(tx, applicantUserId, senderName)).resolves.toBe(true);
      await expect(holderNames.senderNameMatches(tx, applicantUserId, "NGUYEN VAN AN")).resolves.toBe(true);
      await expect(holderNames.senderNameMatches(tx, applicantUserId, "UNRELATED NAME")).resolves.toBe(false);
    });
  });

  test("refuses sender-name matches without a passed identity for that applicant", async () => {
    const { service } = testService();
    const applicantUserId = await createUser();
    const otherUserId = await createUser();
    const { verificationId } = await service.start({ userId: otherUserId, creatorType: person.creatorType });
    await service.acceptProviderResult(delivery(verificationId));
    const holderNames = createCreatorIdentityHolderNamePort({ keyring });
    await db.transaction(async (tx) => {
      await expect(holderNames.senderNameMatches(tx, applicantUserId, "NGUYEN VAN AN")).resolves.toBe(false);
    });
  });

  test("refuses starts while disabled", async () => {
    const { service } = testService("disabled");
    await expect(service.start({ userId: await createUser(), creatorType: "vn_individual" }))
      .rejects.toMatchObject({ code: "identity_disabled" });
  });

  test("refuses a user without an eligible application or capability", async () => {
    const { service } = testService();
    await expect(service.start({ userId: await createUser(null), creatorType: "vn_individual" }))
      .rejects.toMatchObject({ code: "not_eligible" });
  });

  test("refuses a fourth start in 24 hours and releases the oldest start at the window boundary", async () => {
    const { service, setElapsed } = testService();
    const userId = await createUser("changes_requested");
    const command = { userId, creatorType: "vn_individual" } as const;
    for (let offset = 0; offset < 3; offset++) {
      setElapsed(offset * minute);
      await service.start(command);
    }
    setElapsed(day - 1);
    await expect(service.start(command)).rejects.toMatchObject({ code: "start_limit" });
    expect((await service.getOwnStatus(userId)).startsRemainingToday).toBe(0);
    setElapsed(day);
    expect((await service.getOwnStatus(userId)).startsRemainingToday).toBe(1);
    await expect(service.start(command)).resolves.toHaveProperty("verificationId");
  });

  test("enforces the start limit under concurrent requests for the same user", async () => {
    const { service } = testService();
    const userId = await createUser();
    const results = await Promise.allSettled(Array.from({ length: 4 }, () => service.start({ userId, creatorType: "vn_individual" })));
    expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(3);
    expect(results.filter(({ status }) => status === "rejected")).toEqual([
      expect.objectContaining({ reason: expect.objectContaining({ code: "start_limit" }) }),
    ]);
    const rows = await db.select().from(creatorIdentityVerifications).where(eq(creatorIdentityVerifications.userId, userId));
    expect(rows.map(({ state }) => state).sort()).toEqual(["expired", "expired", "pending"]);
  });

  test("a second start expires the previous pending verification", async () => {
    const { service } = testService();
    const userId = await createUser();
    const first = await service.start({ userId, creatorType: "vn_individual" });
    const second = await service.start({ userId, creatorType: "household_business" });
    expect(await readRow(first.verificationId)).toMatchObject({ state: "expired", failureReason: "session_expired" });
    expect(await readRow(second.verificationId)).toMatchObject({ state: "pending" });
    expect(await service.getOwnStatus(userId)).toMatchObject({ state: "pending", creatorType: "household_business" });
    await expect(service.acceptProviderResult(delivery(first.verificationId))).resolves.toEqual({
      verificationId: first.verificationId, state: "expired",
    });
  });

  test("a provider session belongs only to its applicant", async () => {
    const { service } = testService();
    const userId = await createUser();
    const otherUserId = await createUser();
    const { verificationId } = await service.start({ userId, creatorType: "vn_individual" });
    const session = `fake_${verificationId}`;
    await expect(service.sessionBelongsTo(userId, session)).resolves.toBe(true);
    await expect(service.sessionBelongsTo(otherUserId, session)).resolves.toBe(false);
    await expect(service.sessionBelongsTo(userId, `fake_${randomUUID()}`)).resolves.toBe(false);
  });

  test("prefers the new pending attempt when it shares a timestamp with a failed attempt", async () => {
    const ids = ["ffffffff-ffff-4fff-8fff-ffffffffffff", "00000000-0000-4000-8000-000000000001"];
    const { service } = testService("enabled", () => ids.shift()!);
    const userId = await createUser();
    const failed = await service.start({ userId, creatorType: "vn_individual" });
    await service.acceptProviderResult(delivery(failed.verificationId, null, "rejected"));
    await service.start({ userId, creatorType: "household_business" });
    expect(await service.getOwnStatus(userId)).toMatchObject({ state: "pending", creatorType: "household_business" });
  });

  test("stores separately bound envelopes and exposes only the masked identity in own status", async () => {
    const { service } = testService();
    const userId = await createUser();
    expect(await hasPassedCreatorIdentity(db, userId)).toBe(false);
    expect(await readPassedCreatorIdentity(db, { userId, keyring })).toBeNull();
    const { verificationId } = await service.start({ userId, creatorType: "vn_individual" });
    const command = delivery(verificationId);
    await expect(service.acceptProviderResult(command)).resolves.toEqual({ verificationId, state: "passed" });
    const stored = await readRow(verificationId);
    expect(stored).toMatchObject({ state: "passed", providerResultRef: `result-${verificationId}`, assurance: "synthetic" });
    expect(JSON.parse(decryptSensitiveField({
      keyring, envelope: stored.identityEnvelope!,
      binding: { recordId: verificationId, recordType: "creator_identity_verification", fieldName: "identity" },
    }))).toEqual(person);
    expect(decryptSensitiveField({
      keyring, envelope: stored.rawResultEnvelope!,
      binding: { recordId: verificationId, recordType: "creator_identity_verification", fieldName: "raw_result" },
    })).toBe(command.rawBody);
    expect(await service.getOwnStatus(userId)).toEqual({
      mode: "enabled", state: "passed", creatorType: "vn_individual", failureReason: null,
      masked: { creatorType: "vn_individual", legalName: "N••• V••• A•••", idSuffix: "789", businessName: null },
      verifiedAt: baseTime, startsRemainingToday: 2,
    });
    expect(await hasPassedCreatorIdentity(db, userId)).toBe(true);
    expect(await readPassedCreatorIdentity(db, { userId, keyring })).toEqual({ verificationId, identity: person });
    expect(await db.transaction((tx) => readCreatorIdentityForOwner(tx, { verificationId, keyring }))).toEqual({
      creatorType: "vn_individual", state: "passed", verifiedAt: baseTime, identity: person,
    });
  });

  test("replaying the same signed result leaves every persisted field unchanged", async () => {
    const { service, setElapsed } = testService();
    const { verificationId } = await service.start({ userId: await createUser(), creatorType: "vn_individual" });
    const command = delivery(verificationId);
    const first = await service.acceptProviderResult(command);
    const stored = await readRow(verificationId);
    setElapsed(40 * minute);
    expect(await service.acceptProviderResult(command)).toEqual(first);
    expect(await readRow(verificationId)).toEqual(stored);
  });

  test("expires a pending session older than 30 minutes and discards the late result", async () => {
    const { service, setElapsed } = testService();
    const userId = await createUser();
    const { verificationId } = await service.start({ userId, creatorType: "vn_individual" });
    setElapsed(30 * minute + 1);
    await expect(service.acceptProviderResult(delivery(verificationId))).resolves.toEqual({ verificationId, state: "expired" });
    expect(await readRow(verificationId)).toMatchObject({
      state: "expired", failureReason: "session_expired", providerResultRef: null, rawResultEnvelope: null, identityEnvelope: null,
    });
  });

  test.each([
    ["personal ID", person, { ...person, legalName: "Nguyễn Văn Bình" }],
    ["business registration", household, { ...household, personalIdNumber: "001234567788" }],
  ] as const)("records a duplicate %s as identity_in_use", async (_label, original, duplicate) => {
    const { service } = testService();
    const first = await service.start({ userId: await createUser(), creatorType: original.creatorType });
    const second = await service.start({ userId: await createUser(), creatorType: duplicate.creatorType });
    await service.acceptProviderResult(delivery(first.verificationId, original));
    await expect(service.acceptProviderResult(delivery(second.verificationId, duplicate)))
      .resolves.toEqual({ verificationId: second.verificationId, state: "failed" });
    expect(await readRow(second.verificationId)).toMatchObject({
      state: "failed", failureReason: "identity_in_use", identityEnvelope: null, rawResultEnvelope: expect.any(Object),
    });
  });

  test("concurrent passes for the same personal ID leave exactly one passed row", async () => {
    const { service } = testService();
    const first = await service.start({ userId: await createUser(), creatorType: "vn_individual" });
    const second = await service.start({ userId: await createUser(), creatorType: "vn_individual" });
    const ids = [first.verificationId, second.verificationId];
    const race = await admin.begin(async (tx) => {
      // SHARE allows both transactions to read and lock rows, then blocks both updates until the duplicate checks have run.
      const table = `${schemaName}.creator_identity_verifications`;
      await tx`lock table ${tx(schemaName)}.creator_identity_verifications in share mode`;
      const results = Promise.allSettled(ids.map((id) => service.acceptProviderResult(delivery(id))));
      await expect.poll(async () => {
        const [row] = await tx<{ waiting: number }[]>`select count(*)::int as waiting from pg_locks
          where relation = to_regclass(${table}) and mode = 'RowExclusiveLock' and not granted`;
        return row?.waiting;
      }).toBe(2);
      return { results };
    });
    expect(await race.results).toEqual(ids.map((verificationId) => ({
      status: "fulfilled", value: { verificationId, state: expect.stringMatching(/^(passed|failed)$/u) },
    })));
    const rows = await db.select().from(creatorIdentityVerifications).where(inArray(creatorIdentityVerifications.id, ids));
    expect(rows.map(({ state, failureReason }) => ({ state, failureReason }))).toEqual(expect.arrayContaining([
      { state: "passed", failureReason: null }, { state: "failed", failureReason: "identity_in_use" },
    ]));
  }, 10_000);

  test.each([
    ["a different creator type", household],
    ["invalid identity fields", { ...person, personalIdNumber: null }],
  ])("records provider_rejected for %s", async (_label, identity) => {
    const { service } = testService();
    const { verificationId } = await service.start({ userId: await createUser(), creatorType: "vn_individual" });
    await expect(service.acceptProviderResult(delivery(verificationId, identity))).resolves.toEqual({ verificationId, state: "failed" });
    expect(await readRow(verificationId)).toMatchObject({ state: "failed", failureReason: "provider_rejected", identityEnvelope: null });
  });

  test("refuses to start again after verification has passed", async () => {
    const { service } = testService();
    const command = { userId: await createUser(), creatorType: "vn_individual" } as const;
    const { verificationId } = await service.start(command);
    await service.acceptProviderResult(delivery(verificationId));
    await expect(service.start(command)).rejects.toMatchObject({ code: "not_eligible" });
  });

  test("supersedes a previous pass before accepting an existing pending session and acknowledges its replay", async () => {
    const { service, setElapsed } = testService();
    const userId = await createUser();
    const first = await service.start({ userId, creatorType: "vn_individual" });
    await service.acceptProviderResult(delivery(first.verificationId));
    const pending = randomUUID();
    const nextAt = new Date(baseTime.getTime() + minute);
    setElapsed(minute);
    await db.insert(creatorIdentityVerifications).values({
      id: pending, userId, creatorType: "vn_individual", provider: "fake", providerSessionRef: `fake_${pending}`,
      startedAt: nextAt, createdAt: nextAt, updatedAt: nextAt,
    });
    await expect(service.acceptProviderResult(delivery(pending))).resolves.toEqual({ verificationId: pending, state: "passed" });
    const old = await readRow(first.verificationId);
    expect(old).toMatchObject({ state: "superseded", completedAt: baseTime, identityEnvelope: expect.any(Object) });
    await expect(service.acceptProviderResult(delivery(first.verificationId)))
      .resolves.toEqual({ verificationId: first.verificationId, state: "passed" });
    expect(await readRow(first.verificationId)).toEqual(old);
  });

  test("distinguishes invalid signatures, malformed signed bodies, and unknown sessions", async () => {
    const { service } = testService();
    await expect(service.acceptProviderResult({ rawBody: "{", headers: new Headers() }))
      .rejects.toMatchObject({ code: "provider_signature" });
    await expect(service.acceptProviderResult(signed("{"))).rejects.toBeInstanceOf(CreatorIdentityProviderPayloadError);
    await expect(service.acceptProviderResult(delivery(randomUUID()))).rejects.toMatchObject({ code: "unknown_session" });
  });

  test("retention report counts stale rows, and enforcement clears only stale non-passed envelopes", async () => {
    const { service, setElapsed } = testService();
    const oldFailure = await service.start({ userId: await createUser(), creatorType: "vn_individual" });
    const oldPass = await service.start({ userId: await createUser(), creatorType: "vn_individual" });
    await service.acceptProviderResult(delivery(oldFailure.verificationId, null, "rejected"));
    await service.acceptProviderResult(delivery(oldPass.verificationId, { ...person, personalIdNumber: "001234567787" }));
    setElapsed(day);
    const recentFailure = await service.start({ userId: await createUser(), creatorType: "vn_individual" });
    await service.acceptProviderResult(delivery(recentFailure.verificationId, null, "rejected"));

    const oldRow = await readRow(oldFailure.verificationId);
    expect(oldRow).toMatchObject({ state: "failed", minimizedAt: null, rawResultEnvelope: expect.any(Object) });
    const at = new Date(baseTime.getTime() + 31 * day);
    expect(await service.minimizeStale(at, false)).toBe(1);
    expect(await readRow(oldFailure.verificationId)).toEqual(oldRow);
    expect(await minimizeStaleCreatorIdentities(db, at, true)).toBe(1);
    expect(await readRow(oldFailure.verificationId)).toMatchObject({
      identityEnvelope: null, rawResultEnvelope: null, minimizedAt: at,
    });
    expect(await readRow(oldPass.verificationId)).toMatchObject({
      identityEnvelope: expect.any(Object), rawResultEnvelope: expect.any(Object), minimizedAt: null,
    });
    expect(await readRow(recentFailure.verificationId)).toMatchObject({ rawResultEnvelope: expect.any(Object), minimizedAt: null });
    expect(await service.minimizeStale(at, true)).toBe(0);
  });
});
