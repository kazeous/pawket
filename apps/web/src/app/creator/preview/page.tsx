import { randomUUID } from "node:crypto";

import { loadServerEnv } from "@pawket/config";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";

import { getPlatformRuntime } from "../../../platform/runtime";
import { AppShell } from "../../../ui/app-shell";
import { CreatorProfile, fromWorkspace } from "../../../ui/public/creator-profile";

export const dynamic = "force-dynamic";

export default async function CreatorPreviewPage() {
  const requestHeaders = await headers();
  const platform = getPlatformRuntime();
  const session = await platform.authenticate(requestHeaders);
  if (!session) redirect("/sign-in");
  if (await platform.authorizeCreator(requestHeaders) !== "authorized" || loadServerEnv().CREATOR_PUBLISHING_MODE !== "general_audience") notFound();
  const workspace = await platform.catalog.initialize({ userId: session.userId, requestId: requestHeaders.get("x-request-id") ?? randomUUID() });
  return (
    <AppShell context="Bản xem trước" action={{ href: "/creator", label: "Quay lại chỉnh sửa" }}>
      <div className="stack">
        <div className="stack compact public-intro">
          <p className="eyebrow">Bản nháp riêng tư</p>
          <p className="muted">Chỉ tài khoản creator sở hữu trang này có thể xem dữ liệu và media nháp.</p>
        </div>
        <CreatorProfile view={fromWorkspace(workspace)} />
      </div>
    </AppShell>
  );
}
