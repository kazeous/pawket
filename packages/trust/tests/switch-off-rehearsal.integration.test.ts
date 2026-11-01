import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import * as schema from "@pawket/database";
import { createAppealService } from "../src/appeal-service.js";
import { createContentHideService } from "../src/content-hide-service.js";
import { createHelpLinkService } from "../src/help-link-service.js";
import { createPenaltyService } from "../src/penalty-service.js";
import { createReportFixture, reportAt } from "./report-fixture.js";
import { penaltyContext } from "./penalty-service-fixture.js";

// Switch-off rehearsal for TRUST_ENFORCEMENT_MODE (wave 1). Penalty expiry while enforcement is off and the appeal-deadline pause are pinned elsewhere:
//   enforcement-maintenance.integration.test.ts "disabled mode still expires penalties and records one pause, then enabled closes it"
//   appeal-service.integration.test.ts "14-day boundary closes; pause extends appeal to resume plus 48 hours"
const f = createReportFixture("switch_off_rehearsal");
const communityId = randomUUID(); const enforcementId = randomUUID();
beforeAll(async () => {
  await f.initialize();
  for (const [id, kind] of [[communityId, "community_rules"], [enforcementId, "enforcement_appeals"]] as const) {
    await f.db.insert(schema.trustPolicyRevisions).values({ id, kind, revisionNumber: 1, document: "Synthetic policy", approvalKind: "synthetic",
      checksum: `sha256:${"a".repeat(64)}`, source: "switch-off-tests", effectiveAt: reportAt, createdAt: reportAt });
    await f.db.insert(schema.trustPolicyCurrent).values({ kind, revisionId: id, updatedAt: reportAt });
  }
  await f.db.transaction((tx) => schema.importConfiguredBusinessCalendarVersion(tx, { version: "vn-banking-2026-v1", holidayDates: [] }));
}, 60_000);
afterAll(f.dispose, 30_000);

test("penalty writers lock the creator before the user row and never take the commission fence after the user row", async () => {
  const c = await penaltyContext(f); const order: string[] = [];
  const fence = { async lockCreatorFence(tx: schema.PawketTransaction, userId: string) { order.push(`fence:${userId}`); await c.input.fence.lockCreatorFence(tx, userId); } };
  const identity = { ...c.identity, async lockSubject(tx: schema.PawketTransaction, userId: string) { order.push(`subject:${userId}`); return c.identity.lockSubject(tx, userId); } };
  const input = { ...c.input, fence, identity, now: () => reportAt };
  const penalties = createPenaltyService(input); const hides = createContentHideService(input);
  const helpLinks = createHelpLinkService({ ...input, canonicalizeEmail: (email) => email, logger: { error: vi.fn() } });
  const appeals = createAppealService({ ...input, penalties, hides, helpLinks });
  // Records the order of calls through the injected fence and identity lock ports (not pg_locks). Every user-row lock
  // directly follows the fence for the same user, and once a user row is locked no fence is taken for a creator this
  // transaction has not fenced already (re-taking a held lock never waits), so no writer can hold a user row while
  // waiting for a fence.
  const assertFenceThenSubject = (label: string) => {
    expect(order.length, `${label} took a lock`).toBeGreaterThan(0);
    expect(order[0]?.startsWith("fence:"), `${label} starts with the fence`).toBe(true);
    const fenced = new Set<string>(); let userRowLocked = false;
    order.forEach((step, index) => {
      const [kind, userId] = step.split(/:(.*)/su) as [string, string];
      if (kind === "subject") {
        expect(order[index - 1], `${label} user-row lock follows the fence for the same user`).toBe(`fence:${userId}`);
        userRowLocked = true;
      } else {
        if (userRowLocked) expect(fenced.has(userId), `${label} takes no new fence after a user row`).toBe(true);
        fenced.add(userId);
      }
    });
    order.length = 0;
  };
  const target = await penalties.apply({ ...await c.command(), kind: "suspension", target: "creator_capability" }); assertFenceThenSubject("apply");
  const appealed = await appeals.submit({ appellant: { kind: "session", actor: c.p.creator }, target, statement: "Private appeal", idempotencyKey: randomUUID(), requestId: randomUUID() });
  assertFenceThenSubject("appeal submit");
  await appeals.decide({ ...await c.base("owner.trust_appeal_decide"), caseId: appealed.caseId, expectedCaseVersion: 1, decision: "reversed", reasoning: "Private reasoning" });
  assertFenceThenSubject("appeal decide");
  const second = await penalties.apply({ ...await c.command(), kind: "restriction", restriction: "reporting", endsAt: null }); order.length = 0;
  await penalties.lift({ ...await c.base("owner.trust_penalty_lift"), penaltyId: second.penaltyId, reason: "Synthetic lift" });
  assertFenceThenSubject("lift");
});
