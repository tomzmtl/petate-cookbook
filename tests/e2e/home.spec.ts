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
