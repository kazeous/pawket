import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";

import {
  appendAdminAuditEvent, identityAccounts, identityOidcCutover, identityOidcIssuerChanges,
  identityOidcOwnerLinks, identityOidcPendingCommands, identityOidcRevocations, identityOidcSessions,
  identityOidcTransactions, identityRoleGrants, identitySessions, identityStepUpProofs, identityUsers,
  type PawketDatabase, type PawketTransaction,
} from "@pawket/database";
import type { OidcSessionProvider } from "./oidc-session.js";

const originalIssuer = "https://account.reyuugames.com/application/o/pawket/";
const reiyuuIssuer = "https://account.reiyuu.com/application/o/pawket/";
const astralythIssuer = "https://account.astralyth.org/application/o/pawket/";
const approvedTransitions = [
  { from: originalIssuer, to: reiyuuIssuer },
  { from: reiyuuIssuer, to: astralythIssuer },
] as const;
const reference = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/u;

export class OidcIssuerChangeError extends Error {
  constructor(readonly code: "INVALID_INPUT" | "REVISION_MISMATCH" | "CONFIRMATION_REQUIRED" |
    "ISSUER_CHANGE_CONFLICT" | "DESTINATION_MAPPED" | "OWNER_NOT_READY") {
    super(code);
  }
}

type OidcIssuerChangeInput = {
  source: OidcSessionProvider;
  targetIssuer: string;
  operationReference: string;
  operatorReference: string;
  evidenceReference: string;
  applicationRevision: string;
  confirmedRevision: string;
  now: Date;
} & ({ mode: "dry_run" } | { mode: "apply"; confirmation: string; runtimeStopped: true } |
  { mode: "finalize"; confirmation: string; oldRouteRetired: true });

export function oidcIssuerChangeConfirmation(input: Pick<OidcIssuerChangeInput, "targetIssuer" | "operationReference" | "applicationRevision">,
  mode: "apply" | "finalize" = "apply"): string {
  const prefix = mode === "finalize" ? "OIDC_ISSUER_FINALIZE" : "OIDC_ISSUER_CHANGE";
  return `${prefix}:${new URL(input.targetIssuer).hostname}:${input.operationReference}:${input.applicationRevision}`;
}

async function recordIssuerChange(tx: PawketTransaction, input: OidcIssuerChangeInput, ownerUserId: string, totals?: Record<string, number>) {
  const { source, targetIssuer, operationReference, operatorReference, evidenceReference, applicationRevision, now, mode } = input;
  const finalizesCutover = mode === "finalize";
  await tx.insert(identityOidcIssuerChanges).values({ operationReference, fromIssuer: source.issuer, toIssuer: targetIssuer,
    applicationRevision, operatorReference, evidenceReference, appliedAt: now, finalizesCutover });
  await appendAdminAuditEvent(tx, {
    actorUserId: ownerUserId, subjectType: "identity_oidc_issuer_change", subjectId: operationReference,
    action: finalizesCutover ? "identity.oidc_issuer_finalized" : "identity.oidc_issuer_changed", outcome: "succeeded",
    reasonCode: finalizesCutover ? "old_route_retired" : "runtime_drained",
    beforeState: { issuer: source.issuer, ...totals },
    afterState: { issuer: targetIssuer, clientId: source.clientId, providerRevision: source.providerRevision, operatorReference, evidenceReference },
    assurance: { method: "operational_cli", ...(finalizesCutover ? { oldRouteRetired: true } : { runtimeStopped: true }) }, applicationRevision,
    requestId: `oidc-issuer-change:${operationReference}`, occurredAt: now,
  });
  return { mode, alreadyApplied: false, ...(totals ? { totals } : {}), appliedAt: now.toISOString() };
}

