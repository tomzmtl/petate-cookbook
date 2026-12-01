import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

// Kept separate from astro.config.mjs so Vitest never loads Astro.
// Both projects run inside workerd, with the bindings and compatibility
// settings from wrangler.jsonc. `main` replaces the Astro entry, which only
// exists after a build. E2E tests live in tests/e2e (Playwright).
// Each test file gets its own empty D1; tests apply TEST_MIGRATIONS themselves.
const workers = () =>
  cloudflareTest(async () => ({
    main: "./tests/support/worker.ts",
    wrangler: { configPath: "./wrangler.jsonc" },
    miniflare: {
      bindings: { TEST_MIGRATIONS: await readD1Migrations("./migrations") },
    },
  }));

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
