# Increment 11 R1 — "Đêm studio" re-theme: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

Status: **approved by the owner on 2026-11-14**, with the instruction not to start implementation yet ("duyệt plan nhưng
chưa bắt đầu triển khai"). Built 2026-11-19 on `claude/i11-r1-retheme`: Tasks 1–4 by Codex, reviewed, verified and committed
by Claude; Task 5 by Claude. Two deviations, recorded in the commits: Task 2's dependency swap ran outside Codex's sandbox, and
Task 5 added a fix for Next's built-in 404 page, which stayed white for light-scheme visitors.

**Goal:** Turn every existing Pawket screen to the approved dark "Đêm studio" identity (amber accent, Space Grotesk
display font) by changing tokens and the few rules that assume a light theme, with layouts and behaviour untouched.

**Architecture:** All colour already flows through `tokens.css`; shadcn semantic variables are mapped onto those tokens
at the end of `apps/web/src/app/globals.css`. R1 changes token values, remaps three shadcn variables, fixes the legacy
rules that would invert or vanish on dark, and puts both QR codes on an explicit white plate. No route, component
structure, query or copy changes.

**Tech Stack:** Next.js 16 App Router, Tailwind v4, shadcn (Base UI, `base-nova`), `@fontsource`, Vitest, Playwright
with axe, pnpm 11 via Corepack.

**Spec:** `docs/plans/2026-11-14-increment-11-artist-platform-redesign-design.md` (sections 6.1, 6.9, 6.12, 6.13).
R2 and R3 get their own plans after R1 merges, using what R1 built.

## Global Constraints

- Behaviour of money, dispute and trust flows does not change. No route, copy, query or component structure changes.
- No switch is enabled or changed. No environment variable is added.
- `color-scheme: dark`. The site does not follow the OS colour scheme and has no toggle.
- Text contrast at least 4.5:1; input and control boundaries at least 3:1 against their background; the focus ring is
  visible on dark surfaces and on amber fills.
- Primary action is an amber fill (`#ffc94a`) with dark text (`#1a1505`).
- The QR stays black on white with a four-module quiet zone. The QR payload and the exact-text fallback are untouched.
- Display font is Space Grotesk (500, 700), self-hosted through `@fontsource`; body stays Be Vietnam Pro. Vietnamese
  glyph coverage is mandatory.
- Email templates are not re-themed (spec non-goal).
- UI copy stays Vietnamese and unchanged; this plan and code comments are English.
- Before writing any Next.js code read the relevant guide in `apps/web/node_modules/next/dist/docs/`
  (`apps/web/AGENTS.md`).
- Owner's working pattern: implementers make no git writes; the reviewing session runs the suites and commits. Where a
  step says "Commit", the reviewing session does it.
- Work on branch `claude/i11-r1-retheme`, cut from `main` after the spec branch (`claude/i11-redesign-spec`) has merged.
  A push may deploy; never use `gh pr merge --auto`; run
  gitleaks before the first push.
- Browser suites run outside any sandbox, with the environment of the `browser` job in
  `.github/workflows/verify.yml`. `pnpm test:ui-regression` is not in CI and is run locally on Windows.

## Review Focus

1. A visitor whose OS is in light mode: the site must still be dark and legible. Pinned in Task 3 (body background
   asserted under the suite's `colorScheme: "light"`).
2. Artwork or an avatar with a transparent background (derivatives are WebP with alpha): it must not disappear into a
   dark surface. Pinned in Task 3 (media backing rule).
3. A keyboard user focusing an amber primary button: the ring must differ from the button. Pinned in Task 3
   (focused primary button outline colour).
4. A message on a tinted background (error, success, warning banners and invalid fields): it must stay readable.
   Pinned in Task 1 (contrast pairs on the soft backgrounds).
5. Browser autofill on the register and password forms: filled text must stay readable on dark. Pinned in Task 3
   (autofill rule).

---

### Task 1: Dark token values and the contrast gate

**Files:**
- Modify: `tokens.css` (repository root): header comment lines 1–6, colour block lines 9–35, radii lines 62–63
- Modify: `apps/worker/src/security-email-html.ts:19` (comment only)
- Test: `apps/web/tests/theme-tokens.test.ts` (new)

**Interfaces:**
- Produces: the token names and values below. Later tasks rely on the new tokens `--color-control-rule`,
  `--color-accent-strong` and `--color-art-backing`, and on `--color-warm` / `--color-warm-soft` no longer existing.

- [ ] **Step 1: Write the failing test**

`apps/web/tests/theme-tokens.test.ts` reads `../../../tokens.css` as text into `css`. Helpers: `token(name)` returns the value of
`--<name>` or throws; `hex(name)` returns `token("color-" + name)` after asserting it matches `/^#[0-9a-f]{6}$/u`;
`contrast(a, b)` is the WCAG 2 relative-luminance contrast ratio of two hex colours.

```ts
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
```

- [ ] **Step 2: Run it and see it fail**

Run: `corepack pnpm vitest run --config vitest.config.ts apps/web/tests/theme-tokens.test.ts`
Expected: FAIL (the first failure is the colour-scheme assertion; current tokens are `oklch(...)` and `light`).

- [ ] **Step 3: Replace the colour and radius values in `tokens.css`**

Keep every existing token name. Set `color-scheme: dark`. Values:

| Token | Value | Token | Value |
|---|---|---|---|
| `--color-paper` | `#0f1015` | `--color-accent` | `#ffc94a` |
| `--color-paper-2` | `#242733` | `--color-accent-strong` (new) | `#ffd978` |
| `--color-paper-3` | `#2c303b` | `--color-accent-soft` | `#3a3212` |
| `--color-surface` | `#191b23` | `--color-accent-ink` | `#1a1505` |
| `--color-surface-strong` | `#20232d` | `--color-success` | `#6fd08c` |
| `--color-ink` | `#f3f4f8` | `--color-success-soft` | `#15301f` |
| `--color-ink-2` | `#e1e4ec` | `--color-warning` | `#ff9d57` |
| `--color-neutral` | `#c3c8d8` | `--color-warning-soft` | `#3a2413` |
| `--color-muted` | `#9ba1b3` | `--color-error` | `#ff7b7b` |
| `--color-rule` | `#343947` | `--color-error-soft` | `#3b1a1d` |
| `--color-rule-2` | `#2a2e3a` | `--color-focus` | `#9cc2ff` |
| `--color-control-rule` (new) | `#737a90` | `--color-art-backing` (new) | `#f3f4f8` |
| `--color-overlay` | `rgb(5 6 10 / 0.72)` | `--color-shadow` | `rgb(0 0 0 / 0.45)` |

Delete `--color-warm` and `--color-warm-soft` (no usage anywhere under `apps/` or `packages/`). Set
`--radius-control: 0.625rem` and `--radius-surface: 0.875rem`. Rewrite the header comment to describe the new theme
(vibe "Đêm studio", page `#0f1015`, accent `#ffc94a`, display Space Grotesk) and drop claims it can no longer make.
If a value has to move to pass a test, move the value, not the threshold, and keep the five anchors.

- [ ] **Step 4: Correct the stale comment in `apps/worker/src/security-email-html.ts:19`**

It says the hex values approximate the tokens in `tokens.css`. Replace it with one line stating that emails keep the
earlier light palette on purpose (Increment 11 non-goal). Change no value.

- [ ] **Step 5: Run the test and the unit suite**

Run: `corepack pnpm vitest run --config vitest.config.ts apps/web/tests/theme-tokens.test.ts` — Expected: PASS.
Run: `corepack pnpm test` — Expected: PASS.

- [ ] **Step 6: Commit** — `feat(ui): dark Đêm studio token values with a contrast gate`

---

### Task 2: Space Grotesk as the display font

**Files:**
- Modify: `apps/web/package.json`, `pnpm-lock.yaml` (add `@fontsource/space-grotesk`, remove `@fontsource/chivo`)
- Modify: `apps/web/src/app/layout.tsx:3-5`
- Modify: `tokens.css` (`--font-display`)
- Modify: `apps/web/src/app/globals.css` (heading `line-height` near line 99; `font-weight: 800` near lines 267 and 602)
- Test: `apps/web/tests/theme-tokens.test.ts`

**Interfaces:**
- Consumes: `token()` from Task 1's test file.
- Produces: `--font-display: "Space Grotesk", "Be Vietnam Pro", sans-serif`.

- [ ] **Step 1: Add the failing tests**

```ts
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
```

- [ ] **Step 2: Run and see them fail** — same command as Task 1. Expected: four failures in `display font`.

- [ ] **Step 3: Swap the dependency**

Run: `corepack pnpm --filter @pawket/web add --save-exact @fontsource/space-grotesk@5`
Run: `corepack pnpm --filter @pawket/web remove @fontsource/chivo`
Run: `corepack pnpm licenses:validate` — Expected: exits 0.

- [ ] **Step 4: Update `layout.tsx`, the token and the stylesheet**

Replace the three Chivo imports with the two Space Grotesk imports. Set `--font-display` as above. In `globals.css`
change both `font-weight: 800` to `700`, and the shared `h1`–`h3` `line-height` from `1.05` to `1.12` (stacked
Vietnamese diacritics need the room in this face).

- [ ] **Step 5: Run the tests** — Expected: PASS. Run `corepack pnpm typecheck` — Expected: PASS.

- [ ] **Step 6: Commit** — `feat(ui): Space Grotesk display font`

---

### Task 3: Legacy rules and the shadcn mapping on dark

**Files:**
- Modify: `apps/web/src/app/globals.css` — the unlayered button rules (lines ~125–181), the input rules (~183–245),
  `.work-surface` (~432), the sticky aside rule (~816), `.step-up-dialog` (~1034), the hover block (~1142–1160), the
  media rules (~1464–1479), and the shadcn `:root` block at the end of the file
- Test: `apps/web/tests/theme-stylesheet.test.ts` (new, Vitest)
- Test: `apps/web/tests/ui-foundation.playwright.ts`, `apps/web/tests/ui-regression.playwright.ts` (add assertions)

**Interfaces:**
- Consumes: Task 1 tokens `--color-control-rule`, `--color-accent-strong`, `--color-art-backing`.
- Produces: nothing later R1 tasks call.

- [ ] **Step 1: Write the failing stylesheet test**

`theme-stylesheet.test.ts` reads `../src/app/globals.css` as text into `sheet`.

```ts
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

  it("keeps autofilled text readable", () => {
    expect(sheet).toMatch(/:-webkit-autofill[^{]*\{[^}]*-webkit-text-fill-color:\s*var\(--color-ink\);[^}]*box-shadow:\s*0 0 0 100vmax var\(--color-surface-strong\) inset;/u);
  });
});
```

- [ ] **Step 2: Add the failing browser assertions**

In `ui-foundation.playwright.ts`, after `await expect(name).toBeVisible();`:

```ts
await expect(page.locator("body")).toHaveCSS("background-color", "rgb(15, 16, 21)");
await expect(name).toHaveCSS("border-top-color", "rgb(115, 122, 144)");
const primary = page.getByRole("button", { name: "Xem hộp thoại" });
await expect(primary).toHaveCSS("background-color", "rgb(255, 201, 74)");
await expect(primary).toHaveCSS("color", "rgb(26, 21, 5)");
```

Further down, directly after the existing `await trigger.focus();` (keyboard input has already happened by then, so
the script focus shows the focus ring):

```ts
await expect(trigger).toHaveCSS("outline-style", "solid");
await expect(trigger).toHaveCSS("outline-color", "rgb(156, 194, 255)");
```

In `ui-regression.playwright.ts`, in the home test before `snapshot(page, \`home-${width}\`)`:

```ts
const legacyPrimary = page.getByRole("link", { name: "Mở hồ sơ creator" });
await expect(legacyPrimary).toHaveCSS("background-color", "rgb(255, 201, 74)");
await expect(legacyPrimary).toHaveCSS("color", "rgb(26, 21, 5)");
```

- [ ] **Step 3: Run and see them fail**

Run: `corepack pnpm vitest run --config vitest.config.ts apps/web/tests/theme-stylesheet.test.ts` — Expected: FAIL (4).
Run: `corepack pnpm --filter @pawket/web build` then
`corepack pnpm test:ui-regression -g "reviewed Base UI components"` — Expected: FAIL at the input border colour
(after Task 1 `--input` still points at `--color-rule` and the shadcn primary at ink).

- [ ] **Step 4: Change the rules**

| Rule | Change |
|---|---|
| Unlayered `button`, `.button-link` | `border-color` and `background` → `var(--color-accent)`; `color` → `var(--color-accent-ink)` |
| `.secondary` | `border-color: var(--color-control-rule)`; keeps transparent background and ink text |
| `button.danger` | adds `color: var(--color-paper)` |
| Primary hover (hover block) | `border-color` and `background` → `var(--color-accent-strong)`; `color: var(--color-accent-ink)` |
| Unlayered `input`, `select`, `textarea` | `border` colour → `var(--color-control-rule)` |
| `.work-surface`, sticky aside (~816) | `border-top: var(--rule-thin) solid var(--color-rule)` |
| `.step-up-dialog` | `border` colour → `var(--color-rule)`; its amber top border stays |
| `.creator-cover`, `.creator-avatar`, `.creator-showcase__media img` | one shared rule adding `background: var(--color-art-backing)` |
| New, after the input rules | `input:-webkit-autofill, textarea:-webkit-autofill, select:-webkit-autofill { -webkit-text-fill-color: var(--color-ink); box-shadow: 0 0 0 100vmax var(--color-surface-strong) inset; }` |
| shadcn `:root` block | `--primary: var(--color-accent)`; `--primary-foreground: var(--color-accent-ink)`; `--input: var(--color-control-rule)`; the rest unchanged |

Secondary, quiet, disabled and sign-out hover rules keep their current token references. Change nothing else.

- [ ] **Step 5: Run the tests**

Run the Vitest file — Expected: PASS. Rebuild, then
`corepack pnpm test:ui-regression -g "reviewed Base UI components"` — Expected: PASS at 375 and 1440.
(The home test still fails on its snapshot until Task 5; its two new colour assertions must pass.)

- [ ] **Step 6: Commit** — `feat(ui): legacy rules and shadcn mapping for the dark theme`

---

### Task 4: Both QR codes on a white plate with a quiet zone

Today `tip-qr.tsx` relies on the library's default colours, and the refund QR in `refund-panel.tsx:57` has no margin,
so on a dark page its modules would touch the page background and may not scan.

**Files:**
- Create: `apps/web/src/ui/payments/transfer-qr.tsx`
- Modify: `apps/web/src/ui/tips/tip-qr.tsx`, `apps/web/src/ui/resolutions/refund-panel.tsx:57`
- Test: `apps/web/tests/transfer-qr.test.tsx` (new, Vitest)

**Interfaces:**
- Produces: `export function TransferQr({ payload, title, size, className }: Readonly<{ payload: string; title: string; size: number; className?: string }>)`
  in a `"use client"` file, rendering `QRCodeSVG` with `value={payload}`, `level="M"`, `marginSize={4}`,
  `bgColor="#FFFFFF"`, `fgColor="#000000"`, `role="img"`.

- [ ] **Step 1: Write the failing test**

```tsx
describe("TransferQr", () => {
  const svg = renderToStaticMarkup(<TransferQr payload="00020101021238" title="Mã thử nghiệm" size={224} />);

  it("is black on white regardless of the page theme", () => {
    expect(svg).toContain('fill="#FFFFFF"');
    expect(svg).toContain('fill="#000000"');
  });

  it("keeps a four-module quiet zone", () => {
    const bare = renderToStaticMarkup(createElement(QRCodeSVG, { value: "00020101021238", level: "M", marginSize: 0 }));
    const side = (markup: string) => Number(/viewBox="0 0 (\d+) \d+"/u.exec(markup)![1]);
    expect(side(svg)).toBe(side(bare) + 8);
  });

  it("carries its title and no external reference", () => {
    expect(svg).toContain("<title>Mã thử nghiệm</title>");
    expect(svg).not.toMatch(/<(?:image|script|foreignObject)\b|\b(?:href|src)=/u);
  });
});
```

- [ ] **Step 2: Run and see it fail** — Expected: FAIL (module `@/ui/payments/transfer-qr` not found).

- [ ] **Step 3: Implement `TransferQr`, then use it**

`tip-qr.tsx` keeps its default export and props and returns
`<TransferQr payload={payload} title="VietQR chuyển khoản trực tiếp cho nghệ sĩ" size={240} className="h-auto max-w-full" />`.
`refund-panel.tsx` replaces its `QRCodeSVG` with
`<TransferQr payload={revealed.qrPayload} title="Mã QR chuyển hoàn tiền" size={224} />` and drops the unused import.
Titles, sizes and payloads are exactly today's.

- [ ] **Step 4: Run the tests**

Run: `corepack pnpm vitest run --config vitest.config.ts apps/web/tests/transfer-qr.test.tsx apps/web/tests/vietqr-rendering.test.ts`
Expected: PASS. Run `corepack pnpm lint` and `corepack pnpm typecheck` — Expected: PASS.

- [ ] **Step 5: Commit** — `fix(ui): QR codes keep a white plate and quiet zone on the dark theme`

---

### Task 5: Snapshots, full verification, owner pass, records

**Files:**
- Modify: `apps/web/tests/ui-regression-snapshots/win32/*.png` (21 files)
- Modify: any rule found failing below (same files as Task 3), each with its own small commit
- Modify: `docs/progress/current-status.md`, `docs/plans/current-plan.md`

- [ ] **Step 1: Static checks and unit tests**

Run: `corepack pnpm lint`, `corepack pnpm typecheck`, `corepack pnpm test` — Expected: all PASS.

- [ ] **Step 2: Regenerate the visual snapshots**

Run: `corepack pnpm --filter @pawket/web build` then `corepack pnpm test:ui-regression --update-snapshots`.
Check: `git status --short apps/web/tests/ui-regression-snapshots` lists all 21 PNG files as modified and no new file.
If no file changed, stop and report; do not edit `updateSnapshots` in the config.
Run: `corepack pnpm test:ui-regression` — Expected: PASS with no update flag.

- [ ] **Step 3: Review every regenerated snapshot by eye**

Open all 21 images. Each must show: dark page, readable text, amber primary action, visible input borders, visible
focus ring in the two `sign-in-focus` images, no clipped Vietnamese diacritics in headings, no horizontal overflow at
375. Anything wrong is fixed in the stylesheet and the snapshot regenerated; a snapshot is never accepted with a known
defect.

- [ ] **Step 4: Run every browser suite**

Run: `corepack pnpm test:browser`, `corepack pnpm test:browser:increment-four`,
`corepack pnpm test:browser:auth-sso`, `corepack pnpm test:browser:increment-five`,
`corepack pnpm test:browser:increment-six` — Expected: all PASS.
An axe contrast violation names its selector: fix that rule's colour through a token (never by lowering a threshold
or excluding the node), add the failing pair to `theme-tokens.test.ts` if it is a token pair, and rerun.

- [ ] **Step 5: Integration suite** — `corepack pnpm test:integration` — Expected: PASS (R1 touches no server code).

- [ ] **Step 6: Owner visual pass on a local production build**

Screens, each at 375 and 1440: sign-in; security settings; creator application; creator workspace; package workbench;
buyer order detail with the payment instruction and QR; creator order detail; tip form, payment page and receipt;
dispute and refund panels including the refund QR; owner queues and a case; help and one policy; notifications.
The owner scans one tip QR and the refund QR with a banking app. Record the result and any change requests in the
pull request. This step is the owner's; the reviewing session prepares the build and the list.

- [ ] **Step 7: Records and pull request**

Update `docs/progress/current-status.md` (Increment 11 row and next actions) and `docs/plans/current-plan.md` (R1 state).
Run gitleaks over the branch, push `claude/i11-r1-retheme`, open the pull request. Merging is the owner's step; a merge
to `main` deploys, and the usual health and revision check follows.

- [ ] **Step 8: Commit** — `test(ui): regenerate visual snapshots for the dark theme` and `docs: record Increment 11 R1`
