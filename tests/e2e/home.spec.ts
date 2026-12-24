import { expect, test } from "@playwright/test";

test.describe("page d'accueil", () => {
  test("shows the cookbook title", async ({ page }) => {
    await page.goto("/");

    await expect(page).toHaveTitle("Les recettes de Petate");
    await expect(
      page.getByRole("heading", { level: 1, name: "Les recettes de Petate" }),
    ).toBeVisible();
  });

  test("is declared as French", async ({ page }) => {
    await page.goto("/");

    await expect(page.locator("html")).toHaveAttribute("lang", "fr");
  });

  test("is protected by security headers, and still styled", async ({
    page,
  }) => {
    const cspErrors: string[] = [];
    page.on("console", (message) => {
      if (/content security policy/i.test(message.text())) {
        cspErrors.push(message.text());
      }
    });

    const response = await page.goto("/");

    const headers = response!.headers();
    expect(headers["content-security-policy"]).toContain("default-src 'self'");
    expect(headers["x-frame-options"]).toBe("DENY");
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["referrer-policy"]).toBe("same-origin");
    // The style sheet must survive the policy: the font, and the tablecloth.
    await expect(page.locator("body")).toHaveCSS(
      "font-family",
      /Atkinson Hyperlegible/,
    );
    await expect(page.locator("html")).toHaveCSS(
      "background-color",
      "rgb(253, 243, 242)",
    );
    expect(cspErrors).toEqual([]);
  });

  test("keeps the tablecloth in place while the page scrolls", async ({
    page,
  }) => {
    await page.goto("/");
    // A strip at the left of the cards. The move isn't a full tile of 48 px, so
    // a tablecloth that scrolls gives another picture.
    const strip = () =>
      page.screenshot({ clip: { x: 0, y: 200, width: 6, height: 300 } });
    const before = await strip();

    await page.evaluate(() => scrollTo(0, 130));
    expect(await page.evaluate(() => scrollY)).toBe(130);

    expect((await strip()).equals(before)).toBe(true);
    const cloth = await page.evaluate(
      () => getComputedStyle(document.documentElement, "::before").content,
    );
    expect(cloth).toBe('""'); // or the two strips could be equal and empty
  });

  test("serves its favicons as static files", async ({ request }) => {
    for (const path of ["/favicon.svg", "/favicon.ico"]) {
      const response = await request.get(path, { maxRedirects: 0 });
      expect(response.status(), path).toBe(200);
    }
  });

  // Static files come from dist/client only. dist/server holds the build's
  // copy of the local secrets and must never be served as a file.
  test("doesn't serve the server half of the build", async ({ request }) => {
    for (const path of ["/server/.dev.vars", "/server/wrangler.json"]) {
      const response = await request.get(path, { maxRedirects: 0 });
      expect(response.status(), path).not.toBe(200);
      expect(await response.text(), path).not.toContain("SESSION_SECRET");
    }
  });

  test("ships no JavaScript", async ({ page }) => {
    const scriptRequests: string[] = [];
    page.on("request", (request) => {
      if (request.resourceType() === "script") {
        scriptRequests.push(request.url());
      }
    });

    await page.goto("/", { waitUntil: "load" });

    expect(scriptRequests).toEqual([]);
    // Inline scripts make no request, so check the DOM as well.
    await expect(page.locator("script")).toHaveCount(0);
  });
});
