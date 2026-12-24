import { gzipSync } from "node:zlib";
import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./session";

// The size budgets of the public pages (spec/SPEC-recipes.md, "Budgets"),
// gzip, on the built site: a recipe with 30 lines and 20 steps, and the list
// with 100 published recipes. prepare-db.mjs makes both. The render times are
// printed for the report (`npm run cpu:check` measures the CPU time in
// production).
const RECIPE = "/recettes/recette-de-budget";
const KB = 1024;

const PAGES = [
  { path: RECIPE, signedIn: true, js: 4 },
  { path: RECIPE, signedIn: false, js: 2 },
  { path: "/", signedIn: true, js: 0 },
  { path: "/", signedIn: false, js: 0 },
];

function gzipSize(text: string): number {
  return gzipSync(text).byteLength;
}

/** The page, its style sheets, and its scripts with every chunk they import. */
async function weigh(page: Page, path: string) {
  const fetchText = async (href: string) => {
    const response = await page.request.get(href);
    expect(response.status(), href).toBe(200);
    return response.text();
  };
  const html = await fetchText(path);
  const css = await Promise.all(
    [...html.matchAll(/<link[^>]*rel="stylesheet"[^>]*href="([^"]+)"/g)].map(
      ([, href]) => fetchText(href),
    ),
  );
  const scripts = new Map<string, string>();
  const pending = [...html.matchAll(/<script[^>]*src="([^"]+)"/g)].map(
    ([, src]) => src,
  );
  while (pending.length > 0) {
    const src = pending.pop()!;
    if (scripts.has(src)) continue;
    const text = await fetchText(src);
    scripts.set(src, text);
    for (const [, chunk] of text.matchAll(
      /(?:from|import)\s*\(?["'`](\.\/[^"'`]+)["'`]/g,
    )) {
      pending.push(new URL(chunk, `http://x${src}`).pathname);
    }
  }
  const sum = (texts: Iterable<string>) =>
    [...texts].reduce((total, text) => total + gzipSize(text), 0);
  return {
    html,
    scripts,
    htmlAndCss: gzipSize(html) + sum(css),
    js: sum(scripts.values()),
  };
}

for (const { path, signedIn, js } of PAGES) {
  const who = signedIn ? "signed in" : "public";

  test(`${path}, ${who}, stays within 15 KB of HTML + CSS and ${js} KB of JS`, async ({
    page,
    context,
    baseURL,
  }) => {
    if (signedIn) await signIn(context, baseURL!);
    // What the browser really loads, to show that weigh() misses no script.
    const loaded = new Set<string>();
    page.on("request", (request) => {
      if (request.resourceType() === "script") {
        loaded.add(new URL(request.url()).pathname);
      }
    });
    await page.goto(path, { waitUntil: "networkidle" });
    // The page is as full as the budget says.
    if (path === RECIPE) {
      await expect(page.locator(".ingredients li")).toHaveCount(30);
      await expect(page.locator(".steps li")).toHaveCount(20);
      await expect(page.locator("[data-product]")).toHaveCount(
        signedIn ? 30 : 0,
      );
    } else {
      expect(
        await page.locator('main li a[href^="/recettes/"]').count(),
      ).toBeGreaterThanOrEqual(100);
    }

    const weight = await weigh(page, path);

    console.log(
      `${path}, ${who}: HTML + CSS ${(weight.htmlAndCss / KB).toFixed(1)} KB gzip, JS ${(weight.js / KB).toFixed(2)} KB gzip in ${weight.scripts.size} files`,
    );
    expect([...weight.scripts.keys()].sort()).toEqual([...loaded].sort());
    expect(weight.htmlAndCss).toBeLessThanOrEqual(15 * KB);
    expect(weight.js).toBeLessThanOrEqual(js * KB);
    // No budget counts an inline script, and the CSP refuses it.
    expect(weight.html).not.toMatch(/<script(?![^>]*\bsrc=)/);
  });

  test(`reports the render time of ${path}, ${who}`, async ({
    page,
    context,
    baseURL,
  }) => {
    if (signedIn) await signIn(context, baseURL!);
    const timings: number[] = [];
    for (let i = 0; i < 10; i++) {
      const start = performance.now();
      const response = await page.request.get(path);
      await response.body();
      timings.push(performance.now() - start);
    }
    timings.sort((a, b) => a - b);
    console.log(
      `${path}, ${who}, local preview: median ${timings[5].toFixed(1)} ms, best ${timings[0].toFixed(1)} ms (wall time, D1 included)`,
    );
  });
}
