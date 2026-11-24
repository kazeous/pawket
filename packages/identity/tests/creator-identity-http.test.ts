import { describe, expect, test, vi } from "vitest";

import {
  createCreatorIdentityHttpHandlers,
  createFakeCreatorIdentityProvider,
  CreatorIdentityError,
  CreatorIdentityProviderPayloadError,
  signFakeIdentityResult,
  type CreatorIdentityStatus,
} from "../src/index.js";

const origin = "https://pawket.example.test";
const secret = "synthetic-fake-identity-key-0001";
const applicant = { userId: "synthetic-applicant" };
const verificationId = "92acbe52-c54d-48fb-853d-c2be78ad5ac9";
const session = `fake_${verificationId}`;
const personalId = "001234567789";
const passedStatus = {
  mode: "enabled", state: "passed", creatorType: "vn_individual", failureReason: null,
  masked: { creatorType: "vn_individual", legalName: "N••• V••• A•••", idSuffix: "789", businessName: null },
  verifiedAt: new Date("2026-11-21T05:00:00.000Z"), startsRemainingToday: 2,
} satisfies CreatorIdentityStatus;

type Input = Parameters<typeof createCreatorIdentityHttpHandlers>[0];
type Service = NonNullable<Input["service"]>;

function setup(options: { configured?: boolean; signedIn?: boolean; ownsSession?: boolean; service?: Partial<Service> } = {}) {
  const configured = options.configured ?? true;
  const authenticate = vi.fn(async () => options.signedIn === false ? null : applicant);
  const service = {
    getOwnStatus: vi.fn<Service["getOwnStatus"]>(async () => ({
      ...passedStatus,
      identity: { personalIdNumber: personalId },
      masked: { ...passedStatus.masked, personalIdNumber: personalId },
    })),
    start: vi.fn<Service["start"]>(async () => ({
      verificationId, redirectUrl: `${origin}/creator/identity/fake?session=${session}&type=vn_individual`,
    })),
    acceptProviderResult: vi.fn<Service["acceptProviderResult"]>(async () => ({ verificationId, state: "passed" })),
    sessionBelongsTo: vi.fn<Service["sessionBelongsTo"]>(async () => options.ownsSession ?? true),
    ...options.service,
  };
  const handlers = createCreatorIdentityHttpHandlers({
    service: configured ? service : null,
    sessions: { authenticate, trustedOrigins: [origin] },
    fakeProvider: configured ? { webhookSecret: secret } : null,
  });
  return { handlers, service, authenticate };
}

function statusRequest() {
  return new Request(`${origin}/api/v1/creator-identity`);
}

function startRequest(payload: unknown = { creatorType: "vn_individual" }, requestOrigin = origin) {
  return new Request(`${origin}/api/v1/creator-identity/sessions`, {
    method: "POST", headers: { origin: requestOrigin, "content-type": "application/json" }, body: JSON.stringify(payload),
  });
}

function webhookRequest(rawBody = '{ "outcome": "passed" }\n', headers: Record<string, string> = {}) {
  return new Request(`${origin}/api/v1/webhooks/creator-identity`, {
    method: "POST", headers: { "x-pawket-fake-signature": "test-signature", ...headers }, body: rawBody,
  });
}

function fakeRequest(requestOrigin = origin) {
  return new Request(`${origin}/api/v1/dev/creator-identity/fake-result`, {
    method: "POST", headers: { origin: requestOrigin },
    body: new URLSearchParams({
      session, outcome: "passed", creatorType: "vn_individual", legalName: "Nguyễn Văn An",
      dateOfBirth: "2000-02-29", residentialAddress: "123 Đường Mẫu", personalIdNumber: personalId,
      userId: "form-supplied-user",
    }),
  });
}

