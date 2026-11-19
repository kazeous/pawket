import type { PublicCreatorDirectoryItem } from "@pawket/catalog";
import Link from "next/link";

import { CreatorRow } from "../../ui/public/creator-row";

export function CreatorDirectory({ items, nextCursor, query }: Readonly<{
  items: readonly PublicCreatorDirectoryItem[];
  nextCursor: string | null;
  query: Readonly<{ discipline: string; handle: string }>;
}>) {
  const next = new URLSearchParams();
  if (query.discipline) next.set("discipline", query.discipline);
  if (query.handle) next.set("handle", query.handle);
  if (nextCursor) next.set("cursor", nextCursor);
  return <div className="stack">
    {items.length === 0 ? (
      <section className="work-surface"><h2>Chưa có kết quả phù hợp</h2><p>Thử một chuyên ngành hoặc tiền tố handle khác.</p></section>
    ) : (
      <ul className="creator-directory">
        {items.map((item) => <li key={item.pageId}><CreatorRow item={item} headingLevel={2} /></li>)}
      </ul>
    )}
    {nextCursor ? <Link className="button-link secondary" href={`/creators?${next.toString()}`}>Xem thêm nhà sáng tạo</Link> : null}
  </div>;
}
