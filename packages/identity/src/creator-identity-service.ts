import { randomUUID } from "node:crypto";

import {
  creatorApplications,
  creatorIdentityVerifications as verifications,
  identityCreatorCapabilities,
  identityUsers,
  type PawketDatabase,
  type PawketTransaction,
} from "@pawket/database";
import { decryptSensitiveField, encryptSensitiveField, type EncryptionEnvelope, type EncryptionKeyring } from "@pawket/security";
import { and, asc, count, desc, eq, exists, gt, inArray, isNull, lt, ne, notExists, or, type SQL } from "drizzle-orm";

import {
  CreatorIdentityPolicyError,
  identityFingerprints,
  identityHolderNames,
  maskIdentity,
  normalizeIdentityName,
  parseVerifiedIdentity,
  type CreatorIdentityMode,
  type CreatorType,
  type MaskedIdentity,
  type VerifiedIdentity,
} from "./creator-identity-policy.js";
import { CreatorIdentityProviderSignatureError, type CreatorIdentityProvider } from "./creator-identity-provider.js";

const MAX_STARTS = 3;
const DAY_MS = 24 * 60 * 60_000;
const SESSION_MS = 30 * 60_000;
const RETENTION_MS = 30 * DAY_MS;

type Database = PawketTransaction | PawketDatabase;
type FailedReason = "provider_rejected" | "identity_in_use";
type ResultState = "passed" | "failed" | "expired";

export type CreatorIdentityStatus = Readonly<{
  mode: CreatorIdentityMode;
  state: "none" | "pending" | "passed" | "failed" | "expired";
  creatorType: CreatorType | null;
  failureReason: FailedReason | "session_expired" | null;
  masked: MaskedIdentity | null;
  verifiedAt: Date | null;
  startsRemainingToday: number;
}>;

export class CreatorIdentityError extends Error {
  constructor(readonly code: "identity_disabled" | "not_eligible" | "start_limit" | "provider_signature" | "unknown_session") {
    super(code);
    this.name = "CreatorIdentityError";
  }
}

const binding = (recordId: string, fieldName: "identity" | "raw_result") => ({
  recordType: "creator_identity_verification", recordId, fieldName,
});

function readIdentity(id: string, envelope: EncryptionEnvelope, keyring: EncryptionKeyring): VerifiedIdentity {
  const plaintext = decryptSensitiveField({ envelope, binding: binding(id, "identity"), keyring });
  return parseVerifiedIdentity(JSON.parse(plaintext));
}

function passedForUser(userId: string) {
  return and(eq(verifications.userId, userId), eq(verifications.state, "passed"));
}

export async function readPassedCreatorIdentity(
  tx: PawketTransaction | PawketDatabase,
  input: { userId: string; keyring: EncryptionKeyring },
): Promise<{ verificationId: string; identity: VerifiedIdentity } | null> {
  const [row] = await tx.select({ id: verifications.id, identityEnvelope: verifications.identityEnvelope })
    .from(verifications).where(passedForUser(input.userId)).limit(1);
  if (!row?.identityEnvelope) return null;
  return { verificationId: row.id, identity: readIdentity(row.id, row.identityEnvelope, input.keyring) };
}

export function createCreatorIdentityHolderNamePort({ keyring }: { keyring: EncryptionKeyring }) {
  return {
    async senderNameMatches(tx: PawketTransaction, applicantUserId: string, senderName: string): Promise<boolean> {
      const passed = await readPassedCreatorIdentity(tx, { userId: applicantUserId, keyring });
      return passed !== null && identityHolderNames(passed.identity).includes(normalizeIdentityName(senderName));
    },
  };
}

export async function hasPassedCreatorIdentity(tx: PawketTransaction | PawketDatabase, userId: string): Promise<boolean> {
  const [row] = await tx.select({ id: verifications.id }).from(verifications).where(passedForUser(userId)).limit(1);
  return row !== undefined;
}

export async function readCreatorIdentityForOwner(
  tx: PawketTransaction,
  input: { verificationId: string; keyring: EncryptionKeyring },
): Promise<{ creatorType: CreatorType; state: string; verifiedAt: Date | null; identity: VerifiedIdentity | null } | null> {
  const [row] = await tx.select({
    creatorType: verifications.creatorType, state: verifications.state,
    completedAt: verifications.completedAt, identityEnvelope: verifications.identityEnvelope,
  }).from(verifications).where(eq(verifications.id, input.verificationId));
  if (!row) return null;
  return {
    creatorType: row.creatorType as CreatorType,
    state: row.state,
    verifiedAt: row.state === "passed" || row.state === "superseded" ? row.completedAt : null,
    identity: row.identityEnvelope ? readIdentity(input.verificationId, row.identityEnvelope, input.keyring) : null,
  };
}

