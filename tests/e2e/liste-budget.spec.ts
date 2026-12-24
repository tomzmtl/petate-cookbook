import { gzipSync } from "node:zlib";
import { expect, test, type APIRequestContext } from "@playwright/test";
import { addProduct } from "./catalog";
import { signIn } from "./session";

// Spec criteria 8 and 9: with 300 made-up products and 50 entries (10 of
// them in the cart), /liste weighs at most 40 KB of HTML + CSS and 100 KB of
// JS (gzip); nothing scrolls sideways at 375 px; the render time is printed
// for the task report (`npm run cpu:check` measures the CPU time in
// production).
//
// Runs in its own Playwright project, after the other phone tests (one of
// them empties the shared list). The catalog then already holds the
// inventaire budget's products, so this only tops it up to 300: the page is
// measured with at least that many, never fewer.
const PRODUCTS = 300;
const ENTRIES = 50;
const IN_CART = 10;
const KB = 1024;

test.describe.configure({ mode: "serial" });

let catalogSize = 0;

test.beforeAll(async ({ browser, baseURL }) => {
  test.setTimeout(240_000);
  const context = await browser.newContext();
  await signIn(context, baseURL!);
  const request = context.request;

  let catalog = await catalogIds(request);
  for (let i = catalog.length + 1; i <= PRODUCTS; i++) {
    // One product in three gets three variants, like Olives.
    await addProduct(
      request,
      baseURL!,
      `Article de liste ${String(i).padStart(3, "0")} assez long`,
      i % 3 === 0 ? ["format familial", "biologique", "sans sel"] : [],
    );
  }
  // The longest name allowed, as one word, with a long variant, on the
  // list, for the width check.
  const longId = await addProduct(
    request,
    baseURL!,
    "Liste-de-test-" + "x".repeat(66),
    ["variante-de-liste-au-nom-particulierement-long-sans-espace"],
  );
  catalog = await catalogIds(request);
  catalogSize = catalog.length;

  const onList = [longId, ...catalog.filter((id) => id !== longId)].slice(
    0,
    ENTRIES,
  );
  for (const [i, productId] of onList.entries()) {
    const response = await request.post("/api/liste/entrees", {
      headers: { Origin: baseURL! },
      data: { productId, variantId: null },
    });
    expect(response.status()).toBe(200);
    if (i >= ENTRIES - IN_CART) {
      const { entries } = (await response.json()) as {
        entries: { id: string; productId: string }[];
      };
      const entry = entries.find((e) => e.productId === productId)!;
      const put = await request.post(`/api/liste/entrees/${entry.id}`, {
        headers: { Origin: baseURL! },
        data: { inCart: true },
      });
      expect(put.status()).toBe(200);
    }
  }
  await context.close();
});

async function catalogIds(request: APIRequestContext): Promise<string[]> {
  const response = await request.get("/api/liste");
  expect(response.status()).toBe(200);
  const { catalog } = (await response.json()) as { catalog: { id: string }[] };
  return catalog.map((product) => product.id);
}

function gzipSize(text: string): number {
  return gzipSync(text).byteLength;
}

test.describe("liste budgets", () => {
  test.beforeEach(async ({ context, baseURL }) => {
    await signIn(context, baseURL!);
  });

  test("the list stays within 40 KB of HTML + CSS and 100 KB of JS", async ({
    page,
  }) => {
    const response = await page.request.get("/liste");
    const html = await response.text();
    expect(catalogSize).toBeGreaterThanOrEqual(PRODUCTS);

    const fetchText = async (href: string) =>
      (await page.request.get(href)).text();
    const css = await Promise.all(
      [...html.matchAll(/<link[^>]*rel="stylesheet"[^>]*href="([^"]+)"/g)].map(
        ([, href]) => fetchText(href),
      ),
    );
    // The page's module and every chunk it imports (React is one of them).
    const scripts = new Map<string, string>();
    const pending = [...html.matchAll(/<script[^>]*src="([^"]+)"/g)].map(
      ([, src]) => src,
    );
    while (pending.length > 0) {
      const src = pending.pop()!;
      if (scripts.has(src)) continue;
      const text = await fetchText(src);
      scripts.set(src, text);
      for (const [, path] of text.matchAll(
        /(?:from|import)\s*"(\.\/[^"]+)"/g,
      )) {
        pending.push(new URL(path, `http://x${src}`).pathname);
      }
    }

    const htmlAndCss =
      gzipSize(html) + css.reduce((n, c) => n + gzipSize(c), 0);
    const js = [...scripts.values()].reduce((n, s) => n + gzipSize(s), 0);
    console.log(
      `/liste, ${catalogSize} products, ${ENTRIES} entries (${IN_CART} in the cart): HTML + CSS ${(htmlAndCss / KB).toFixed(1)} KB gzip, JS ${(js / KB).toFixed(1)} KB gzip in ${scripts.size} files`,
    );
    expect(scripts.size).toBeGreaterThan(1);
    expect(htmlAndCss).toBeLessThanOrEqual(40 * KB);
    expect(js).toBeLessThanOrEqual(100 * KB);
  });

  test("nothing scrolls sideways at 375 px, search results included", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await page.goto("/liste");
    await expect(page.locator("#liste-root > [data-ready]")).toBeAttached();
    await page
      .getByLabel("Ajouter un article")
      .pressSequentially("liste-de-test");

    const { scrollWidth, clientWidth } = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
  });

  test("reports the render time of the list", async ({ page }) => {
    const timings: number[] = [];
    for (let i = 0; i < 10; i++) {
      const start = performance.now();
      const response = await page.request.get("/liste");
      await response.body();
      timings.push(performance.now() - start);
    }
    timings.sort((a, b) => a - b);
    console.log(
      `/liste, ${catalogSize} products, ${ENTRIES} entries, local preview: median ${timings[5].toFixed(1)} ms, best ${timings[0].toFixed(1)} ms (wall time, D1 included)`,
    );
  });
});
