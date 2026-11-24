"use client";

import type { CreatorIdentityStatus, CreatorType } from "@pawket/identity";
import Link from "next/link";
import { type FormEvent, useEffect, useState } from "react";
import { StatusBanner } from "./status-banner";

export const creatorTypeLabels = {
  vn_individual: "Cá nhân (có CCCD Việt Nam)",
  household_business: "Hộ kinh doanh",
  foreign_individual: "Cá nhân nước ngoài",
} satisfies Record<CreatorType, string>;

type IdentityStatus = Pick<CreatorIdentityStatus, "mode" | "state" | "creatorType" | "failureReason" | "startsRemainingToday"> & {
  masked: Pick<NonNullable<CreatorIdentityStatus["masked"]>, "legalName" | "idSuffix"> | null;
};

export function useCreatorIdentityStatus() {
  const [status, setStatus] = useState<IdentityStatus | null>();
  useEffect(() => {
    const request = new AbortController();
    void fetch("/api/v1/creator-identity/status", { cache: "no-store", signal: request.signal })
      .then(async (response) => {
        const value: IdentityStatus | null = response.ok ? await response.json() : null;
        if (request.signal.aborted) return;
        if (!value) { setStatus(null); return; }
        const { mode, state, creatorType, failureReason, startsRemainingToday, masked } = value;
        setStatus({ mode, state, creatorType, failureReason, startsRemainingToday,
          masked: masked ? { legalName: masked.legalName, idSuffix: masked.idSuffix } : null });
      })
      .catch(() => { if (!request.signal.aborted) setStatus(null); });
    return () => request.abort();
  }, []);
  return status;
}

const startLimit = "Bạn đã bắt đầu xác minh 3 lần trong 24 giờ. Vui lòng thử lại sau.";

function statusMessage(status: IdentityStatus) {
  if (status.state === "passed" && status.masked) return `Đã xác minh: ${status.masked.legalName} (${status.masked.idSuffix})`;
  if (status.state === "pending") return "Đang chờ kết quả xác minh.";
  if (status.state === "expired") return "Phiên xác minh đã hết hạn. Vui lòng bắt đầu lại.";
  if (status.failureReason === "provider_rejected") return "Xác minh không thành công. Bạn có thể thử lại.";
  if (status.failureReason === "identity_in_use") return "Danh tính này đã được dùng cho một tài khoản creator khác.";
  return null;
}

export function CreatorIdentityStep({ status, ready, ensureApplication }: {
  status: IdentityStatus;
  ready: boolean;
  ensureApplication: () => Promise<void>;
}) {
  const [creatorType, setCreatorType] = useState<CreatorType>(status.creatorType ?? "vn_individual");
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const passed = status.state === "passed";
  const limited = !passed && (status.startsRemainingToday === 0 || startError === "start_limit");
  const message = statusMessage(status);

  async function start(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ready || starting || limited) return;
    setStarting(true);
    setStartError(null);
    try {
      await ensureApplication();
      const response = await fetch("/api/v1/creator-identity/sessions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ creatorType }),
      });
      const result = await response.json();
      if (!response.ok || typeof result.redirectUrl !== "string") throw new Error(result.error);
      window.location.assign(result.redirectUrl);
    } catch (error) {
      setStartError(error instanceof Error && error.message === "start_limit" ? "start_limit" : "unavailable");
      setStarting(false);
    }
  }

  return (
    <section className="work-surface stack" id="creator-identity" aria-labelledby="creator-identity-heading">
      <h2 id="creator-identity-heading">Xác minh danh tính</h2>
      <p>Theo Luật Thương mại điện tử, Pawket phải xác minh danh tính người bán trước khi trang và commission của bạn được hiển thị.</p>
      {message ? <StatusBanner tone={passed ? "success" : status.state === "pending" ? "info" : "warning"}><p>{message}</p></StatusBanner> : null}
      {limited ? <StatusBanner tone="warning"><p>{startLimit}</p></StatusBanner> : null}
      {startError === "unavailable" ? <StatusBanner tone="error"><p>Không thể bắt đầu xác minh lúc này. Vui lòng thử lại sau.</p></StatusBanner> : null}
      {passed ? null : (
        <form className="stack" onSubmit={start}>
          <fieldset className="choice-fieldset stack compact" disabled={starting}>
            <legend>Bạn đăng ký với tư cách</legend>
            {(Object.keys(creatorTypeLabels) as CreatorType[]).map((type) => (
              <label className="choice-row" key={type}>
                <input type="radio" name="creatorType" value={type} checked={creatorType === type} onChange={() => setCreatorType(type)} />
                {creatorTypeLabels[type]}
              </label>
            ))}
          </fieldset>
          <div className="button-row"><button type="submit" disabled={!ready || starting || limited}>Bắt đầu xác minh</button></div>
        </form>
      )}
    </section>
  );
}

export function CreatorIdentityDashboardBanner() {
  const status = useCreatorIdentityStatus();
  return status?.mode === "enabled" && status.state !== "passed" ? (
    <StatusBanner tone="warning">
      <p>Bạn cần xác minh danh tính để trang, gói commission và nhận tip được hiển thị.</p>
      <Link prefetch={false} className="text-link" href="/creator/apply">Xác minh danh tính</Link>
    </StatusBanner>
  ) : null;
}
