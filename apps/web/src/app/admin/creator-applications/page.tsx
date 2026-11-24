import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";

import { getIdentityRuntime } from "../../../auth/runtime";
import { AppShell } from "../../../ui/app-shell";
import { OwnerWorkbench } from "./owner-workbench";
import Link from "next/link";

export const dynamic = "force-dynamic";

export default async function CreatorApplicationsAdminPage({ searchParams }: {
  searchParams: Promise<{ applicant?: string | string[] }>;
}) {
  const runtime = getIdentityRuntime(); const incoming = await headers();
  const decision = await runtime.authorizeOwner(incoming);
  if (decision === "unauthenticated") redirect("/sign-in");
  if (decision !== "authorized") notFound();
  const actor = await runtime.authenticate(incoming);
  if (!actor) redirect("/sign-in");
  const { applicant } = await searchParams;
  const selectedApplicant = typeof applicant === "string" && /^[A-Za-z0-9._:-]{1,200}$/u.test(applicant) ? applicant : null;
  const selectedApplication = selectedApplicant ? await runtime.creatorReview.getApplicationReferenceForApplicant(selectedApplicant) : null;

  return (
    <AppShell context="Owner workspace" action={{ href: "/settings/security", label: "Bảo mật" }}>
      <header className="workspace-header reveal"><div><p className="eyebrow">Owner-only</p><h1>Vận hành creator</h1><p className="lede">Xét duyệt hồ sơ, đối soát khoản xác minh và quản lý quyền creator trong một workspace có audit.</p></div></header>
      <nav aria-label="Chính sách nền tảng"><Link className="text-link" href="/admin/tip-policy">Chính sách tip</Link></nav>
      <OwnerWorkbench key={selectedApplicant} initialActorUserId={actor.userId} creatorIdentityMode={runtime.creatorIdentityMode}
        selectedApplicant={selectedApplicant} selectedApplication={selectedApplication} />
    </AppShell>
  );
}
