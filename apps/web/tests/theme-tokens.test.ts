import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("../../../tokens.css", import.meta.url), "utf8");

function token(name: string): string {
  const value = new RegExp(`^\\s*--${name}:\\s*([^;]+);`, "mu").exec(css)?.[1];
  if (value === undefined) throw new Error(`Missing token --${name}`);
  return value.trim();
}

function hex(name: string): string {
  const value = token("color-" + name);
  expect(value).toMatch(/^#[0-9a-f]{6}$/u);
  return value;
}

function luminance(color: string): number {
  function linearChannel(offset: number): number {
    const channel = Number.parseInt(color.slice(offset, offset + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  }
  return 0.2126 * linearChannel(1) + 0.7152 * linearChannel(3) + 0.0722 * linearChannel(5);
}

function contrast(a: string, b: string): number {
  const first = luminance(a);
  const second = luminance(b);
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

describe("Đêm studio tokens", () => {
  it("declares a dark colour scheme", () => {
    expect(css).toMatch(/color-scheme:\s*dark;/u);
    expect(css).not.toMatch(/color-scheme:\s*light/u);
  });

  it.each([
    ["ink", "paper"], ["ink", "surface"], ["ink", "surface-strong"], ["ink", "paper-2"], ["ink", "accent-soft"],
    ["ink-2", "surface"], ["neutral", "surface"],
    ["muted", "paper"], ["muted", "surface"], ["muted", "surface-strong"], ["muted", "paper-2"], ["muted", "paper-3"],
    ["accent", "paper"], ["accent", "surface"], ["accent", "surface-strong"], ["accent", "paper-2"],
    ["accent-ink", "accent"], ["accent-ink", "accent-strong"],
    ["success", "surface"], ["success", "success-soft"],
    ["warning", "surface"], ["warning", "warning-soft"],
    ["error", "surface"], ["error", "error-soft"], ["paper", "error"],
  ])("%s on %s reads at 4.5:1 or better", (fg, bg) => {
    expect(contrast(hex(fg), hex(bg))).toBeGreaterThanOrEqual(4.5);
  });

  it.each([
    ["control-rule", "paper"], ["control-rule", "surface"], ["control-rule", "surface-strong"], ["control-rule", "paper-2"],
    ["focus", "paper"], ["focus", "surface"], ["focus", "surface-strong"],
  ])("%s against %s is visible at 3:1 or better", (fg, bg) => {
    expect(contrast(hex(fg), hex(bg))).toBeGreaterThanOrEqual(3);
  });

  it("keeps the anchors the owner approved", () => {
    expect(hex("paper")).toBe("#0f1015");
    expect(hex("surface")).toBe("#191b23");
    expect(hex("accent")).toBe("#ffc94a");
    expect(hex("accent-ink")).toBe("#1a1505");
    expect(hex("art-backing")).toBe("#f3f4f8");
  });

  it("uses the new radii and drops unused tokens", () => {
    expect(token("radius-control")).toBe("0.625rem");
    expect(token("radius-surface")).toBe("0.875rem");
    expect(css).not.toMatch(/--color-warm/u);
  });
});

describe("display font", () => {
  it("is Space Grotesk with the body font as fallback", () => {
    expect(token("font-display")).toBe('"Space Grotesk", "Be Vietnam Pro", sans-serif');
  });

  it("ships Vietnamese glyph files for both weights", () => {
    const files = readdirSync(path.resolve(import.meta.dirname, "../node_modules/@fontsource/space-grotesk/files"));
    for (const weight of [500, 700]) {
      expect(files.some((file) => file.includes(`vietnamese-${weight}-normal`))).toBe(true);
    }
  });

  it("is the only display font the root layout loads", () => {
    const layout = readFileSync(path.resolve(import.meta.dirname, "../src/app/layout.tsx"), "utf8");
    expect(layout).toContain('import "@fontsource/space-grotesk/500.css";');
    expect(layout).toContain('import "@fontsource/space-grotesk/700.css";');
    expect(layout).not.toContain("@fontsource/chivo");
  });

  it("asks for no weight the font does not have", () => {
    const sheet = readFileSync(path.resolve(import.meta.dirname, "../src/app/globals.css"), "utf8");
    expect(sheet).not.toMatch(/font-weight:\s*(800|900)/u);
  });
});
