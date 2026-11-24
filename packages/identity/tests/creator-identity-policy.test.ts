import { createLookupHmac } from "@pawket/security";
import { describe, expect, it } from "vitest";

import {
  CreatorIdentityPolicyError,
  identityFingerprints,
  identityHolderNames,
  maskIdentity,
  normalizeIdentityName,
  parseVerifiedIdentity,
  type VerifiedIdentity,
} from "../src/index.js";

const vnIndividual = {
  creatorType: "vn_individual",
  legalName: "Nguyễn Văn An",
  dateOfBirth: "2000-02-29",
  residentialAddress: "123 Đường Mẫu, Hà Nội",
  personalIdNumber: "001234567789",
  nationality: null,
  documentNumber: null,
  businessName: null,
  businessRegistrationNumber: null,
  businessAddress: null,
} satisfies VerifiedIdentity;

const hkd = {
  ...vnIndividual,
  creatorType: "household_business",
  businessName: "Hộ kinh doanh An Studio",
  businessRegistrationNumber: "HKD-001234",
  businessAddress: "456 Đường Mẫu, Hà Nội",
} satisfies VerifiedIdentity;

const foreign = {
  ...vnIndividual,
  creatorType: "foreign_individual",
  legalName: "Haruka Tanaka",
  personalIdNumber: null,
  nationality: "JP",
  documentNumber: "TK1234567",
} satisfies VerifiedIdentity;

const key = new Uint8Array(32).fill(3);

describe("creator identity policy", () => {
  it("normalizes bank-statement names", () => {
    expect(normalizeIdentityName("  Đặng   thị Ánh ")).toBe("DANG THI ANH");
    expect(normalizeIdentityName("ĐẶNG THỊ ÁNH")).toBe(normalizeIdentityName("dang thi anh"));
  });

  it("normalizes eth look-alikes in bank-statement names", () => {
    expect(normalizeIdentityName("Hoàng Thị \u00D0ào")).toBe("HOANG THI DAO");
    expect(normalizeIdentityName("Hoàng Thị \u00F0ào")).toBe("HOANG THI DAO");
  });

  it("allows both verified holder names for a household business", () => {
    expect(identityHolderNames(hkd)).toEqual(["NGUYEN VAN AN", "HO KINH DOANH AN STUDIO"]);
    expect(identityHolderNames(vnIndividual)).toEqual(["NGUYEN VAN AN"]);
  });

  it.each([vnIndividual, hkd, foreign])("accepts valid $creatorType identity fields", (identity) => {
    expect(parseVerifiedIdentity(identity)).toEqual(identity);
  });

  it("stores a padded legal name without the surrounding spaces", () => {
    expect(parseVerifiedIdentity({ ...vnIndividual, legalName: "  Nguyễn Văn An  " }).legalName).toBe("Nguyễn Văn An");
  });

  it.each([hkd, foreign])("trims every string field before validating $creatorType", (identity) => {
    const padded = Object.fromEntries(Object.entries(identity).map(([field, value]) => [
      field, typeof value === "string" ? `  ${value}  ` : value,
    ]));
    expect(parseVerifiedIdentity(padded)).toEqual(identity);
  });

  it.each([
    ["a field from another type", { ...vnIndividual, nationality: "JP" }],
    ["a foreign identity with nationality VN", { ...foreign, nationality: "VN" }],
    ["a household business without a registration number", { ...hkd, businessRegistrationNumber: undefined }],
    ["a household business with a null registration number", { ...hkd, businessRegistrationNumber: null }],
    ["an impossible calendar date", { ...vnIndividual, dateOfBirth: "2001-02-30" }],
    ["a missing null field", { ...vnIndividual, documentNumber: undefined }],
    ["an invalid personal ID", { ...vnIndividual, personalIdNumber: "A01234567789" }],
    ["a lowercase document number", { ...foreign, documentNumber: "tk1234567" }],
    ["a short address", { ...vnIndividual, residentialAddress: "1234" }],
    ["a blank legal name", { ...vnIndividual, legalName: "  " }],
    ["a legal name containing a control character", { ...vnIndividual, legalName: "A\u0000B" }],
    ["an address with a control character before trimming", { ...hkd, businessAddress: `\t${hkd.businessAddress}` }],
  ])("rejects %s", (_label, value) => {
    expect(() => parseVerifiedIdentity(value)).toThrow(expect.any(CreatorIdentityPolicyError));
    expect(() => parseVerifiedIdentity(value)).toThrow("invalid_identity");
  });

  it("fingerprints the same Vietnamese person identically and the business separately", () => {
    const person = createLookupHmac({ key, context: "creator-identity-person", value: "VN:001234567789" });
    const business = createLookupHmac({ key, context: "creator-identity-business", value: "HKD-001234" });
    expect(identityFingerprints(vnIndividual, key)).toEqual({ person, business: null });
    expect(identityFingerprints({ ...vnIndividual, legalName: "Khác Tên" }, key).person).toBe(person);
    expect(identityFingerprints(hkd, key)).toEqual({ person, business });
  });

  it("includes the nationality and document number in a foreign person's fingerprint", () => {
    expect(identityFingerprints(foreign, key)).toEqual({
      person: createLookupHmac({ key, context: "creator-identity-person", value: "F:JP:TK1234567" }),
      business: null,
    });
  });

  it("masks the legal name and personal ID", () => {
    expect(maskIdentity(vnIndividual)).toEqual({
      creatorType: "vn_individual", legalName: "N••• V••• A•••", idSuffix: "789", businessName: null,
    });
  });

  it("uses the foreign document suffix and retains the household business name", () => {
    expect(maskIdentity(foreign)).toEqual({
      creatorType: "foreign_individual", legalName: "H••• T•••", idSuffix: "567", businessName: null,
    });
    expect(maskIdentity(hkd)).toEqual({
      creatorType: "household_business", legalName: "N••• V••• A•••", idSuffix: "789", businessName: "Hộ kinh doanh An Studio",
    });
  });
});
