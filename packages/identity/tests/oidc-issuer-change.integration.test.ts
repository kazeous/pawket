import { randomBytes, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, test } from "vitest";
import {
  adminAuditEvents, identityAccounts, identityOidcCutover, identityOidcOwnerLinks, identityOidcPendingCommands, identityOidcRevocations,
  identityOidcTransactions, identityRoleGrants, identitySessions, identityStepUpProofs, identityUsers,
} from "@pawket/database";
import { createEncryptionKeyring, encryptSensitiveField } from "@pawket/security";
import * as identity from "../src/index.js";
import { oidcTestDatabase } from "./oidc-test-database.js";

const database = oidcTestDatabase();
const { db } = database;
const oldProvider = { issuer: "https://account.reyuugames.com/application/o/pawket/", clientId: "synthetic", providerRevision: "pawket-v1" };
const newProvider = { ...oldProvider, issuer: "https://account.reiyuu.com/application/o/pawket/" };
const astralythProvider = { ...oldProvider, issuer: "https://account.astralyth.org/application/o/pawket/" };
const keyring = createEncryptionKeyring({ activeKeyId: "test", keys: { test: new Uint8Array(32).fill(9) } });
const ownerId = randomUUID();
const ownerSubject = randomUUID();
const ownerMappingId = randomUUID();
const buyerSubject = randomUUID();
const blockedSubject = randomUUID();
const ownerEmail = "issuer-owner@example.test";
const buyerEmail = "issuer-buyer@example.test";
const opaque = () => randomBytes(32).toString("base64url");

async function beginLogin(
  provider: typeof oldProvider,
  intent: identity.OidcTransactionIntent = { purpose: "login" },
) {
  const config = {
    ...provider, clientSecret: opaque(), redirectUri: "http://localhost:3000/callback",
    accountPortalUrl: new URL("/if/user/", provider.issuer).href,
  };
  const transactions = identity.createOidcTransactionRepository({ db, keyring, config });
  const sessions = identity.createOidcSessionStore({ db, config });
  const material = { state: opaque(), nonce: opaque(), verifier: opaque() };
  const browserBinding = opaque();
  const now = new Date();
  const transaction = await transactions.start({ material, browserBinding, intent, returnPath: "/", now });
  const token = opaque();
  return {
    id: transaction.id,
    token,
    claim: () => transactions.claim({ state: material.state, browserBinding, now: new Date() }),
    complete: (subject: string, email: string) => transactions.complete({ id: transaction.id, now: new Date() }, (tx, record) => sessions.accept(tx, {
      transaction: record, now: new Date(), newSessionToken: token,
      evidence: { ...provider, subject, sid: randomUUID(), email, canonicalEmail: email, name: "Test", emailVerified: true,
        primaryAt: now, primaryMethod: "password", mfaStatus: "enrolled", mfaAt: now },
    })),
  };
}

beforeAll(async () => {
  await database.setup();
  const now = new Date();
  await db.insert(identityUsers).values({ id: ownerId, name: "Synthetic Owner", email: ownerEmail, canonicalEmail: ownerEmail,
    emailVerified: true, emailVerifiedAt: now, emailVerificationProvenance: "provider_assertion", createdAt: now, updatedAt: now });
  await db.insert(identityRoleGrants).values({ userId: ownerId, role: "owner", grantSource: "bootstrap_cli" });
  await db.insert(identityAccounts).values({ id: ownerMappingId, userId: ownerId, providerId: "authentik", issuer: oldProvider.issuer,
    accountId: ownerSubject, createdAt: now, updatedAt: now });
  const originalCutover = { provider: oldProvider, ownerUserId: ownerId, operatorReference: "op", acceptanceReference: "check",
    backupReference: "backup", recoveryReference: "recovery", applicationRevision: "previous", confirmedRevision: "previous", now,
    rollbackUntil: new Date(now.getTime() + 86_400_000), backupRetainedUntil: new Date(now.getTime() + 172_800_000) };
  await identity.performOidcCutover(db, { ...originalCutover, mode: "apply", oldIssuersStopped: true,
    confirmation: identity.oidcCutoverConfirmation(originalCutover) });
}, 30_000);

afterAll(() => database.close());

