import { sql, type SQLWrapper } from "drizzle-orm";
import { check, index, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import type { EncryptionEnvelope } from "@pawket/security";

// eslint-disable-next-line @typescript-eslint/ban-ts-comment -- Drizzle Kit requires this extensionless TypeScript schema import.
// @ts-ignore Drizzle Kit resolves this TypeScript schema without the emitted suffix.
import { identityUsers } from "./identity-core";

const time = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });
const hmacCheck = (column: SQLWrapper) => sql`${column} ~ '^hmac-sha256:v1:[A-Za-z0-9_-]{43}$'`;
// Shape checks still require authenticated decryption at the point of use.
const envelopeCheck = (column: SQLWrapper) => sql`coalesce(
  jsonb_typeof(${column}) = 'object' and octet_length(${column}::text) <= 24000
  and ${column}->'version' = '1'::jsonb and ${column}->>'algorithm' = 'A256GCM'
  and jsonb_typeof(${column}->'keyId') = 'string' and ${column}->>'keyId' ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$'
  and jsonb_typeof(${column}->'nonce') = 'string' and ${column}->>'nonce' ~ '^[A-Za-z0-9_-]{16}$'
  and jsonb_typeof(${column}->'ciphertext') = 'string' and ${column}->>'ciphertext' ~ '^[A-Za-z0-9_-]+$'
  and jsonb_typeof(${column}->'authenticationTag') = 'string' and ${column}->>'authenticationTag' ~ '^[A-Za-z0-9_-]{22}$'
  and ${column} - ARRAY['version','algorithm','keyId','nonce','ciphertext','authenticationTag'] = '{}'::jsonb,
  false)`;

export const creatorIdentityVerifications = pgTable("creator_identity_verifications", {
  id: uuid("id").primaryKey(),
  userId: text("user_id").notNull().references(() => identityUsers.id, { onDelete: "restrict", onUpdate: "restrict" }),
  creatorType: text("creator_type").notNull(),
  provider: text("provider").notNull(),
  providerSessionRef: text("provider_session_ref").notNull(),
  providerResultRef: text("provider_result_ref"),
  state: text("state").notNull().default("pending"),
  failureReason: text("failure_reason"),
  assurance: text("assurance"),
  identityEnvelope: jsonb("identity_envelope").$type<EncryptionEnvelope>(),
  rawResultEnvelope: jsonb("raw_result_envelope").$type<EncryptionEnvelope>(),
  personFingerprint: text("person_fingerprint"),
  businessFingerprint: text("business_fingerprint"),
  startedAt: time("started_at").notNull(),
  completedAt: time("completed_at"),
  minimizedAt: time("minimized_at"),
  createdAt: time("created_at").notNull(),
  updatedAt: time("updated_at").notNull(),
}, (t) => [
  uniqueIndex("creator_identity_session_ref_uidx").on(t.providerSessionRef),
  uniqueIndex("creator_identity_result_ref_uidx").on(t.providerResultRef),
  uniqueIndex("creator_identity_passed_person_uidx").on(t.personFingerprint).where(sql`${t.state} = 'passed'`),
  uniqueIndex("creator_identity_passed_business_uidx").on(t.businessFingerprint)
    .where(sql`${t.state} = 'passed' and ${t.businessFingerprint} is not null`),
  uniqueIndex("creator_identity_passed_user_uidx").on(t.userId).where(sql`${t.state} = 'passed'`),
  uniqueIndex("creator_identity_pending_user_uidx").on(t.userId).where(sql`${t.state} = 'pending'`),
  index("creator_identity_user_started_idx").on(t.userId, t.startedAt),
  check("creator_identity_creator_type_check", sql`${t.creatorType} in ('vn_individual', 'household_business', 'foreign_individual')`),
  check("creator_identity_provider_check", sql`${t.provider} ~ '^[a-z][a-z0-9_]{1,31}$'`),
  check("creator_identity_state_check", sql`${t.state} in ('pending', 'passed', 'failed', 'expired', 'superseded')`),
  check("creator_identity_failure_reason_check", sql`${t.failureReason} in ('provider_rejected', 'identity_in_use', 'session_expired')`),
  check("creator_identity_assurance_check", sql`char_length(${t.assurance}) <= 200`),
  check("creator_identity_identity_envelope_check", sql`${t.identityEnvelope} is null or ${envelopeCheck(t.identityEnvelope)}`),
  check("creator_identity_raw_result_envelope_check", sql`${t.rawResultEnvelope} is null or ${envelopeCheck(t.rawResultEnvelope)}`),
  check("creator_identity_person_fingerprint_check", hmacCheck(t.personFingerprint)),
  check("creator_identity_business_fingerprint_check", hmacCheck(t.businessFingerprint)),
  check("creator_identity_pending_check", sql`${t.state} <> 'pending' or (
    ${t.completedAt} is null and ${t.providerResultRef} is null and ${t.failureReason} is null
    and ${t.identityEnvelope} is null and ${t.personFingerprint} is null and ${t.businessFingerprint} is null
  )`),
  check("creator_identity_passed_check", sql`${t.state} <> 'passed' or (
    ${t.completedAt} is not null and ${t.providerResultRef} is not null and ${t.identityEnvelope} is not null
    and ${t.personFingerprint} is not null and ${t.failureReason} is null and ${t.minimizedAt} is null
    and (${t.businessFingerprint} is not null) = (${t.creatorType} = 'household_business')
  )`),
  check("creator_identity_failed_check", sql`${t.state} <> 'failed' or (
    ${t.completedAt} is not null and ${t.failureReason} is not null
    and ${t.failureReason} in ('provider_rejected', 'identity_in_use') and ${t.identityEnvelope} is null
  )`),
  check("creator_identity_expired_check", sql`${t.state} <> 'expired' or (
    ${t.completedAt} is not null and ${t.failureReason} is not null
    and ${t.failureReason} = 'session_expired' and ${t.identityEnvelope} is null
  )`),
  check("creator_identity_superseded_check", sql`${t.state} <> 'superseded' or (
    ${t.completedAt} is not null and ${t.failureReason} is null
    and (${t.identityEnvelope} is not null or ${t.minimizedAt} is not null)
  )`),
  check("creator_identity_minimized_check", sql`${t.minimizedAt} is null or (
    ${t.identityEnvelope} is null and ${t.rawResultEnvelope} is null
  )`),
]);
