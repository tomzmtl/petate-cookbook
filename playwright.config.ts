import { defineConfig, devices } from "@playwright/test";

// The closest automated stand-in for Safari on the kitchen iPad: WebKit at
// 1024×768. Tests run against the built Worker (`astro preview`), because
// `astro dev` injects its own dev-only scripts.
const PORT = 4322;
// The pages used on the phone: the inventaire and the shopping list.
const PHONE = /(inventaire|liste).*\.spec\.ts$/;
// Fills the shared list with 50 entries, so it runs after the other phone
// tests (one of them empties the list), in a project of its own.
const LIST_BUDGET = /liste-budget\.spec\.ts$/;
// The e2e server's own local D1 (see tests/e2e/prepare-db.mjs).
const E2E_PERSIST_DIR = ".wrangler/e2e-state";

export default defineConfig({
  testDir: "./tests/e2e",
  forbidOnly: true,
  reporter: "list",
  use: {
    baseURL: `http://localhost:${PORT}`,
  },
  projects: [
    {
      name: "ipad-webkit",
      testIgnore: PHONE,
      use: { ...devices["iPad (gen 6) landscape"] },
    },
    {
      // The inventaire and the list are used on the phone.
      name: "iphone-webkit",
      testMatch: PHONE,
      testIgnore: LIST_BUDGET,
      use: { ...devices["iPhone 15"] },
    },
    {
      name: "iphone-list-budget",
      testMatch: LIST_BUDGET,
      dependencies: ["iphone-webkit"],
      use: { ...devices["iPhone 15"] },
    },
  ],
  webServer: {
    // prepare-db.mjs gives the run a fresh D1 of its own.
    // use-test-secrets.mjs swaps the build's copy of the local secrets for
    // made-up test ones (see that file). --ignore-lock keeps `astro preview`
    // in the foreground, so Playwright owns the server; without it, Astro
    // backgrounds itself when an agent runs it and Playwright sees it exit.
    command: `node tests/e2e/prepare-db.mjs && npm run build && node tests/e2e/use-test-secrets.mjs && npm run preview -- --port ${PORT} --ignore-lock`,
    env: { E2E_PERSIST_DIR },
    url: `http://localhost:${PORT}/`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
