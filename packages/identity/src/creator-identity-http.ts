import { randomUUID } from "node:crypto";
import { z } from "zod";

import { isTrustedMutationOrigin } from "./core-identity-policy.js";
import type { createCreatorApplicationHttpHandlers } from "./creator-application-http.js";
import type { CreatorType } from "./creator-identity-policy.js";
import { CreatorIdentityProviderPayloadError } from "./creator-identity-provider.js";
import { CreatorIdentityError, type CreatorIdentityStatus, type createCreatorIdentityService } from "./creator-identity-service.js";
import { signFakeIdentityResult } from "./fake-creator-identity-provider.js";

type Sessions = Pick<Parameters<typeof createCreatorApplicationHttpHandlers>[0], "authenticate" | "trustedOrigins">;
type Service = Pick<ReturnType<typeof createCreatorIdentityService>,
  "start" | "getOwnStatus" | "acceptProviderResult" | "sessionBelongsTo">;
type CreatorIdentityHttpHandlers = {
  status(request: Request): Promise<Response>;
  start(request: Request): Promise<Response>;
  webhook(request: Request): Promise<Response>;
  fakeResult(request: Request): Promise<Response>;
};

const privateHeaders = { "cache-control": "no-store", "referrer-policy": "no-referrer" };
const MAX_WEBHOOK_BODY_BYTES = 1_048_576;
const creatorType = z.enum(["vn_individual", "household_business", "foreign_individual"]);
const startSchema = z.object({ creatorType });
const fakeResultSchema = z.object({
  session: z.string().min(1).max(200), creatorType, outcome: z.enum(["passed", "rejected"]),
});

const disabledStatus: CreatorIdentityStatus = {
  mode: "disabled", state: "none", creatorType: null, failureReason: null, masked: null, verifiedAt: null, startsRemainingToday: 0,
};

function json(status: number, payload: Record<string, unknown>) {
  return Response.json(payload, { status, headers: privateHeaders });
}

function unavailable() {
  return json(503, { code: "CREATOR_IDENTITY_UNAVAILABLE" });
}

function invalid() {
  return json(400, { code: "INVALID_REQUEST" });
}

async function readWebhookBody(request: Request): Promise<string | Response> {
  const contentLength = request.headers.get("content-length");
  const declared = contentLength === null ? null : Number(contentLength);
  if (contentLength !== null && (!/^[0-9]+$/u.test(contentLength) || !Number.isSafeInteger(declared))) return invalid();
  if (declared !== null && declared > MAX_WEBHOOK_BODY_BYTES) return json(413, { code: "BODY_TOO_LARGE" });
  if (!request.body) return declared ? invalid() : "";

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_WEBHOOK_BODY_BYTES) {
        void reader.cancel().catch(() => undefined);
        return json(413, { code: "BODY_TOO_LARGE" });
      }
      if (value.byteLength > 0) chunks.push(value);
    }
    if (declared !== null && size !== declared) return invalid();
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return invalid();
  } finally {
    reader.releaseLock();
  }
}

function notFound() {
  return json(404, { code: "NOT_FOUND" });
}

function resultFailure(error: unknown) {
  if (error instanceof CreatorIdentityProviderPayloadError) return invalid();
  if (error instanceof CreatorIdentityError) {
    if (error.code === "provider_signature") return json(401, { error: error.code });
    if (error.code === "unknown_session") return notFound();
  }
  return unavailable();
}

function publicStatus(status: CreatorIdentityStatus) {
  const { mode, state, creatorType, failureReason, masked, verifiedAt, startsRemainingToday } = status;
  return {
    mode, state, creatorType, failureReason, verifiedAt: verifiedAt?.toISOString() ?? null, startsRemainingToday,
    masked: masked && {
      creatorType: masked.creatorType, legalName: masked.legalName, idSuffix: masked.idSuffix, businessName: masked.businessName,
    },
  };
}

