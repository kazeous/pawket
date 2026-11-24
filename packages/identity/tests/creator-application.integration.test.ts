import { randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";

import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

import { creatorIdentityVerifications, identityUsers } from "@pawket/database";
import { createEncryptionKeyring, decryptSensitiveField, encryptSensitiveField, type EncryptionEnvelope } from "@pawket/security";
import * as identity from "../src/index.js";

const databaseUrl = process.env.TEST_DATABASE_URL;
if (!databaseUrl) throw new Error("TEST_DATABASE_URL is required for database integration tests");

type CreatorServiceFactory = {
  createCreatorApplicationService(input: unknown): {
    saveDraft(input: unknown): Promise<unknown>;
    submit(input: unknown): Promise<unknown>;
    withdraw(input: unknown): Promise<unknown>;
    getForApplicant(input: unknown): Promise<unknown>;
  };
};

const creatorExports = identity as unknown as Partial<CreatorServiceFactory>;
const schemaName = `creator_application_${process.pid}_${Date.now()}`;
const client = postgres(databaseUrl, { max: 1, onnotice: () => undefined });
const migrationsDirectory = new URL("../../database/migrations/", import.meta.url);
const db = drizzle(client);
const now = new Date("2026-08-24T03:00:00.000Z");
const keyring = createEncryptionKeyring({
  activeKeyId: "test-v1",
  keys: { "test-v1": Uint8Array.from({ length: 32 }, (_, index) => index + 1) },
});
const commandFingerprintKey = Uint8Array.from({ length: 32 }, (_, index) => index + 101);
const receivingAccountReferences =
  identity.createCanonicalCreatorReceivingAccountReferenceValidator();
const policyReferences = {
  async readCurrentRevisionIds() {
    return { privacy: "6f1c1d1e-8a4b-4c55-9d2e-2b1f0c3a4d01", creatorTerms: "6f1c1d1e-8a4b-4c55-9d2e-2b1f0c3a4d02" };
  },
};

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
  await db.insert(identityUsers).values({
    id: "creator-user",
    name: "Creator User",
    email: "creator@example.com",
    canonicalEmail: "creator@example.com",
    emailVerified: true,
    emailVerifiedAt: now,
    emailVerificationProvenance: "password_email_challenge",
    createdAt: now,
    updatedAt: now,
  });
});

afterAll(async () => {
  await client.unsafe("set search_path to public");
  await client.unsafe(`drop schema if exists "${schemaName}" cascade`);
  await client.end();
});

const completeDraft = {
  artistDisplayName: "Lan Artist",
  shortIntroduction: "Independent illustrator making gentle character art.",
  dateOfBirth: "2000-08-24",
  portfolioUrls: ["https://portfolio.example.com/lan"],
  primaryArtDiscipline: "illustration",
  practiceDescription: "I create digital illustration commissions and personal work.",
  contentIntent: "general_audience_only",
  proposedReceivingAccountId: "a5f6d4bb-2638-4ee1-a847-22f38cd1a2c8",
};

function service(identityMode: identity.CreatorIdentityMode = "disabled") {
  expect(typeof creatorExports.createCreatorApplicationService).toBe("function");
  return creatorExports.createCreatorApplicationService!({ db, keyring, identityMode, commandFingerprintKey, receivingAccountReferences, policyReferences, idFactory: randomUUID, now: () => now });
}

const attestations = {
  dateOfBirthAcknowledged: true, truthfulInformationAccepted: true, portfolioRightsAccepted: true,
  creatorTermsAccepted: true, privacyAccepted: true,
};

async function newApplicant() {
  const userId = randomUUID();
  const email = `${userId}@example.test`;
  await db.insert(identityUsers).values({
    id: userId, name: "Synthetic applicant", email, canonicalEmail: email, emailVerified: true, emailVerifiedAt: now,
    emailVerificationProvenance: "password_email_challenge", createdAt: now, updatedAt: now,
  });
  return userId;
}