async function startsRemaining(db: Database, userId: string, at: Date): Promise<number> {
  const [row] = await db.select({ total: count() }).from(verifications).where(and(
    eq(verifications.userId, userId), gt(verifications.startedAt, new Date(at.getTime() - DAY_MS)),
  ));
  return Math.max(0, MAX_STARTS - (row?.total ?? 0));
}

async function checkStart(db: Database, userId: string, at: Date): Promise<void> {
  const draft = db.select({ id: creatorApplications.id }).from(creatorApplications).where(and(
    eq(creatorApplications.userId, userId), inArray(creatorApplications.state, ["draft", "changes_requested"]),
  ));
  const capability = db.select({ id: identityCreatorCapabilities.id }).from(identityCreatorCapabilities).where(and(
    eq(identityCreatorCapabilities.userId, userId), eq(identityCreatorCapabilities.state, "active"),
  ));
  const passed = db.select({ id: verifications.id }).from(verifications).where(passedForUser(userId));
  const [eligible] = await db.select({ id: identityUsers.id }).from(identityUsers).where(and(
    eq(identityUsers.id, userId), or(exists(draft), exists(capability)), notExists(passed),
  ));
  if (!eligible) throw new CreatorIdentityError("not_eligible");
  if (await startsRemaining(db, userId, at) === 0) throw new CreatorIdentityError("start_limit");
}

function expirePending(tx: PawketTransaction, match: SQL, at: Date) {
  return tx.update(verifications).set({
    state: "expired", failureReason: "session_expired", completedAt: at, updatedAt: at,
  }).where(and(match, eq(verifications.state, "pending")));
}

function isDuplicateFingerprint(error: unknown): boolean {
  let cause = error;
  while (cause && typeof cause === "object") {
    const candidate = cause as { code?: unknown; constraint_name?: unknown; cause?: unknown };
    if (candidate.code === "23505" && (
      candidate.constraint_name === "creator_identity_passed_person_uidx" ||
      candidate.constraint_name === "creator_identity_passed_business_uidx"
    )) return true;
    cause = candidate.cause;
  }
  return false;
}

export async function minimizeStaleCreatorIdentities(db: PawketDatabase, at: Date, apply: boolean): Promise<number> {
  const stale = and(inArray(verifications.state, ["failed", "expired", "superseded"]),
    lt(verifications.completedAt, new Date(at.getTime() - RETENTION_MS)), isNull(verifications.minimizedAt));
  if (!apply) {
    const [row] = await db.select({ total: count() }).from(verifications).where(stale);
    return row?.total ?? 0;
  }
  const rows = await db.update(verifications).set({
    identityEnvelope: null, rawResultEnvelope: null, minimizedAt: at, updatedAt: at,
  }).where(stale).returning({ id: verifications.id });
  return rows.length;
}

