import { DISCIPLINES, type PublicCreatorPage, type PublicPackageListItem } from "@pawket/catalog";
import { COMMISSION_ROUTES } from "@pawket/orders";
import { VIETQR_REFUND_BANKS } from "@pawket/payments";
import { loadServerEnv } from "@pawket/config";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import type { z } from "zod";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { getPlatformRuntime } from "@/platform/runtime";
import { AppShell } from "@/ui/app-shell";
import { ArtworkGrid } from "@/ui/public/artwork-tile";
import { PackageCard, toPackageCard } from "@/ui/public/package-card";
import { isRecord, TipRequestError } from "@/ui/tips/tip-client";
import { commissionErrorText, commissionPath, detailSchema, ordersSchema, parseCommission, publicPackagesSchema, workspaceSchema, type Role } from "./commission-client";
import { CommissionDetail } from "./commission-detail";
import { CommissionList } from "./commission-list";
import { CommissionSession } from "./commission-session";
import { PackageWorkbench } from "./package-workbench";
import { resolutionSchema, type ResolutionView } from "../resolutions/resolution-client";
import { PartyWarnings } from "../trust/party-warnings";

export async function pageContext() {
  const incoming = new Headers(await headers()); const platform = getPlatformRuntime(); const env = loadServerEnv();
  return { platform, env, incoming, request: (path: string) => new Request(new URL(path, env.APP_BASE_URL), { headers: incoming }) };
}
export async function read<T>(response: Response, schema: z.ZodType<T>): Promise<T> {
  const value: unknown = await response.json(); if (!response.ok) throw new TipRequestError(isRecord(value) && typeof value.code === "string" ? value.code : "dependency_unavailable");
  return parseCommission(schema, value);
}
function errorCode(error: unknown) { return error instanceof TipRequestError ? error.code : "dependency_unavailable"; }
export function PageFailure({ code, href }: Readonly<{ code: string; href: string }>) {
  return <Alert variant="destructive"><AlertTitle>Chưa tải được nội dung commission</AlertTitle><AlertDescription><p>{commissionErrorText(code)}</p><a href={href} className="underline">Tải lại trang</a></AlertDescription></Alert>;
}
export async function CommissionListPage({ role }: Readonly<{ role: Role }>) {
  const ctx = await pageContext(); const actor = await ctx.platform.authenticate(ctx.incoming); if (!actor) redirect("/sign-in");
  let initial = null; let code = "dependency_unavailable";
  try { initial = await read(await ctx.platform.commissionHandlers.list(ctx.request(`/api/v1${commissionPath(role)}`), role), ordersSchema); } catch (error) { code = errorCode(error); }
  return <AppShell context="Commission" action={{ href: role === "creator" ? "/creator" : "/creators", label: role === "creator" ? "Trang nghệ sĩ" : "Tìm nghệ sĩ" }}><section data-commission-surface className="flex min-w-0 flex-col gap-6"><header><p className="eyebrow">Commission</p><h1>{role === "creator" ? "Yêu cầu và đơn nhận vẽ" : "Commission của bạn"}</h1><p className="lede">Theo dõi yêu cầu, điều khoản và trạng thái thanh toán.</p></header>
    <CommissionSession key={`${actor.userId}:${role}`} actorUserId={actor.userId}><PartyWarnings incoming={ctx.incoming} />{initial ? <CommissionList initial={initial.orders} role={role} /> : <PageFailure code={code} href={commissionPath(role)} />}</CommissionSession>
  </section></AppShell>;
}
export async function CommissionDetailPage({ role, orderId }: Readonly<{ role: Role; orderId: string }>) {
  const ctx = await pageContext(); const actor = await ctx.platform.authenticate(ctx.incoming); if (!actor) redirect("/sign-in");
  let initial = null; let code = "dependency_unavailable";
  try { initial = await read(await ctx.platform.commissionHandlers.detail(ctx.request(`/api/v1${commissionPath(role)}/${encodeURIComponent(orderId)}`), orderId, role), detailSchema); } catch (error) { code = errorCode(error); }
  if (!initial && code === "not_available") notFound();
  let resolution: ResolutionView | null = null;
  if (initial) try { resolution = await read(await ctx.platform.resolutionHandlers.resolution(ctx.request(`/api/v1${commissionPath(role)}/${encodeURIComponent(orderId)}/resolution`), orderId, role), resolutionSchema); } catch { /* The panel offers its own retry without hiding the order. */ }
  return <AppShell context="Commission" action={{ href: commissionPath(role), label: "Danh sách commission" }}><section data-commission-surface className="min-w-0"><CommissionSession key={`${actor.userId}:${orderId}`} actorUserId={actor.userId}>
    {initial ? <CommissionDetail initial={initial} initialResolution={resolution} refundBanks={VIETQR_REFUND_BANKS} trustMode={ctx.env.TRUST_ENFORCEMENT_MODE} /> : <><h1>Chi tiết commission</h1><PageFailure code={code} href={`${commissionPath(role)}/${encodeURIComponent(orderId)}`} /></>}
  </CommissionSession></section></AppShell>;
}
export async function CommissionPackagesPage() {
  const ctx = await pageContext(); const actor = await ctx.platform.authenticate(ctx.incoming); if (!actor) redirect("/sign-in");
  let initial = null; let code = "dependency_unavailable";
  try { initial = await read(await ctx.platform.commissionHandlers.workspace(ctx.request("/api/v1/creator/commissions/packages")), workspaceSchema); } catch (error) { code = errorCode(error); }
  if (!initial && code === "not_available") notFound();
  return <AppShell context="Gói commission" action={{ href: "/creator/commissions", label: "Yêu cầu và đơn" }}><section data-commission-surface className="flex min-w-0 flex-col gap-6"><header><p className="eyebrow">Góc nghệ sĩ</p><h1>Gói commission và suất nhận việc</h1><p className="lede">Chuẩn bị gói, điều khoản và cách bạn nhận yêu cầu.</p></header><CommissionSession key={actor.userId} actorUserId={actor.userId}>
    {initial ? <PackageWorkbench initial={initial} disciplines={DISCIPLINES} /> : <PageFailure code={code} href="/creator/commissions/packages" />}
  </CommissionSession></section></AppShell>;
}
type PublicCommissionPackagesResult = z.infer<typeof publicPackagesSchema> | "unavailable" | null;

