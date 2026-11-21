import { randomUUID } from "node:crypto";
import { creatorIdentityVerifications, type PawketDatabase } from "@pawket/database";
import { createEncryptionKeyring, createLookupHmac, encryptSensitiveField } from "@pawket/security";

const key = new Uint8Array(32).fill(72);
const keyring = createEncryptionKeyring({ activeKeyId: "identity-gate-test", keys: { "identity-gate-test": key } });

export async function insertPassedCreatorIdentity(db: PawketDatabase, userId: string, at: Date) {
  const id = randomUUID();
  await db.insert(creatorIdentityVerifications).values({
    id, userId, creatorType: "vn_individual", provider: "fake", providerSessionRef: `fake_${id}`,
    providerResultRef: `passed_${id}`, state: "passed",
    personFingerprint: createLookupHmac({ key, context: "creator-identity-person", value: id }),
    identityEnvelope: encryptSensitiveField({ keyring, plaintext: "Synthetic identity fixture",
      binding: { recordType: "creator_identity_verification", recordId: id, fieldName: "identity" } }),
    startedAt: at, completedAt: at, createdAt: at, updatedAt: at,
  });
}
