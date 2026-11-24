import { createHash, randomBytes, randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import {
  createDatabase, creatorApplications, creatorApplicationRevisions, creatorIdentityVerifications, identityCreatorCapabilities,
  identityRoleGrants, identitySessions, identityUsers, trustPolicyCurrent, trustPolicyRevisions,
} from "@pawket/database";
import { hashSessionToken } from "@pawket/identity";
import { createReceivingAccountService } from "@pawket/payments";
import { createEncryptionKeyring } from "@pawket/security";

import { browserDatabaseUrl } from "./increment-three-database";
import { completeSyntheticPendingAuthentication, makeSyntheticOwnerAuthenticationStale } from "./oidc-browser-fixture";
import { attachSyntheticOidcSession } from "./oidc-test-support";

const representative = "Nguyễn Văn An";
const business = "Hộ kinh doanh An Studio";
const artist = "Xưởng minh họa kiểm thử";

async function setBrowserSessionCookie(page: Page, token: string) {
  await page.context().addCookies([{ name: "pawket.session", value: token, domain: "127.0.0.1", path: "/", httpOnly: true }]);
}

async function signIn(page: Page, role: "applicant" | "creator" | "owner") {
  const owner = role === "owner";
  const userId = owner ? "increment-fourteen-owner" : `identity-browser-${randomUUID()}`;
  const email = `${userId}@example.test`;
  const sessionId = randomUUID();
  const token = randomBytes(32).toString("base64url");
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 30 * 60_000);
  const database = createDatabase(browserDatabaseUrl);
  try {
    await database.db.transaction(async (tx) => {
      await tx.insert(identityUsers).values({ id: userId, name: "Tài khoản kiểm thử", email, canonicalEmail: email, emailVerified: true,
        emailVerifiedAt: now, emailVerificationProvenance: "password_email_challenge", twoFactorEnabled: owner }).onConflictDoNothing();
      await tx.insert(identitySessions).values({ id: sessionId, userId, token: hashSessionToken(token), expiresAt, createdAt: now, updatedAt: now,
        assuranceState: "active", primaryAuthenticatedAt: now, mfaVerifiedAt: owner ? now : null, lastUsedAt: now,
        absoluteExpiresAt: expiresAt, idleExpiresAt: expiresAt, authorizationVersion: 1 });
      await attachSyntheticOidcSession(tx, { userId, sessionId, now, mfaStatus: owner ? "enrolled" : "not_enrolled" });
      if (owner) await tx.insert(identityRoleGrants).values({ userId, role: "owner", grantSource: "bootstrap_cli" }).onConflictDoNothing();
      if (role === "creator") {
        const applicationId = randomUUID();
        const revisionId = randomUUID();
        await tx.insert(creatorApplications).values({ id: applicationId, userId, state: "approved", currentRevisionId: revisionId, createdAt: now, updatedAt: now });
        await tx.insert(creatorApplicationRevisions).values({ id: revisionId, applicationId, revisionNumber: 1, artistDisplayName: "Creator kiểm thử", createdAt: now, updatedAt: now });
        await tx.insert(identityCreatorCapabilities).values({ id: randomUUID(), userId, state: "active", approvedApplicationId: applicationId, approvedRevisionId: revisionId, createdAt: now, updatedAt: now });
      }
    });
  } finally {
    await database.close();
  }
  await setBrowserSessionCookie(page, token);
  return { userId, sessionId };
}

test.beforeAll(async ({ request, baseURL }) => {
  // Compile the first API routes before opening a page in the dev server.
  for (const pathname of ["/api/v1/creator-identity/status", "/api/v1/creator-application", "/api/v1/me"]) {
    expect((await request.get(pathname)).status()).toBe(401);
  }
  expect((await request.post(`/api/v1/auth/commands/${randomUUID()}`, { headers: { origin: baseURL! }, data: {} })).status()).toBe(401);
  const database = createDatabase(browserDatabaseUrl);
  const at = new Date();
  try {
    await database.db.transaction(async (tx) => {
      for (const [index, kind] of (["privacy", "creator_terms"] as const).entries()) {
        const id = `14000000-0000-4000-8000-00000000000${index + 1}`;
        const document = `CHỈ DỮ LIỆU KIỂM THỬ. ${kind}`;
        await tx.insert(trustPolicyRevisions).values({ id, kind, revisionNumber: 1, document, approvalKind: "synthetic",
          checksum: `sha256:${createHash("sha256").update(document).digest("hex")}`, source: "synthetic-identity-browser", effectiveAt: at, createdAt: at }).onConflictDoNothing();
        await tx.insert(trustPolicyCurrent).values({ kind, revisionId: id, updatedAt: at }).onConflictDoNothing();
      }
    });
  } finally {
    await database.close();
  }
});