async function seedPass(userId: string, dateOfBirth: string) {
  const id = randomUUID();
  const verified = {
    creatorType: "vn_individual", legalName: "Nguyễn Văn An", dateOfBirth, residentialAddress: "Địa chỉ thử nghiệm",
    personalIdNumber: `0000${dateOfBirth.replaceAll("-", "")}`, nationality: null, documentNumber: null,
    businessName: null, businessRegistrationNumber: null, businessAddress: null,
  } satisfies identity.VerifiedIdentity;
  await db.insert(creatorIdentityVerifications).values({
    id, userId, creatorType: verified.creatorType, provider: "fake", providerSessionRef: `fake_${id}`, providerResultRef: `pass_${id}`,
    state: "passed", personFingerprint: identity.identityFingerprints(verified, commandFingerprintKey).person,
    identityEnvelope: encryptSensitiveField({
      plaintext: JSON.stringify(verified), keyring,
      binding: { recordType: "creator_identity_verification", recordId: id, fieldName: "identity" },
    }),
    startedAt: now, completedAt: now, createdAt: now, updatedAt: now,
  });
  return id;
}

describe("creator application identity gate", () => {
  test("requires a passed verification at submission and returns the application policy conflict", async () => {
    const applications = service("enabled");
    const userId = await newApplicant();
    const draft = await applications.saveDraft({ userId, idempotencyKey: "identity-missing-draft", ...completeDraft }) as { version: number };
    const submit = { ...completeDraft, ...attestations, userId, idempotencyKey: "identity-missing-submit", expectedVersion: draft.version };
    await expect(applications.submit(submit)).rejects.toMatchObject({ reason: "identity_unverified" });
    const handlers = identity.createCreatorApplicationHttpHandlers({
      trustedOrigins: ["https://pawket.example.test"], authenticate: async () => ({ userId }),
      service: applications,
    });
    const response = await handlers.submit(new Request("https://pawket.example.test/api/v1/creator-application/submit", {
      method: "POST", headers: {
        origin: "https://pawket.example.test", "content-type": "application/json", "if-match": String(draft.version),
        "idempotency-key": submit.idempotencyKey,
      }, body: JSON.stringify({ ...completeDraft, ...attestations }),
    }));
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ code: "identity_unverified" });
    await expect(applications.getForApplicant({ userId })).resolves.toMatchObject({ state: "draft" });
  });

  test.each(["different draft DOB", "omitted DOB"])("submits with the verified DOB when the form has %s", async (scenario) => {
    const applications = service("enabled");
    const userId = await newApplicant();
    const { dateOfBirth: legacyDob, ...fields } = completeDraft;
    const conflictingDob = "2019-08-24";
    const useLegacyDraft = scenario === "different draft DOB";
    const draft = await (useLegacyDraft ? service() : applications).saveDraft({
      ...fields, userId, idempotencyKey: "identity-verified-draft", ...(useLegacyDraft ? { dateOfBirth: conflictingDob } : {}),
    }) as { version: number };
    const verifiedDob = useLegacyDraft ? legacyDob : "2001-08-24";
    const verificationId = await seedPass(userId, verifiedDob);
    const command = {
      ...fields, ...attestations, userId, idempotencyKey: "identity-verified-submit", expectedVersion: draft.version,
      ...(useLegacyDraft ? { dateOfBirth: conflictingDob } : {}),
    };
    const submitted = await applications.submit(command) as { state: string; revision: { id: string; dateOfBirth: string | null } };
    expect(submitted).toMatchObject({ state: "submitted", revision: { dateOfBirth: null } });
    const [stored] = await client<{ identity_verification_id: string; dob_envelope: EncryptionEnvelope; age_at_submission: number }[]>`
      select identity_verification_id, dob_envelope, age_at_submission from creator_application_revisions where id = ${submitted.revision.id}
    `;
    expect(stored?.identity_verification_id).toBe(verificationId);
    expect(stored?.age_at_submission).toBe(useLegacyDraft ? 26 : 25);
    expect(decryptSensitiveField({
      keyring, envelope: stored!.dob_envelope,
      binding: { recordType: "creator_application_revision", recordId: submitted.revision.id, fieldName: "date_of_birth" },
    })).toBe(verifiedDob);
    await expect(applications.submit({ ...command, dateOfBirth: "2002-01-01" })).resolves.toEqual(submitted);
    await expect(service().getForApplicant({ userId })).resolves.toMatchObject({ revision: { dateOfBirth: null } });
  });

  test("rejects an underage verified date even when the submitted form claims adulthood", async () => {
    const applications = service("enabled");
    const userId = await newApplicant();
    const draft = await applications.saveDraft({ userId, idempotencyKey: "identity-underage-draft", ...completeDraft }) as { version: number };
    await seedPass(userId, "2010-08-24");
    await expect(applications.submit({
      ...completeDraft, ...attestations, userId, idempotencyKey: "identity-underage-submit", expectedVersion: draft.version,
    })).rejects.toMatchObject({ reason: "underage" });
  });
});

