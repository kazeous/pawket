import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";

const compose = readFileSync(new URL("../../../compose.prod.yaml", import.meta.url), "utf8").replace(/\r\n/gu, "\n");
const service = (name: string) => { const start = compose.indexOf(`\n  ${name}:\n`); const next = compose.slice(start + 1).search(/\n  [a-z][a-z0-9-]*:\n/u); return compose.slice(start, next < 0 ? undefined : start + 1 + next); };

describe("production compose for commission resolution", () => {
  // Full switch-on (owner decision 2026-11-21). R31: resolution never runs apart from fulfilment.
  test.each(["web", "worker"])("runs %s resolution enabled together with fulfilment", (name) => {
    expect(/^      COMMISSION_RESOLUTION_MODE: enabled$/mu.test(service(name))).toBe(true);
    expect(/^      COMMISSION_FULFILLMENT_MODE: enabled$/mu.test(service(name))).toBe(true);
  });
});