describe("creator identity HTTP boundary", () => {
  test("requires sign-in to read applicant status", async () => {
    const { handlers, service } = setup({ signedIn: false });
    const response = await handlers.status(statusRequest());
    expect(response.status).toBe(401);
    expect(service.getOwnStatus).not.toHaveBeenCalled();
  });

  test("status serializes the mask and timestamp without the personal ID or extra identity fields", async () => {
    const { handlers, service } = setup();
    const response = await handlers.status(statusRequest());
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = await response.text();
    expect(body).not.toContain(personalId);
    expect(JSON.parse(body)).toEqual({ ...passedStatus, verifiedAt: "2026-11-21T05:00:00.000Z" });
    expect(service.getOwnStatus).toHaveBeenCalledWith(applicant.userId);
  });

  test("start uses the authenticated user and returns only the new session fields", async () => {
    const { handlers, service } = setup();
    const response = await handlers.start(startRequest({ creatorType: "vn_individual", userId: "other-user" }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      verificationId, redirectUrl: `${origin}/creator/identity/fake?session=${session}&type=vn_individual`,
    });
    expect(service.start).toHaveBeenCalledWith({ creatorType: "vn_individual", userId: applicant.userId });
  });

  test.each([{}, { creatorType: "company" }, { creatorType: 1 }])("rejects an invalid start payload %j", async (payload) => {
    const { handlers, service } = setup();
    expect((await handlers.start(startRequest(payload))).status).toBe(400);
    expect(service.start).not.toHaveBeenCalled();
  });

  test("requires a trusted origin and a signed-in user for applicant POSTs", async () => {
    const { handlers, service } = setup();
    const foreignOrigin = "https://untrusted.example.test";
    expect((await handlers.start(startRequest({ creatorType: "vn_individual" }, foreignOrigin))).status).toBe(403);
    expect((await handlers.fakeResult(fakeRequest(foreignOrigin))).status).toBe(403);
    expect(service.start).not.toHaveBeenCalled();
    expect(service.sessionBelongsTo).not.toHaveBeenCalled();
    const signedOut = setup({ signedIn: false });
    expect((await signedOut.handlers.start(startRequest())).status).toBe(401);
    expect((await signedOut.handlers.fakeResult(fakeRequest())).status).toBe(401);
  });

  test.each([["start_limit", 429], ["identity_disabled", 409], ["not_eligible", 409]] as const)(
    "maps start error %s to %i",
    async (code, status) => {
      const { handlers } = setup({ service: { start: async () => { throw new CreatorIdentityError(code); } } });
      const response = await handlers.start(startRequest());
      expect(response.status).toBe(status);
      expect(await response.json()).toEqual({ error: code });
    },
  );

  test.each([
    [401, new CreatorIdentityError("provider_signature")],
    [400, new CreatorIdentityProviderPayloadError()],
    [404, new CreatorIdentityError("unknown_session")],
    [503, new Error(personalId)],
  ] as const)("returns webhook error %i without private values", async (status, error) => {
    const { handlers } = setup({ service: { acceptProviderResult: async () => { throw error; } } });
    const response = await handlers.webhook(webhookRequest());
    expect(response.status).toBe(status);
    expect(await response.text()).not.toContain(personalId);
  });

  test("webhook reads each raw delivery once and acknowledges replays without an applicant session", async () => {
    const { handlers, service, authenticate } = setup({ signedIn: false });
    const rawBody = '{ "identity": { "legalName": "Nguyễn Văn An", "personalIdNumber": "001234567789" } }\n';
    for (let attempt = 0; attempt < 2; attempt++) {
      const request = webhookRequest(rawBody);
      const read = vi.spyOn(request.body!, "getReader");
      const response = await handlers.webhook(request);
      expect(response.status).toBe(204);
      expect(await response.text()).toBe("");
      expect(read).toHaveBeenCalledTimes(1);
    }
    expect(service.acceptProviderResult).toHaveBeenCalledTimes(2);
    expect(service.acceptProviderResult).toHaveBeenLastCalledWith({ rawBody, headers: expect.any(Headers) });
    expect(authenticate).not.toHaveBeenCalled();
  });

  test("refuses a declared length above one MiB before opening the body", async () => {
    const { handlers, service } = setup();
    const request = webhookRequest("{}", { "content-length": "1048577" });
    expect((await handlers.webhook(request)).status).toBe(413);
    expect(request.bodyUsed).toBe(false);
    expect(service.acceptProviderResult).not.toHaveBeenCalled();
  });

  test("cancels an oversized stream without a declared length", async () => {
    const { handlers, service } = setup();
    const cancel = vi.fn();
    let pulls = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (pulls === 2) controller.close();
        else controller.enqueue(new Uint8Array(pulls++ === 0 ? 1_048_576 : 1));
      },
      cancel,
    }, { highWaterMark: 0 });
    const request = new Request(`${origin}/api/v1/webhooks/creator-identity`, {
      method: "POST", body, duplex: "half",
    } as RequestInit & { duplex: "half" });
    expect((await handlers.webhook(request)).status).toBe(413);
    expect(cancel).toHaveBeenCalledOnce();
    expect(service.acceptProviderResult).not.toHaveBeenCalled();
  });

  test.each(["-1", "2.0", "9007199254740992"])("refuses invalid Content-Length %s before reading", async (length) => {
    const { handlers, service } = setup();
    const request = webhookRequest("{}", { "content-length": length });
    expect((await handlers.webhook(request)).status).toBe(400);
    expect(request.bodyUsed).toBe(false);
    expect(service.acceptProviderResult).not.toHaveBeenCalled();
  });

  test("refuses a Content-Length that differs from the bytes received", async () => {
    const { handlers, service } = setup();
    const request = webhookRequest("{}", { "content-length": "3" });
    expect((await handlers.webhook(request)).status).toBe(400);
    expect(service.acceptProviderResult).not.toHaveBeenCalled();
  });

  test("acknowledges an ordinary signed body with its byte length", async () => {
    const fake = createFakeCreatorIdentityProvider({ appBaseUrl: origin, webhookSecret: secret });
    const accept = vi.fn<Service["acceptProviderResult"]>(async (input) => {
      fake.parseResult(input);
      return { verificationId, state: "passed" };
    });
    const { handlers } = setup({ service: { acceptProviderResult: accept } });
    const body = JSON.stringify({ sessionRef: session, resultRef: "result-1", outcome: "passed", identity: { legalName: "Nguyễn Văn An" }, assurance: "synthetic" });
    const response = await handlers.webhook(webhookRequest(body, {
      "content-length": String(new TextEncoder().encode(body).byteLength),
      "x-pawket-fake-signature": signFakeIdentityResult(secret, body),
    }));
    expect(response.status).toBe(204);
    expect(accept).toHaveBeenCalledExactlyOnceWith({ headers: expect.any(Headers), rawBody: body });
  });

  test("acknowledges an expired callback with an empty 204", async () => {
    const { handlers } = setup({ service: { acceptProviderResult: async () => ({ verificationId, state: "expired" }) } });
    const response = await handlers.webhook(webhookRequest());
    expect(response.status).toBe(204);
    expect(await response.text()).toBe("");
  });

  test("with no provider, status is disabled, start conflicts and both callback routes return 404", async () => {
    const { handlers } = setup({ configured: false });
    const status = await handlers.status(statusRequest());
    expect(status.status).toBe(200);
    expect(await status.json()).toEqual({
      mode: "disabled", state: "none", creatorType: null, failureReason: null, masked: null, verifiedAt: null, startsRemainingToday: 0,
    });
    const start = await handlers.start(startRequest());
    expect(start.status).toBe(409);
    expect(await start.json()).toEqual({ error: "identity_disabled" });
    const request = webhookRequest();
    expect((await handlers.webhook(request)).status).toBe(404);
    expect(request.bodyUsed).toBe(false);
    expect((await handlers.fakeResult(fakeRequest())).status).toBe(404);
  });

  test("fakeResult refuses another user's session before dispatching a callback", async () => {
    const { handlers, service } = setup({ ownsSession: false });
    const response = await handlers.fakeResult(fakeRequest());
    expect(response.status).toBe(404);
    expect(service.sessionBelongsTo).toHaveBeenCalledWith(applicant.userId, session);
    expect(service.acceptProviderResult).not.toHaveBeenCalled();
  });

  test("fakeResult signs its form payload and redirects the owner without including their identity", async () => {
    const fake = createFakeCreatorIdentityProvider({ appBaseUrl: origin, webhookSecret: secret });
    const accept = vi.fn<Service["acceptProviderResult"]>(async () => ({ verificationId, state: "passed" }));
    const { handlers } = setup({ service: { acceptProviderResult: accept } });
    const response = await handlers.fakeResult(fakeRequest());
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("/creator/apply");
    expect(await response.text()).toBe("");
    expect(accept).toHaveBeenCalledTimes(1);
    const command = accept.mock.calls[0]![0];
    expect(fake.parseResult(command)).toMatchObject({
      providerSessionRef: session, outcome: "passed", identity: {
        legalName: "Nguyễn Văn An", personalIdNumber: personalId, nationality: null, documentNumber: null,
      },
    });
    expect(command.rawBody).not.toContain("form-supplied-user");
  });
});
