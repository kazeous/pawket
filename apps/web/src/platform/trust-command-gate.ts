const PARTY_TRUST_ACTIONS = ["trust.report_submit", "trust.appeal_submit", "trust.warning_acknowledge"];
const TRUST_EVIDENCE_SECTIONS = ["report_context", "package_revision", "brief", "appeal_source"];

/**
 * Whether a step-up command is dropped while TRUST_ENFORCEMENT_MODE is not "enabled".
 * Policy publishing is exempt: wave 1 publishes every platform policy before enforcement is switched on.
 */
export function suppressedWhileTrustDisabled(actionClass: string, body: string): boolean {
  if (actionClass === "owner.trust_policy_publish") return false;
  if (actionClass.startsWith("owner.trust_")) return true;
  if (PARTY_TRUST_ACTIONS.includes(actionClass)) return true;
  if (actionClass === "owner.case_evidence") {
    try { const section = (JSON.parse(body) as { section?: unknown }).section;
      if (TRUST_EVIDENCE_SECTIONS.includes(String(section))) return true;
    } catch { /* The HTTP adapter rejects malformed bodies. */ }
  }
  return false;
}