async function startVerification(page: Page, type: string) {
  const picker = page.getByRole("group", { name: "Bạn đăng ký với tư cách" });
  await picker.getByRole("radio", { name: type, exact: true }).check();
  await page.getByRole("button", { name: "Bắt đầu xác minh", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Nhà cung cấp xác minh (giả lập)", exact: true })).toBeVisible();
}

async function seedReceivingAccount(applicant: { userId: string; sessionId: string }) {
  const database = createDatabase(browserDatabaseUrl);
  const keyring = createEncryptionKeyring({ activeKeyId: "playwright-pii-v1", keys: { "playwright-pii-v1": new Uint8Array(32).fill(1) } });
  try {
    await createReceivingAccountService({ db: database.db, keyring, lookupHmacKey: new Uint8Array(32).fill(2), supportedBanks: { "970436": "Vietcombank" } }).propose({
      applicantUserId: applicant.userId, sessionId: applicant.sessionId, primaryAuthenticatedAt: new Date(),
      idempotencyKey: randomUUID(), bankBin: "970436", accountNumber: "001234567890", accountHolderLabel: "SYNTHETIC ACCOUNT HOLDER",
    });
  } finally {
    await database.close();
  }
}

test("household verification enables submission and owner step-up reveals the household and representative", async ({ page, browser }) => {
  const applicant = await signIn(page, "applicant");
  await seedReceivingAccount(applicant);
  await page.goto("/creator/apply");
  await expect(page.getByRole("heading", { name: "Xác minh danh tính", exact: true })).toBeVisible();
  await expect(page).toHaveTitle("Pawket");
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

  await page.getByRole("button", { name: "Lưu bản nháp" }).click();
  await expect(page.getByText("Đã lưu bản nháp riêng tư.")).toBeVisible();
  await startVerification(page, "Hộ kinh doanh");
  const personalId = page.locator('input[name="personalIdNumber"]');
  await expect(personalId).toHaveValue(/^\d{12}$/u);
  const suffix = (await personalId.inputValue()).slice(-3);
  await page.getByRole("button", { name: "Xác minh thành công", exact: true }).click();
  await expect(page).toHaveURL(/\/creator\/apply$/u);
  await expect(page.getByText(`Đã xác minh: N••• V••• A••• (${suffix})`, { exact: true })).toBeVisible();
  await expect(page.getByText(representative, { exact: true })).toHaveCount(0);
  await expect(page.getByText(business, { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Bắt đầu xác minh" })).toHaveCount(0);
  await expect(page.getByLabel("Ngày sinh", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("checkbox", { name: "Tôi đã đọc và xác nhận cảnh báo ngày sinh." })).toBeVisible();

  await expect(page.getByRole("button", { name: "Gửi hồ sơ" })).toBeEnabled();
  await page.getByLabel("Tên nghệ sĩ").fill(artist);
  await page.getByLabel("Giới thiệu ngắn").fill("Tranh minh họa cho sách và dự án sáng tạo.");
  await page.getByLabel("Liên kết portfolio công khai HTTPS (mỗi dòng một liên kết)").fill("https://example.com/synthetic-portfolio");
  await page.getByLabel("Chuyên ngành nghệ thuật").fill("Minh họa");
  await page.getByLabel("Mô tả thực hành").fill("Minh họa kỹ thuật số cho sách.");
  for (const control of await page.locator("#attestations").getByRole("checkbox").all()) await control.check();
  const submitted = page.waitForResponse((response) => response.url().endsWith("/api/v1/creator-application/submit") && response.request().method() === "POST");
  await page.getByRole("button", { name: "Gửi hồ sơ" }).click();
  const submission = await submitted;
  expect(submission.status()).toBe(200);
  const { application } = await submission.json() as { application: { id: string; version: number } };
  await expect(page.getByText("Đã gửi hồ sơ.", { exact: true })).toBeVisible();

  const owner = await browser.newPage({ baseURL: new URL(page.url()).origin });
  try {
    const { userId, sessionId } = await signIn(owner, "owner");
    const database = createDatabase(browserDatabaseUrl);
    try {
      const origin = new URL(page.url()).origin;
      const applicationPath = `/api/v1/admin/creator-applications/${application.id}`;
      const claim = await owner.request.post(`${applicationPath}/claim`, {
        headers: { origin, "x-pawket-actor": userId, "if-match": String(application.version) }, data: {},
      });
      expect(claim.status()).toBe(200);
      await makeSyntheticOwnerAuthenticationStale(database.db, sessionId);
      await owner.goto("/admin/creator-applications");
      await expect(owner.getByText(artist, { exact: true })).toBeVisible();
      await expect(owner.getByText(representative, { exact: true })).toHaveCount(0);
      await expect(owner.getByText(business, { exact: true })).toHaveCount(0);
      // Request the real step-up challenge directly so the dev server can
      // compile the detail route without interrupting a browser navigation.
      const detail = await owner.request.post(`${applicationPath}/detail`, {
        headers: { origin, "x-pawket-actor": userId }, data: {},
      });
      expect(detail.status()).toBe(409);
      const challenge = await detail.json() as { code: string; reviewPath: string };
      expect(challenge.code).toBe("OIDC_STEP_UP_REQUIRED");
      await owner.goto(challenge.reviewPath);
      await expect(owner).toHaveURL(/\/auth\/review\/[^/]+$/u);
      const pendingId = new URL(owner.url()).pathname.split("/").at(-1)!;
      const evidence = await completeSyntheticPendingAuthentication(database.db, pendingId);
      await setBrowserSessionCookie(owner, evidence.sessionToken);
      await owner.reload();
      await owner.getByRole("button", { name: "Xác nhận thực hiện" }).click();
      const panel = owner.getByRole("region", { name: "Danh tính đã xác minh" });
      await expect(panel.getByText(business, { exact: true })).toBeVisible();
      await expect(panel.getByText(representative, { exact: true })).toBeVisible();
    } finally {
      await database.close();
    }
  } finally {
    await owner.close();
  }
});

test("a rejected applicant can retry verification", async ({ page }) => {
  await signIn(page, "applicant");
  await page.goto("/creator/apply");
  await startVerification(page, "Cá nhân (có CCCD Việt Nam)");
  await page.getByRole("button", { name: "Từ chối xác minh", exact: true }).click();
  await expect(page.getByText("Xác minh không thành công. Bạn có thể thử lại.", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Bắt đầu xác minh" })).toBeEnabled();
});

test("an approved creator without a pass can start from the dashboard banner", async ({ page }) => {
  await signIn(page, "creator");
  await page.goto("/creator");
  await expect(page.getByText("Bạn cần xác minh danh tính để trang, gói commission và nhận tip được hiển thị.", { exact: true })).toBeVisible();
  const link = page.getByRole("link", { name: "Xác minh danh tính", exact: true });
  await expect(link).toHaveAttribute("href", "/creator/apply");
  await link.click();
  await expect(page.getByText("Đã phê duyệt", { exact: true })).toBeVisible();
  await startVerification(page, "Cá nhân (có CCCD Việt Nam)");
});

test("the owner reconciliation form shows the sender-name field when identity is enabled", async ({ page }) => {
  await signIn(page, "owner");
  await page.goto("/admin/creator-applications");
  await page.getByRole("button", { name: "Đối soát", exact: true }).click();
  await expect(page.getByLabel("Tên người gửi (theo sao kê)", { exact: true })).toBeVisible();
});

test("an owner can follow a duplicate attempt to its application without revealing identity", async ({ page }) => {
  await signIn(page, "owner");
  const database = createDatabase(browserDatabaseUrl);
  const applicantId = `identity-duplicate-${randomUUID()}`;
  const at = new Date();
  try {
    await database.db.transaction(async (tx) => {
      await tx.insert(identityUsers).values({ id: applicantId, name: "Synthetic applicant", email: `${applicantId}@example.test`, canonicalEmail: `${applicantId}@example.test` });
      await tx.insert(creatorApplications).values({ id: randomUUID(), userId: applicantId, state: "draft", createdAt: at, updatedAt: at });
      await tx.insert(creatorIdentityVerifications).values({ id: randomUUID(), userId: applicantId, creatorType: "household_business", provider: "fake",
        providerSessionRef: randomUUID(), state: "failed", failureReason: "identity_in_use", startedAt: at, completedAt: at, createdAt: at, updatedAt: at });
    });
  } finally {
    await database.close();
  }
  await page.goto("/admin/creator-applications");
  const duplicates = page.getByRole("region", { name: "Danh tính trùng (30 ngày)" });
  await expect(duplicates.getByText("Hộ kinh doanh", { exact: true })).toBeVisible();
  await duplicates.getByRole("link", { name: applicantId, exact: true }).click();
  await expect(page.getByText("Bản nháp", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Danh tính đã xác minh" })).toHaveCount(0);
});
