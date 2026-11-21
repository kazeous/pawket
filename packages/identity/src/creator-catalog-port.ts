import { and, eq, inArray, isNotNull } from "drizzle-orm";

import {
  creatorApplicationRevisions,
  creatorIdentityVerifications,
  identityCreatorCapabilities,
  identityUsers,
  type PawketDatabase,
  type PawketTransaction,
} from "@pawket/database";
import type { CreatorIdentityMode } from "./creator-identity-policy.js";
import { hasPassedCreatorIdentity } from "./creator-identity-service.js";

async function isActiveTipAccount(tx: PawketTransaction, userId: string): Promise<boolean> {
  const [user] = await tx.select({ id: identityUsers.id }).from(identityUsers).where(and(
    eq(identityUsers.id, userId), eq(identityUsers.accessStatus, "active"), eq(identityUsers.emailVerified, true),
  )).limit(1).for("share");
  return Boolean(user);
}

export function createIdentityCreatorTipAccountPort({ identityMode }: { identityMode?: CreatorIdentityMode } = {}) {
  return {
    async isActiveTipCreatorAccount(tx: PawketTransaction, userId: string): Promise<boolean> {
      return await isActiveTipAccount(tx, userId)
        && (identityMode !== "enabled" || await hasPassedCreatorIdentity(tx, userId));
    },
  };
}

export function createIdentityTipBuyerAccountPort() {
  return {
    isActiveTipBuyerAccount: isActiveTipAccount,
  };
}

type CreatorSeed = Readonly<{
  userId: string;
  capabilityState: "active" | "suspended";
  capabilityVersion: number;
  identityVerified: boolean;
  approvedRevisionId: string;
  displayName: string;
  introduction: string;
}>;

export function createIdentityCreatorSeedPort({ identityMode }: { identityMode?: CreatorIdentityMode } = {}): {
  getCreatorSeed(
    db: PawketDatabase | PawketTransaction,
    userId: string,
  ): Promise<CreatorSeed | null>;
  getCreatorSeeds(
    db: PawketDatabase | PawketTransaction,
    userIds: readonly string[],
  ): Promise<ReadonlyMap<string, CreatorSeed | null>>;
} {
  async function seeds(db: PawketDatabase | PawketTransaction, userIds: readonly string[]) {
    return db
      .select({
        userId: identityCreatorCapabilities.userId,
        capabilityState: identityCreatorCapabilities.state,
        capabilityVersion: identityCreatorCapabilities.version,
        approvedRevisionId: identityCreatorCapabilities.approvedRevisionId,
        displayName: creatorApplicationRevisions.artistDisplayName,
        introduction: creatorApplicationRevisions.shortIntroduction,
      })
      .from(identityCreatorCapabilities)
      .innerJoin(creatorApplicationRevisions, and(eq(creatorApplicationRevisions.id, identityCreatorCapabilities.approvedRevisionId), eq(creatorApplicationRevisions.applicationId, identityCreatorCapabilities.approvedApplicationId)))
      .where(and(inArray(identityCreatorCapabilities.userId, userIds), isNotNull(creatorApplicationRevisions.artistDisplayName), isNotNull(creatorApplicationRevisions.shortIntroduction)));
  }

  function project(seed: Awaited<ReturnType<typeof seeds>>[number] | undefined, identityVerified: boolean): CreatorSeed | null {
    if (!seed || seed.displayName === null || seed.introduction === null) return null;
    return {
      userId: seed.userId,
      capabilityState: seed.capabilityState as "active" | "suspended",
      capabilityVersion: seed.capabilityVersion,
      identityVerified,
      approvedRevisionId: seed.approvedRevisionId,
      displayName: seed.displayName,
      introduction: seed.introduction,
    };
  }

  return {
    async getCreatorSeed(db, userId) {
      const [seed] = await seeds(db, [userId]);
      return seed ? project(seed, identityMode !== "enabled" || await hasPassedCreatorIdentity(db, userId)) : null;
    },
    async getCreatorSeeds(db, userIds) {
      const uniqueUserIds = [...new Set(userIds)];
      if (uniqueUserIds.length === 0) return new Map();
      const rows = await seeds(db, uniqueUserIds);
      const byUser = new Map(rows.map((seed) => [seed.userId, seed] as const));
      const verifiedIds = identityMode === "enabled" ? new Set((await db
        .select({ userId: creatorIdentityVerifications.userId }).from(creatorIdentityVerifications)
        .where(and(inArray(creatorIdentityVerifications.userId, uniqueUserIds), eq(creatorIdentityVerifications.state, "passed"))))
        .map(({ userId }) => userId)) : null;
      return new Map(uniqueUserIds.map((userId) => [userId, project(byUser.get(userId), verifiedIds?.has(userId) ?? true)]));
    },
  };
}
