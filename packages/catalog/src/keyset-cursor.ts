import { Buffer } from "node:buffer";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}

export function encodeTimeCursor(tag: string, at: Date, id: string): string {
  return Buffer.from(JSON.stringify([tag, at.toISOString(), id]), "utf8").toString("base64url");
}

export function decodeTimeCursor(tag: string, value: string): { at: Date; id: string } | null {
  if (typeof value !== "string") return null;
  try {
    const decoded: unknown = JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
    if (!Array.isArray(decoded) || decoded.length !== 3 || decoded[0] !== tag) return null;
    const [, timestamp, id] = decoded;
    // PostgreSQL's timestamp input has no year zero or ISO expanded-year syntax.
    if (typeof timestamp !== "string" || !/^(?!0000)[0-9]{4}-/u.test(timestamp) || !isUuid(id)) return null;
    const at = new Date(timestamp);
    if (at.toISOString() !== timestamp || encodeTimeCursor(tag, at, id) !== value) return null;
    return { at, id };
  } catch {
    return null;
  }
}
