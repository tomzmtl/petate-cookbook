import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./session";

// What `import:catalog` puts in the database, seen in the pages
// (spec/SPEC-catalog-import.md, success criteria 3 and 4). Runs in the
// iphone-import project, on a server and a D1 of its own: prepare-import.mjs
// fills it from the made-up snapshot in tests/support/apisserie-fixture.ts.

test.beforeEach(async ({ context, baseURL }) => {
  await signIn(context, baseURL!);
});

/** The products that the inventaire shows, without those a search hides. */
function products(page: Page) {
  return page.getByRole("main").getByRole("list").getByRole("link");
}

function toBuy(page: Page) {
  return page.getByRole("list", { name: "À acheter" }).getByRole("listitem");
}

test.describe("un catalogue importé", () => {
  test("the inventaire has every product once, and finds one by its tag", async ({
    page,
  }) => {
    await page.goto("/inventaire");
    // Eight items in the snapshot, of which two have the same name.
    await expect(products(page)).toHaveCount(7);

    await page.getByLabel("Rechercher ou ajouter").fill("etiquette 3");

    await expect(products(page)).toHaveCount(1);
    await expect(products(page)).toContainText("produit z");
    await expect(products(page)).toHaveAttribute(
      "href",
      /^\/inventaire\/p-double(\?|$)/,
    );
  });

  test("a product has its tags as variants, cleaned and in their order", async ({
    page,
  }) => {
    await page.goto("/inventaire");

    await expect(
      products(page).filter({ hasText: "Produit été" }).locator(".variants"),
    ).toHaveText("étiquette 1 · l'autre · 🫒 étiquette 2");
  });

  test("the list has the checked products in store order, and puts another in its place", async ({
    page,
  }) => {
    await page.goto("/liste");
    // By name, "Produit A" would be first.
    await expect(toBuy(page)).toHaveText([
      "Produit été",
      "Produit A",
      "Produit sans zone",
    ]);

    // From the last zone, so between "Produit A" and the one with no zone.
    await page.getByLabel("Ajouter un article").pressSequentially("du fond");
    await page
      .getByRole("list", { name: "Résultats" })
      .getByRole("button", { name: "Produit du fond" })
      .click();

    await expect(toBuy(page)).toHaveText([
      "Produit été",
      "Produit A",
      "Produit du fond",
      "Produit sans zone",
    ]);
  });
});

// This database has the tables for the recipes, and no recipe.
test.describe("sans recette", () => {
  test("the page of the recipes says that there is none, signed in or not", async ({
    page,
    context,
  }) => {
    const none = page.getByText("Aucune recette pour le moment.");
    await page.goto("/");
    await expect(none).toBeVisible();
    await expect(page.getByRole("link", { name: "Liste" })).toBeVisible();

    await context.clearCookies();
    await page.reload();

    await expect(none).toBeVisible();
    await expect(page.getByRole("link", { name: "Connexion" })).toBeVisible();
    await expect(page.getByRole("listitem")).toHaveCount(0);
  });
});
