import type { PawketTransaction } from "@pawket/database";

/** Reads the currently published platform policy revisions inside the submission transaction. */
export type CreatorPolicyReferencePort = Readonly<{
  readCurrentRevisionIds(tx: PawketTransaction): Promise<{ privacy: string | null; creatorTerms: string | null }>;
}>;

/** Attestations bound to a published platform policy revision; the attestation type equals the policy kind. */
export const CREATOR_APPLICATION_POLICY_ATTESTATION_TYPES = ["privacy", "creator_terms"] as const;
export type CreatorApplicationPolicyAttestationType = typeof CREATOR_APPLICATION_POLICY_ATTESTATION_TYPES[number];

const canonicalUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

export function creatorPolicyRevisionVersion(revisionId: string): string {
  return `policy-revision:${revisionId}`;
}

/** Returns the revision ID of a stored `policy-revision:<uuid>` attestation version, or null for any other value. */
export function parseCreatorPolicyRevisionVersion(value: string): string | null {
  const revisionId = value.startsWith("policy-revision:") ? value.slice("policy-revision:".length) : "";
  return canonicalUuid.test(revisionId) ? revisionId : null;
}
