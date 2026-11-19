import { DISCIPLINES, type Discipline } from "@pawket/catalog";

export function parseArtworkSearch(raw: Record<string, string | string[] | undefined>):
  { discipline: Discipline | null; cursor: string | null } | null {
  if (Object.keys(raw).some((key) => key !== "discipline" && key !== "cursor")) return null;
  const { discipline, cursor } = raw;
  const selected = DISCIPLINES.find((item) => item === discipline);
  if (discipline !== undefined && selected === undefined) return null;
  if (cursor !== undefined && (typeof cursor !== "string" || !/^[A-Za-z0-9_-]{1,512}$/u.test(cursor))) return null;
  return { discipline: selected ?? null, cursor: cursor ?? null };
}

export type CreatorTab = "works" | "commissions" | "tip";

export function parseCreatorTab(value: string | string[] | undefined, available: readonly CreatorTab[]): CreatorTab {
  return available.find((tab) => tab === value) ?? "works";
}
