import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

// Kept separate from astro.config.mjs so Vitest never loads Astro.
// Both projects run inside workerd, with the bindings and compatibility
// settings from wrangler.jsonc. `main` replaces the Astro entry, which only
// exists after a build. E2E tests live in tests/e2e (Playwright).
const workers = () =>
  cloudflareTest({
    main: "./tests/support/worker.ts",
    wrangler: { configPath: "./wrangler.jsonc" },
  });

export default defineConfig({
  test: {
    projects: [
      {
        plugins: [workers()],
        test: { name: "unit", include: ["tests/unit/**/*.test.ts"] },
      },
      {
        plugins: [workers()],
        test: {
          name: "integration",
          include: ["tests/integration/**/*.test.ts"],
        },
      },
    ],
  },
});
