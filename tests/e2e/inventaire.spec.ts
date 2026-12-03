import { expect, test } from "@playwright/test";
import { signIn } from "./session";

// Runs in the iphone-webkit project, against the e2e server's own D1
// (.wrangler/e2e-state, see prepare-db.mjs), never the dev one. The data is
// shared by every test in a run, so each test uses names no other test uses.

test.describe("inventaire (déconnecté)", () => {
  test("redirects to the sign-in page", async ({ request }) => {
    const response = await request.get("/inventaire", { maxRedirects: 0 });

    expect(response.status()).toBe(302);
    expect(response.headers()["location"]).toBe("/connexion?next=/inventaire");
  });
});

test.describe("inventaire", () => {
  test.beforeEach(async ({ context, baseURL }) => {
    await signIn(context, baseURL!);
  });

  test("is linked from the list page", async ({ page }) => {
    await page.goto("/liste");
    await page.getByRole("link", { name: "Inventaire" }).click();

    await expect(
      page.getByRole("heading", { name: "Inventaire" }),
    ).toBeVisible();
  });

  test("creates a product and lists it", async ({ page }) => {
    await page.goto("/inventaire");
    await page.getByLabel("Rechercher ou ajouter").fill("Crème sure");
    await page.getByRole("button", { name: "Créer" }).click();

    // The product page arrives in a later task; the redirect target is enough.
    await expect(page).toHaveURL(/\/inventaire\/[0-9a-f-]{36}$/);
    await page.goto("/inventaire");
    await expect(page.getByRole("link", { name: "Crème sure" })).toBeVisible();
  });

  test("refuses a duplicate typed without accents, linking the existing one", async ({
    page,
  }) => {
    await page.goto("/inventaire");
    await page.getByLabel("Rechercher ou ajouter").fill("Pâte de curry");
    await page.getByRole("button", { name: "Créer" }).click();
    await page.goto("/inventaire");

    await page.getByLabel("Rechercher ou ajouter").fill("pate de curry");
    await page.getByRole("button", { name: "Créer" }).click();

    await expect(page.getByRole("alert")).toContainText(
      "« Pâte de curry » existe déjà.",
    );
    await expect(
      page.getByRole("link", { name: "Ouvrir « Pâte de curry »" }),
    ).toBeVisible();
    await expect(page.getByLabel("Rechercher ou ajouter")).toHaveValue(
      "pate de curry",
    );
  });
});
