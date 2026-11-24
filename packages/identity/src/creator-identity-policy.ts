import { createLookupHmac } from "@pawket/security";
import { z } from "zod";

export type CreatorIdentityMode = "disabled" | "enabled";
export type CreatorType = "vn_individual" | "household_business" | "foreign_individual";

export type VerifiedIdentity = Readonly<{
  creatorType: CreatorType;
  legalName: string;
  dateOfBirth: string;
  residentialAddress: string;
  personalIdNumber: string | null;
  nationality: string | null;
  documentNumber: string | null;
  businessName: string | null;
  businessRegistrationNumber: string | null;
  businessAddress: string | null;
}>;

export type MaskedIdentity = Readonly<{
  creatorType: CreatorType;
  legalName: string;
  idSuffix: string;
  businessName: string | null;
}>;

const commonFields = {
  legalName: z.string().min(2).max(100),
  dateOfBirth: z.iso.date(),
  residentialAddress: z.string().min(5).max(300),
};
const vietnamesePersonFields = {
  personalIdNumber: z.string().regex(/^\d{12}$/u),
  nationality: z.null(),
  documentNumber: z.null(),
};
const noBusinessFields = {
  businessName: z.null(),
  businessRegistrationNumber: z.null(),
  businessAddress: z.null(),
};

const verifiedIdentitySchema = z.discriminatedUnion("creatorType", [
  z.object({
    creatorType: z.literal("vn_individual"),
    ...commonFields,
    ...vietnamesePersonFields,
    ...noBusinessFields,
  }),
  z.object({
    creatorType: z.literal("household_business"),
    ...commonFields,
    ...vietnamesePersonFields,
    businessName: z.string().min(2).max(200),
    businessRegistrationNumber: z.string().regex(/^[0-9A-Z-]{6,20}$/u),
    businessAddress: z.string().min(5).max(300),
  }),
  z.object({
    creatorType: z.literal("foreign_individual"),
    ...commonFields,
    ...noBusinessFields,
    personalIdNumber: z.null(),
    nationality: z.string().regex(/^[A-Z]{2}$/u).refine((value) => value !== "VN"),
    documentNumber: z.string().regex(/^[A-Z0-9]{5,20}$/u),
  }),
]);

export class CreatorIdentityPolicyError extends Error {
  constructor(readonly code: "invalid_identity") {
    super(code);
    this.name = "CreatorIdentityPolicyError";
  }
}

export function parseVerifiedIdentity(value: unknown): VerifiedIdentity {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new CreatorIdentityPolicyError("invalid_identity");
  }
  const fields = Object.entries(value).map(([name, field]) => {
    if (typeof field !== "string") return [name, field];
    if (/\p{Cc}/u.test(field)) throw new CreatorIdentityPolicyError("invalid_identity");
    return [name, field.trim()];
  });
  const parsed = verifiedIdentitySchema.safeParse(Object.fromEntries(fields));
  if (!parsed.success) throw new CreatorIdentityPolicyError("invalid_identity");
  return parsed.data;
}

export function normalizeIdentityName(value: string): string {
  return value.normalize("NFD").replace(/\p{M}/gu, "").replace(/[đĐðÐ]/gu, "D").toUpperCase().replace(/\s+/gu, " ").trim();
}

export function identityHolderNames(identity: VerifiedIdentity): readonly string[] {
  const legalName = normalizeIdentityName(identity.legalName);
  return identity.creatorType === "household_business"
    ? [legalName, normalizeIdentityName(identity.businessName!)]
    : [legalName];
}

export function identityFingerprints(identity: VerifiedIdentity, key: Uint8Array): { person: string; business: string | null } {
  const personValue = identity.creatorType === "foreign_individual"
    ? `F:${identity.nationality}:${identity.documentNumber}`
    : `VN:${identity.personalIdNumber}`;
  return {
    person: createLookupHmac({ context: "creator-identity-person", value: personValue, key }),
    business: identity.creatorType === "household_business"
      ? createLookupHmac({ context: "creator-identity-business", value: identity.businessRegistrationNumber!, key })
      : null,
  };
}

export function maskIdentity(identity: VerifiedIdentity): MaskedIdentity {
  const words = identity.legalName.normalize("NFC").match(/\S+/gu) ?? [];
  const id = identity.creatorType === "foreign_individual" ? identity.documentNumber! : identity.personalIdNumber!;
  return {
    creatorType: identity.creatorType,
    legalName: words.map(([initial]) => `${initial}•••`).join(" "),
    idSuffix: id.slice(-3),
    businessName: identity.businessName,
  };
}
