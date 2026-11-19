import { DISCIPLINES } from "@pawket/catalog";
import { VIETQR_REFUND_BANKS } from "@pawket/payments";
import { loadServerEnv } from "@pawket/config";
import { headers } from "next/headers";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import type { z } from "zod";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getPlatformRuntime } from "@/platform/runtime";
import { AppShell } from "@/ui/app-shell";
import { formatVnd, isRecord, TipRequestError } from "@/ui/tips/tip-client";
import { commissionErrorText, commissionPath, detailSchema, ordersSchema, parseCommission, publicPackagesSchema, routeLabels, workspaceSchema, type Role } from "./commission-client";
import { CommissionDetail } from "./commission-detail";
import { CommissionList } from "./commission-list";
import { CommissionRequest } from "./commission-request";
import { CommissionSession } from "./commission-session";
import { CommissionTerms } from "./commission-terms";
import { PackageWorkbench } from "./package-workbench";
import { resolutionSchema, type ResolutionView } from "../resolutions/resolution-client";
import { PartyWarnings } from "../trust/party-warnings";
import { ReportDialog } from "../trust/report-dialog";

async function pageContext() {
  const incoming = new Headers(await headers()); const platform = getPlatformRuntime(); const env = loadServerEnv();
  return { platform, env, incoming, request: (path: string) => new Request(new URL(path, env.APP_BASE_URL), { headers: incoming }) };
}
async function read<T>(response: Response, schema: z.ZodType<T>): Promise<T> {
  const value: unknown = await response.json(); if (!response.ok) throw new TipRequestError(isRecord(value) && typeof value.code === "string" ? value.code : "dependency_unavailable");
  return parseCommission(schema, value);
}
function errorCode(error: unknown) { return error instanceof TipRequestError ? error.code : "dependency_unavailable"; }
function PageFailure({ code, href }: Readonly<{ code: string; href: string }>) {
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

export async function PublicCommissionPackages({ handle, result }: Readonly<{ handle: string; result?: PublicCommissionPackagesResult }>) {
  const current = result === undefined ? await readPublicCommissionPackages(handle) : result;
  if (current === "unavailable") return <Alert><AlertTitle>Chưa tải được gói commission</AlertTitle><AlertDescription>Vui lòng quay lại sau để xem các gói nhận việc.</AlertDescription></Alert>;
  if (!current?.packages.length) return null;
  let reportActor: Awaited<ReturnType<ReturnType<typeof getPlatformRuntime>["authenticate"]>> = null;
  if (loadServerEnv().TRUST_ENFORCEMENT_MODE === "enabled") {
    const ctx = await pageContext();
    try { reportActor = await ctx.platform.authenticate(ctx.incoming); }
    catch { /* Public packages remain available during an identity outage. */ }
  }
  return <section data-commission-surface className="flex min-w-0 flex-col gap-4" aria-label="Gói commission"><h2>Commission</h2><div className="grid min-w-0 gap-4 md:grid-cols-2">{current.packages.map((p) => <Card key={p.id}><CardHeader><CardTitle role="heading" aria-level={3} className="wrap-anywhere"><a href={`/creators/${handle}/commissions/${p.id}`} className="underline underline-offset-4">{p.title}</a></CardTitle><CardDescription>{routeLabels[p.route]}</CardDescription></CardHeader><CardContent className="flex flex-col gap-2"><p>{p.terms ? formatVnd(p.terms.amountVnd) : "Giá theo brief"}</p><p className="text-sm text-muted-foreground">{!p.accepting ? "Tạm ngưng nhận đơn" : p.capacityAvailable ? "Đang nhận yêu cầu" : p.route === "fixed_immediate" ? "Đã hết suất" : "Nhận yêu cầu · chưa giữ suất"}</p><PublicPackageReport packageId={p.id} revisionId={p.revisionId} actorUserId={reportActor?.userId ?? null} /></CardContent></Card>)}</div></section>;
}
export async function PublicCommissionPackagePage({ handle, packageId }: Readonly<{ handle: string; packageId: string }>) {
  const ctx = await pageContext(); let result;
  const browse = ctx.env.CREATOR_PUBLISHING_MODE === "general_audience";
  try { result = await read(await ctx.platform.commissionHandlers.publicPackages(ctx.request(`/api/v1/public/creators/${encodeURIComponent(handle)}/commissions`), handle), publicPackagesSchema); }
  catch { return <AppShell browse={browse} context="Commission"><h1>Gói commission</h1><PageFailure code="dependency_unavailable" href={`/creators/${encodeURIComponent(handle)}/commissions/${encodeURIComponent(packageId)}`} /></AppShell>; }
  const offering = result.packages.find((p) => p.id === packageId); if (!offering) notFound();
  const actor = await ctx.platform.authenticate(ctx.incoming);
  return <AppShell browse={browse} context={`@${handle}`} action={{ href: `/creators/${handle}`, label: "Trang nghệ sĩ" }}><article data-commission-surface className="flex min-w-0 flex-col gap-6"><header className="flex min-w-0 flex-col gap-3"><p className="eyebrow">{routeLabels[offering.route]}</p><h1 className="wrap-anywhere">{offering.title}</h1><p className="lede whitespace-pre-wrap wrap-anywhere">{offering.description}</p></header>
    <Card><CardHeader><CardTitle role="heading" aria-level={2}>Nội dung và điều khoản</CardTitle><CardDescription>Đọc kỹ nội dung trước khi gửi brief.</CardDescription></CardHeader><CardContent><CommissionTerms terms={offering.terms} policy={offering.policy?.document} /></CardContent></Card>
    {offering.showcaseId ? <a href={`/creators/${handle}/works/${offering.showcaseId}`} className="underline">Xem tác phẩm tham khảo</a> : null}
    <PublicPackageReport packageId={offering.id} revisionId={offering.revisionId} actorUserId={actor?.userId ?? null} />
    {!offering.accepting ? <Alert><AlertTitle>Tạm ngưng nhận đơn</AlertTitle><AlertDescription>Gói này hiện chưa nhận yêu cầu mới.</AlertDescription></Alert> : null}
    {actor ? <CommissionSession key={`${actor.userId}:${offering.revisionId}`} actorUserId={actor.userId}><CommissionRequest offering={offering} /></CommissionSession> : <Alert><AlertTitle>Đăng nhập để đặt commission</AlertTitle><AlertDescription><p>Dùng tài khoản đã xác minh email để gửi brief và theo dõi đơn riêng tư.</p><a href="/sign-in" className={buttonVariants({ variant: "outline" })}>Đăng nhập</a></AlertDescription></Alert>}
    <Link prefetch={false} href="/commissions" className="text-sm underline">Xem commission của bạn</Link>
  </article></AppShell>;
}

async function PublicPackageReport({ packageId, revisionId, actorUserId }: Readonly<{ packageId: string; revisionId: string; actorUserId: string | null }>) {
  if (loadServerEnv().TRUST_ENFORCEMENT_MODE !== "enabled") return null;
  try {
    if (actorUserId && await getPlatformRuntime().isOwnCommissionPackage(actorUserId, packageId)) return null;
  } catch { return null; }
  return <ReportDialog mode="enabled" guest={!actorUserId} {...(actorUserId ? { actorUserId } : {})} target={{ kind: "commission_package", packageId, revisionId }} />;
}