test("moves identities through two issuer cutovers with independent rollback boundaries", async () => {
  const oldLogin = await beginLogin(oldProvider);
  await oldLogin.claim();
  expect(await oldLogin.complete(buyerSubject, buyerEmail)).toMatchObject({ ok: true });
  const oldSession = await identity.createOidcSessionResolver({ db, provider: oldProvider })({ token: oldLogin.token, now: new Date() });
  expect(oldSession).not.toBeNull();
  const [buyerMapping] = await db.select().from(identityAccounts).where(eq(identityAccounts.accountId, buyerSubject));
  const [originalCutover] = await db.select().from(identityOidcCutover);
  const [activeSession] = await db.select().from(identitySessions).where(eq(identitySessions.userId, buyerMapping!.userId));
  const pending = await beginLogin(oldProvider);
  await pending.claim();
  const now = new Date();
  const [proof] = await db.insert(identityStepUpProofs).values({ userId: buyerMapping!.userId, sessionId: activeSession!.id,
    actionClass: "issuer.synthetic", assuranceMethod: "totp", issuedAt: now, expiresAt: new Date(now.getTime() + 300_000) }).returning();
  const commandId = randomUUID();
  const payloadEnvelope = encryptSensitiveField({ plaintext: "{}", binding: { recordType: "test", recordId: commandId, fieldName: "payload" }, keyring });
  await db.insert(identityOidcPendingCommands).values({ id: commandId, userId: buyerMapping!.userId, sessionId: activeSession!.id,
    authorizationVersion: activeSession!.authorizationVersion, actionClass: "issuer.synthetic", commandDigest: opaque(), payloadEnvelope,
    createdAt: now, expiresAt: new Date(now.getTime() + 300_000) });
  const [invitation] = await db.insert(identityOidcOwnerLinks).values({ userId: ownerId, issuer: oldProvider.issuer,
    clientId: oldProvider.clientId, providerRevision: oldProvider.providerRevision, subject: ownerSubject, invitationHash: opaque(),
    approvedAt: now, expiresAt: new Date(now.getTime() + 300_000) }).returning();
  await db.insert(identityOidcRevocations).values({ issuer: oldProvider.issuer, clientId: oldProvider.clientId, kind: "sub",
    subjectKey: blockedSubject, revokedThrough: now, receivedAt: now });
  const change = { source: oldProvider, targetIssuer: newProvider.issuer, operationReference: "issuer-cutover-test",
    operatorReference: "op", evidenceReference: "checks", applicationRevision: "candidate", confirmedRevision: "candidate", now };
  expect(await identity.performOidcIssuerChange(db, { ...change, mode: "dry_run" })).toMatchObject({
    alreadyApplied: false, totals: { accounts: 2, activeSessions: 1, openTransactions: 1, revocations: 1 },
  });
  expect((await db.select().from(identityAccounts).where(eq(identityAccounts.id, ownerMappingId)))[0]!.issuer).toBe(oldProvider.issuer);
  const input = { ...change, mode: "apply" as const, runtimeStopped: true as const, confirmation: identity.oidcIssuerChangeConfirmation(change) };
  await expect(identity.performOidcIssuerChange(db, { ...input, confirmation: "wrong" })).rejects.toMatchObject({ code: "CONFIRMATION_REQUIRED" });
  await expect(identity.performOidcIssuerChange(db, { ...input, source: { ...oldProvider, clientId: "different-client" } }))
    .rejects.toMatchObject({ code: "ISSUER_CHANGE_CONFLICT" });
  const conflictId = randomUUID();
  await db.insert(identityAccounts).values({ id: conflictId, userId: ownerId, providerId: "authentik", issuer: newProvider.issuer,
    accountId: ownerSubject, createdAt: now, updatedAt: now });
  await expect(identity.performOidcIssuerChange(db, input)).rejects.toMatchObject({ code: "DESTINATION_MAPPED" });
  await db.delete(identityAccounts).where(eq(identityAccounts.id, conflictId));
  await db.delete(identityAccounts).where(eq(identityAccounts.id, ownerMappingId));
  await expect(identity.performOidcIssuerChange(db, input)).rejects.toMatchObject({ code: "OWNER_NOT_READY" });
  await db.insert(identityAccounts).values({ id: ownerMappingId, userId: ownerId, providerId: "authentik", issuer: oldProvider.issuer,
    accountId: ownerSubject, createdAt: now, updatedAt: now });

  const results = await Promise.all([identity.performOidcIssuerChange(db, input), identity.performOidcIssuerChange(db, input)]);
  expect(results.map((result) => result.alreadyApplied).sort()).toEqual([false, true]);
  expect((await db.select().from(identityOidcCutover))[0]).toEqual(originalCutover);
  expect((await db.select().from(identityAccounts).where(eq(identityAccounts.id, ownerMappingId)))[0]).toMatchObject({
    userId: ownerId, accountId: ownerSubject, issuer: newProvider.issuer,
  });
  expect((await db.select().from(identityAccounts).where(eq(identityAccounts.id, buyerMapping!.id)))[0]).toMatchObject({
    userId: buyerMapping!.userId, accountId: buyerSubject, issuer: newProvider.issuer,
  });
  expect((await db.select().from(identitySessions)).some((session) => session.revocationReason === "oidc_issuer_changed")).toBe(true);
  expect((await db.select().from(identityStepUpProofs).where(eq(identityStepUpProofs.id, proof!.id)))[0]!.consumedAt).toEqual(now);
  expect((await db.select().from(identityOidcPendingCommands).where(eq(identityOidcPendingCommands.id, commandId)))[0])
    .toMatchObject({ consumedAt: now, payloadEnvelope: null });
  expect((await db.select().from(identityOidcOwnerLinks).where(eq(identityOidcOwnerLinks.id, invitation!.id)))[0]!.consumedAt).toEqual(now);
  expect((await db.select().from(identityOidcTransactions).where(eq(identityOidcTransactions.id, pending.id)))[0]).toMatchObject({
    status: "failed", verifierEnvelope: null,
  });
  await expect(pending.complete(buyerSubject, buyerEmail)).rejects.toMatchObject({ code: "transaction_expired" });
  expect(await identity.createOidcSessionResolver({ db, provider: newProvider })({ token: oldLogin.token, now: new Date() })).toBeNull();
  await expect(db.update(identitySessions).set({ revokedAt: null, revocationReason: null }).where(eq(identitySessions.id, activeSession!.id)))
    .rejects.toMatchObject({ cause: { code: "23514", message: "AUTH_MOVED" } });
  expect(await db.select().from(identityOidcRevocations).where(eq(identityOidcRevocations.subjectKey, blockedSubject))).toHaveLength(2);

  const newLogin = await beginLogin(newProvider);
  await newLogin.claim();
  expect(await newLogin.complete(buyerSubject, buyerEmail)).toMatchObject({ ok: true, userId: buyerMapping!.userId });
  const ownerLogin = await beginLogin(newProvider);
  await ownerLogin.claim();
  expect(await ownerLogin.complete(ownerSubject, ownerEmail)).toMatchObject({ ok: true, userId: ownerId });
  const wrongIssuer = await beginLogin(oldProvider);
  await wrongIssuer.claim();
  await expect(wrongIssuer.complete(randomUUID(), "unexpected-issuer@example.test"))
    .rejects.toMatchObject({ code: "23514", message: "AUTH_MOVED" });
  await expect(db.insert(identitySessions).values({ ...activeSession!, id: randomUUID(), token: opaque() }))
    .rejects.toMatchObject({ cause: { code: "23514", message: "AUTH_MOVED" } });
  expect(await db.select().from(identityUsers).where(eq(identityUsers.email, "unexpected-issuer@example.test"))).toHaveLength(0);

  const abort = { ...change, source: newProvider, targetIssuer: oldProvider.issuer, operationReference: "abort-issuer-cutover-test", now: new Date() };
  await identity.performOidcIssuerChange(db, { ...abort, mode: "apply", runtimeStopped: true, confirmation: identity.oidcIssuerChangeConfirmation(abort) });
  await expect(identity.performOidcIssuerChange(db, input)).rejects.toMatchObject({ code: "ISSUER_CHANGE_CONFLICT" });
  await expect(wrongIssuer.complete(randomUUID(), "unexpected-issuer@example.test")).rejects.toMatchObject({ code: "transaction_expired" });
  expect(await identity.createOidcSessionResolver({ db, provider: oldProvider })({ token: newLogin.token, now: new Date() })).toBeNull();
  await expect(db.update(identitySessions).set({ revokedAt: null, revocationReason: null }).where(eq(identitySessions.id, activeSession!.id))).rejects.toThrow();
  const restoredLogin = await beginLogin(oldProvider);
  await restoredLogin.claim();
  expect(await restoredLogin.complete(buyerSubject, buyerEmail)).toMatchObject({ ok: true, userId: buyerMapping!.userId });
  expect(await db.select().from(adminAuditEvents).where(eq(adminAuditEvents.action, "identity.oidc_issuer_changed"))).toHaveLength(2);

  const secondAttempt = { ...input, operationReference: "retry-after-hold", now: new Date() };
  await identity.performOidcIssuerChange(db, { ...secondAttempt, confirmation: identity.oidcIssuerChangeConfirmation(secondAttempt) });
  const stagedLogin = await beginLogin(newProvider);
  await stagedLogin.claim();
  expect(await stagedLogin.complete(buyerSubject, buyerEmail)).toMatchObject({ ok: true, userId: buyerMapping!.userId });
  const finalize = { ...abort, targetIssuer: newProvider.issuer, operationReference: "retire-old-route", now: new Date(),
    mode: "finalize" as const, oldRouteRetired: true as const };
  const finalizeInput = { ...finalize, confirmation: identity.oidcIssuerChangeConfirmation(finalize, "finalize") };
  const astralythChange = { ...change, source: newProvider, targetIssuer: astralythProvider.issuer,
    operationReference: "astralyth-cutover-test", now: new Date() };
  await expect(identity.performOidcIssuerChange(db, { ...astralythChange, mode: "dry_run" }))
    .rejects.toMatchObject({ code: "ISSUER_CHANGE_CONFLICT" });
  expect(await identity.performOidcIssuerChange(db, finalizeInput)).toMatchObject({ alreadyApplied: false });
  expect(await identity.performOidcIssuerChange(db, finalizeInput)).toMatchObject({ alreadyApplied: true });
  const forbiddenAbort = { ...abort, operationReference: "abort-after-retirement", now: new Date() };
  await expect(identity.performOidcIssuerChange(db, { ...forbiddenAbort, mode: "apply", runtimeStopped: true,
    confirmation: identity.oidcIssuerChangeConfirmation(forbiddenAbort) })).rejects.toMatchObject({ code: "ISSUER_CHANGE_CONFLICT" });
  expect(await identity.createOidcSessionResolver({ db, provider: newProvider })({ token: stagedLogin.token, now: new Date() })).not.toBeNull();

  const pendingReiyuu = await beginLogin(newProvider);
  await pendingReiyuu.claim();
  expect(await identity.performOidcIssuerChange(db, { ...astralythChange, mode: "dry_run" })).toMatchObject({
    alreadyApplied: false, totals: { accounts: 2, activeSessions: 1, openTransactions: 1, revocations: 1 },
  });
  const applyAstralyth = { ...astralythChange, now: new Date(), mode: "apply" as const, runtimeStopped: true as const,
    confirmation: identity.oidcIssuerChangeConfirmation(astralythChange) };
  expect(await identity.performOidcIssuerChange(db, applyAstralyth)).toMatchObject({ alreadyApplied: false });
  expect(await identity.performOidcIssuerChange(db, applyAstralyth)).toMatchObject({ alreadyApplied: true });
  expect((await db.select().from(identityAccounts).where(eq(identityAccounts.id, ownerMappingId)))[0]).toMatchObject({
    userId: ownerId, accountId: ownerSubject, issuer: astralythProvider.issuer,
  });
  expect((await db.select().from(identityAccounts).where(eq(identityAccounts.id, buyerMapping!.id)))[0]).toMatchObject({
    userId: buyerMapping!.userId, accountId: buyerSubject, issuer: astralythProvider.issuer,
  });
  expect((await db.select().from(identityRoleGrants).where(eq(identityRoleGrants.userId, ownerId)))[0])
    .toMatchObject({ role: "owner", state: "active" });
  expect(await identity.createOidcSessionResolver({ db, provider: astralythProvider })({ token: stagedLogin.token, now: new Date() })).toBeNull();
  await expect(pendingReiyuu.complete(buyerSubject, buyerEmail)).rejects.toMatchObject({ code: "transaction_expired" });
  const astralythLogin = await beginLogin(astralythProvider);
  await astralythLogin.claim();
  expect(await astralythLogin.complete(ownerSubject, ownerEmail)).toMatchObject({ ok: true, userId: ownerId });

  const rollbackAstralyth = { ...applyAstralyth, source: astralythProvider, targetIssuer: newProvider.issuer,
    operationReference: "astralyth-rollback-test", now: new Date() };
  const undo = { ...rollbackAstralyth, confirmation: identity.oidcIssuerChangeConfirmation(rollbackAstralyth) };
  expect(await identity.performOidcIssuerChange(db, undo)).toMatchObject({ alreadyApplied: false });
  expect(await identity.createOidcSessionResolver({ db, provider: newProvider })({ token: astralythLogin.token, now: new Date() })).toBeNull();
  await expect(identity.performOidcIssuerChange(db, { ...forbiddenAbort, mode: "apply", runtimeStopped: true,
    confirmation: identity.oidcIssuerChangeConfirmation(forbiddenAbort) })).rejects.toMatchObject({ code: "ISSUER_CHANGE_CONFLICT" });
  await expect(identity.performOidcIssuerChange(db, { ...applyAstralyth, targetIssuer: "https://invalid.example/application/o/pawket/" }))
    .rejects.toMatchObject({ code: "INVALID_INPUT" });

  const refinalizeReiyuu = { ...finalize, operationReference: "refinalize-reiyuu", now: new Date() };
  await expect(identity.performOidcIssuerChange(db, {
    ...refinalizeReiyuu, confirmation: identity.oidcIssuerChangeConfirmation(refinalizeReiyuu, "finalize"),
  })).rejects.toMatchObject({ code: "ISSUER_CHANGE_CONFLICT" });

  const retryAstralyth = { ...applyAstralyth, operationReference: "astralyth-retry-test", now: new Date() };
  expect(await identity.performOidcIssuerChange(db, { ...retryAstralyth, confirmation: identity.oidcIssuerChangeConfirmation(retryAstralyth) }))
    .toMatchObject({ alreadyApplied: false });
  const finishAstralyth = { ...finalize, source: astralythProvider, targetIssuer: astralythProvider.issuer,
    operationReference: "astralyth-retire-reiyuu-test", now: new Date() };
  const finish = { ...finishAstralyth, confirmation: identity.oidcIssuerChangeConfirmation(finishAstralyth, "finalize") };
  expect(await identity.performOidcIssuerChange(db, finish)).toMatchObject({ alreadyApplied: false });
  expect(await identity.performOidcIssuerChange(db, finish)).toMatchObject({ alreadyApplied: true });
  const lateRollback = { ...undo, operationReference: "astralyth-rollback-after-retirement-test", now: new Date() };
  await expect(identity.performOidcIssuerChange(db, { ...lateRollback, confirmation: identity.oidcIssuerChangeConfirmation(lateRollback) }))
    .rejects.toMatchObject({ code: "ISSUER_CHANGE_CONFLICT" });

  const production = { issuer: "https://account.astralyth.org", clientId: "pawket", providerRevision: "3" };
  const newOwnerSubject = randomUUID();
  const pin = { provider: production, userId: ownerId, subject: newOwnerSubject, operatorReference: "op",
    evidenceReference: "production-issuer-test", applicationRevision: "candidate", confirmedRevision: "candidate", now: new Date() };
  const { authorizationVersion } = await identity.prepareOidcOwnerLink(db, {
    ...pin, mode: "apply", invitation: opaque(), confirmation: identity.oidcOwnerLinkConfirmation(pin),
  });
  const ownerEnrollment = await beginLogin(production, {
    purpose: "owner_link", userId: ownerId, subject: newOwnerSubject, authorizationVersion,
  });
  await ownerEnrollment.claim();
  expect(await ownerEnrollment.complete(newOwnerSubject, "new-issuer-owner@example.test")).toMatchObject({ ok: true, userId: ownerId });
  await expect(identity.createOidcSessionResolver({ db, provider: production })({ token: ownerEnrollment.token, now: new Date() }))
    .resolves.toMatchObject({ userId: ownerId, owner: true });

  for (const provider of [{ ...production, clientId: "wrong-client" }, { ...production, providerRevision: "2" }]) {
    const rejected = await beginLogin(provider);
    await rejected.claim();
    await expect(rejected.complete(randomUUID(), `${randomUUID()}@example.test`))
      .rejects.toMatchObject({ code: "23514", message: "AUTH_MOVED" });
  }
  expect((await db.select().from(identityOidcCutover))[0]).toEqual(originalCutover);
  expect((await db.select().from(identityAccounts).where(eq(identityAccounts.id, ownerMappingId)))[0]).toMatchObject({
    userId: ownerId, accountId: ownerSubject, issuer: astralythProvider.issuer, providerId: "authentik",
  });
}, 30_000);
