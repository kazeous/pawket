import { createHash, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import * as schema from "../src/schema.js";
import { effectiveEnforcementDeadline, recordEnforcementModeTransition } from "../../trust/src/enforcement-deadlines.js";
import { insertTestPenalty, penaltyAt, seedPenaltySubject } from "./trust-penalty-fixture.js";

const databaseUrl = process.env.TEST_DATABASE_URL;
if (!databaseUrl) throw new Error("TEST_DATABASE_URL is required for trust enforcement schema tests");
const parsed = new URL(databaseUrl);
if (!["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname) || !/test|ci/iu.test(parsed.pathname)) {
  throw new Error("Trust enforcement schema tests require a dedicated local test database");
}
const schemaName = `trust_enforcement_${process.pid}_${Date.now()}`; const journalSchema = `${schemaName}_journal`;
const client = postgres(databaseUrl, { max: 4, connection: { search_path: `${schemaName},public` }, onnotice: () => undefined });
const db = drizzle(client, { schema });
beforeAll(async () => {
  await client.unsafe(`create schema "${schemaName}"`);
  await migrate(db, { migrationsFolder: fileURLToPath(new URL("../migrations/", import.meta.url)), migrationsSchema: journalSchema });
}, 30_000);
afterAll(async () => {
  await client.unsafe(`drop schema if exists "${schemaName}" cascade`);
  await client.unsafe(`drop schema if exists "${journalSchema}" cascade`);
  await client.end();
}, 30_000);
async function refused(operation: PromiseLike<unknown>, code = "23514") {
  try { await operation; } catch (error) { expect(error).toMatchObject({ code }); return; }
  throw new Error(`Expected SQLSTATE ${code}`);
}
async function revision(kind: string, number: number, document = "Synthetic policy") {
  const id = randomUUID(); const checksum = `sha256:${createHash("sha256").update(document).digest("hex")}`;
  await client`insert into trust_policy_revisions (id, kind, revision_number, document, approval_kind, checksum, source, effective_at, created_at)
    values (${id}, ${kind}, ${number}, ${document}, 'synthetic', ${checksum}, 'synthetic-test', '2026-10-10T00:00Z', '2026-10-10T00:00Z')`;
  return id;
}

describe("trust enforcement database boundaries", () => {
  test("help guards retain their schema and elapsed-hour windows across DST", async () => {
    const subject = await seedPenaltySubject(client); const penaltyId = await insertTestPenalty(client, subject, { target: "account" });
    const linkId = randomUUID(); const hash = () => `sha256:v1:${createHash("sha256").update(randomUUID()).digest("hex")}`;
    await client.begin(async (tx) => {
      await tx.unsafe("set local timezone to 'Europe/London'");
      await tx`insert into trust_help_links (id, token_hash, user_id, penalty_id, issued_at, appeal_until, read_until)
        values (${linkId}, ${hash()}, ${subject.userId}, ${penaltyId}, ${penaltyAt.toISOString()},
          ${new Date(penaltyAt.getTime() + 336 * 3_600_000).toISOString()}, ${new Date(penaltyAt.getTime() + 2160 * 3_600_000).toISOString()})`;
      await tx.unsafe("set local search_path to public");
      await tx.unsafe(`insert into "${schemaName}".trust_help_sessions (id, session_hash, link_id, user_id, penalty_id, created_at, expires_at)
        values ($1, $2, $3, $4, $5, $6, $7)`, [randomUUID(), hash(), linkId, subject.userId, penaltyId, penaltyAt.toISOString(), new Date(penaltyAt.getTime() + 1_800_000).toISOString()]);
    });
    const functions = await client`select proconfig from pg_proc join pg_namespace on pg_namespace.oid = pronamespace
      where pg_namespace.nspname = ${schemaName} and proname in ('trust_help_link_guard', 'trust_help_session_guard')`;
    expect(functions).toHaveLength(2); for (const fn of functions) expect(JSON.stringify(fn.proconfig)).toContain(schemaName);
  });
  test.each(["explanation", "internalNote"] as const)("penalty %s rejects malformed envelopes", async (field) => {
    const subject = await seedPenaltySubject(client);
    for (const invalid of [{}, { version: 1 }, [], "plaintext"]) await refused(insertTestPenalty(client, subject, { [field]: invalid }));
    await insertTestPenalty(client, subject);
  });
  test("penalty events reject malformed reason envelopes and allow null", async () => {
    const subject = await seedPenaltySubject(client); const penaltyId = await insertTestPenalty(client, subject);
    const event = (reason: unknown) => client`insert into trust_penalty_events (id, penalty_id, action, actor_user_id, actor_session_id, reason_envelope, request_id, expected_version, resulting_version, occurred_at)
      values (${randomUUID()}, ${penaltyId}, 'applied', ${subject.ownerUserId}, 'owner-session', ${reason === null ? null : JSON.stringify(reason)}::jsonb, 'test', 0, 1, ${penaltyAt.toISOString()})`;
    await refused(event({})); await event(null);
  });
  test("a second active suspension of the same target is rejected", async () => {
    const subject = await seedPenaltySubject(client);
    const first = await insertTestPenalty(client, subject);
    await refused(insertTestPenalty(client, subject), "23505");
    await client`update trust_penalties set state = 'expired', ended_at = '2026-10-11T00:00Z', version = version + 1 where id = ${first}`;
    await insertTestPenalty(client, subject);
  });
  test("warning cannot carry ends_at and each kind has its own shape", async () => {
    const subject = await seedPenaltySubject(client);
    await refused(insertTestPenalty(client, subject, { kind: "warning", endsAt: new Date("2026-10-11T00:00Z") }));
    await refused(insertTestPenalty(client, subject, { kind: "warning", restriction: "reporting" }));
    await refused(insertTestPenalty(client, subject, { kind: "restriction", target: "account" }));
    await refused(insertTestPenalty(client, subject, { kind: "suspension", restriction: "reporting" }));
    await refused(insertTestPenalty(client, subject, { kind: "removal", endsAt: new Date("2026-10-11T00:00Z") }));
    await refused(insertTestPenalty(client, subject, { endsAt: penaltyAt }));
  });
  test("ending a penalty twice is rejected and identity columns are immutable", async () => {
    const subject = await seedPenaltySubject(client); const id = await insertTestPenalty(client, subject);
    await refused(client`update trust_penalties set reason_category = 'privacy', version = version + 1 where id = ${id}`);
    await refused(client`delete from trust_penalties where id = ${id}`);
    await client`update trust_penalties set state = 'lifted', ended_at = '2026-10-10T01:00Z', end_reason = 'owner_lifted', version = version + 1 where id = ${id}`;
    await refused(client`update trust_penalties set state = 'reversed', ended_at = '2026-10-10T02:00Z', version = version + 1 where id = ${id}`);
    await refused(client`update trust_penalties set state = 'active', ended_at = null, version = version + 1 where id = ${id}`);
  });
  test("a warning can be acknowledged only once", async () => {
    const subject = await seedPenaltySubject(client); const id = await insertTestPenalty(client, subject, { kind: "warning" });
    await client`update trust_penalties set acknowledged_at = '2026-10-10T01:00Z', version = version + 1 where id = ${id}`;
    await refused(client`update trust_penalties set acknowledged_at = '2026-10-10T02:00Z', version = version + 1 where id = ${id}`);
    const suspension = await insertTestPenalty(client, subject);
    await refused(client`update trust_penalties set acknowledged_at = '2026-10-10T01:00Z', version = version + 1 where id = ${suspension}`);
  });
  test("penalty events are append-only", async () => {
    const subject = await seedPenaltySubject(client); const penaltyId = await insertTestPenalty(client, subject); const id = randomUUID();
    await client`insert into trust_penalty_events (id, penalty_id, action, actor_user_id, actor_session_id, request_id, expected_version, resulting_version, occurred_at)
      values (${id}, ${penaltyId}, 'applied', ${subject.ownerUserId}, 'owner-session', 'test', 0, 1, ${penaltyAt.toISOString()})`;
    await refused(client`update trust_penalty_events set action = 'expired' where id = ${id}`);
    await refused(client`delete from trust_penalty_events where id = ${id}`);
  });
  test("capability may become removed and back to active", async () => {
    const subject = await seedPenaltySubject(client);
    await client`update identity_creator_capabilities set state = 'removed', suspended_at = ${penaltyAt.toISOString()}, version = version + 1 where id = ${subject.capabilityId}`;
    await client`update identity_creator_capabilities set state = 'active', suspended_at = null, version = version + 1 where id = ${subject.capabilityId}`;
    await refused(client`update identity_creator_capabilities set state = 'removed', suspended_at = null where id = ${subject.capabilityId}`);
  });
  test("actorless capability event only for penalty_expired", async () => {
    const subject = await seedPenaltySubject(client); const penaltyId = await insertTestPenalty(client, subject);
    async function event(action: string, reason: string, actorUserId: string | null = null, actorSessionId: string | null = null, proofId: string | null = null) {
      return client`insert into identity_creator_capability_events (id, capability_id, action, state, version, actor_user_id, actor_session_id, step_up_proof_id, reason_code, penalty_id, request_id, created_at)
        values (${randomUUID()}, ${subject.capabilityId}, ${action}, 'active', 2, ${actorUserId}, ${actorSessionId}, ${proofId}, ${reason}, ${penaltyId}, 'test', ${penaltyAt.toISOString()})`;
    }
    await event("reinstated", "penalty_expired"); await event("restored", "penalty_expired");
    await refused(event("suspended", "penalty_expired")); await refused(event("removed", "penalty_expired"));
    await refused(event("reinstated", "other")); await refused(event("restored", "penalty_expired", subject.ownerUserId));
    await event("removed", "other", subject.ownerUserId, "owner-session", subject.actor.stepUpProofId);
  });
  test("effective deadline moves to resume plus 48 hours", async () => {
    await recordEnforcementModeTransition(db, { mode: "disabled", at: new Date("2026-11-01T00:00Z") });
    await recordEnforcementModeTransition(db, { mode: "enabled", at: new Date("2026-11-03T00:00Z") });
    for (const [deadline, expected] of [["2026-10-31T00:00Z", "2026-10-31T00:00Z"],
      ["2026-11-01T00:00Z", "2026-11-05T00:00Z"], ["2026-11-02T00:00Z", "2026-11-05T00:00Z"],
      ["2026-11-03T00:00Z", "2026-11-03T00:00Z"]]) {
      expect(await effectiveEnforcementDeadline(db, new Date(deadline!))).toEqual(new Date(expected!));
    }
    await recordEnforcementModeTransition(db, { mode: "disabled", at: new Date("2026-11-05T00:00Z") });
    await recordEnforcementModeTransition(db, { mode: "enabled", at: new Date("2026-11-06T00:00Z") });
    expect(await db.transaction((tx) => effectiveEnforcementDeadline(tx, new Date("2026-11-02T00:00Z")))).toEqual(new Date("2026-11-08T00:00Z"));
  });
  test("effective deadline is null while a pause is open", async () => {
    await recordEnforcementModeTransition(db, { mode: "disabled", at: new Date("2027-01-01T00:00Z") });
    try {
      expect(await effectiveEnforcementDeadline(db, new Date("2027-01-01T00:00Z"))).toBeNull();
      expect(await effectiveEnforcementDeadline(db, new Date("2027-01-02T00:00Z"))).toBeNull();
      expect(await effectiveEnforcementDeadline(db, new Date("2026-12-31T00:00Z"))).toEqual(new Date("2026-12-31T00:00Z"));
      await refused(client`insert into trust_enforcement_pauses (id, started_at) values (${randomUUID()}, '2027-01-02T00:00Z')`, "23505");
    } finally { await recordEnforcementModeTransition(db, { mode: "enabled", at: new Date("2027-01-03T00:00Z") }); }
  });
  test("mode transitions are idempotent under concurrency", async () => {
    await Promise.all(Array.from({ length: 4 }, () => recordEnforcementModeTransition(db, { mode: "disabled", at: new Date("2028-01-01T00:00Z") })));
    const [opened] = await client`select * from trust_enforcement_pauses where ended_at is null`;
    expect(opened!.version).toBe(1);
    await expect(recordEnforcementModeTransition(db, { mode: "enabled", at: new Date("2027-12-31T00:00Z") })).rejects.toMatchObject({ code: "invalid_request" });
    await Promise.all(Array.from({ length: 4 }, () => recordEnforcementModeTransition(db, { mode: "enabled", at: new Date("2028-01-02T00:00Z") })));
    const rows = await client`select * from trust_enforcement_pauses where started_at = '2028-01-01T00:00Z'`;
    expect(rows).toHaveLength(1); expect(rows[0]!.version).toBe(2);
  });
  test("policy revisions are immutable and current pointer must advance", async () => {
    const first = await revision("community_rules", 1); const second = await revision("community_rules", 2);
    await client`insert into trust_policy_current (kind, revision_id, updated_at) values ('community_rules', ${first}, now())`;
    await refused(client`update trust_policy_revisions set document = 'Changed policy' where id = ${first}`);
    await refused(client`delete from trust_policy_revisions where id = ${second}`);
    await client`update trust_policy_current set revision_id = ${second}, updated_at = now() where kind = 'community_rules'`;
    await refused(client`update trust_policy_current set revision_id = ${first} where kind = 'community_rules'`);
    await refused(client`update trust_policy_current set revision_id = ${second} where kind = 'community_rules'`);
    const wrongKind = await revision("enforcement_appeals", 1);
    await refused(client`update trust_policy_current set revision_id = ${wrongKind} where kind = 'community_rules'`);
    await refused(client`insert into trust_policy_current (kind, revision_id, updated_at) values ('enforcement_appeals', ${second}, now())`);
    await refused(client`delete from trust_policy_current where kind = 'community_rules'`);
  });
  test("the kind checks accept the two new kinds and still refuse an unknown kind", async () => {
    for (const kind of ["privacy", "creator_terms"]) {
      const id = await revision(kind, 1, `Synthetic ${kind} notice`);
      await client`insert into trust_policy_current (kind, revision_id, updated_at) values (${kind}, ${id}, now())`;
      const [current] = await client`select revision_id from trust_policy_current where kind = ${kind}`;
      expect(current!.revision_id).toBe(id);
    }
    try { await revision("terms_of_service", 1); throw new Error("Expected SQLSTATE 23514"); }
    catch (error) { expect(error).toMatchObject({ code: "23514", constraint_name: "trust_policy_revisions_kind_check" }); }
    // The pointer guard trigger runs first, so read the pointer check itself to keep both lists in sync.
    const checks = await client<{ conname: string; definition: string }[]>`select conname, pg_get_constraintdef(c.oid) as definition
      from pg_constraint c join pg_namespace n on n.oid = c.connamespace
      where n.nspname = ${schemaName} and conname in ('trust_policy_revisions_kind_check', 'trust_policy_current_kind_check') order by conname`;
    expect(checks.map((row) => row.conname)).toEqual(["trust_policy_current_kind_check", "trust_policy_revisions_kind_check"]);
    for (const { definition } of checks) {
      expect([...definition.matchAll(/'([a-z_]+)'::text/gu)].map((match) => match[1]).sort()).toEqual(["community_rules", "creator_terms", "enforcement_appeals", "privacy"]);
    }
  });
  test("policy rows enforce kind, revision, NFC, code point bounds, control characters and approval evidence", async () => {
    for (const [kind, number, document] of [["unknown", 1, "policy"], ["community_rules", 0, "policy"],
      ["community_rules", 3, ""], ["community_rules", 3, "e\u0301"], ["community_rules", 3, "a\tb"],
      ["community_rules", 3, "𝒜".repeat(16_001)]] as const) await refused(revision(kind, number, document));
    const id = await revision("community_rules", 3, "𝒜".repeat(16_000));
    expect(id).toBeTypeOf("string"); await revision("community_rules", 4, "a\nb");
    await refused(client`insert into trust_policy_revisions (id, kind, revision_number, document, approval_kind, checksum, source, effective_at, created_at)
      values (${randomUUID()}, 'community_rules', 5, 'policy', 'owner_reviewed', ${"sha256:" + "a".repeat(64)}, 'test', now(), now())`);
    await refused(client`insert into trust_policy_revisions (id, kind, revision_number, document, approval_kind, actor_session_id, checksum, source, effective_at, created_at)
      values (${randomUUID()}, 'community_rules', 5, 'policy', 'synthetic', 'session', ${"sha256:" + "a".repeat(64)}, 'test', now(), now())`);
  });
});
