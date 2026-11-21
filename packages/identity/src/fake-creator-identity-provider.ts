import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";

import {
  CreatorIdentityProviderPayloadError,
  CreatorIdentityProviderSignatureError,
  type CreatorIdentityProvider,
} from "./creator-identity-provider.js";

const resultSchema = z.object({
  sessionRef: z.string().min(1),
  resultRef: z.string().min(1),
  outcome: z.enum(["passed", "rejected"]),
  identity: z.unknown().refine((value) => value !== undefined),
  assurance: z.string().max(200),
});

function parsePayload(rawBody: string) {
  let value: unknown;
  try {
    value = JSON.parse(rawBody);
  } catch {
    throw new CreatorIdentityProviderPayloadError();
  }
  const parsed = resultSchema.safeParse(value);
  if (!parsed.success) throw new CreatorIdentityProviderPayloadError();
  return parsed.data;
}

export function signFakeIdentityResult(secret: string, rawBody: string): string {
  return createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
}

export function createFakeCreatorIdentityProvider(input: { appBaseUrl: string; webhookSecret: string }): CreatorIdentityProvider {
  return {
    name: "fake",
    async startSession({ verificationId, creatorType }) {
      const providerSessionRef = `fake_${verificationId}`;
      const redirectUrl = new URL("/creator/identity/fake", input.appBaseUrl);
      redirectUrl.searchParams.set("session", providerSessionRef);
      redirectUrl.searchParams.set("type", creatorType);
      return { redirectUrl: redirectUrl.href, providerSessionRef };
    },
    parseResult({ rawBody, headers }) {
      const signature = headers.get("x-pawket-fake-signature");
      if (!signature || !/^[0-9a-f]{64}$/u.test(signature)) throw new CreatorIdentityProviderSignatureError();
      const expected = signFakeIdentityResult(input.webhookSecret, rawBody);
      if (!timingSafeEqual(Buffer.from(signature, "hex"), Buffer.from(expected, "hex"))) {
        throw new CreatorIdentityProviderSignatureError();
      }

      const result = parsePayload(rawBody);
      return {
        providerSessionRef: result.sessionRef,
        providerResultRef: result.resultRef,
        outcome: result.outcome,
        identity: result.identity,
        assurance: result.assurance,
      };
    },
  };
}
