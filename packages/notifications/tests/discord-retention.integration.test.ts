import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import { notificationDiscordLinks as links, notificationDiscordLinkAttempts as attempts, notifications, notificationDiscordDeliveries as deliveries } from "@pawket/database";
import { createEncryptionKeyring, encryptSensitiveField, hashOpaqueToken } from "@pawket/security";
import { createNotificationMaintenance } from "../src/maintenance.js";
import { createNotificationFixture, createTestEmailPort } from "./notification-fixture.js";

const fakeModule = new URL("../../../scripts/testing/fake-discord-server.mjs", import.meta.url).href;
const { FAKE_DISCORD } = await import(fakeModule) as { FAKE_DISCORD: Readonly<{ userId: string; displayName: string }> };
const f = createNotificationFixture("discord_retention"); const at = new Date("2026-10-25T03:00:00.000Z");
const keyring = createEncryptionKeyring({ activeKeyId: "discord-tests", keys: { "discord-tests": new Uint8Array(32).fill(83) } });
beforeAll(f.initialize, 60_000); afterAll(f.dispose, 30_000);
beforeEach(async () => { await f.db.delete(attempts); await f.db.delete(links); await f.db.delete(notifications); });
function maintenance(batch?: number) {
  return createNotificationMaintenance({ db: f.db, mode: "enabled", discord: "disabled", email: createTestEmailPort().port, now: () => at, batch,
    deadlines: { resolution: async (_tx, deadline) => new Date(deadline), completion: async (_tx, order) => order.reviewEndsAt,
      enforcement: async (_tx, deadline) => new Date(deadline) } });
}
async function attempt(expiresAt: Date) {
  const id = randomUUID(); const userId = await f.person();
  await f.db.insert(attempts).values({ id, userId, sessionId: "FAKE-SESSION-MARKER", stateHash: hashOpaqueToken(randomUUID(), "notification-discord-state"),
    browserBindingHash: hashOpaqueToken(randomUUID(), "notification-discord-browser"),
    verifierEnvelope: encryptSensitiveField({ keyring, plaintext: "FAKE-VERIFIER-MARKER", binding: { recordType: "notification_discord_link_attempt", recordId: id, fieldName: "verifier" } }),
    createdAt: new Date(expiresAt.getTime() - 600_000), expiresAt });
  return id;
}
async function link(closed: boolean, offset = 0) {
  const userId = await f.person({ accessStatus: closed ? "closed" : "active" });
  await f.db.insert(links).values({ userId, discordUserId: (BigInt(FAKE_DISCORD.userId) + BigInt(offset)).toString(), displayName: FAKE_DISCORD.displayName, state: "active", linkedAt: at, updatedAt: at });
  return userId;
}
test("attempts are deleted an hour after expiry", async () => {
  await attempt(new Date(at.getTime() - 3_600_001)); const boundary = await attempt(new Date(at.getTime() - 3_600_000));
  const recent = await attempt(new Date(at.getTime() - 1)); const pending = await attempt(new Date(at.getTime() + 600_000));
  expect(await maintenance().runOnce()).toMatchObject({ deleted: 1 });
  expect((await f.db.select().from(attempts)).map((r) => r.id).sort()).toEqual([boundary, recent, pending].sort());
});
test("links of closed accounts are deleted", async () => {
  await link(true); const active = await link(false, 1); expect(await maintenance().runOnce()).toMatchObject({ deleted: 1 });
  expect(await f.db.select().from(links)).toMatchObject([{ userId: active }]); expect(await f.db.select().from(links)).toHaveLength(1);
});
test("deletion is batched", async () => {
  for (let i = 0; i < 3; i += 1) { await attempt(new Date(at.getTime() - 3_600_001)); await link(true, i); }
  const userId = await f.person(); const id = randomUUID(); const subjectId = randomUUID();
  await f.db.insert(notifications).values({ id, recipientUserId: userId, kind: "order_completed", category: "orders", actionRequired: false,
    subjectType: "commission_order", subjectId, linkPath: `/commissions/${subjectId}`, sourceKey: randomUUID(), emailState: "none",
    createdAt: new Date(at.getTime() - 90 * 86_400_000 - 1), updatedAt: at });
  await f.db.insert(deliveries).values({ notificationId: id, userId, state: "pending", availableAt: at, createdAt: at, updatedAt: at });
  expect(await maintenance(2).runOnce()).toMatchObject({ deleted: 5 });
  expect(await f.db.select().from(attempts)).toHaveLength(1); expect(await f.db.select().from(links)).toHaveLength(1);
  expect(await f.db.select().from(deliveries)).toHaveLength(0);
  expect(await maintenance(2).runOnce()).toMatchObject({ deleted: 2 });
});
