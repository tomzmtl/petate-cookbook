import { gzipSync } from "node:zlib";
import { expect, test, type Page } from "@playwright/test";
import { addProduct } from "./catalog";
import { signIn } from "./session";

// The size budget of the recipe editor (spec/SPEC-recipe-editor.md,
// "Budgets"), gzip, on the built site: 40 KB of HTML and CSS, and 120 KB of
// JavaScript, with 300 products and a recipe with 30 ingredients and 20 steps
// (prepare-db.mjs makes it). The times are printed for the report
// (`npm run cpu:check` measures the CPU time in production).
//
// Runs in its own Playwright project, after the list's budget: the catalog then
// holds its products already, so this only tops it up to 300.
const PRODUCTS = 300;
const KB = 1024;
const RECIPE = "/editeur/b0d6e700-0000-4000-8000-000000003001";
/** Saved over and over for its time, so it is a copy of its own. */
const COPY = "b0d6e700-0000-4000-8000-00000000c0b1";

test.describe.configure({ mode: "serial" });

let catalogSize = 0;

test.beforeAll(async ({ browser, baseURL }) => {
  test.setTimeout(240_000);
  const context = await browser.newContext();
  await signIn(context, baseURL!);
  const { request } = context;
  const count = async () => {
    const response = await request.get("/api/liste");
    expect(response.status()).toBe(200);
    const { catalog } = (await response.json()) as { catalog: unknown[] };
    return catalog.length;
  };
  for (let i = (await count()) + 1; i <= PRODUCTS; i++) {
    // One product in three gets three variants, as for the list's budget.
    await addProduct(
      request,
      baseURL!,
      `Article d’éditeur ${String(i).padStart(3, "0")} assez long`,
      i % 3 === 0 ? ["format familial", "biologique", "sans sel"] : [],
    );
  }
  catalogSize = await count();
  await context.close();
});

test.beforeEach(async ({ context, baseURL }) => {
  await signIn(context, baseURL!);
});

test("the editor stays within 40 KB of HTML + CSS and 120 KB of JS", async ({
  page,
}) => {
  expect(catalogSize).toBeGreaterThanOrEqual(PRODUCTS);
  // What the browser itself loads, so no way to import a file is missed.
  const loaded: string[] = [];
  page.on("request", (request) => {
    if (request.resourceType() === "script") loaded.push(request.url());
  });
  await page.goto(RECIPE);
  await expect(page.locator(".recipe-editor[data-ready]")).toBeAttached();
  await expect(
    page.getByRole("combobox", { name: /^Ingrédient \d+$/ }),
  ).toHaveCount(30);
  await expect(page.getByRole("textbox", { name: /^Étape \d+$/ })).toHaveCount(
    20,
  );

  const html = await text(page, RECIPE);
  const styles = [
    ...html.matchAll(/<link[^>]*rel="stylesheet"[^>]*href="([^"]+)"/g),
  ].map(([, href]) => href);
  const htmlAndCss = gzipSize(html) + (await weigh(page, styles));
  const scripts = [...new Set(loaded)];
  const js = await weigh(page, scripts);
  console.log(
    `/editeur, ${catalogSize} products, 30 ingredients, 20 steps: HTML + CSS ${(htmlAndCss / KB).toFixed(1)} KB gzip, JS ${(js / KB).toFixed(1)} KB gzip in ${scripts.length} files`,
  );
  // React and the page's own code at least.
  expect(js).toBeGreaterThan(50 * KB);
  expect(htmlAndCss).toBeLessThanOrEqual(40 * KB);
  expect(js).toBeLessThanOrEqual(120 * KB);
});

test("reports the time of the page and of a save", async ({
  page,
  baseURL,
}) => {
  const pages = await times(async () => {
    const response = await page.request.get(RECIPE);
    expect(response.status()).toBe(200);
    await response.body();
  });

  let version: number | null = null;
  const saves = await times(async () => {
    const response = await page.request.post(`/api/recettes/${COPY}`, {
      headers: { Origin: baseURL! },
      data: {
        version,
        name: "Copie de budget",
        slug: "copie-de-budget",
        draft: true,
        steps: Array.from({ length: 20 }, (_, i) => `Étape ${i + 1}. Remuer.`),
        lines: Array.from({ length: 30 }, (_, i) => ({
          quantity: i + 1.5,
          unit: "g",
          unitWord: null,
          productId: `b0d6e700-0000-4000-8000-${String(1001 + i).padStart(12, "0")}`,
          variantId: null,
          label: null,
          note: "coupé en petits morceaux",
        })),
      },
    });
    expect(response.status(), await response.text()).toBe(200);
    ({ version } = (await response.json()) as { version: number });
  });
  const removed = await page.request.post(`/api/recettes/${COPY}/supprimer`, {
    headers: { Origin: baseURL! },
  });
  expect(removed.status()).toBe(200);

  for (const [what, timings] of [
    ["page", pages],
    ["save", saves],
  ] as const) {
    console.log(
      `/editeur, ${catalogSize} products, local preview, ${what}: median ${timings[5].toFixed(1)} ms, best ${timings[0].toFixed(1)} ms (wall time, D1 included)`,
    );
  }
});

/** Ten times in ms, the best one first. */
async function times(run: () => Promise<void>): Promise<number[]> {
  const timings: number[] = [];
  for (let i = 0; i < 10; i++) {
    const start = performance.now();
    await run();
    timings.push(performance.now() - start);
  }
  return timings.sort((a, b) => a - b);
}

async function text(page: Page, href: string): Promise<string> {
  const response = await page.request.get(href);
  expect(response.status(), href).toBe(200);
  return response.text();
}

async function weigh(page: Page, hrefs: string[]): Promise<number> {
  let total = 0;
  for (const href of hrefs) total += gzipSize(await text(page, href));
  return total;
}

function gzipSize(content: string): number {
  return gzipSync(content).byteLength;
}
