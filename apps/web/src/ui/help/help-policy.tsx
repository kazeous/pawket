import type { CommissionPolicySnapshot } from "@pawket/orders";
import { TRUST_POLICY_KINDS, type TrustPolicyKind, type TrustPolicySnapshot } from "@pawket/trust";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getPlatformRuntime } from "@/platform/runtime";
import { StatusBanner } from "@/ui/status-banner";

export function HelpPolicy({ policy, unavailable = false }: Readonly<{ policy: CommissionPolicySnapshot | null; unavailable?: boolean }>) {
  return <Card><CardHeader><CardTitle role="heading" aria-level={2}>Chính sách commission và hoàn tiền</CardTitle><CardDescription>Chính sách commission hiện hành.</CardDescription></CardHeader><CardContent>
    {policy?.document && policy.acceptsOrders ? <><p className="text-sm text-muted-foreground">Phiên bản {policy.revisionNumber}</p><p className="whitespace-pre-wrap wrap-anywhere">{policy.document}</p></>
      : <StatusBanner>{unavailable ? "Chưa tải được chính sách. Vui lòng tải lại trang." : "Chưa được công bố"}</StatusBanner>}
  </CardContent></Card>;
}
export const trustPolicyTitles = { community_rules: "Quy định cộng đồng", enforcement_appeals: "Chính sách xử lý vi phạm và kháng nghị", privacy: "Chính sách quyền riêng tư", creator_terms: "Điều khoản dành cho nghệ sĩ" };
export function TrustHelpPolicy({ kind, policy, unavailable = false }: Readonly<{ kind: TrustPolicyKind; policy: TrustPolicySnapshot | null; unavailable?: boolean }>) {
  return <Card id={`policy-${kind}`}><CardHeader><CardTitle role="heading" aria-level={2}>{trustPolicyTitles[kind]}</CardTitle><CardDescription>Chính sách của Pawket.</CardDescription></CardHeader><CardContent>
    {policy ? <><p className="text-sm text-muted-foreground">Phiên bản {policy.revisionNumber}</p><p className="whitespace-pre-wrap wrap-anywhere">{policy.document}</p></>
      : <StatusBanner>{unavailable ? "Chưa tải được chính sách. Vui lòng tải lại trang." : "Chưa được công bố"}</StatusBanner>}
  </CardContent></Card>;
}
export async function CurrentHelpPolicy() {
  const commissionRead = Promise.resolve().then(() => getPlatformRuntime().readCurrentCommissionPolicy());
  const trustReads = TRUST_POLICY_KINDS.map((kind) => Promise.resolve().then(() => getPlatformRuntime().trustPolicies.readCurrent(kind)));
  const [[commission], trust] = await Promise.all([Promise.allSettled([commissionRead]), Promise.allSettled(trustReads)]);
  return <><HelpPolicy policy={commission.status === "fulfilled" ? commission.value : null} unavailable={commission.status === "rejected"} />
    {TRUST_POLICY_KINDS.map((kind, index) => { const result = trust[index]!;
      return <TrustHelpPolicy key={kind} kind={kind} policy={result.status === "fulfilled" ? result.value : null} unavailable={result.status === "rejected"} />; })}</>;
}
