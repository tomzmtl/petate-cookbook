import { gzipSync } from "node:zlib";
import { expect, test, type APIRequestContext } from "@playwright/test";
import { signIn } from "./session";

// Spec criterion 8: with 300 made-up products, /inventaire weighs at most
// 30 KB of HTML + CSS and 3 KB of JS (gzip), and a product page ships no JS.
// Also: no sideways scrolling at a 375 px width, and the render time, which
// is printed for the task report (`npm run cpu:check` measures the CPU time in
// production).
// Names start with "Article de test", which no other test searches for.
const PRODUCTS = 300;
const KB = 1024;

test.describe.configure({ mode: "serial" });

let firstId = "";
let longId = "";

test.beforeAll(async ({ browser, baseURL }) => {
  test.setTimeout(180_000);
  const context = await browser.newContext();
  await signIn(context, baseURL!);
  const request = context.request;
  for (let i = 1; i <= PRODUCTS; i++) {
    const name = `Article de test ${String(i).padStart(3, "0")} assez long`;
    const id = await post(request, baseURL!, "/inventaire", {
      intent: "create",
      q: name,
    });
    if (i === 1) firstId = id;
    // One product in three gets three variants, like Olives.
    if (i % 3 === 0) {
      for (const variant of ["format familial", "biologique", "sans sel"]) {
        await post(request, baseURL!, `/inventaire/${id}`, {
          intent: "add-variant",
          variant,
        });
      }
    }
  }
  // The longest name allowed, as one word (a pasted reference, say), with a
  // long variant, for the width check.
  longId = await post(request, baseURL!, "/inventaire", {
    intent: "create",
    q: "Article-de-test-" + "x".repeat(64),
  });
  await post(request, baseURL!, `/inventaire/${longId}`, {
    intent: "add-variant",
    variant: "variante-au-nom-particulierement-long-sans-espace-pour-le-retour",
  });
  await context.close();
});

async function post(
  request: APIRequestContext,
  baseURL: string,
  path: string,
  form: Record<string, string>,
): Promise<string> {
  const response = await request.post(path, {
    headers: { Origin: baseURL },
    form,
    maxRedirects: 0,
  });
  expect(response.status()).toBe(303);
  return response.headers()["location"].split("?")[0].split("/").pop()!;
}

function gzipSize(text: string): number {
  return gzipSync(text).byteLength;
}

test.describe("inventaire budgets", () => {
  test.beforeEach(async ({ context, baseURL }) => {
    await signIn(context, baseURL!);
  });

  test("the list stays within 30 KB of HTML + CSS and 3 KB of JS", async ({
    page,
  }) => {
    const response = await page.request.get("/inventaire");
    const html = await response.text();
    expect(
      html.match(/<li[^>]*data-name="Article de test/g)?.length,
    ).toBeGreaterThanOrEqual(PRODUCTS);

    const assets = async (pattern: RegExp) =>
      Promise.all(
        [...html.matchAll(pattern)].map(async ([, href]) =>
          (await page.request.get(href)).text(),
        ),
      );
    const css = await assets(/<link[^>]*rel="stylesheet"[^>]*href="([^"]+)"/g);
    const js = await assets(/<script[^>]*src="([^"]+)"/g);

    const htmlAndCss =
      gzipSize(html) + css.reduce((n, c) => n + gzipSize(c), 0);
    const script = js.reduce((n, s) => n + gzipSize(s), 0);
    console.log(
      `/inventaire, ${PRODUCTS} products: HTML + CSS ${(htmlAndCss / KB).toFixed(1)} KB gzip, JS ${(script / KB).toFixed(1)} KB gzip`,
    );
    expect(htmlAndCss).toBeLessThanOrEqual(30 * KB);
    expect(script).toBeLessThanOrEqual(3 * KB);
  });

  test("a product page ships no JavaScript", async ({ page }) => {
    const scripts: string[] = [];
    page.on("request", (request) => {
      if (request.resourceType() === "script") scripts.push(request.url());
    });

    await page.goto(`/inventaire/${firstId}`, { waitUntil: "load" });

    expect(scripts).toEqual([]);
    await expect(page.locator("script")).toHaveCount(0);
  });

  test("nothing scrolls sideways at 375 px", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 });

    for (const path of ["/inventaire", `/inventaire/${longId}`]) {
      await page.goto(path);
      const { scrollWidth, clientWidth } = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      expect(scrollWidth, path).toBeLessThanOrEqual(clientWidth);
    }
  });

  test("reports the render time of the list", async ({ page }) => {
    const timings: number[] = [];
    for (let i = 0; i < 10; i++) {
      const start = performance.now();
      const response = await page.request.get("/inventaire");
      await response.body();
      timings.push(performance.now() - start);
    }
    timings.sort((a, b) => a - b);
    console.log(
      `/inventaire, ${PRODUCTS} products, local preview: median ${timings[5].toFixed(1)} ms, best ${timings[0].toFixed(1)} ms (wall time, D1 included)`,
    );
  });
});
