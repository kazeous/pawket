import { notFound } from "next/navigation";

import { getPlatformRuntime } from "@/platform/runtime";
import { AppShell } from "@/ui/app-shell";

import { FakeIdentityForm } from "./fake-identity-form";

export default async function FakeIdentityPage({ searchParams }: {
  searchParams: Promise<{ session?: string | string[]; type?: string | string[] }>;
}) {
  const { session, type } = await searchParams;
  if (!getPlatformRuntime().creatorIdentityFakeProviderConfigured || typeof session !== "string" ||
    !/^fake_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u.test(session) ||
    (type !== "vn_individual" && type !== "household_business" && type !== "foreign_individual")) {
    notFound();
  }
  return (
    <AppShell width="narrow">
      <h1>Nhà cung cấp xác minh (giả lập)</h1>
      <FakeIdentityForm session={session} creatorType={type} />
    </AppShell>
  );
}
