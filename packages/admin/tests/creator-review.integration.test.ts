import { randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";

import { drizzle } from "drizzle-orm/postgres-js";
import { sql } from "drizzle-orm";
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";

import * as schema from "@pawket/database";
import { type PawketDatabase } from "@pawket/database";
import { CREATOR_APPLICATION_ATTESTATION_VERSIONS, createIdentityEnforcementPort, createEnforcementNoticePort, identityFingerprints, type VerifiedIdentity } from "@pawket/identity";
import { canonicalizeEmailAddress } from "@pawket/identity/email-address";
import { createEncryptionKeyring, encryptSensitiveField } from "@pawket/security";
import { createPenaltyService, createHelpLinkService } from "@pawket/trust";

import * as admin from "../src/index.js";

const databaseUrl = process.env.TEST_DATABASE_URL;
if (!databaseUrl) throw new Error("TEST_DATABASE_URL is required for admin integration tests");

const schemaName = `admin_creator_review_${process.pid}_${Date.now()}`;
const client = postgres(databaseUrl, { max: 5, connection: { search_path: `${schemaName},public` }, onnotice: () => undefined });
const db = drizzle(client, { schema }) as PawketDatabase;
const migrationsDirectory = new URL("../../database/migrations/", import.meta.url);
const now = new Date("2026-08-25T03:00:00.000Z");
const at = now.toISOString();
const challengeExpiresAt = new Date(now.getTime() + 72 * 60 * 60_000).toISOString();
const applicationId = "10000000-0000-4000-8000-000000000001";
const revisionId = "10000000-0000-4000-8000-000000000002";
const priorSubmissionRevisionId = "10000000-0000-4000-8000-000000000014";
const accountVersionId = "10000000-0000-4000-8000-000000000003";
const challengeId = "10000000-0000-4000-8000-000000000004";
const receiptId = "10000000-0000-4000-8000-000000000005";
const obligationId = "10000000-0000-4000-8000-000000000006";
const proofId = "10000000-0000-4000-8000-000000000007";
const priorApplicationId = "10000000-0000-4000-8000-000000000011";
const priorRevisionId = "10000000-0000-4000-8000-000000000012";
const privacyPolicyRevisionId = "10000000-0000-4000-8000-000000000021";
const creatorTermsPolicyRevisionId = "10000000-0000-4000-8000-000000000022";
const attestationVersions: Record<string, string> = {
  ...CREATOR_APPLICATION_ATTESTATION_VERSIONS,
  privacy: `policy-revision:${privacyPolicyRevisionId}`,
  creator_terms: `policy-revision:${creatorTermsPolicyRevisionId}`,
};
const keyring = createEncryptionKeyring({
  activeKeyId: "test-v1",
  keys: { "test-v1": Uint8Array.from({ length: 32 }, (_, index) => index + 1) },
});
const noCatalogCapabilityTransition = {
  async apply() { return { pageId: null, previousPublishedRevisionId: null }; },
};
const verifiedIdentity = {
  creatorType: "vn_individual", legalName: "Nguyễn Văn An", dateOfBirth: "2002-08-25", residentialAddress: "Địa chỉ thử nghiệm",
  personalIdNumber: "001234567789", nationality: null, documentNumber: null,
  businessName: null, businessRegistrationNumber: null, businessAddress: null,
} satisfies VerifiedIdentity;
const identityTestKey = new Uint8Array(32).fill(3);

async function seedPassedIdentity(userId: string): Promise<string> {
  const id = randomUUID();
  await db.insert(schema.creatorIdentityVerifications).values({
    id, userId, creatorType: verifiedIdentity.creatorType, provider: "fake", providerSessionRef: `fake_${id}`, providerResultRef: `pass_${id}`,
    state: "passed", personFingerprint: identityFingerprints(verifiedIdentity, identityTestKey).person,
    identityEnvelope: encryptSensitiveField({
      keyring, plaintext: JSON.stringify(verifiedIdentity), binding: { recordType: "creator_identity_verification", recordId: id, fieldName: "identity" },
    }),
    startedAt: now, completedAt: now, createdAt: now, updatedAt: now,
  });
  return id;
}

async function executeMigration(filename: string): Promise<void> {
  const migration = await readFile(new URL(filename, migrationsDirectory), "utf8");
  for (const statement of migration.split("--> statement-breakpoint")) {
    if (statement.trim()) await client.unsafe(statement);
  }
}

async function seedSubmittedApplication(verificationUserId?: string) {
  await client`
    insert into identity_users (
      id, name, email, canonical_email, email_verified, email_verified_at,
      email_verification_provenance, access_status, authorization_version, created_at, updated_at
    ) values
      ('review-owner', 'Owner', 'owner@pawket.test', 'owner@pawket.test', true, ${at},
       'password_email_challenge', 'active', 1, ${at}, ${at}),
      ('other-owner', 'Other Owner', 'other-owner@pawket.test', 'other-owner@pawket.test', true, ${at},
       'password_email_challenge', 'active', 1, ${at}, ${at}),
      ('review-artist', 'Artist', 'artist@pawket.test', 'artist@pawket.test', true, ${at},
       'password_email_challenge', 'active', 1, ${at}, ${at})
  `;
  const identityVerificationId = verificationUserId ? await seedPassedIdentity(verificationUserId) : null;
  await client`
    insert into creator_applications (
      id, user_id, state, version, current_revision_id, created_at, updated_at
    ) values (${applicationId}, 'review-artist', 'submitted', 2, ${revisionId}, ${at}, ${at})
  `;
  await client`
    insert into creator_application_revisions (
      id, application_id, revision_number, artist_display_name, short_introduction, applicant_email,
      dob_envelope, portfolio_urls, primary_art_discipline, practice_description, content_intent, proposed_receiving_account_id,
      age_at_submission, age_evaluated_on, submitted_at, created_at, updated_at, identity_verification_id
    ) values (
      ${revisionId}, ${applicationId}, 2, 'Test Artist', 'A working artist.', 'artist@pawket.test',
      ${JSON.stringify(encryptSensitiveField({ plaintext: "2002-08-25", binding: { recordType: "creator_application_revision", recordId: revisionId, fieldName: "date_of_birth" }, keyring }))}::jsonb,
      ${JSON.stringify(["https://portfolio.example/artist"]) }::jsonb, 'illustration', 'A disciplined daily practice.',
      'general_audience_only', ${accountVersionId}, 23, '2026-08-25', null, ${at}, ${at}, ${identityVerificationId}
    )
  `;
  for (const [kind, id] of [["privacy", privacyPolicyRevisionId], ["creator_terms", creatorTermsPolicyRevisionId]]) {
    await client`
      insert into trust_policy_revisions (id, kind, revision_number, document, approval_kind, checksum, source, effective_at, created_at)
      values (${id!}, ${kind!}, 1, 'Synthetic platform policy', 'synthetic', ${`sha256:${"a".repeat(64)}`}, 'synthetic-review', ${at}, ${at})
    `;
  }
  for (const [type, policyVersion] of Object.entries(attestationVersions)) {
    await client`
      insert into creator_application_attestations (id, revision_id, type, policy_version, accepted_at, actor_user_id)
      values (${randomUUID()}, ${revisionId}, ${type}, ${policyVersion}, ${at}, 'review-artist')
    `;
  }
  await client`update creator_application_revisions set submitted_at = ${at}, updated_at = ${at} where id = ${revisionId}`;
  await client`
    insert into creator_application_revisions (
      id, application_id, revision_number, artist_display_name, short_introduction, applicant_email,
      dob_envelope, portfolio_urls, primary_art_discipline, practice_description, content_intent,
      proposed_receiving_account_id, age_at_submission, age_evaluated_on, submitted_at, created_at, updated_at
    ) values (${priorSubmissionRevisionId}, ${applicationId}, 1, 'Earlier Submission Name', 'Earlier introduction.', 'artist@pawket.test',
      ${JSON.stringify(encryptSensitiveField({ plaintext: "2002-08-25", binding: { recordType: "creator_application_revision", recordId: priorSubmissionRevisionId, fieldName: "date_of_birth" }, keyring }))}::jsonb,
      ${JSON.stringify(["https://portfolio.example/earlier-submission"]) }::jsonb, 'painting', 'Earlier practice description.',
      'general_audience_only', ${accountVersionId}, 23, '2026-08-01', ${at}, ${at}, ${at})
  `;
  await client`
    insert into creator_applications (
      id, user_id, state, version, current_revision_id, rejected_at, cooldown_until, created_at, updated_at
    ) values (${priorApplicationId}, 'review-artist', 'rejected', 3, ${priorRevisionId}, ${at}, ${at}, ${at}, ${at})
  `;
  await client`
    insert into creator_application_revisions (
      id, application_id, revision_number, artist_display_name, short_introduction, applicant_email,
      dob_envelope, portfolio_urls, primary_art_discipline, practice_description, content_intent,
      proposed_receiving_account_id, age_at_submission, age_evaluated_on, submitted_at, created_at, updated_at
    ) values (${priorRevisionId}, ${priorApplicationId}, 1, 'Earlier Artist Name', 'Prior application introduction.', 'artist@pawket.test',
      ${JSON.stringify(encryptSensitiveField({ plaintext: "2002-08-25", binding: { recordType: "creator_application_revision", recordId: priorRevisionId, fieldName: "date_of_birth" }, keyring }))}::jsonb,
      ${JSON.stringify(["https://portfolio.example/earlier"]) }::jsonb, 'painting', 'Prior application practice.', 'general_audience_only',
      ${accountVersionId}, 23, '2026-08-01', ${at}, ${at}, ${at})
  `;
  await client`
    insert into creator_application_decisions (
      id, application_id, revision_id, action, reason_code, applicant_explanation,
      actor_user_id, actor_session_id, step_up_proof_id, expected_version, request_id, created_at
    ) values ('10000000-0000-4000-8000-000000000013', ${priorApplicationId}, ${priorRevisionId},
      'rejected', 'portfolio_insufficient', 'Earlier portfolio needed more evidence.', 'review-owner',
      'owner-session', ${proofId}, 2, 'prior-decision-request', ${at})
  `;
  await client`
    insert into payments_receiving_account_onboarding (
      id, onboarding_id, applicant_user_id, version, bank_bin, bank_name,
      account_number_envelope, account_holder_label_envelope, masked_suffix, account_fingerprint,
      proof_state, proof_verified_at, created_at, updated_at
    ) values (
      ${accountVersionId}, '10000000-0000-4000-8000-000000000008', 'review-artist', 1,
      '970436', 'Vietcombank', '{}'::jsonb, '{}'::jsonb, '•••• 7890',
      'hmac-sha256:v1:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      'verified', ${at}, ${at}, ${at}
    )
  `;
  await client`
    insert into payments_verification_deposit_challenges (
      id, application_id, revision_id, account_version_id, amount_vnd, reference_hash, state,
      issued_by_owner_user_id, step_up_proof_id, issued_at, expires_at, verified_at, created_at, updated_at
    ) values (
      ${challengeId}, ${applicationId}, ${revisionId}, ${accountVersionId}, 20000,
      'sha256:v1:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'verified', 'review-owner', ${proofId},
      ${at}, ${challengeExpiresAt}, ${at}, ${at}, ${at}
    )
  `;
  await client`
    insert into payments_verification_deposit_receipts (
      id, challenge_id, bank_transaction_fingerprint, actual_amount_vnd, actual_reference_hash,
      received_at, source_bank_bin, source_account_fingerprint, source_masked_suffix, private_note,
      result, reconciled_by_owner_user_id, owner_session_id, step_up_proof_id, request_id, created_at
    ) values (
      ${receiptId}, ${challengeId}, 'hmac-sha256:v1:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 20000,
      'sha256:v1:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', ${at}, '970436',
      'hmac-sha256:v1:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', '•••• 7890', 'matched', 'matched',
      'review-owner', 'owner-session', ${proofId}, 'seed-request', ${at}
    )
  `;
  await client`
    insert into system_business_calendar_versions (version, source_label, published_at, imported_at)
    values ('vn-2026', 'test', ${at}, ${at})
  `;
  await client`
    insert into payments_verification_deposit_refund_obligations (
      id, receipt_id, challenge_id, account_version_id, applicant_user_id, amount_vnd,
      locked_bank_bin, locked_bank_name, locked_account_number_envelope, locked_account_holder_label_envelope,
      locked_masked_suffix, locked_account_fingerprint, calendar_version, receipt_date,
      refund_not_before, refund_due, state, created_at, updated_at
    ) values (
      ${obligationId}, ${receiptId}, ${challengeId}, ${accountVersionId}, 'review-artist', 20000,
      '970436', 'Vietcombank', '{}'::jsonb, '{}'::jsonb, '•••• 7890',
      'hmac-sha256:v1:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'vn-2026', '2026-08-25',
      '2026-09-01', '2026-09-03', 'pending_window', ${at}, ${at}
    )
  `;
  return identityVerificationId;
}

beforeAll(async () => {
  await client.unsafe(`create schema if not exists "${schemaName}"`);
  const migrations = (await readdir(migrationsDirectory)).filter((name) => name.endsWith(".sql")).sort();
  for (const migration of migrations) await executeMigration(migration);
});

beforeEach(async () => {
  const tables = await client<{ tablename: string }[]>`
    select tablename from pg_tables where schemaname = ${schemaName}
  `;
  for (const { tablename } of tables) await client.unsafe(`truncate table "${schemaName}"."${tablename}" cascade`);
});

afterAll(async () => {
  await client.unsafe(`drop schema if exists "${schemaName}" cascade`);
  await client.end();
});

describe("owner review of verified creators", () => {
  const owner = { ownerUserId: "review-owner", ownerSessionId: "owner-session" };

  function review(consumeStepUpProof: Parameters<typeof admin.createCreatorReviewService>[0]["consumeStepUpProof"] = async () => true) {
    const options = {
      db, keyring, commandFingerprintKey: identityTestKey, now: () => now, consumeStepUpProof,
      catalogCapabilityTransition: noCatalogCapabilityTransition, identityMode: "enabled" as const,
    };
    return admin.createCreatorReviewService(options);
  }

  test.each(["missing", "superseded", "different user"] as const)("approval rejects a %s verification", async (scenario) => {
    const verificationId = await seedSubmittedApplication(scenario === "different user" ? "other-owner" :
      scenario === "superseded" ? "review-artist" : undefined);
    if (scenario === "superseded") {
      await client`update creator_identity_verifications set state = 'superseded' where id = ${verificationId}`;
    }
    const service = review();
    const claim = await service.claim({ ...owner, applicationId, expectedVersion: 2, requestId: "identity-approval-claim" });
    await expect(service.decide({
      ...owner, applicationId, revisionId, stepUpProofId: proofId, expectedVersion: claim.version,
      idempotencyKey: "identity-approval-check", requestId: "identity-approval-check", action: "approve",
      reasonCode: "other", applicantExplanation: "Approved.",
    })).rejects.toMatchObject({ code: "identity_unverified" });
    const [capability] = await client`select id from identity_creator_capabilities where user_id = 'review-artist'`;
    expect(capability).toBeUndefined();
  });

  test("approves the applicant's linked passed verification", async () => {
    await seedSubmittedApplication("review-artist");
    const service = review();
    const claim = await service.claim({ ...owner, applicationId, expectedVersion: 2, requestId: "identity-approval-claim" });
    await expect(service.decide({
      ...owner, applicationId, revisionId, stepUpProofId: proofId, expectedVersion: claim.version,
      idempotencyKey: "identity-approval-check", requestId: "identity-approval-check", action: "approve",
      reasonCode: "other", applicantExplanation: "Approved.",
    })).resolves.toEqual({ state: "approved" });
  });

  test("reveals the linked identity after step-up and audits only the disclosure fact", async () => {
    await seedSubmittedApplication("review-artist");
    const service = review(async (_tx, proof) => proof.actionClass === "owner.creator_application_detail" && proof.proofId === proofId);
    await expect(service.getDetail({
      ...owner, applicationId, stepUpProofId: "wrong-proof", requestId: "identity-detail-denied",
    })).rejects.toMatchObject({ code: "owner_totp_required" });
    const detail = await service.getDetail({ ...owner, applicationId, stepUpProofId: proofId, requestId: "identity-detail-revealed" });
    expect(detail).toHaveProperty("identity", { creatorType: "vn_individual", state: "passed", verifiedAt: now, identity: verifiedIdentity });
    const audits = await client`select request_id, after_state from admin_audit_events where request_id like 'identity-detail-%'`;
    expect(audits).toEqual([{ request_id: "identity-detail-revealed", after_state: { applicationId, revisionId, identityRevealed: true } }]);
  });

  test("duplicates GET shows only recent identity_in_use attempts to owners without step-up", async () => {
    await seedSubmittedApplication("review-artist");
    const day = 24 * 60 * 60_000;
    const recent = new Date(now.getTime() - day);
    const earlier = new Date(now.getTime() - 3 * day);
    const duplicate = async (userId: string, completedAt: Date, failureReason = "identity_in_use") => {
      const id = randomUUID();
      const startedAt = new Date(completedAt.getTime() - 60_000);
      await db.insert(schema.creatorIdentityVerifications).values({
        id, userId, creatorType: "foreign_individual", provider: "fake", providerSessionRef: `fake_${id}`,
        state: "failed", failureReason, startedAt, completedAt, createdAt: startedAt, updatedAt: completedAt,
        rawResultEnvelope: encryptSensitiveField({
          keyring, plaintext: JSON.stringify(verifiedIdentity), binding: { recordType: "creator_identity_verification", recordId: id, fieldName: "raw_result" },
        }),
      });
    };
    await duplicate("review-artist", earlier);
    await duplicate("other-owner", recent);
    await duplicate("review-owner", new Date(now.getTime() - 31 * day));
    await duplicate("review-owner", recent, "provider_rejected");
    await duplicate("review-owner", new Date(now.getTime() + day));

    const issueOwnerStepUpProof = vi.fn(async () => { throw new Error("Unexpected step-up for duplicates list"); });
    const authorization = vi.fn<() => Promise<"authorized" | "forbidden" | "unauthenticated">>(async () => "authorized");
    const handlers = admin.createCreatorReviewHttpHandlers({
      trustedOrigins: ["https://pawket.example.test"], authorizeOwner: authorization,
      authenticate: async () => ({ userId: owner.ownerUserId, sessionId: owner.ownerSessionId, primaryAuthenticatedAt: now }),
      issueOwnerStepUpProof, review: review(),
    });
    const request = () => new Request("https://pawket.example.test/api/v1/admin/creator-identity/duplicates");
    const response = await handlers.identityDuplicates(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ items: [
      { userId: "other-owner", creatorType: "foreign_individual", attemptedAt: recent.toISOString() },
      { userId: "review-artist", creatorType: "foreign_individual", attemptedAt: earlier.toISOString() },
    ] });
    authorization.mockResolvedValue("forbidden");
    const forbidden = await handlers.identityDuplicates(request());
    expect(forbidden.status).toBe(403);
    expect(await forbidden.json()).toEqual({ code: "OWNER_REQUIRED" });
    authorization.mockResolvedValue("unauthenticated");
    expect((await handlers.identityDuplicates(request())).status).toBe(401);
    expect(issueOwnerStepUpProof).not.toHaveBeenCalled();
  });
});

