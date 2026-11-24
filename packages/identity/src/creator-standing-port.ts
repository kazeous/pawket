import { identityCreatorCapabilities, identityUsers, type PawketTransaction } from "@pawket/database";
import { eq } from "drizzle-orm";
import type { CreatorIdentityMode } from "./creator-identity-policy.js";
import { hasPassedCreatorIdentity } from "./creator-identity-service.js";

/** Called under the commission creator fence; never waits for a capability held by suspension. */
export function createCreatorStandingPort({ identityMode }: { identityMode?: CreatorIdentityMode } = {}) {
  return {
    async readCreatorStanding(tx: PawketTransaction, userId: string): Promise<"active" | "suspended" | "none"> {
      // Suspension locks capability -> page -> user. Session readers may already hold the user share lock.
      const [locked] = await tx.select({ id: identityCreatorCapabilities.id, state: identityCreatorCapabilities.state }).from(identityCreatorCapabilities)
        .where(eq(identityCreatorCapabilities.userId, userId)).limit(1).for("share", { skipLocked: true });
      if (!locked) {
        const [exists] = await tx.select({ id: identityCreatorCapabilities.id }).from(identityCreatorCapabilities)
          .where(eq(identityCreatorCapabilities.userId, userId)).limit(1);
        if (exists) { const error = new Error("Commission identity fence is busy"); error.name = "CommissionEligibilityBusyError"; throw error; }
      }
      const [user] = await tx.select({ accessStatus: identityUsers.accessStatus }).from(identityUsers)
        .where(eq(identityUsers.id, userId)).limit(1).for("share");
      if (locked?.state === "suspended" || locked?.state === "removed" || user?.accessStatus === "access_suspended" || user?.accessStatus === "closed") return "suspended";
      if (locked?.state !== "active" || user?.accessStatus !== "active") return "none";
      if (identityMode === "enabled" && !await hasPassedCreatorIdentity(tx, userId)) return "none";
      return "active";
    },
  };
}