describe("creator application repository", () => {
  test("persists an encrypted immutable submitted revision with versioned attestations", async () => {
    // Break caught: storing DOB plaintext, mutating a submitted revision, or submitting without all attestations.
    const applications = service();
    const draft = await applications.saveDraft({ userId: "creator-user", idempotencyKey: "draft-one", ...completeDraft });
    const submitted = await applications.submit({
      userId: "creator-user",
      idempotencyKey: "submit-one",
      expectedVersion: (draft as { version: number }).version,
      ...completeDraft,
      dateOfBirthAcknowledged: true,
      truthfulInformationAccepted: true,
      portfolioRightsAccepted: true,
      creatorTermsAccepted: true,
      privacyAccepted: true,
    });
    expect(submitted).toMatchObject({ state: "submitted", revision: { dateOfBirth: "2000-08-24" } });
    const stored = await client<{ dob_envelope: unknown; submitted_at: Date; identity_verification_id: string | null }[]>`
      select dob_envelope, submitted_at, identity_verification_id from creator_application_revisions where application_id = ${(submitted as { id: string }).id}
    `;
    expect(stored[0]?.identity_verification_id).toBeNull();
    expect(JSON.stringify(stored[0]?.dob_envelope)).not.toContain("2000-08-24");
    await expect(client.unsafe(`update creator_application_revisions set artist_display_name = 'changed' where application_id = '${(submitted as { id: string }).id}'`)).rejects.toThrow();
  });

  test("enforces expected versions and replays the same withdrawal idempotently", async () => {
    // Break caught: stale tabs changing state or duplicate commands generating duplicate state/events.
    const applications = service();
    const current = await applications.getForApplicant({ userId: "creator-user" }) as { version: number };
    await expect(applications.withdraw({ userId: "creator-user", idempotencyKey: "withdraw-one", expectedVersion: current.version - 1 })).rejects.toThrow();
    const withdrawn = await applications.withdraw({ userId: "creator-user", idempotencyKey: "withdraw-one", expectedVersion: current.version });
    await expect(applications.withdraw({ userId: "creator-user", idempotencyKey: "withdraw-one", expectedVersion: current.version })).resolves.toEqual(withdrawn);
  });

  test("withdrawal clears an active owner review claim atomically", async () => {
    await db.insert(identityUsers).values([
      { id: "claimed-withdraw-user", name: "Claimed Creator", email: "claimed@example.com", canonicalEmail: "claimed@example.com", emailVerified: true, emailVerifiedAt: now, emailVerificationProvenance: "password_email_challenge", createdAt: now, updatedAt: now },
      { id: "claimed-withdraw-owner", name: "Review Owner", email: "claimed-owner@example.com", canonicalEmail: "claimed-owner@example.com", emailVerified: true, emailVerifiedAt: now, emailVerificationProvenance: "password_email_challenge", createdAt: now, updatedAt: now },
    ]);
    const applications = service();
    const draft = await applications.saveDraft({ userId: "claimed-withdraw-user", idempotencyKey: "claimed-withdraw-draft", ...completeDraft }) as { version: number };
    const submitted = await applications.submit({ userId: "claimed-withdraw-user", idempotencyKey: "claimed-withdraw-submit", expectedVersion: draft.version, ...completeDraft, dateOfBirthAcknowledged: true, truthfulInformationAccepted: true, portfolioRightsAccepted: true, creatorTermsAccepted: true, privacyAccepted: true }) as { id: string; version: number };
    await client.unsafe(`update creator_applications set state = 'under_review', reviewer_user_id = 'claimed-withdraw-owner', review_claimed_at = '2026-08-24T03:00:00.000Z', review_claim_expires_at = '2026-08-24T03:15:00.000Z', version = version + 1 where id = '${submitted.id}'`);
    await expect(applications.withdraw({ userId: "claimed-withdraw-user", idempotencyKey: "claimed-withdraw", expectedVersion: submitted.version + 1 })).resolves.toMatchObject({ id: submitted.id, state: "withdrawn", version: submitted.version + 2 });
    const [stored] = await client<{ state: string; reviewer_user_id: string | null; review_claimed_at: Date | null; review_claim_expires_at: Date | null }[]>`select state, reviewer_user_id, review_claimed_at, review_claim_expires_at from creator_applications where id = ${submitted.id}`;
    expect(stored).toEqual({ state: "withdrawn", reviewer_user_id: null, review_claimed_at: null, review_claim_expires_at: null });
  });

  test("forks a changes-requested submitted revision before the applicant resubmits", async () => {
    // Break caught: overwriting a reviewed immutable revision instead of preserving correction history.
    await db.insert(identityUsers).values({ id: "revision-user", name: "Revision User", email: "revision@example.com", canonicalEmail: "revision@example.com", emailVerified: true, emailVerifiedAt: now, emailVerificationProvenance: "password_email_challenge", createdAt: now, updatedAt: now });
    const applications = service();
    const draft = await applications.saveDraft({ userId: "revision-user", idempotencyKey: "revision-draft", ...completeDraft });
    const submitted = await applications.submit({ userId: "revision-user", idempotencyKey: "revision-submit", expectedVersion: (draft as { version:number }).version, ...completeDraft, dateOfBirthAcknowledged: true, truthfulInformationAccepted: true, portfolioRightsAccepted: true, creatorTermsAccepted: true, privacyAccepted: true }) as { id:string; version:number; revision:{id:string} };
    await client.unsafe(`update creator_applications set state = 'changes_requested', version = version + 1 where id = '${submitted.id}'`);
    const changed = await applications.saveDraft({ userId: "revision-user", idempotencyKey: "revision-change", expectedVersion: submitted.version + 1, ...completeDraft, shortIntroduction: "A corrected practice summary." }) as { version:number; revision:{id:string; revisionNumber:number; submittedAt:null} };
    expect(changed.revision).toMatchObject({ revisionNumber: 2, submittedAt: null });
    expect(changed.revision.id).not.toBe(submitted.revision.id);
    const resubmitted = await applications.submit({ userId: "revision-user", idempotencyKey: "revision-resubmit", expectedVersion: changed.version, ...completeDraft, shortIntroduction: "A corrected practice summary.", dateOfBirthAcknowledged: true, truthfulInformationAccepted: true, portfolioRightsAccepted: true, creatorTermsAccepted: true, privacyAccepted: true });
    expect(resubmitted).toMatchObject({ state: "submitted", revision: { revisionNumber: 2 } });
  });
});