/** Offline change for the same authentik application, client, signing policy and subjects. */
export async function performOidcIssuerChange(db: PawketDatabase, input: OidcIssuerChangeInput) {
  const { source, targetIssuer, operationReference, operatorReference, evidenceReference, applicationRevision, now } = input;
  const finalizesCutover = input.mode === "finalize";
  const transition = approvedTransitions.find(({ from, to }) => finalizesCutover
    ? source.issuer === to && targetIssuer === to
    : (source.issuer === from && targetIssuer === to) || (source.issuer === to && targetIssuer === from));
  if (!transition || !Number.isFinite(now.getTime()) ||
    ![operationReference, operatorReference, evidenceReference, applicationRevision, input.confirmedRevision].every((value) => reference.test(value))) {
    throw new OidcIssuerChangeError("INVALID_INPUT");
  }
  if (applicationRevision !== input.confirmedRevision) throw new OidcIssuerChangeError("REVISION_MISMATCH");
  if (input.mode !== "dry_run" && (input.confirmation !== oidcIssuerChangeConfirmation(input, input.mode) ||
    (input.mode === "finalize" ? !input.oldRouteRetired : !input.runtimeStopped))) {
    throw new OidcIssuerChangeError("CONFIRMATION_REQUIRED");
  }

  return db.transaction(async (tx) => {
    if (input.mode === "dry_run") await tx.execute(sql`set transaction isolation level repeatable read, read only`);
    await tx.execute(sql`set local lock_timeout = '5s'`);
    await tx.execute(sql`set local statement_timeout = '30s'`);
    if (input.mode === "apply") {
      await tx.execute(sql`lock table identity_oidc_issuer_changes, identity_oidc_cutover, identity_accounts, identity_users,
        identity_role_grants, identity_sessions, identity_oidc_sessions, identity_oidc_transactions, identity_oidc_owner_links,
        identity_oidc_pending_commands, identity_step_up_proofs, identity_oidc_revocations in exclusive mode`);
    } else if (input.mode === "finalize") {
      await tx.execute(sql`lock table identity_oidc_issuer_changes in exclusive mode`);
    }

    const [marker] = await tx.select().from(identityOidcCutover).where(eq(identityOidcCutover.id, 1));
    if (!marker || marker.issuer !== originalIssuer || marker.clientId !== source.clientId || marker.providerRevision !== source.providerRevision) {
      throw new OidcIssuerChangeError("ISSUER_CHANGE_CONFLICT");
    }

    const [latest] = await tx.select().from(identityOidcIssuerChanges).orderBy(desc(identityOidcIssuerChanges.id)).limit(1);
    const [previous] = await tx.select().from(identityOidcIssuerChanges).where(eq(identityOidcIssuerChanges.operationReference, operationReference));
    if (previous) {
      if (previous.id !== latest?.id || previous.fromIssuer !== source.issuer || previous.toIssuer !== targetIssuer || previous.finalizesCutover !== finalizesCutover ||
        previous.applicationRevision !== applicationRevision || previous.operatorReference !== operatorReference || previous.evidenceReference !== evidenceReference) {
        throw new OidcIssuerChangeError("ISSUER_CHANGE_CONFLICT");
      }
      return { mode: input.mode, alreadyApplied: true, appliedAt: previous.appliedAt.toISOString() };
    }
    if ((latest?.toIssuer ?? marker.issuer) !== source.issuer) {
      throw new OidcIssuerChangeError("ISSUER_CHANGE_CONFLICT");
    }

    // Finalization closes its own rollback window. The next pair may start from that receipt.
    const justMovedForward = latest?.fromIssuer === transition.from && latest.toIssuer === transition.to && !latest.finalizesCutover;
    const justRolledBack = latest?.fromIssuer === transition.to && latest.toIssuer === transition.from && !latest.finalizesCutover;
    const readyForFirstAttempt = transition.from === originalIssuer
      ? !latest
      : latest?.finalizesCutover === true && latest.fromIssuer === transition.from;
    const mayProceed = finalizesCutover || source.issuer === transition.to
      ? justMovedForward
      : readyForFirstAttempt || justRolledBack;
    if (!mayProceed) throw new OidcIssuerChangeError("ISSUER_CHANGE_CONFLICT");
    if (input.mode === "finalize") return recordIssuerChange(tx, input, marker.ownerUserId);

    const sourceAccounts = and(eq(identityAccounts.providerId, "authentik"), eq(identityAccounts.issuer, source.issuer));
    const [destination] = await tx.select({ id: identityAccounts.id }).from(identityAccounts)
      .where(and(eq(identityAccounts.providerId, "authentik"), eq(identityAccounts.issuer, targetIssuer))).limit(1);
    if (destination) throw new OidcIssuerChangeError("DESTINATION_MAPPED");

    const ownerMappings = await tx.select({ id: identityAccounts.id }).from(identityAccounts)
      .innerJoin(identityUsers, eq(identityUsers.id, identityAccounts.userId))
      .innerJoin(identityRoleGrants, eq(identityRoleGrants.userId, identityUsers.id))
      .where(and(sourceAccounts, eq(identityUsers.id, marker.ownerUserId), eq(identityUsers.accessStatus, "active"),
        eq(identityUsers.emailVerified, true), eq(identityRoleGrants.role, "owner"), eq(identityRoleGrants.state, "active")))
      .limit(2);
    if (ownerMappings.length !== 1) throw new OidcIssuerChangeError("OWNER_NOT_READY");

    const sessionIds = tx.select({ id: identityOidcSessions.sessionId }).from(identityOidcSessions)
      .innerJoin(identityAccounts, eq(identityAccounts.id, identityOidcSessions.accountId))
      .where(and(sourceAccounts, eq(identityOidcSessions.clientId, source.clientId)));
    const activeSessions = and(inArray(identitySessions.id, sessionIds), isNull(identitySessions.revokedAt));
    const issuers = [source.issuer, targetIssuer];
    const openTransactions = and(inArray(identityOidcTransactions.issuer, issuers), eq(identityOidcTransactions.clientId, source.clientId),
      inArray(identityOidcTransactions.status, ["pending", "exchanging"]));
    const sourceRevocations = and(eq(identityOidcRevocations.issuer, source.issuer), eq(identityOidcRevocations.clientId, source.clientId));
    const totals = {
      accounts: await tx.$count(identityAccounts, sourceAccounts),
      activeSessions: await tx.$count(identitySessions, activeSessions),
      openTransactions: await tx.$count(identityOidcTransactions, openTransactions),
      revocations: await tx.$count(identityOidcRevocations, sourceRevocations),
    };
    if (input.mode === "dry_run") return { mode: input.mode, alreadyApplied: false, totals };

    await tx.update(identitySessions).set({ revokedAt: now, revocationReason: "oidc_issuer_changed", updatedAt: now }).where(activeSessions);
    await tx.update(identityStepUpProofs).set({ consumedAt: sql`greatest(${now.toISOString()}::timestamptz, issued_at)` })
      .where(and(inArray(identityStepUpProofs.sessionId, sessionIds), isNull(identityStepUpProofs.consumedAt)));
    await tx.update(identityOidcPendingCommands).set({ consumedAt: now, payloadEnvelope: null })
      .where(and(inArray(identityOidcPendingCommands.sessionId, sessionIds), isNull(identityOidcPendingCommands.consumedAt)));
    await tx.update(identityOidcTransactions).set({ status: "failed", verifierEnvelope: null, completedAt: now }).where(openTransactions);
    await tx.update(identityOidcOwnerLinks).set({ consumedAt: now }).where(and(inArray(identityOidcOwnerLinks.issuer, issuers),
      eq(identityOidcOwnerLinks.clientId, source.clientId), isNull(identityOidcOwnerLinks.consumedAt)));

    // SID and subject belong to the same authentik instance on both origins.
    await tx.execute(sql`insert into identity_oidc_revocations (issuer, client_id, kind, subject_key, revoked_through, received_at)
      select ${targetIssuer}, client_id, kind, subject_key, revoked_through, received_at from identity_oidc_revocations
      where ${sourceRevocations}
      on conflict (issuer, client_id, kind, subject_key) do update set
        revoked_through = greatest(identity_oidc_revocations.revoked_through, excluded.revoked_through),
        received_at = greatest(identity_oidc_revocations.received_at, excluded.received_at)`);
    await tx.update(identityAccounts).set({ issuer: targetIssuer, updatedAt: now }).where(sourceAccounts);
    return recordIssuerChange(tx, input, marker.ownerUserId, totals);
  });
}