export function createCreatorIdentityService(input: {
  db: PawketDatabase;
  keyring: EncryptionKeyring;
  lookupHmacKey: Uint8Array;
  provider: CreatorIdentityProvider;
  mode: CreatorIdentityMode;
  appBaseUrl: string;
  idFactory?: () => string;
  now?: () => Date;
}) {
  const { db, keyring, lookupHmacKey, provider, mode } = input;
  const generateId = input.idFactory ?? randomUUID;
  const now = input.now ?? (() => new Date());
  const providerSession = (ref: string) => and(eq(verifications.provider, provider.name), eq(verifications.providerSessionRef, ref));

  return {
    async start(command: { userId: string; creatorType: CreatorType }): Promise<{ verificationId: string; redirectUrl: string }> {
      if (mode !== "enabled") throw new CreatorIdentityError("identity_disabled");
      await checkStart(db, command.userId, now());
      const verificationId = generateId();
      const { redirectUrl, providerSessionRef } = await provider.startSession({
        verificationId, creatorType: command.creatorType, returnUrl: `${input.appBaseUrl}/creator/apply`,
      });

      await db.transaction(async (tx) => {
        await tx.select({ id: identityUsers.id }).from(identityUsers).where(eq(identityUsers.id, command.userId)).for("update");
        const at = now();
        await checkStart(tx, command.userId, at);
        await expirePending(tx, eq(verifications.userId, command.userId), at);
        await tx.insert(verifications).values({
          id: verificationId, userId: command.userId, creatorType: command.creatorType,
          provider: provider.name, providerSessionRef, startedAt: at, createdAt: at, updatedAt: at,
        });
      });
      return { verificationId, redirectUrl };
    },

    async acceptProviderResult(command: { rawBody: string; headers: Headers }): Promise<{ verificationId: string; state: ResultState }> {
      let result: ReturnType<CreatorIdentityProvider["parseResult"]>;
      try {
        result = provider.parseResult(command);
      } catch (error) {
        if (error instanceof CreatorIdentityProviderSignatureError) throw new CreatorIdentityError("provider_signature");
        throw error;
      }

      return db.transaction(async (tx) => {
        const session = providerSession(result.providerSessionRef);
        // Match start's user-first lock order so a new start cannot race past a successful callback.
        const [subject] = await tx.select({ id: identityUsers.id }).from(verifications)
          .innerJoin(identityUsers, eq(identityUsers.id, verifications.userId)).where(session).for("update", { of: identityUsers });
        if (!subject) throw new CreatorIdentityError("unknown_session");
        const [row] = await tx.select({
          id: verifications.id, creatorType: verifications.creatorType, state: verifications.state, startedAt: verifications.startedAt,
        }).from(verifications).where(session).for("update");
        if (!row) throw new CreatorIdentityError("unknown_session");
        const verificationId = row.id;
        // A superseded verification already passed. Acknowledge its original outcome on replay.
        if (row.state !== "pending") return { verificationId, state: row.state === "superseded" ? "passed" : row.state as ResultState };

        const at = now();
        const sameVerification = eq(verifications.id, verificationId);
        if (at.getTime() - row.startedAt.getTime() > SESSION_MS) {
          await expirePending(tx, sameVerification, at);
          return { verificationId, state: "expired" };
        }

        const completion = {
          rawResultEnvelope: encryptSensitiveField({ plaintext: command.rawBody, binding: binding(verificationId, "raw_result"), keyring }),
          providerResultRef: result.providerResultRef, assurance: result.assurance, completedAt: at, updatedAt: at,
        };
        async function fail(failureReason: FailedReason) {
          await tx.update(verifications).set({ ...completion, state: "failed", failureReason }).where(sameVerification);
          return { verificationId, state: "failed" as const };
        }

        if (result.outcome === "rejected") return fail("provider_rejected");
        let identity: VerifiedIdentity;
        try {
          identity = parseVerifiedIdentity(result.identity);
        } catch (error) {
          if (error instanceof CreatorIdentityPolicyError) return fail("provider_rejected");
          throw error;
        }
        if (identity.creatorType !== row.creatorType) return fail("provider_rejected");

        const { person, business } = identityFingerprints(identity, lookupHmacKey);
        const [duplicate] = await tx.select({ id: verifications.id }).from(verifications).where(and(
          eq(verifications.state, "passed"), ne(verifications.userId, subject.id),
          or(eq(verifications.personFingerprint, person), business === null ? undefined : eq(verifications.businessFingerprint, business)),
        )).limit(1);
        if (duplicate) return fail("identity_in_use");

        const identityEnvelope = encryptSensitiveField({
          plaintext: JSON.stringify(identity), binding: binding(verificationId, "identity"), keyring,
        });
        try {
          // Roll back the supersession too if another user claims either fingerprint before this write.
          await tx.transaction(async (savepoint) => {
            await savepoint.update(verifications).set({ state: "superseded", updatedAt: at }).where(passedForUser(subject.id));
            await savepoint.update(verifications).set({
              ...completion, state: "passed", identityEnvelope, personFingerprint: person, businessFingerprint: business,
            }).where(sameVerification);
          });
        } catch (error) {
          if (isDuplicateFingerprint(error)) return fail("identity_in_use");
          throw error;
        }
        return { verificationId, state: "passed" };
      });
    },

    async getOwnStatus(userId: string): Promise<CreatorIdentityStatus> {
      const [row] = await db.select({
        id: verifications.id, creatorType: verifications.creatorType, state: verifications.state,
        failureReason: verifications.failureReason, completedAt: verifications.completedAt, identityEnvelope: verifications.identityEnvelope,
      }).from(verifications).where(and(eq(verifications.userId, userId), ne(verifications.state, "superseded")))
        .orderBy(
          desc(verifications.startedAt), desc(verifications.updatedAt),
          // For attempts started and updated in the same millisecond, prefer a pending or successful attempt.
          desc(inArray(verifications.state, ["pending", "passed"])), asc(eq(verifications.state, "expired")),
          desc(verifications.id),
        ).limit(1);

      const identity = row?.state === "passed" && row.identityEnvelope ? readIdentity(row.id, row.identityEnvelope, keyring) : null;
      return {
        mode, state: (row?.state as CreatorIdentityStatus["state"] | undefined) ?? "none",
        creatorType: (row?.creatorType as CreatorType | undefined) ?? null,
        failureReason: (row?.failureReason as CreatorIdentityStatus["failureReason"]) ?? null,
        masked: identity ? maskIdentity(identity) : null,
        verifiedAt: row?.state === "passed" ? row.completedAt : null,
        startsRemainingToday: await startsRemaining(db, userId, now()),
      };
    },

    async sessionBelongsTo(userId: string, providerSessionRef: string): Promise<boolean> {
      const [row] = await db.select({ id: verifications.id }).from(verifications)
        .where(and(eq(verifications.userId, userId), providerSession(providerSessionRef))).limit(1);
      return row !== undefined;
    },
    minimizeStale: (at: Date, apply: boolean) => minimizeStaleCreatorIdentities(db, at, apply),
  };
}