export async function readPublicCommissionPackages(handle: string): Promise<PublicCommissionPackagesResult> {
  if (loadServerEnv().COMMISSION_INTAKE_MODE !== "enabled") return null;
  const ctx = await pageContext();
  try { return await read(await ctx.platform.commissionHandlers.publicPackages(ctx.request(`/api/v1/public/creators/${encodeURIComponent(handle)}/commissions`), handle), publicPackagesSchema); }
  catch { return "unavailable"; }
}

export function toListedPackageCard({ package: pkg, creator }: PublicPackageListItem, page: PublicCreatorPage | undefined) {
  const route = COMMISSION_ROUTES.find((value) => value === pkg.route);
  if (!route) throw new Error("Unrecognized published commission route");
  return toPackageCard({ handle: creator.canonicalHandle, displayName: creator.displayName, pkg: { ...pkg, route }, page, withCreator: true });
}

export async function PublicCommissionPackages({ handle, result, page }: Readonly<{
  handle: string;
  result?: PublicCommissionPackagesResult;
  page?: PublicCreatorPage;
}>) {
  const current = result === undefined ? await readPublicCommissionPackages(handle) : result;
  if (current === "unavailable") return <Alert><AlertTitle>Chưa tải được gói commission</AlertTitle><AlertDescription>Vui lòng quay lại sau để xem các gói nhận việc.</AlertDescription></Alert>;
  if (!current?.packages.length) return null;
  return (
    <section data-commission-surface className="flex min-w-0 flex-col gap-4" aria-label="Gói commission">
      <h2>Commission</h2>
      <ArtworkGrid label="Gói commission">
        {current.packages.map((pkg) => (
          <PackageCard key={pkg.id} headingLevel={3} card={toPackageCard({
            handle, displayName: page?.displayName ?? handle, pkg, page, withCreator: false,
          })} />
        ))}
      </ArtworkGrid>
    </section>
  );
}
