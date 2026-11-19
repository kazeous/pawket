import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const sheet = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8");

describe("stylesheet on a dark theme", () => {
  it("maps shadcn primary to the accent and control borders to the control rule", () => {
    expect(sheet).toMatch(/--primary:\s*var\(--color-accent\);/u);
    expect(sheet).toMatch(/--primary-foreground:\s*var\(--color-accent-ink\);/u);
    expect(sheet).toMatch(/--input:\s*var\(--color-control-rule\);/u);
    expect(sheet).toMatch(/--border:\s*var\(--color-rule\);/u);
  });

  it("never uses a text token as a fill", () => {
    expect(sheet).not.toMatch(/background(-color)?:\s*var\(--color-(ink|ink-2|neutral|muted)\)/u);
    expect(sheet).not.toMatch(/border[a-z-]*:[^;]*var\(--color-ink\)/u);
  });

  it("gives published media an opaque light backing", () => {
    expect(sheet).toMatch(/\.creator-cover,\s*\.creator-avatar,\s*\.creator-showcase__media img\s*\{[^}]*background:\s*var\(--color-art-backing\);/u);
  });

  it("keeps Next's built-in error pages on the dark theme", () => {
    expect(sheet).toMatch(/html body\s*\{[^}]*background:\s*var\(--color-paper\);[^}]*color:\s*var\(--color-ink\);/u);
  });

  it("keeps autofilled text readable", () => {
    expect(sheet).toMatch(/:-webkit-autofill[^{]*\{[^}]*-webkit-text-fill-color:\s*var\(--color-ink\);[^}]*box-shadow:\s*0 0 0 100vmax var\(--color-surface-strong\) inset;/u);
  });
});
