import { defineConfig } from "tsup";

export default defineConfig({
  banner: {
    js: 'import { createRequire as createBundleRequire } from "node:module"; const require = createBundleRequire(import.meta.url);',
  },
  clean: true,
  entry: { "bootstrap-owner": "scripts/bootstrap-owner.ts", "link-owner-oidc": "scripts/link-owner-oidc.ts", "cutover-oidc": "scripts/cutover-oidc.ts", "change-oidc-issuer": "scripts/change-oidc-issuer.ts", "config-check": "scripts/config-check.ts" },
  format: ["esm"],
  noExternal: [/.*/],
  outDir: "dist/ops",
  platform: "node",
  sourcemap: true,
  splitting: false,
  target: "node24",
});
