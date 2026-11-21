import Link from "next/link";
import type { ReactNode } from "react";

import { AccountSessionControl } from "./account-session-control";

type ShellAction = Readonly<{ href: string; label: string }>;

export function AppShell({
  children,
  action = { href: "/sign-in", label: "Đăng nhập" },
  browse = false,
  browseCommissions = false,
  context,
  width = "wide",
}: Readonly<{
  children: ReactNode;
  action?: ShellAction | null;
  browse?: boolean;
  browseCommissions?: boolean;
  context?: string;
  width?: "wide" | "narrow";
}>) {
  return (
    <div className="site-frame">
      <header className={browse ? "site-header site-header--browse" : "site-header"}>
        <div className="site-brand">
          <Link className="wordmark" href="/" aria-label="Pawket — trang chủ">
            Pawket<span aria-hidden="true">.</span>
          </Link>
          {context ? <span className="site-context"><span aria-hidden="true"> / </span>{context}</span> : null}
        </div>
        {browse ? (
          <>
            <nav className="site-browse-nav">
              <Link href="/artworks">Tác phẩm</Link>
              {browseCommissions ? <Link href="/packages">Commission</Link> : null}
              <Link href="/creators">Nghệ sĩ</Link>
            </nav>
            <form className="site-lookup" role="search" action="/creators" method="get">
              <label className="sr-only" htmlFor="site-handle-lookup">Tìm nghệ sĩ theo handle</label>
              <input id="site-handle-lookup" name="handle" placeholder="handle" pattern="[a-z0-9\-]{1,30}" required />
              <button type="submit" className="secondary">Tìm</button>
            </form>
            <Link className="site-artist-link" href="/creator/apply">Tôi là nghệ sĩ</Link>
          </>
        ) : null}
        <AccountSessionControl action={action} />
      </header>
      <main className={width === "narrow" ? "page-shell narrow-shell" : "page-shell"}>
        {context === "Owner workspace" ? <nav className="button-row" aria-label="Điều hướng owner"><Link className="text-link" href="/admin/cases">Khiếu nại &amp; hoàn tiền</Link></nav> : null}
        {children}
      </main>
      <footer className="site-footer">
        <p>Pawket · công cụ cho nhà sáng tạo · 2026</p>
        <Link href="/help">Trợ giúp</Link>
      </footer>
    </div>
  );
}
