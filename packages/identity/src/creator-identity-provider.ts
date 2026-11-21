import type { CreatorType } from "./creator-identity-policy.js";

export type IdentityProviderResult = Readonly<{
  providerSessionRef: string;
  providerResultRef: string;
  outcome: "passed" | "rejected";
  identity: unknown;
  assurance: string;
}>;

export interface CreatorIdentityProvider {
  readonly name: string;
  startSession(input: { verificationId: string; creatorType: CreatorType; returnUrl: string }): Promise<{
    redirectUrl: string;
    providerSessionRef: string;
  }>;
  parseResult(input: { rawBody: string; headers: Headers }): IdentityProviderResult;
}

export class CreatorIdentityProviderSignatureError extends Error {
  constructor() {
    super("Invalid creator identity provider signature");
    this.name = "CreatorIdentityProviderSignatureError";
  }
}

export class CreatorIdentityProviderPayloadError extends Error {
  constructor() {
    super("Invalid creator identity provider result");
    this.name = "CreatorIdentityProviderPayloadError";
  }
}