function fakeIdentity(form: FormData, type: CreatorType) {
  function read(name: string) {
    const value = form.get(name);
    return typeof value === "string" ? value : null;
  }
  return {
    creatorType: type,
    legalName: read("legalName"), dateOfBirth: read("dateOfBirth"), residentialAddress: read("residentialAddress"),
    personalIdNumber: type === "foreign_individual" ? null : read("personalIdNumber"),
    nationality: type === "foreign_individual" ? read("nationality") : null,
    documentNumber: type === "foreign_individual" ? read("documentNumber") : null,
    businessName: type === "household_business" ? read("businessName") : null,
    businessRegistrationNumber: type === "household_business" ? read("businessRegistrationNumber") : null,
    businessAddress: type === "household_business" ? read("businessAddress") : null,
  };
}

export function createCreatorIdentityHttpHandlers(input: {
  service: Service | null;
  sessions: Sessions;
  fakeProvider: { webhookSecret: string } | null;
}): CreatorIdentityHttpHandlers {
  const { service, sessions, fakeProvider } = input;

  async function applicant(request: Request) {
    try {
      return (await sessions.authenticate(request.headers)) ?? json(401, { code: "AUTHENTICATION_REQUIRED" });
    } catch {
      return unavailable();
    }
  }

  function mutationApplicant(request: Request) {
    if (request.method !== "POST") return json(405, { code: "METHOD_NOT_ALLOWED" });
    if (!isTrustedMutationOrigin({ origin: request.headers.get("origin"), trustedOrigins: sessions.trustedOrigins })) {
      return json(403, { code: "UNTRUSTED_ORIGIN" });
    }
    return applicant(request);
  }

  return {
    async status(request: Request) {
      if (request.method !== "GET") return json(405, { code: "METHOD_NOT_ALLOWED" });
      const actor = await applicant(request);
      if (actor instanceof Response) return actor;
      try {
        return json(200, publicStatus(service ? await service.getOwnStatus(actor.userId) : disabledStatus));
      } catch {
        return unavailable();
      }
    },

    async start(request: Request) {
      const actor = await mutationApplicant(request);
      if (actor instanceof Response) return actor;
      if (!service) return json(409, { error: "identity_disabled" });
      if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) return invalid();
      let payload: unknown;
      try {
        payload = await request.json();
      } catch {
        return invalid();
      }
      const parsed = startSchema.safeParse(payload);
      if (!parsed.success) return invalid();
      try {
        const { verificationId, redirectUrl } = await service.start({ userId: actor.userId, creatorType: parsed.data.creatorType });
        return json(200, { verificationId, redirectUrl });
      } catch (error) {
        if (error instanceof CreatorIdentityError) {
          if (error.code === "start_limit") return json(429, { error: error.code });
          if (error.code === "identity_disabled" || error.code === "not_eligible") return json(409, { error: error.code });
        }
        return unavailable();
      }
    },

    async webhook(request: Request) {
      if (!service) return notFound();
      if (request.method !== "POST") return json(405, { code: "METHOD_NOT_ALLOWED" });
      const rawBody = await readWebhookBody(request);
      if (rawBody instanceof Response) return rawBody;
      try {
        await service.acceptProviderResult({ rawBody, headers: request.headers });
        return new Response(null, { status: 204, headers: privateHeaders });
      } catch (error) {
        return resultFailure(error);
      }
    },

    async fakeResult(request: Request) {
      if (!fakeProvider || !service) return notFound();
      const actor = await mutationApplicant(request);
      if (actor instanceof Response) return actor;
      let form: FormData;
      try {
        form = await request.formData();
      } catch {
        return invalid();
      }
      const parsed = fakeResultSchema.safeParse({
        session: form.get("session"), creatorType: form.get("creatorType"), outcome: form.get("outcome"),
      });
      if (!parsed.success) return invalid();
      const { session, creatorType: type, outcome } = parsed.data;
      try {
        if (!await service.sessionBelongsTo(actor.userId, session)) return notFound();
        const rawBody = JSON.stringify({
          sessionRef: session, resultRef: randomUUID(), outcome, assurance: "synthetic",
          identity: outcome === "passed" ? fakeIdentity(form, type) : null,
        });
        const signature = signFakeIdentityResult(fakeProvider.webhookSecret, rawBody);
        await service.acceptProviderResult({ rawBody, headers: new Headers({ "x-pawket-fake-signature": signature }) });
        return new Response(null, { status: 303, headers: { ...privateHeaders, location: "/creator/apply" } });
      } catch (error) {
        return resultFailure(error);
      }
    },
  };
}
