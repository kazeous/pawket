import { describe, expect, it } from "vitest";

import {
  createFakeCreatorIdentityProvider,
  CreatorIdentityProviderPayloadError,
  CreatorIdentityProviderSignatureError,
  signFakeIdentityResult,
} from "../src/index.js";

const appBaseUrl = "https://pawket.example.test";
const secret = "synthetic-identity-signing-key-01";
const payload = {
  sessionRef: "fake_verification-1",
  resultRef: "synthetic-result-1",
  outcome: "passed",
  identity: { legalName: "Nguyễn Văn An" },
  assurance: "synthetic",
};
const rawBody = JSON.stringify(payload, null, 2);
const signatureHeader = "x-pawket-fake-signature";

function provider() {
  return createFakeCreatorIdentityProvider({ appBaseUrl, webhookSecret: secret });
}

function signedHeaders(body: string) {
  return new Headers({ [signatureHeader]: signFakeIdentityResult(secret, body) });
}

describe("fake creator identity provider", () => {
  it("starts a session with the fake reference and both redirect parameters", async () => {
    const fake = provider();
    expect(fake.name).toBe("fake");
    await expect(fake.startSession({
      verificationId: "verification-1", creatorType: "household_business", returnUrl: `${appBaseUrl}/creator/apply`,
    })).resolves.toEqual({
      providerSessionRef: "fake_verification-1",
      redirectUrl: `${appBaseUrl}/creator/identity/fake?session=fake_verification-1&type=household_business`,
    });
  });

  it("signs the raw UTF-8 body with a lowercase hexadecimal HMAC-SHA256", () => {
    expect(signFakeIdentityResult(secret, "\nNguyễn Văn An\n"))
      .toBe("90a5adb62b483c72488c84a6481308e630456d030dbac734a04dfbd4a100de58");
  });

  it("rejects a bad signature", () => {
    expect(() => provider().parseResult({ rawBody, headers: new Headers({ [signatureHeader]: "00" }) }))
      .toThrow(expect.any(CreatorIdentityProviderSignatureError));
  });

  it("rejects a missing signature", () => {
    expect(() => provider().parseResult({ rawBody, headers: new Headers() }))
      .toThrow(expect.any(CreatorIdentityProviderSignatureError));
  });

  it("rejects uppercase signatures", () => {
    const headers = new Headers({ [signatureHeader]: signFakeIdentityResult(secret, rawBody).toUpperCase() });
    expect(() => provider().parseResult({ rawBody, headers })).toThrow(expect.any(CreatorIdentityProviderSignatureError));
  });

  it("rejects a correctly formed signature if the raw body changes", () => {
    expect(() => provider().parseResult({ rawBody: `${rawBody}\n`, headers: signedHeaders(rawBody) }))
      .toThrow(expect.any(CreatorIdentityProviderSignatureError));
  });

  it("accepts its own signature and returns the verified transport fields", () => {
    expect(provider().parseResult({ rawBody, headers: signedHeaders(rawBody) })).toEqual({
      providerSessionRef: "fake_verification-1",
      providerResultRef: "synthetic-result-1",
      outcome: "passed",
      identity: payload.identity,
      assurance: "synthetic",
    });
  });

  it("accepts a signed rejection with a null identity", () => {
    const body = JSON.stringify({ ...payload, outcome: "rejected", identity: null });
    expect(provider().parseResult({ rawBody: body, headers: signedHeaders(body) })).toMatchObject({
      outcome: "rejected", identity: null,
    });
  });

  it.each(["{", JSON.stringify({ ...payload, resultRef: 42 }), JSON.stringify({ ...payload, identity: undefined })])(
    "rejects an unusable signed result without echoing the body",
    (body) => {
      const parse = () => provider().parseResult({ rawBody: body, headers: signedHeaders(body) });
      expect(parse).toThrow(expect.objectContaining({
        name: "CreatorIdentityProviderPayloadError", message: "Invalid creator identity provider result",
      }));
      expect(parse).toThrow(expect.any(CreatorIdentityProviderPayloadError));
    },
  );
});
