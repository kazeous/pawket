import { createHash, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

import { creatorIdentityVerifications } from "../src/index.js";

const databaseUrl = process.env.TEST_DATABASE_URL;
if (!databaseUrl) throw new Error("TEST_DATABASE_URL is required for creator identity schema tests");
const parsed = new URL(databaseUrl);
if (!["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname) || !/test|ci/iu.test(parsed.pathname)) {
  throw new Error("Creator identity schema tests require a dedicated local test database");
}

const schemaName = `creator_identity_${process.pid}_${Date.now()}`;
const journalSchema = `${schemaName}_journal`;
const client = postgres(databaseUrl, { max: 1, connection: { search_path: `${schemaName},public` }, onnotice: () => undefined });
const db = drizzle(client);

beforeAll(async () => {
  await client`create schema ${client(schemaName)}`;
  await migrate(db, {
    migrationsFolder: fileURLToPath(new URL("../migrations/", import.meta.url)),
    migrationsSchema: journalSchema,
  });
}, 30_000);

afterAll(async () => {
  await client`drop schema if exists ${client(schemaName)} cascade`;
  await client`drop schema if exists ${client(journalSchema)} cascade`;
  await client.end();
}, 30_000);

const at = "2026-11-21T12:00:00.000Z";
const envelope = JSON.stringify({
  version: 1, algorithm: "A256GCM", keyId: "synthetic-v1",
  nonce: "a".repeat(16), ciphertext: "synthetic", authenticationTag: "a".repeat(22),
});

function fingerprint() {
  return `hmac-sha256:v1:${createHash("sha256").update(randomUUID()).digest("base64url")}`;
}

async function createUser() {
  const userId = randomUUID();
  await client`insert into identity_users (id, name, email, canonical_email, created_at, updated_at)
    values (${userId}, 'Synthetic creator', ${`${userId}@example.test`}, ${`${userId}@example.test`}, ${at}, ${at})`;
  return userId;
}

type VerificationInput = {
  creatorType?: string;
  provider?: string;
  sessionRef?: string;
  resultRef?: string | null;
  state?: string;
  failureReason?: string | null;
  assurance?: string | null;
  identity?: string | null;
  rawResult?: string | null;
  personFingerprint?: string | null;
  businessFingerprint?: string | null;
  completedAt?: string | null;
  minimizedAt?: string | null;
};

function insertVerification(userId: string, {
  creatorType = "vn_individual", provider = "fake", sessionRef = randomUUID(), resultRef = null,
  state = "pending", failureReason = null, assurance = null, identity = null, rawResult = null,
  personFingerprint = null, businessFingerprint = null, completedAt = null, minimizedAt = null,
}: VerificationInput = {}) {
  return client<{ id: string; state: string }[]>`insert into creator_identity_verifications
    (id, user_id, creator_type, provider, provider_session_ref, provider_result_ref, state, failure_reason, assurance,
     identity_envelope, raw_result_envelope, person_fingerprint, business_fingerprint, started_at, completed_at,
     minimized_at, created_at, updated_at)
    values (${randomUUID()}, ${userId}, ${creatorType}, ${provider}, ${sessionRef}, ${resultRef}, ${state}, ${failureReason},
      ${assurance}, ${identity}::jsonb, ${rawResult}::jsonb, ${personFingerprint}, ${businessFingerprint}, ${at},
      ${completedAt}, ${minimizedAt}, ${at}, ${at}) returning id, state`;
}

function passedVerification() {
  return { state: "passed", completedAt: at, resultRef: randomUUID(), identity: envelope, personFingerprint: fingerprint() };
}

describe("creator identity verification schema", () => {
  test("defaults to pending and allows only one pending session per user", async () => {
    const userId = await createUser();
    const timestamp = new Date(at);
    const [row] = await db.insert(creatorIdentityVerifications).values({
      id: randomUUID(), userId, creatorType: "vn_individual", provider: "fake", providerSessionRef: randomUUID(),
      startedAt: timestamp, createdAt: timestamp, updatedAt: timestamp,
    }).returning({ state: creatorIdentityVerifications.state });
    expect(row?.state).toBe("pending");
    await expect(insertVerification(userId)).rejects.toMatchObject({
      code: "23505", constraint_name: "creator_identity_pending_user_uidx",
    });
  });

  test.each([
    ["creator_type", { creatorType: "unsupported" }],
    ["provider", { provider: "Fake" }],
    ["state", { state: "unsupported" }],
    ["assurance", { assurance: "x".repeat(201) }],
    ["pending", { resultRef: randomUUID() }],
    ["passed", { ...passedVerification(), identity: null }],
    ["passed", { ...passedVerification(), creatorType: "household_business" }],
    ["passed", { ...passedVerification(), businessFingerprint: fingerprint() }],
    ["failed", { state: "failed", completedAt: at }],
    ["expired", { state: "expired", completedAt: at }],
    ["superseded", { state: "superseded", completedAt: at }],
    ["minimized", { state: "failed", completedAt: at, failureReason: "provider_rejected", minimizedAt: at, rawResult: envelope }],
    ["identity_envelope", { ...passedVerification(), identity: "{}" }],
    ["raw_result_envelope", { state: "failed", completedAt: at, failureReason: "provider_rejected", rawResult: "{}" }],
    ["person_fingerprint", { ...passedVerification(), personFingerprint: "plaintext" }],
    ["business_fingerprint", { ...passedVerification(), creatorType: "household_business", businessFingerprint: "plaintext" }],
  ] as const)("rejects a row violating the %s check", async (constraint, verification) => {
    await expect(insertVerification(await createUser(), verification)).rejects.toMatchObject({
      code: "23514", constraint_name: `creator_identity_${constraint}_check`,
    });
  });

  test("rejects the same passed person fingerprint across users and allows it after supersession", async () => {
    const personFingerprint = fingerprint();
    const [first] = await insertVerification(await createUser(), { ...passedVerification(), personFingerprint });
    const secondUserId = await createUser();
    await expect(insertVerification(secondUserId, { ...passedVerification(), personFingerprint })).rejects.toMatchObject({
      code: "23505", constraint_name: "creator_identity_passed_person_uidx",
    });
    await client`update creator_identity_verifications set state = 'superseded', identity_envelope = null, minimized_at = ${at}
      where id = ${first!.id}`;
    const [second] = await insertVerification(secondUserId, { ...passedVerification(), personFingerprint });
    expect(second?.state).toBe("passed");
  });

  test("rejects the same passed business fingerprint across different representatives", async () => {
    const business = { creatorType: "household_business", businessFingerprint: fingerprint() };
    await insertVerification(await createUser(), { ...passedVerification(), ...business });
    await expect(insertVerification(await createUser(), { ...passedVerification(), ...business })).rejects.toMatchObject({
      code: "23505", constraint_name: "creator_identity_passed_business_uidx",
    });
  });

  test("rejects a second passed verification for the same user with a different fingerprint", async () => {
    const userId = await createUser();
    await insertVerification(userId, passedVerification());
    await expect(insertVerification(userId, passedVerification())).rejects.toMatchObject({
      code: "23505", constraint_name: "creator_identity_passed_user_uidx",
    });
  });

  test("rejects duplicate provider session or result references across users", async () => {
    const providerRefs = { sessionRef: randomUUID(), resultRef: randomUUID() };
    await insertVerification(await createUser(), { ...passedVerification(), ...providerRefs });
    const userId = await createUser();
    await expect(insertVerification(userId, { sessionRef: providerRefs.sessionRef })).rejects.toMatchObject({
      code: "23505", constraint_name: "creator_identity_session_ref_uidx",
    });
    await expect(insertVerification(userId, { ...passedVerification(), resultRef: providerRefs.resultRef })).rejects.toMatchObject({
      code: "23505", constraint_name: "creator_identity_result_ref_uidx",
    });
  });

  test("a revision may omit its verification, and a linked verification cannot be deleted", async () => {
    const userId = await createUser();
    const applicationId = randomUUID();
    const revisionId = randomUUID();
    await client`insert into creator_applications (id, user_id, state, created_at, updated_at)
      values (${applicationId}, ${userId}, 'draft', ${at}, ${at})`;
    const [revision] = await client<{ identity_verification_id: string | null }[]>`insert into creator_application_revisions
      (id, application_id, revision_number, created_at, updated_at) values (${revisionId}, ${applicationId}, 1, ${at}, ${at})
      returning identity_verification_id`;
    expect(revision?.identity_verification_id).toBeNull();
    const [verification] = await insertVerification(userId, passedVerification());
    await client`update creator_application_revisions set identity_verification_id = ${verification!.id} where id = ${revisionId}`;
    await expect(client`delete from creator_identity_verifications where id = ${verification!.id}`).rejects.toMatchObject({
      code: "23001", constraint_name: "creator_application_revisions_identity_verification_fk",
    });
  });

  test("records a sender name mismatch as an unmatched deposit", async () => {
    const ownerId = await createUser();
    const [deposit] = await client<{ reason: string }[]>`insert into payments_unmatched_deposits
      (id, bank_transaction_fingerprint, actual_amount_vnd, actual_reference_hash, received_at, reason, resolution_state,
       refund_liability_state, private_note, reconciled_by_owner_user_id, owner_session_id, step_up_proof_id, request_id,
       created_at, updated_at)
      values (${randomUUID()}, ${fingerprint()}, 1000, ${fingerprint()}, ${at}, 'sender_name_mismatch', 'refund_required',
       'pending', 'Synthetic mismatch', ${ownerId}, 'synthetic-session', ${randomUUID()}, 'synthetic-request', ${at}, ${at})
       returning reason`;
    expect(deposit?.reason).toBe("sender_name_mismatch");
  });
});
