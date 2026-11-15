import { expect, test } from "vitest";
import { suppressedWhileTrustDisabled } from "../src/platform/trust-command-gate.js";

test("policy publishing is not suppressed while trust enforcement is disabled", () => {
  // Wave 1 publishes the platform policies before enforcement is switched on (case-http.ts, I10 Stage A plan).
  expect(suppressedWhileTrustDisabled("owner.trust_policy_publish", "{}")).toBe(false);
});

test.each(["owner.trust_penalty_apply", "owner.trust_penalty_lift", "owner.trust_appeal_decide", "owner.trust_report_close"])(
  "other owner trust action %s stays suppressed while trust enforcement is disabled", (actionClass) => {
    expect(suppressedWhileTrustDisabled(actionClass, "{}")).toBe(true);
  });

test.each(["trust.report_submit", "trust.appeal_submit", "trust.warning_acknowledge"])(
  "party trust action %s stays suppressed while trust enforcement is disabled", (actionClass) => {
    expect(suppressedWhileTrustDisabled(actionClass, "{}")).toBe(true);
  });

test("trust-only case evidence sections stay suppressed; other sections and malformed bodies do not", () => {
  for (const section of ["report_context", "package_revision", "brief", "appeal_source"]) {
    expect(suppressedWhileTrustDisabled("owner.case_evidence", JSON.stringify({ section }))).toBe(true);
  }
  expect(suppressedWhileTrustDisabled("owner.case_evidence", JSON.stringify({ section: "order_summary" }))).toBe(false);
  expect(suppressedWhileTrustDisabled("owner.case_evidence", "{not json")).toBe(false);
});

test("non-trust actions are never suppressed", () => {
  for (const actionClass of ["owner.creator_review", "commission.manual_confirm", "tip.manual_confirm"]) {
    expect(suppressedWhileTrustDisabled(actionClass, "{}")).toBe(false);
  }
});
