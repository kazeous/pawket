import { DISCIPLINES, type Discipline } from "@pawket/catalog";
import Link from "next/link";

import { DISCIPLINE_LABELS } from "./discipline-labels";

export function DisciplineChips({ basePath, selected }: { basePath: string; selected: Discipline | null }) {
  return (
    <nav className="discipline-chips" aria-label="Lọc theo chuyên ngành">
      <Link href={basePath} aria-current={selected === null ? "page" : undefined}>Tất cả</Link>
      {DISCIPLINES.map((discipline) => (
        <Link key={discipline} href={{ pathname: basePath, query: { discipline } }}
          aria-current={discipline === selected ? "page" : undefined}>
          {DISCIPLINE_LABELS[discipline]}
        </Link>
      ))}
    </nav>
  );
}