describe("owner creator review", () => {
  beforeEach(async () => { await seedSubmittedApplication(); });
  test.each([
    { kind: "removal", target: "creator_capability" },
    { kind: "removal", target: "account" },
    { kind: "suspension", target: "creator_capability" },
  ] as const)("legacy suspension survives $target $kind and lift; reinstatement checks active penalties", async (shape) => {
    const common = { db, keyring, commandFingerprintKey: new Uint8Array(32).fill(11), now: () => now,
      consumeStepUpProof: async () => true, catalogCapabilityTransition: noCatalogCapabilityTransition };
    const enabled = admin.createCreatorReviewService({ ...common, enforcementMode: "enabled" });
    const disabled = admin.createCreatorReviewService({ ...common, enforcementMode: "disabled" });
    const claimed = await disabled.claim({ ownerUserId: "review-owner", ownerSessionId: "owner-session", applicationId, expectedVersion: 2, requestId: randomUUID() });
    await disabled.decide({ ownerUserId: "review-owner", ownerSessionId: "owner-session", stepUpProofId: proofId, applicationId, revisionId,
      expectedVersion: claimed.version, idempotencyKey: randomUUID(), requestId: randomUUID(), action: "approve", reasonCode: "other", applicantExplanation: "Approved" });
    const command = { ownerUserId: "review-owner", ownerSessionId: "owner-session", stepUpProofId: proofId, userId: "review-artist",
      action: "suspend" as const, reasonCode: "other", applicantExplanation: "Legacy suspension", idempotencyKey: randomUUID(), requestId: randomUUID() };
    await disabled.setCreatorCapability(command);
    const pageId = randomUUID(); const publicationId = randomUUID(); const publicReportId = randomUUID();
    await db.insert(schema.creatorPages).values({ id: pageId, userId: "review-artist", initializedFromRevisionId: revisionId, createdAt: now, updatedAt: now });
    await db.insert(schema.creatorPublicationRevisions).values({ id: publicationId, pageId, revisionNumber: 1, canonicalHandle: "review-artist",
      displayName: "Artist", shortIntroduction: "Art", primaryDiscipline: "illustration", secondaryDisciplines: [], actorUserId: "review-artist",
      actorSessionId: "artist-session", expectedDraftVersion: 1, requestId: randomUUID(), publishedAt: now });
    await db.insert(schema.publicContentReports).values({ id: publicReportId, reportReference: `report:v1:${randomUUID().replaceAll("-", "")}`,
      targetType: "page", targetId: pageId, publicationRevisionId: publicationId, reason: "other", reporterUserId: "other-owner", createdAt: now, updatedAt: now });
    const notices = createEnforcementNoticePort({ keyring });
    const helpLinks = createHelpLinkService({ db, mode: "enabled", lookupHmacKey: new Uint8Array(32).fill(12), notices, logger: { error() {} },
      canonicalizeEmail: (raw) => { try { return canonicalizeEmailAddress(raw).canonical; } catch { return null; } }, now: () => now });
    const penalties = createPenaltyService({ db, mode: "enabled", keyring, lookupHmacKey: new Uint8Array(32).fill(12), helpLinks, notices,
      applicationRevision: "synthetic-review", now: () => now, consumeStepUpProof: async () => true,
      fence: { async lockCreatorFence(tx, userId) { await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`commissions:creator:${userId}`}, 0))`); } },
      identity: createIdentityEnforcementPort({ clearPublishedHeadForSuspension: async () => ({ pageId: null, previousPublishedRevisionId: null }) }),
      freeze: { freezeForRemoval: async () => ({ closedOrders: 0 }) }, policies: { readCurrentIds: async () => ({ enforcementRevisionId: null }) } });
    const ownerCommand = () => ({ owner: { userId: "review-owner", sessionId: "owner-session" }, stepUpProofId: proofId, idempotencyKey: randomUUID(), requestId: randomUUID() });
    const { penaltyId } = await penalties.apply({ ...ownerCommand(), subjectUserId: "review-artist", source: { publicReportId }, ...shape,
      reasonCategory: "other", explanation: "Synthetic penalty" });
    if (shape.target === "account") expect((await client`select access_status from identity_users where id = 'review-artist'`)[0]?.access_status).toBe("closed");
    if (shape.kind === "suspension") {
      // Already suspended: applying the penalty changes no capability row or latest event.
      expect((await client`select penalty_id from identity_creator_capability_events order by version desc limit 1`)[0]?.penalty_id).toBeNull();
    }
    const reinstate = { ...command, action: "reinstate" as const, idempotencyKey: randomUUID(), requestId: randomUUID() };
    await expect(enabled.setCreatorCapability(reinstate)).rejects.toMatchObject({ code: "use_penalty" });
    await penalties.lift({ ...ownerCommand(), penaltyId, reason: "Lift synthetic penalty" });
    expect((await client`select state from identity_creator_capabilities where user_id = 'review-artist'`)[0]?.state).toBe("suspended");
    await expect(enabled.setCreatorCapability(reinstate)).resolves.toEqual({ state: "active" });
  });
  test("enabled enforcement refuses legacy suspend and penalty reinstatement; disabled legacy suspension can still be reinstated", async () => {
    const common = { db, keyring, commandFingerprintKey: new Uint8Array(32).fill(11), now: () => now, consumeStepUpProof: async () => true, catalogCapabilityTransition: noCatalogCapabilityTransition };
    const enabled = admin.createCreatorReviewService({ ...common, enforcementMode: "enabled" });
    const disabled = admin.createCreatorReviewService({ ...common, enforcementMode: "disabled" });
    const claimed = await enabled.claim({ ownerUserId: "review-owner", ownerSessionId: "owner-session", applicationId, expectedVersion: 2, requestId: randomUUID() });
    await enabled.decide({ ownerUserId: "review-owner", ownerSessionId: "owner-session", stepUpProofId: proofId, applicationId, revisionId, expectedVersion: claimed.version, idempotencyKey: randomUUID(), requestId: randomUUID(), action: "approve", reasonCode: "other", applicantExplanation: "Approved" });
    const command = { ownerUserId: "review-owner", ownerSessionId: "owner-session", stepUpProofId: proofId, userId: "review-artist", action: "suspend" as const, reasonCode: "other", applicantExplanation: "Suspended", idempotencyKey: randomUUID(), requestId: randomUUID() };
    await expect(enabled.setCreatorCapability(command)).rejects.toMatchObject({ code: "use_penalty" });
    await disabled.setCreatorCapability(command); expect(await enabled.setCreatorCapability({ ...command, action: "reinstate", idempotencyKey: randomUUID() })).toEqual({ state: "active" });
    const penaltyId = randomUUID(); const caseId = randomUUID();
    await client.begin(async (tx) => {
      await tx`insert into trust_cases (id, kind, source_type, source_id, opened_at) values (${caseId}, 'report', 'commission_package', ${randomUUID()}, ${at})`;
      await tx`insert into trust_case_events (case_id, action, request_id, expected_version, resulting_version, after_state, occurred_at) values (${caseId}, 'opened', 'fixture', 0, 1, 'open', ${at})`;
    });
    const explanation = encryptSensitiveField({ keyring, plaintext: "Synthetic penalty", binding: { recordType: "trust_penalties", recordId: penaltyId, fieldName: "explanation" } });
    await client`insert into trust_penalties (id, subject_user_id, kind, target, reason_category, explanation_envelope, source_case_id, starts_at, owner_user_id, owner_session_id, step_up_proof_id, request_id, created_at) values (${penaltyId}, 'review-artist', 'suspension', 'creator_capability', 'other', ${JSON.stringify(explanation)}::jsonb, ${caseId}, ${at}, 'review-owner', 'owner-session', ${proofId}, 'fixture', ${at})`;
    const identity = createIdentityEnforcementPort({ clearPublishedHeadForSuspension: async () => ({ pageId: null, previousPublishedRevisionId: null }) });
    await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${'commissions:creator:review-artist'}, 0))`);
      await identity.lockSubject(tx, "review-artist");
      await identity.setCreatorCapability(tx, { userId: "review-artist", state: "suspended", penaltyId, actor: { userId: "review-owner", sessionId: "owner-session", stepUpProofId: proofId }, requestId: randomUUID(), at: now });
    });
    await expect(enabled.setCreatorCapability({ ...command, action: "reinstate", idempotencyKey: randomUUID() })).rejects.toMatchObject({ code: "use_penalty" });
    await expect(disabled.setCreatorCapability({ ...command, action: "reinstate", idempotencyKey: randomUUID() })).rejects.toMatchObject({ code: "use_penalty" });
  });
  test("rejects stale claims and permits a different owner to reclaim only after the 15-minute lease expires", async () => {
    type QueueItem = { state: string; version: number; claimedByCurrentOwner: boolean };
    type Factory = { createCreatorReviewService(input: Record<string, unknown>): { claim(input: Record<string, unknown>): Promise<{ version: number; leaseExpiresAt: Date }>; listSubmitted(ownerUserId?: string, at?: Date): Promise<QueueItem[]> } };
    const service = (admin as unknown as Factory).createCreatorReviewService({ db, keyring, commandFingerprintKey: Uint8Array.from({ length: 32 }, (_, index) => index + 1), now: () => now, consumeStepUpProof: async () => true, catalogCapabilityTransition: noCatalogCapabilityTransition });
    await expect(service.listSubmitted("review-owner", now)).resolves.toEqual([
      expect.objectContaining({ state: "submitted", version: 2, claimedByCurrentOwner: false }),
    ]);
    await expect(service.claim({ ownerUserId: "review-owner", ownerSessionId: "owner-session", applicationId, expectedVersion: 1, requestId: "stale-claim" })).rejects.toMatchObject({ code: "stale_version" });
    const claim = await service.claim({ ownerUserId: "review-owner", ownerSessionId: "owner-session", applicationId, expectedVersion: 2, requestId: "first-claim" });
    await expect(service.listSubmitted("review-owner", now)).resolves.toEqual([
      expect.objectContaining({ state: "under_review", version: claim.version, claimedByCurrentOwner: true }),
    ]);
    await expect(service.listSubmitted("other-owner", now)).resolves.toEqual([]);
    await expect(service.claim({ ownerUserId: "other-owner", ownerSessionId: "other-session", applicationId, expectedVersion: claim.version, requestId: "early-reclaim" })).rejects.toMatchObject({ code: "claim_unavailable" });
    await client`update creator_applications set review_claimed_at = ${(new Date(now.getTime() - 20 * 60_000)).toISOString()}, review_claim_expires_at = ${(new Date(now.getTime() - 5 * 60_000)).toISOString()} where id = ${applicationId}`;
    await expect(service.listSubmitted("review-owner", now)).resolves.toEqual([
      expect.objectContaining({ state: "under_review", version: claim.version, claimedByCurrentOwner: false }),
    ]);
    await expect(service.listSubmitted("other-owner", now)).resolves.toEqual([
      expect.objectContaining({ state: "under_review", version: claim.version, claimedByCurrentOwner: false }),
    ]);
    await expect(service.claim({ ownerUserId: "other-owner", ownerSessionId: "other-session", applicationId, expectedVersion: claim.version, requestId: "expired-reclaim" })).resolves.toMatchObject({ version: claim.version + 1 });
  });

  test("rejects approval without side effects when authoritative proof, account, or applicant state changes", async () => {
    type Factory = { createCreatorReviewService(input: Record<string, unknown>): { claim(input: Record<string, unknown>): Promise<{ version: number }>; decide(input: Record<string, unknown>): Promise<unknown> } };
    const service = (admin as unknown as Factory).createCreatorReviewService({ db, keyring, commandFingerprintKey: Uint8Array.from({ length: 32 }, (_, index) => index + 1), now: () => now, consumeStepUpProof: async () => true, catalogCapabilityTransition: noCatalogCapabilityTransition });
    const claim = await service.claim({ ownerUserId: "review-owner", ownerSessionId: "owner-session", applicationId, expectedVersion: 2, requestId: "proof-claim" });
    await client`update payments_receiving_account_onboarding set proof_verified_at = ${(new Date(now.getTime() + 1)).toISOString()} where id = ${accountVersionId}`;
    await expect(service.decide({ ownerUserId: "review-owner", ownerSessionId: "owner-session", stepUpProofId: proofId, applicationId, revisionId, expectedVersion: claim.version, idempotencyKey: "future-proof-approval", requestId: "future-proof", action: "approve", reasonCode: "other", applicantExplanation: "Approved." })).rejects.toMatchObject({ code: "proof_expired" });
    await client`update payments_receiving_account_onboarding set proof_verified_at = ${(new Date(now.getTime() - 30 * 24 * 60 * 60_000 - 1)).toISOString()} where id = ${accountVersionId}`;
    await expect(service.decide({ ownerUserId: "review-owner", ownerSessionId: "owner-session", stepUpProofId: proofId, applicationId, revisionId, expectedVersion: claim.version, idempotencyKey: "expired-proof-approval", requestId: "expired-proof", action: "approve", reasonCode: "other", applicantExplanation: "Approved." })).rejects.toMatchObject({ code: "proof_expired" });
    await client`update payments_receiving_account_onboarding set proof_verified_at = ${at} where id = ${accountVersionId}`;
    await client`update identity_users set access_status = 'access_suspended' where id = 'review-artist'`;
    await expect(service.decide({ ownerUserId: "review-owner", ownerSessionId: "owner-session", stepUpProofId: proofId, applicationId, revisionId, expectedVersion: claim.version, idempotencyKey: "restricted-user-approval", requestId: "restricted-user", action: "approve", reasonCode: "other", applicantExplanation: "Approved." })).rejects.toMatchObject({ code: "account_ineligible" });
    await client`update identity_users set access_status = 'active' where id = 'review-artist'`;
    await client`update payments_receiving_account_onboarding set retired_at = ${at} where id = ${accountVersionId}`;
    await expect(service.decide({ ownerUserId: "review-owner", ownerSessionId: "owner-session", stepUpProofId: proofId, applicationId, revisionId, expectedVersion: claim.version, idempotencyKey: "retired-account-approval", requestId: "retired-account", action: "approve", reasonCode: "other", applicantExplanation: "Approved." })).rejects.toMatchObject({ code: "proof_expired" });
    const [facts] = await client<{ state: string; decisions: number; capabilities: number }[]>`select (select state from creator_applications where id = ${applicationId}) as state, (select count(*)::int from creator_application_decisions where application_id = ${applicationId}) as decisions, (select count(*)::int from identity_creator_capabilities where user_id = 'review-artist') as capabilities`;
    expect(facts).toEqual({ state: "under_review", decisions: 0, capabilities: 0 });
  });

  test("approval requires each platform policy acceptance to point at a published revision of its own kind", async () => {
    // Break caught: approving an applicant whose privacy or creator-terms acceptance names no published text.
    type Factory = { createCreatorReviewService(input: Record<string, unknown>): { claim(input: Record<string, unknown>): Promise<{ version: number }>; decide(input: Record<string, unknown>): Promise<unknown> } };
    const service = (admin as unknown as Factory).createCreatorReviewService({ db, keyring, commandFingerprintKey: Uint8Array.from({ length: 32 }, (_, index) => index + 1), now: () => now, consumeStepUpProof: async () => true, catalogCapabilityTransition: noCatalogCapabilityTransition });
    const claim = await service.claim({ ownerUserId: "review-owner", ownerSessionId: "owner-session", applicationId, expectedVersion: 2, requestId: "policy-claim" });
    const decide = (key: string) => service.decide({ ownerUserId: "review-owner", ownerSessionId: "owner-session", stepUpProofId: proofId, applicationId, revisionId, expectedVersion: claim.version, idempotencyKey: key, requestId: key, action: "approve", reasonCode: "other", applicantExplanation: "Approved." });
    // Submitted evidence is immutable; lift the guard only to shape the legacy and forged rows under test.
    const setVersion = async (type: string, policyVersion: string) => {
      await client.unsafe("alter table creator_application_attestations disable trigger creator_application_attestations_immutable");
      try { await client`update creator_application_attestations set policy_version = ${policyVersion} where revision_id = ${revisionId} and type = ${type}`; }
      finally { await client.unsafe("alter table creator_application_attestations enable trigger creator_application_attestations_immutable"); }
    };
    for (const [index, [type, policyVersion]] of ([["privacy", "privacy-v1"], ["creator_terms", "creator-terms-v1"],
      ["creator_terms", `policy-revision:${privacyPolicyRevisionId}`], ["privacy", `policy-revision:${randomUUID()}`],
      ["privacy", `policy-revision:${privacyPolicyRevisionId}0`], ["dob_truthfulness", `policy-revision:${privacyPolicyRevisionId}`]] as const).entries()) {
      await setVersion(type, policyVersion);
      await expect(decide(`policy-refused-${index}`)).rejects.toMatchObject({ code: "attestations_invalid" });
      await setVersion(type, attestationVersions[type]!);
    }
    const [facts] = await client<{ state: string; decisions: number }[]>`select (select state from creator_applications where id = ${applicationId}) as state, (select count(*)::int from creator_application_decisions where application_id = ${applicationId}) as decisions`;
    expect(facts).toEqual({ state: "under_review", decisions: 0 });
    await expect(decide("policy-bound-approval")).resolves.toEqual({ state: "approved" });
  });

  test("serializes conflicting decisions and reopens rejected history as a compensating action", async () => {
    type Factory = { createCreatorReviewService(input: Record<string, unknown>): { claim(input: Record<string, unknown>): Promise<{ version: number }>; decide(input: Record<string, unknown>): Promise<{ state: string }> } };
    const service = (admin as unknown as Factory).createCreatorReviewService({ db, keyring, commandFingerprintKey: Uint8Array.from({ length: 32 }, (_, index) => index + 1), now: () => now, consumeStepUpProof: async () => true, catalogCapabilityTransition: noCatalogCapabilityTransition });
    const claim = await service.claim({ ownerUserId: "review-owner", ownerSessionId: "owner-session", applicationId, expectedVersion: 2, requestId: "concurrent-claim" });
    const command = { ownerUserId: "review-owner", ownerSessionId: "owner-session", applicationId, revisionId, expectedVersion: claim.version, action: "reject" as const, reasonCode: "other", applicantExplanation: "Not approved." };
    const results = await Promise.allSettled([service.decide({ ...command, stepUpProofId: proofId, idempotencyKey: "concurrent-one", requestId: "concurrent-one" }), service.decide({ ...command, stepUpProofId: "10000000-0000-4000-8000-000000000098", idempotencyKey: "concurrent-two", requestId: "concurrent-two" })]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    const [rejected] = await client<{ version: number; state: string }[]>`select version, state from creator_applications where id = ${applicationId}`;
    await expect(service.decide({ ownerUserId: "review-owner", ownerSessionId: "owner-session", stepUpProofId: "10000000-0000-4000-8000-000000000097", applicationId, revisionId, expectedVersion: rejected!.version, idempotencyKey: "reopen-one", requestId: "reopen-one", action: "reopen", reasonCode: "other", applicantExplanation: "Reopened for correction." })).resolves.toEqual({ state: "changes_requested" });
    const [history] = await client<{ rejected: number; reopened: number }[]>`select count(*) filter (where action = 'rejected')::int as rejected, count(*) filter (where action = 'reopened')::int as reopened from creator_application_decisions where application_id = ${applicationId}`;
    expect(history).toEqual({ rejected: 1, reopened: 1 });
    const [projection] = await client<{ application_state: string; payload: Record<string, unknown> }[]>`
      select
        (select state from creator_applications where id = ${applicationId}) as application_state,
        payload
      from system_outbox
      where event_type = 'creator.application_outcome_email.v1'
        and payload ->> 'correlationId' = 'reopen-one'
    `;
    expect(projection).toEqual({
      application_state: "changes_requested",
      payload: {
        applicationId,
        applicantUserId: "review-artist",
        revisionId,
        state: "changes_requested",
        decisionAction: "reopened",
        correlationId: "reopen-one",
      },
    });
    expect(JSON.stringify(projection)).not.toContain("Reopened for correction.");
  });

  test("rejects a creator decision action outside the closed enum before writing review evidence", async () => {
    // Break caught: an unbounded runtime action entering command scope, audit, decision, or outbox data.
    type Factory = { createCreatorReviewService(input: Record<string, unknown>): { claim(input: Record<string, unknown>): Promise<{ version: number }>; decide(input: Record<string, unknown>): Promise<{ state: string }> } };
    const service = (admin as unknown as Factory).createCreatorReviewService({ db, keyring, commandFingerprintKey: Uint8Array.from({ length: 32 }, (_, index) => index + 1), now: () => now, consumeStepUpProof: async () => true, catalogCapabilityTransition: noCatalogCapabilityTransition });
    const claim = await service.claim({ ownerUserId: "review-owner", ownerSessionId: "owner-session", applicationId, expectedVersion: 2, requestId: "invalid-action-claim" });

    await expect(service.decide({
      ownerUserId: "review-owner",
      ownerSessionId: "owner-session",
      stepUpProofId: proofId,
      applicationId,
      revisionId,
      expectedVersion: claim.version,
      idempotencyKey: "invalid-action-one",
      requestId: "invalid-action-one",
      action: "reopened-with-private-note",
      reasonCode: "other",
      applicantExplanation: "This must not be persisted.",
      privateNote: "owner-only note",
    })).rejects.toMatchObject({ code: "invalid_decision" });

    const [facts] = await client<{ decisions: number; outbox: number; audits: number }[]>`
      select
        (select count(*)::int from creator_application_decisions where application_id = ${applicationId}) as decisions,
        (select count(*)::int from system_outbox where aggregate_id = ${applicationId}) as outbox,
        (select count(*)::int from admin_audit_events where subject_id = ${applicationId}) as audits
    `;
    expect(facts).toEqual({ decisions: 0, outbox: 0, audits: 0 });
  });

  test("reveals only the requested applicant DOB after a scoped proof, with immutable comparison and masked review facts", async () => {
    // Break caught: a normal owner read exposing DOB, omitted revision/decision history, or leaking full payment data.
    type Factory = {
      createCreatorReviewService(input: Record<string, unknown>): {
        getDetail(input: Record<string, unknown>): Promise<Record<string, unknown>>;
        listSubmitted(): Promise<unknown>;
      };
    };
    const api = admin as unknown as Partial<Factory>;
    expect(typeof api.createCreatorReviewService).toBe("function");
    const service = api.createCreatorReviewService!({
      db,
      keyring,
      commandFingerprintKey: Uint8Array.from({ length: 32 }, (_, index) => index + 1),
      now: () => now,
      consumeStepUpProof: async (_tx: unknown, proof: { actionClass: string; proofId: string }) =>
        proof.actionClass === "owner.creator_application_detail" && proof.proofId === proofId,
      catalogCapabilityTransition: noCatalogCapabilityTransition,
    });
    expect(typeof service.getDetail).toBe("function");
    await expect(service.getDetail({
      ownerUserId: "review-owner", ownerSessionId: "owner-session", stepUpProofId: "wrong-detail-proof",
      applicationId, requestId: "detail-wrong-proof",
    })).rejects.toMatchObject({ code: "owner_totp_required" });

    const queue = await service.listSubmitted();
    expect(JSON.stringify(queue)).not.toContain("2002-08-25");
    expect(JSON.stringify(queue)).not.toContain("https://portfolio.example");
    expect(JSON.stringify(queue)).not.toContain("may_include_age_restricted");

    const detail = await service.getDetail({
      ownerUserId: "review-owner", ownerSessionId: "owner-session", stepUpProofId: proofId,
      applicationId, requestId: "detail-success",
    });
    expect(detail).toMatchObject({
      application: { id: applicationId, creatorUserId: "review-artist", state: "submitted", version: 2 },
      identity: null,
      revision: { id: revisionId, artistDisplayName: "Test Artist", dateOfBirth: "2002-08-25" },
      payment: { receivingAccountVersionId: accountVersionId, challengeId, refundObligationId: obligationId, bankName: "Vietcombank", maskedSuffix: "•••• 7890", proofState: "verified", refundState: "pending_window" },
      priorOutcomes: [{ applicationId: priorApplicationId, action: "rejected", reasonCode: "portfolio_insufficient" }],
    });
    expect((detail.revisions as Array<Record<string, unknown>>).map((revision) => revision.artistDisplayName)).toEqual([
      "Test Artist",
      "Earlier Submission Name",
    ]);
    expect(detail).toHaveProperty("attestations");
    expect(detail.attestations).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: "creator_terms", policyVersion: `policy-revision:${creatorTermsPolicyRevisionId}` }),
      expect.objectContaining({ type: "dob_truthfulness", policyVersion: "creator-dob-warning-v1" }),
    ]));
    expect(JSON.stringify(detail)).not.toContain("001234567890");
    expect(JSON.stringify(detail)).not.toContain("account_number_envelope");
    const [audit] = await client<{ action: string; after_state: Record<string, unknown> }[]>`
      select action, after_state from admin_audit_events where request_id = 'detail-success'
    `;
    expect(audit).toEqual({ action: "creator.application.detail.reveal", after_state: { applicationId, revisionId } });
    expect(JSON.stringify(audit)).not.toContain("2002-08-25");
    expect(JSON.stringify(audit)).not.toContain("artist@pawket.test");
    expect(JSON.stringify(audit)).not.toContain("portfolio.example");
  });

  test("approval atomically records the decision, grants creator capability, refreshes authorization, audits, and emits safe facts", async () => {
    // Break caught: approval that changes application state without every required capability, audit, authorization, and outbox fact.
    type Factory = {
      createCreatorReviewService(input: Record<string, unknown>): {
        claim(input: Record<string, unknown>): Promise<{ version: number }>;
        decide(input: Record<string, unknown>): Promise<{ state: string }>;
      };
    };
    const api = admin as unknown as Partial<Factory>;
    expect(typeof api.createCreatorReviewService).toBe("function");
    const service = api.createCreatorReviewService!({
      db,
      commandFingerprintKey: Uint8Array.from({ length: 32 }, (_, index) => index + 1),
      now: () => now,
      consumeStepUpProof: async () => true,
      catalogCapabilityTransition: noCatalogCapabilityTransition,
    });
    await client`
      insert into identity_sessions (id, expires_at, token_hash, created_at, updated_at, user_id, assurance_state, primary_authenticated_at, last_used_at, absolute_expires_at, idle_expires_at, authorization_version)
      values ('artist-existing-session', ${new Date(now.getTime() + 60 * 60_000).toISOString()}, 'hashed-existing-session', ${at}, ${at}, 'review-artist', 'active', ${at}, ${at}, ${new Date(now.getTime() + 2 * 60 * 60_000).toISOString()}, ${new Date(now.getTime() + 90 * 60_000).toISOString()}, 1)
    `;

    const claimed = await service.claim({
      ownerUserId: "review-owner",
      ownerSessionId: "owner-session",
      applicationId,
      expectedVersion: 2,
      requestId: "claim-request",
    });
    const result = await service.decide({
      ownerUserId: "review-owner",
      ownerSessionId: "owner-session",
      stepUpProofId: proofId,
      applicationId,
      revisionId,
      expectedVersion: claimed.version,
      idempotencyKey: "approve-creator-one",
      requestId: "approve-request",
      action: "approve",
      reasonCode: "portfolio_insufficient",
      applicantExplanation: "Portfolio review is complete.",
    });

    expect(result).toEqual({ state: "approved" });
    await expect(service.decide({
      ownerUserId: "review-owner", ownerSessionId: "owner-session", stepUpProofId: "10000000-0000-4000-8000-000000000099",
      applicationId, revisionId, expectedVersion: claimed.version, idempotencyKey: "approve-creator-one", requestId: "approve-retry-request",
      action: "approve", reasonCode: "portfolio_insufficient", applicantExplanation: "Portfolio review is complete.",
    })).resolves.toEqual({ state: "approved" });
    const [facts] = await client<{
      application_state: string;
      capabilities: number;
      authorization_version: number;
      decisions: number;
      audits: number;
      outbox: number;
      revoked_sessions: number;
    }[]>`
      select
        (select state from creator_applications where id = ${applicationId}) as application_state,
        (select count(*)::int from identity_creator_capabilities where user_id = 'review-artist' and state = 'active') as capabilities,
        (select authorization_version from identity_users where id = 'review-artist') as authorization_version,
        (select count(*)::int from creator_application_decisions where application_id = ${applicationId} and action = 'approved') as decisions,
        (select count(*)::int from admin_audit_events where action = 'creator.application.approve') as audits,
        (select count(*)::int from system_outbox where aggregate_id = ${applicationId}) as outbox
        ,(select count(*)::int from identity_sessions where user_id = 'review-artist' and revoked_at is not null and revocation_reason = 'creator_capability_changed') as revoked_sessions
    `;
    expect(facts).toEqual({
      application_state: "approved",
      capabilities: 1,
      authorization_version: 2,
      decisions: 1,
      audits: 1,
      outbox: 2,
      revoked_sessions: 1,
    });
  });

  test("suspension and reinstatement compensate capability without rewriting the approval decision", async () => {
    // Break caught: suspension deleting approval history, leaving existing authorization current, or changing buyer account status.
    type Factory = {
      createCreatorReviewService(input: Record<string, unknown>): {
        claim(input: Record<string, unknown>): Promise<{ version: number }>;
        decide(input: Record<string, unknown>): Promise<{ state: string }>;
        setCreatorCapability(input: Record<string, unknown>): Promise<{ state: string }>;
      };
    };
    const api = admin as unknown as Partial<Factory>;
    expect(typeof api.createCreatorReviewService).toBe("function");
    const service = api.createCreatorReviewService!({
      db,
      commandFingerprintKey: Uint8Array.from({ length: 32 }, (_, index) => index + 1),
      now: () => now,
      consumeStepUpProof: async () => true,
      catalogCapabilityTransition: noCatalogCapabilityTransition,
    });
    const claimed = await service.claim({ ownerUserId: "review-owner", ownerSessionId: "owner-session", applicationId, expectedVersion: 2, requestId: "claim-suspend-request" });
    await service.decide({ ownerUserId: "review-owner", ownerSessionId: "owner-session", stepUpProofId: proofId, applicationId, revisionId, expectedVersion: claimed.version, idempotencyKey: "approve-before-suspend", requestId: "approve-before-suspend-request", action: "approve", reasonCode: "other", applicantExplanation: "Approved." });

    expect(typeof service.setCreatorCapability).toBe("function");
    await expect(service.setCreatorCapability({
      ownerUserId: "review-owner", ownerSessionId: "owner-session", stepUpProofId: "10000000-0000-4000-8000-000000000009",
      userId: "review-artist", action: "suspend", reasonCode: "other", applicantExplanation: "Creator access is temporarily suspended.",
      idempotencyKey: "suspend-creator-one", requestId: "suspend-request",
    })).resolves.toEqual({ state: "suspended" });
    const [suspended] = await client<{ capability: string; decisions: number; access_status: string; authorization_version: number }[]>`
      select
        (select state from identity_creator_capabilities where user_id = 'review-artist') as capability,
        (select count(*)::int from creator_application_decisions where application_id = ${applicationId} and action = 'approved') as decisions,
        (select access_status from identity_users where id = 'review-artist') as access_status,
        (select authorization_version from identity_users where id = 'review-artist') as authorization_version
    `;
    expect(suspended).toEqual({ capability: "suspended", decisions: 1, access_status: "active", authorization_version: 3 });
    await expect(service.setCreatorCapability({
      ownerUserId: "review-owner", ownerSessionId: "owner-session", stepUpProofId: "10000000-0000-4000-8000-000000000010",
      userId: "review-artist", action: "reinstate", reasonCode: "other", applicantExplanation: "Creator access is restored.",
      idempotencyKey: "reinstate-creator-one", requestId: "reinstate-request",
    })).resolves.toEqual({ state: "active" });
    const [events] = await client<{ events: number }[]>`
      select count(*)::int as events from identity_creator_capability_events where capability_id = (select id from identity_creator_capabilities where user_id = 'review-artist')
    `;
    expect(events).toEqual({ events: 3 });
    await expect(client.unsafe("update identity_creator_capability_events set state = 'active' where capability_id = (select id from identity_creator_capabilities where user_id = 'review-artist')")).rejects.toThrow("append-only");
  });
});
