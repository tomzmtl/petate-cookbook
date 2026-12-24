import { defineConfig, devices } from "@playwright/test";

// The closest automated stand-in for Safari on the kitchen iPad: WebKit at
// 1024×768. Tests run against the built Worker (`astro preview`), because
// `astro dev` injects its own dev-only scripts.
const PORT = 4322;
// The pages used on the phone: the inventaire and the shopping list.
const PHONE = /(inventaire|liste).*\.spec\.ts$/;
// The read mode of a recipe runs on the iPad and on the phone.
const READING = /lecture\.spec\.ts$/;
// Fills the shared list with 50 entries, so it runs after the other phone
// tests (one of them empties the list), in a project of its own.
const LIST_BUDGET = /liste-budget\.spec\.ts$/;
// "Add to list" on the iPad: starts each test from an empty list, so it runs
// alone, after every other test that uses the list.
const RECIPE_LIST = /recettes-ajout\.spec\.ts$/;
// The recipe editor is made for a PC, so its tests need a PC's window and a
// mouse, which the iPad project doesn't have.
const EDITOR = /editeur\.spec\.ts$/;
const EDITOR_BUDGET = /editeur-budget\.spec\.ts$/;
// The layout of the editor in the owner's browser on the PC. Saves nothing.
const EDITOR_CHROME = /editeur-chrome\.spec\.ts$/;
const ANY_EDITOR = /editeur.*\.spec\.ts$/;
// Runs `cpu:check` against the site, and compares the database before and after
// it, so no other test may use the site then.
const CPU_CHECK = /cpu-check\.spec\.ts$/;
// Reads a catalog made by `import:catalog`, on a server and a D1 of its own:
// the imported list entries would be in the way of the other list tests.
const IMPORT = /import\.spec\.ts$/;
const IMPORT_PORT = 4323;
// The e2e server's own local D1 (see tests/e2e/prepare-db.mjs).
const LOCAL_STATE_DIR = ".wrangler/e2e-state";
// The one that tests/e2e/prepare-import.mjs makes.
const IMPORT_STATE_DIR = ".wrangler/e2e-import/data/d1";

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
      testIgnore: [PHONE, IMPORT, RECIPE_LIST, ANY_EDITOR, CPU_CHECK],
      use: { ...devices["iPad (gen 6) landscape"] },
    },
    {
      // The inventaire and the list are used on the phone, and the read mode
      // works there too.
      name: "iphone-webkit",
      testMatch: [PHONE, READING],
      testIgnore: LIST_BUDGET,
      use: { ...devices["iPhone 15"] },
    },
    {
      name: "iphone-list-budget",
      testMatch: LIST_BUDGET,
      dependencies: ["iphone-webkit"],
      use: { ...devices["iPhone 15"] },
    },
    {
      name: "ipad-recipe-list",
      testMatch: RECIPE_LIST,
      dependencies: ["iphone-list-budget"],
      use: { ...devices["iPad (gen 6) landscape"] },
    },
    {
      // Publishes recipes, and the iPad tests read the list of the published
      // ones, so it runs after them.
      name: "desktop-safari",
      testMatch: EDITOR,
      dependencies: ["ipad-webkit"],
      use: { ...devices["Desktop Safari"] },
    },
    {
      // Needs the large catalog that the list's budget leaves. The editor's
      // other tests run before it, so they aren't measured with it.
      name: "desktop-editor-budget",
      testMatch: EDITOR_BUDGET,
      dependencies: ["iphone-list-budget", "desktop-safari"],
      use: { ...devices["Desktop Safari"] },
    },
    {
      name: "desktop-chrome",
      testMatch: EDITOR_CHROME,
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "cpu-check",
      testMatch: CPU_CHECK,
      dependencies: [
        "ipad-recipe-list",
        "desktop-editor-budget",
        "desktop-chrome",
      ],
    },
    {
      name: "iphone-import",
      testMatch: IMPORT,
      use: {
        ...devices["iPhone 15"],
        baseURL: `http://localhost:${IMPORT_PORT}`,
      },
    },
  ],
  // Playwright starts these one after the other, each when the one before
  // answers, so the second can serve the build of the first.
  webServer: [
    {
      // prepare-db.mjs gives the run a fresh D1 of its own.
      // check-safari15.mjs stops a build that the kitchen iPad can't read.
      // use-test-secrets.mjs swaps the build's copy of the local secrets for
      // made-up test ones (see that file). --ignore-lock keeps `astro preview`
      // in the foreground, so Playwright owns the server; without it, Astro
      // backgrounds itself when an agent runs it and Playwright sees it exit.
      command: `node tests/e2e/prepare-db.mjs && npm run build && node scripts/check-safari15.mjs && node tests/e2e/use-test-secrets.mjs && npm run preview -- --port ${PORT} --ignore-lock`,
      env: { LOCAL_STATE_DIR },
      url: `http://localhost:${PORT}/`,
      reuseExistingServer: false,
      timeout: 120_000,
    },
    {
      command: `node tests/e2e/prepare-import.mjs && npm run preview -- --port ${IMPORT_PORT} --ignore-lock`,
      env: { LOCAL_STATE_DIR: IMPORT_STATE_DIR },
      url: `http://localhost:${IMPORT_PORT}/`,
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
});
