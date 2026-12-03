import { expect, test, type APIRequestContext } from "@playwright/test";
import { signIn } from "./session";

// Runs in the iphone-webkit project, against the e2e server's own D1
// (.wrangler/e2e-state, see prepare-db.mjs), never the dev one. The data is
// shared by every test in a run, so each test uses names no other test uses.

/** Creates a product the way the page's form does, for test setup. */
async function addProduct(
  request: APIRequestContext,
  baseURL: string,
  name: string,
) {
  const response = await request.post("/inventaire", {
    headers: { Origin: baseURL },
    form: { intent: "create", q: name },
    maxRedirects: 0,
  });
  expect(response.status()).toBe(303);
}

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
    await page.getByLabel("Rechercher ou ajouter").press("Enter");
    await page.getByRole("button", { name: "Créer « Crème sure »" }).click();

    // The product page arrives in a later task; the redirect target is enough.
    await expect(page).toHaveURL(/\/inventaire\/[0-9a-f-]{36}$/);
    await page.goto("/inventaire");
    await expect(page.getByRole("link", { name: "Crème sure" })).toBeVisible();
  });

  test("refuses a duplicate created meanwhile, linking the existing one", async ({
    page,
    baseURL,
  }) => {
    // The page offers "Créer « pate de curry »" because nothing matches yet…
    await page.goto("/inventaire?q=pate+de+curry");
    // …then "Pâte de curry" is created elsewhere (another tab or device).
    await addProduct(page.request, baseURL!, "Pâte de curry");

    await page.getByRole("button", { name: "Créer « pate de curry »" }).click();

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

test.describe("inventaire search without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test.beforeEach(async ({ context, baseURL }) => {
    await signIn(context, baseURL!);
  });

  test("Enter shows only the matching products", async ({ page, baseURL }) => {
    await addProduct(page.request, baseURL!, "Gingembre confit");
    await addProduct(page.request, baseURL!, "Curcuma moulu");

    await page.goto("/inventaire");
    await page.getByLabel("Rechercher ou ajouter").fill("gingembre");
    await page.getByLabel("Rechercher ou ajouter").press("Enter");

    await expect(page).toHaveURL("/inventaire?q=gingembre");
    await expect(
      page.getByRole("link", { name: "Gingembre confit" }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Curcuma moulu" }),
    ).toBeHidden();
  });

  test("offers to create a name that matches nothing, and creates it", async ({
    page,
  }) => {
    await page.goto("/inventaire?q=Cardamome+verte");

    await expect(
      page.getByText("Aucun produit ne correspond à « Cardamome verte »."),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Créer « Cardamome verte »" })
      .click();

    await expect(page).toHaveURL(/\/inventaire\/[0-9a-f-]{36}$/);
  });

  test("doesn't offer to create a name that already exists without its accents", async ({
    page,
    baseURL,
  }) => {
    await addProduct(page.request, baseURL!, "Câpres");

    await page.goto("/inventaire?q=capres");

    await expect(page.getByRole("link", { name: "Câpres" })).toBeVisible();
    await expect(page.getByRole("button", { name: /Créer/ })).toBeHidden();
  });

  test("offers no Create button before anything is typed", async ({ page }) => {
    await page.goto("/inventaire");

    await expect(page.getByRole("button", { name: /Créer/ })).toBeHidden();
  });
});

test.describe("inventaire live filter", () => {
  test.beforeEach(async ({ context, baseURL }) => {
    await signIn(context, baseURL!);
  });

  test("ships its script as a file, never inline (the CSP forbids inline)", async ({
    page,
  }) => {
    const response = await page.request.get("/inventaire");
    const html = await response.text();

    expect(html).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/);
    expect(html).toMatch(/<script[^>]*\bsrc="\/_astro\/[^"]+\.js"/);
  });

  test("filters on each keystroke, without reloading, under the real CSP", async ({
    page,
    baseURL,
  }) => {
    await addProduct(page.request, baseURL!, "Noix de cajou");
    await addProduct(page.request, baseURL!, "Noisettes grillées");
    await addProduct(page.request, baseURL!, "Amandes effilées");
    const cspMessages: string[] = [];
    page.on("console", (message) => {
      if (/content security policy/i.test(message.text())) {
        cspMessages.push(message.text());
      }
    });
    page.on("pageerror", (error) => cspMessages.push(error.message));
    await page.goto("/inventaire");
    let documentRequests = 0;
    page.on("request", (request) => {
      if (request.resourceType() === "document") documentRequests++;
    });
    const field = page.getByLabel("Rechercher ou ajouter");

    await field.pressSequentially("noi");
    await expect(
      page.getByRole("link", { name: "Noix de cajou" }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Noisettes grillées" }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Amandes effilées" }),
    ).toBeHidden();

    await field.pressSequentially("x");
    await expect(
      page.getByRole("link", { name: "Noisettes grillées" }),
    ).toBeHidden();

    await field.press("Backspace");
    await field.press("Backspace");
    await field.press("Backspace");
    await expect(
      page.getByRole("link", { name: "Amandes effilées" }),
    ).toBeVisible();

    expect(documentRequests).toBe(0);
    expect(cspMessages).toEqual([]);
  });

  test("keeps the typed text in the URL, so coming back keeps the filter", async ({
    page,
    baseURL,
  }) => {
    await addProduct(page.request, baseURL!, "Graines de sésame");
    await page.goto("/inventaire");

    await page.getByLabel("Rechercher ou ajouter").pressSequentially("sesame");

    await expect(page).toHaveURL("/inventaire?q=sesame");
    await page.reload();
    await expect(page.getByLabel("Rechercher ou ajouter")).toHaveValue(
      "sesame",
    );
  });

  test("offers Create and the no-match message as the text changes", async ({
    page,
    baseURL,
  }) => {
    await addProduct(page.request, baseURL!, "Pistaches salées");
    await page.goto("/inventaire");
    const field = page.getByLabel("Rechercher ou ajouter");

    await field.pressSequentially("pistaches salees");
    await expect(page.getByRole("button", { name: /Créer/ })).toBeHidden();

    await field.fill("Pistaches nature");
    await expect(
      page.getByRole("button", { name: "Créer « Pistaches nature »" }),
    ).toBeVisible();
    await expect(
      page.getByText("Aucun produit ne correspond à « Pistaches nature »."),
    ).toBeVisible();

    await field.fill("");
    await expect(page.getByRole("button", { name: /Créer/ })).toBeHidden();
    await expect(page.getByText(/Aucun produit ne correspond/)).toBeHidden();
  });
});
