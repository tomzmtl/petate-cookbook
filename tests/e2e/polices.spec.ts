import { expect, test } from "@playwright/test";
import { collectErrors } from "./errors";
import { signIn } from "./session";

// The fonts (spec/SPEC-fiche-redesign.md, "Type" and "Budgets"): this site
// serves them itself, and a page loads four files and 60 KB at most.
const KB = 1024;
const MARMITE = "/recettes/marmite-fictive";
const PAGES: [path: string, signedIn: boolean][] = [
  ["/", false],
  [MARMITE, false],
  ["/connexion", false],
  ["/", true],
  [MARMITE, true],
  ["/liste", true],
  ["/inventaire", true],
  ["/inventaire/f1c71f00-0000-4000-8000-000000000114", true],
  ["/editeur/f1c71f00-0000-4000-8000-000000000301", true],
];

for (const [path, signedIn] of PAGES) {
  test(`${path}, signed ${signedIn ? "in" : "out"}, loads its fonts from this site, within 60 KB`, async ({
    page,
    context,
    baseURL,
  }) => {
    if (signedIn) await signIn(context, baseURL!);
    const errors = collectErrors(page);
    const elsewhere: string[] = [];
    const fonts = new Set<string>();
    page.on("request", (request) => {
      if (new URL(request.url()).origin !== baseURL) {
        elsewhere.push(request.url());
      }
      if (/\.(woff2?|ttf|otf)\b/.test(request.url())) fonts.add(request.url());
    });

    await page.goto(path, { waitUntil: "networkidle" });

    // The two fonts are ready, and the page uses them.
    const loaded = await page.evaluate(async () => {
      await document.fonts.ready;
      return [...document.fonts]
        .filter(({ status }) => status === "loaded")
        .map(({ family, weight }) => `${family.replace(/"/g, "")} ${weight}`);
    });
    expect(loaded).toContain("Kalam 700");
    expect(loaded).toContain("Atkinson Hyperlegible 400");
    await expect(page.getByRole("heading", { level: 1 })).toHaveCSS(
      "font-family",
      /^"?Kalam/,
    );
    await expect(page.locator("body")).toHaveCSS(
      "font-family",
      /^"?Atkinson Hyperlegible/,
    );
    expect(elsewhere).toEqual([]);
    expect(errors).toEqual([]);

    let total = 0;
    for (const url of fonts) {
      const response = await page.request.get(url);
      expect(response.status(), url).toBe(200);
      expect(response.headers()["content-type"], url).toBe("font/woff2");
      total += (await response.body()).byteLength;
    }
    console.log(
      `${path}, signed ${signedIn ? "in" : "out"}: ${fonts.size} font files, ${(total / KB).toFixed(1)} KB`,
    );
    expect(fonts.size).toBeGreaterThanOrEqual(2);
    expect(fonts.size).toBeLessThanOrEqual(4);
    expect(total).toBeLessThanOrEqual(60 * KB);
    // The two that each page needs first.
    const preloaded = await page
      .locator('link[rel="preload"][as="font"]')
      .evaluateAll((all) => all.map((one) => (one as HTMLLinkElement).href));
    expect(preloaded).toHaveLength(2);
    for (const href of preloaded) expect(fonts).toContain(href);
  });
}
