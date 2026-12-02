import { defineConfig, devices } from "@playwright/test";

// The closest automated stand-in for Safari on the kitchen iPad: WebKit at
// 1024×768. Tests run against the built Worker (`astro preview`), because
// `astro dev` injects its own dev-only scripts.
const PORT = 4322;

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
      use: { ...devices["iPad (gen 6) landscape"] },
    },
  ],
  webServer: {
    // use-test-secrets.mjs swaps the build's copy of the local secrets for
    // made-up test ones (see that file). --ignore-lock keeps `astro preview`
    // in the foreground, so Playwright owns the server; without it, Astro
    // backgrounds itself when an agent runs it and Playwright sees it exit.
    command: `npm run build && node tests/e2e/use-test-secrets.mjs && npm run preview -- --port ${PORT} --ignore-lock`,
    url: `http://localhost:${PORT}/`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
