import {
  expect,
  test,
  type APIRequestContext,
  type Page,
} from "@playwright/test";
import { signIn } from "./session";

// Runs in the iphone-webkit project, against the e2e server's own D1
// (.wrangler/e2e-state, see prepare-db.mjs), never the real data (data/d1) or
// the sandbox (.wrangler/state). The data is shared by every test in a run, so
// each test uses names no other test uses.

/** Creates a product the way the page's form does, for test setup; returns its id. */
async function addProduct(
  request: APIRequestContext,
  baseURL: string,
  name: string,
): Promise<string> {
  const response = await request.post("/inventaire", {
    headers: { Origin: baseURL },
    form: { intent: "create", q: name },
    maxRedirects: 0,
  });
  expect(response.status()).toBe(303);
  return response.headers()["location"].split("/").pop()!;
}

/** The closed row of a variant on the page of its product: a tap opens it. */
function variantRow(page: Page, name: string) {
  return page
    .locator(".variants summary")
    .filter({ has: page.getByText(name, { exact: true }) });
}

test.describe("inventaire (déconnecté)", () => {
  test("redirects to the sign-in page", async ({ request }) => {
    const response = await request.get("/inventaire", { maxRedirects: 0 });

    expect(response.status()).toBe(302);
    expect(response.headers()["location"]).toBe("/connexion?next=/inventaire");
  });

  test("redirects a product page to the sign-in page too", async ({
    request,
  }) => {
    const response = await request.get("/inventaire/inconnu", {
      maxRedirects: 0,
    });

    expect(response.status()).toBe(302);
    expect(response.headers()["location"]).toMatch(/^\/connexion\?next=/);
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

test.describe("refused names", () => {
  test.beforeEach(async ({ context, baseURL }) => {
    await signIn(context, baseURL!);
  });

  // The page shows the form again with the message, and says so with 422,
  // on the list and on the product page alike.
  test("answer 422 with the message", async ({ page, baseURL }) => {
    const id = await addProduct(page.request, baseURL!, "Mirin");
    const post = (path: string, form: Record<string, string>) =>
      page.request.post(path, {
        headers: { Origin: baseURL! },
        form,
        maxRedirects: 0,
      });

    const cases = [
      [
        "/inventaire",
        { intent: "create", q: "mirin" },
        "« Mirin » existe déjà.",
      ],
      [
        `/inventaire/${id}`,
        { intent: "rename", name: " " },
        "Le nom est vide.",
      ],
      [
        `/inventaire/${id}`,
        { intent: "add-variant", variant: "x".repeat(81) },
        "Le nom dépasse 80 caractères.",
      ],
    ] as const;
    for (const [path, form, message] of cases) {
      const response = await post(path, form);

      expect(response.status(), `${path} ${form.intent}`).toBe(422);
      expect(await response.text()).toContain(message);
    }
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

  test("keeps Rechercher on one line next to a long Créer label, at 375 px", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    for (const query of [
      "Sauce piquante fermentée aux piments fumés et à l’ail noir, maison",
      "Référence-collée-sans-espace-" + "x".repeat(51),
    ]) {
      await page.goto(`/inventaire?q=${encodeURIComponent(query)}`);
      const search = page.getByRole("button", { name: "Rechercher" });
      const create = page.getByRole("button", { name: /^Créer/ });
      await expect(create).toBeVisible();

      const { height, lineHeight } = await search.evaluate((button) => ({
        height: button.getBoundingClientRect().height,
        lineHeight: parseFloat(getComputedStyle(button).lineHeight),
      }));
      // One line of text plus padding stays under two lines' height.
      expect(height, query).toBeLessThan(2 * lineHeight + 16);
      const { scrollWidth, clientWidth } = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      expect(scrollWidth, query).toBeLessThanOrEqual(clientWidth);
    }
  });

  test("reads at most 200 characters of a search", async ({
    page,
    baseURL,
  }) => {
    // A long ?q= costs work on every row, and every row's link repeats it.
    const id = await addProduct(page.request, baseURL!, "Graines de pavot");
    const long = "pavot".repeat(1600);

    for (const path of ["/inventaire", `/inventaire/${id}`]) {
      const html = await (await page.request.get(`${path}?q=${long}`)).text();

      expect(html, path).toContain("pavot".repeat(40));
      expect(html, path).not.toContain("pavot".repeat(40) + "p");
    }
    // Cut at 200, the words still filter as typed.
    const words = "graines pavot ".repeat(700);
    await page.goto(`/inventaire?q=${encodeURIComponent(words)}`);
    await expect(page.getByLabel("Rechercher ou ajouter")).toHaveValue(
      words.slice(0, 200),
    );
    // And the field stops at 200 as you type.
    await expect(page.getByLabel("Rechercher ou ajouter")).toHaveAttribute(
      "maxlength",
      "200",
    );
    await expect(
      page.getByRole("link", { name: "Graines de pavot" }),
    ).toBeVisible();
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

  test("finds a product by one of its variants, as the server does", async ({
    page,
    baseURL,
  }) => {
    const id = await addProduct(page.request, baseURL!, "Piments forts");
    for (const variant of ["habanero", "cayenne"]) {
      await page.request.post(`/inventaire/${id}`, {
        headers: { Origin: baseURL! },
        form: { intent: "add-variant", variant },
      });
    }
    await addProduct(page.request, baseURL!, "Poivre long");
    await page.goto("/inventaire");
    const field = page.getByLabel("Rechercher ou ajouter");
    const piments = page.getByRole("link", { name: /^Piments forts/ });
    const poivre = page.getByRole("link", { name: /^Poivre long/ });

    await field.pressSequentially("haban");
    await expect(piments).toBeVisible();
    await expect(poivre).toBeHidden();

    // Words can match the name and a variant together, not a missing word.
    await field.fill("");
    await field.pressSequentially("piments cay");
    await expect(piments).toBeVisible();
    await field.pressSequentially("zz");
    await expect(piments).toBeHidden();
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

test.describe("product page", () => {
  test.beforeEach(async ({ context, baseURL }) => {
    await signIn(context, baseURL!);
  });

  test("answers 404 for an unknown product", async ({ page }) => {
    const response = await page.goto("/inventaire/inconnu");

    expect(response?.status()).toBe(404);
    await expect(page.getByText("Produit introuvable.")).toBeVisible();
  });

  test("shows the not-found page, not a blank one, when a post targets a gone product", async ({
    page,
    baseURL,
  }) => {
    const response = await page.request.post("/inventaire/inconnu", {
      headers: { Origin: baseURL! },
      form: { intent: "rename", name: "Lait" },
      maxRedirects: 0,
    });

    expect(response.status()).toBe(404);
    expect(await response.text()).toContain("Produit introuvable.");
  });

  test("a double-tapped delete lands on the list", async ({
    page,
    baseURL,
  }) => {
    const id = await addProduct(page.request, baseURL!, "Mélasse");
    const remove = () =>
      page.request.post(`/inventaire/${id}?supprimer`, {
        headers: { Origin: baseURL! },
        form: { intent: "delete" },
        maxRedirects: 0,
      });

    await remove();
    const second = await remove();

    expect(second.status()).toBe(303);
    expect(second.headers()["location"]).toBe("/inventaire");
  });

  test("renames the product", async ({ page, baseURL }) => {
    const id = await addProduct(page.request, baseURL!, "Lait d'amande");
    await page.goto(`/inventaire/${id}`);

    await page.getByLabel("Nom").fill("Lait d’amande vanille");
    await page.getByRole("button", { name: "Renommer" }).click();

    await expect(
      page.getByRole("heading", { name: "Lait d’amande vanille" }),
    ).toBeVisible();
    await expect(page).toHaveURL(`/inventaire/${id}`);
  });

  test("refuses to rename to another product's name", async ({
    page,
    baseURL,
  }) => {
    await addProduct(page.request, baseURL!, "Sirop d’érable");
    const id = await addProduct(page.request, baseURL!, "Sirop de maïs");
    await page.goto(`/inventaire/${id}`);

    await page.getByLabel("Nom").fill("sirop d'erable");
    await page.getByRole("button", { name: "Renommer" }).click();

    await expect(page.getByRole("alert")).toContainText(
      "« Sirop d’érable » existe déjà.",
    );
    await expect(
      page.getByRole("heading", { name: "Sirop de maïs" }),
    ).toBeVisible();
  });

  test("deletes the product after an in-page confirmation", async ({
    page,
    baseURL,
  }) => {
    const id = await addProduct(page.request, baseURL!, "Cassonade");
    await page.goto(`/inventaire/${id}`);

    await page.getByRole("link", { name: "Supprimer ce produit" }).click();
    await expect(page.getByText("Supprimer « Cassonade » ?")).toBeVisible();
    await page.getByRole("link", { name: "Annuler" }).click();
    await expect(page).toHaveURL(`/inventaire/${id}`);

    await page.getByRole("link", { name: "Supprimer ce produit" }).click();
    await page.getByRole("button", { name: "Supprimer" }).click();

    await expect(page).toHaveURL("/inventaire");
    await expect(page.getByRole("link", { name: "Cassonade" })).toHaveCount(0);
  });

  test("goes back to the list with its live filter kept", async ({
    page,
    baseURL,
  }) => {
    await addProduct(page.request, baseURL!, "Levure chimique");
    await page.goto("/inventaire");
    await page.getByLabel("Rechercher ou ajouter").pressSequentially("levure");
    await page.getByRole("link", { name: "Levure chimique" }).click();

    await page
      .getByRole("main")
      .getByRole("link", { name: "Inventaire" })
      .click();

    await expect(page).toHaveURL("/inventaire?q=levure");
    await expect(page.getByLabel("Rechercher ou ajouter")).toHaveValue(
      "levure",
    );
  });
});

test.describe("product variants", () => {
  test.beforeEach(async ({ context, baseURL }) => {
    await signIn(context, baseURL!);
  });

  test("adds, renames and deletes variants, shown on the list too", async ({
    page,
    baseURL,
  }) => {
    const id = await addProduct(page.request, baseURL!, "Poivrons");
    await page.goto(`/inventaire/${id}`);
    const addField = page.getByLabel("Ajouter une variante");

    for (const name of ["rouges", "verts", "jaunes"]) {
      await addField.fill(name);
      await addField.press("Enter");
      await expect(variantRow(page, name)).toBeVisible();
    }

    await variantRow(page, "verts").click();
    await page.getByLabel("Variante verts").fill("verts doux");
    await page.getByLabel("Variante verts").press("Enter");
    await expect(variantRow(page, "verts doux")).toBeVisible();

    await variantRow(page, "jaunes").click();
    await page.getByRole("button", { name: "Supprimer jaunes" }).click();
    await expect(page.getByLabel("Variante jaunes")).toHaveCount(0);

    await page.goto("/inventaire");
    await expect(page.getByRole("link", { name: /Poivrons/ })).toContainText(
      "rouges · verts doux",
    );
  });

  test("refuses a duplicate variant, next to the add field", async ({
    page,
    baseURL,
  }) => {
    const id = await addProduct(page.request, baseURL!, "Haricots");
    await page.goto(`/inventaire/${id}`);
    const addField = page.getByLabel("Ajouter une variante");
    await addField.fill("Rouges");
    await addField.press("Enter");

    await addField.fill("rouges");
    await addField.press("Enter");

    await expect(addField).toHaveAccessibleDescription(
      "« Rouges » existe déjà.",
    );
    await expect(addField).toHaveValue("rouges");
  });

  test("moves a variant to the top, and the order holds", async ({
    page,
    baseURL,
  }) => {
    const id = await addProduct(page.request, baseURL!, "Cornichons");
    await page.goto(`/inventaire/${id}`);
    for (const name of ["fines", "surfines", "à queue"]) {
      await page.getByLabel("Ajouter une variante").fill(name);
      await page.getByLabel("Ajouter une variante").press("Enter");
      await expect(variantRow(page, name)).toBeVisible();
    }
    // Neither the first can go up nor the last down.
    await variantRow(page, "fines").click();
    await expect(
      page.getByRole("button", { name: "Descendre fines" }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Monter fines" }),
    ).toHaveCount(0);
    await variantRow(page, "à queue").click();
    await expect(
      page.getByRole("button", { name: "Monter à queue" }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Descendre à queue" }),
    ).toHaveCount(0);

    // The variant that moved is open again.
    await page.getByRole("button", { name: "Monter à queue" }).click();
    await page.getByRole("button", { name: "Monter à queue" }).click();
    await page.reload();

    const fields = page.locator(".variants input[name=variant-name]");
    await expect(fields).toHaveCount(3);
    for (const [i, name] of ["à queue", "fines", "surfines"].entries()) {
      await expect(fields.nth(i)).toHaveValue(name);
    }
  });

  /** The only variant that is open, or none. */
  async function expectOpen(page: Page, name: string | null) {
    const open = page.locator(".variants details[open]");
    await expect(open).toHaveCount(name === null ? 0 : 1);
    if (name !== null) {
      await expect(open.locator("summary")).toHaveText(name);
      await expect(open.locator("summary")).toBeInViewport({ ratio: 1 });
    }
  }

  /** So many variants that the last one is far below the window. */
  async function manyVariants(
    request: APIRequestContext,
    baseURL: string,
    product: string,
  ) {
    const id = await addProduct(request, baseURL, product);
    for (let number = 10; number < 30; number++) {
      const added = await request.post(`/inventaire/${id}`, {
        headers: { Origin: baseURL },
        form: { intent: "add-variant", variant: `sorte ${number}` },
        maxRedirects: 0,
      });
      expect(added.status()).toBe(303);
    }
    return id;
  }

  test("each variant is a closed row that a tap opens", async ({
    page,
    baseURL,
  }) => {
    const id = await manyVariants(page.request, baseURL!, "Thé fermé");
    await page.goto(`/inventaire/${id}`);
    await expectOpen(page, null);
    await expect(page.getByLabel("Variante sorte 10")).toBeHidden();
    await expect(
      page.getByRole("button", { name: "Supprimer sorte 10" }),
    ).toHaveCount(0);

    await variantRow(page, "sorte 10").tap();

    await expectOpen(page, "sorte 10");
    await expect(page.getByLabel("Variante sorte 10")).toBeVisible();
    for (const name of ["Renommer", "Descendre", "Supprimer"]) {
      await expect(
        page.getByRole("button", { name: `${name} sorte 10` }),
      ).toBeVisible();
    }
  });

  test("a variant that moved is open and in view, and a rename after that closes all of them", async ({
    page,
    baseURL,
  }) => {
    const id = await manyVariants(page.request, baseURL!, "Thé déplacé");
    await page.goto(`/inventaire/${id}?q=th`);
    await variantRow(page, "sorte 27").tap();
    await page.getByRole("button", { name: "Monter sorte 27" }).tap();
    await expect(page).toHaveURL(/[?&]variante=/);
    await expectOpen(page, "sorte 27");
    await page.getByRole("button", { name: "Monter sorte 27" }).tap();
    await expect(page.locator(".variants summary").nth(15)).toHaveText(
      "sorte 27",
    );
    await expectOpen(page, "sorte 27");

    // Another variant, at the other end of the list.
    await variantRow(page, "sorte 10").tap();
    await page.getByLabel("Variante sorte 10").fill("sorte dix");
    await page.getByLabel("Variante sorte 10").press("Enter");

    await expect(variantRow(page, "sorte dix")).toBeInViewport({ ratio: 1 });
    await expectOpen(page, null);
    await expect(
      page.getByRole("main").getByRole("link", { name: "Inventaire" }),
    ).toHaveAttribute("href", "/inventaire?q=th");
    // A reload does not bring an older move back.
    await page.reload();
    await expectOpen(page, null);
  });

  test("after a move, an addition and a rename of the product close all variants, at the top of the page", async ({
    page,
    baseURL,
  }) => {
    const id = await manyVariants(page.request, baseURL!, "Thé ajouté");
    const move = async () => {
      await page.goto(`/inventaire/${id}`);
      await variantRow(page, "sorte 28").tap();
      await page.getByRole("button", { name: "Monter sorte 28" }).tap();
      await expect(page).toHaveURL(/[?&]variante=/);
      await expectOpen(page, "sorte 28");
      expect(await page.evaluate(() => scrollY)).toBeGreaterThan(300);
    };

    await move();
    await page.getByLabel("Ajouter une variante").fill("nouvelle sorte");
    await page.getByLabel("Ajouter une variante").press("Enter");
    await expect(variantRow(page, "nouvelle sorte")).toHaveCount(1);
    await expectOpen(page, null);
    expect(await page.evaluate(() => scrollY)).toBe(0);

    await move();
    await page.getByLabel("Nom", { exact: true }).fill("Thé renommé");
    await page.getByLabel("Nom", { exact: true }).press("Enter");
    await expect(
      page.getByRole("heading", { level: 1, name: "Thé renommé" }),
    ).toBeVisible();
    await expectOpen(page, null);
    expect(await page.evaluate(() => scrollY)).toBe(0);
  });

  test("a variant with an error is open with its message in view, and closed once it is corrected", async ({
    page,
    baseURL,
  }) => {
    const id = await manyVariants(page.request, baseURL!, "Thé refusé");
    await page.goto(`/inventaire/${id}`);
    await variantRow(page, "sorte 25").tap();
    await page.getByLabel("Variante sorte 25").fill("sorte 11");
    await page.getByLabel("Variante sorte 25").press("Enter");

    const field = page.getByLabel("Variante sorte 25");
    await expect(field).toHaveAttribute("aria-invalid", "true");
    await expect(field).toHaveValue("sorte 11");
    await expectOpen(page, "sorte 25");
    const message = page.getByRole("alert");
    await expect(message).toHaveCount(1);
    await expect(message).toBeInViewport({ ratio: 1 });

    await field.fill("sorte corrigée");
    await field.press("Enter");

    await expect(variantRow(page, "sorte corrigée")).toBeInViewport({
      ratio: 1,
    });
    await expectOpen(page, null);
    await expect(page.getByRole("alert")).toHaveCount(0);
  });

  test("counts the variants in the delete question", async ({
    page,
    baseURL,
  }) => {
    const id = await addProduct(page.request, baseURL!, "Lentilles");
    await page.goto(`/inventaire/${id}`);
    for (const name of ["vertes", "corail"]) {
      await page.getByLabel("Ajouter une variante").fill(name);
      await page.getByLabel("Ajouter une variante").press("Enter");
      await expect(variantRow(page, name)).toBeVisible();
    }

    await page.getByRole("link", { name: "Supprimer ce produit" }).click();

    await expect(
      page.getByText("Supprimer « Lentilles » et ses 2 variantes ?"),
    ).toBeVisible();
  });
});

test.describe("inventaire live filter, rough use", () => {
  test.beforeEach(async ({ context, baseURL }) => {
    await signIn(context, baseURL!);
  });

  test("long fast typing raises no error and the links still carry it", async ({
    page,
    baseURL,
  }) => {
    await addProduct(page.request, baseURL!, "Sucre glace");
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto("/inventaire");
    const field = page.getByLabel("Rechercher ou ajouter");

    // Well over a hundred keystrokes, as when holding Backspace.
    for (let i = 0; i < 6; i++) {
      await field.pressSequentially("abcdefghijklmnopqrst");
      await field.fill("");
    }
    await field.pressSequentially("sucre gl");
    await page.getByRole("link", { name: "Sucre glace" }).click();
    await page
      .getByRole("main")
      .getByRole("link", { name: "Inventaire" })
      .click();

    await expect(page).toHaveURL("/inventaire?q=sucre+gl");
    expect(errors).toEqual([]);
  });

  test("filters what was typed before the script arrived", async ({
    page,
    baseURL,
  }) => {
    await addProduct(page.request, baseURL!, "Fleur de sel");
    await addProduct(page.request, baseURL!, "Fécule de maïs");
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route("**/_astro/*.js", async (route) => {
      await held;
      await route.continue();
    });

    await page.goto("/inventaire", { waitUntil: "commit" });
    await page.getByLabel("Rechercher ou ajouter").fill("fleur de");
    release();

    await expect(
      page.getByRole("link", { name: "Fécule de maïs" }),
    ).toBeHidden();
    await expect(
      page.getByRole("link", { name: "Fleur de sel" }),
    ).toBeVisible();
  });

  test("Rechercher goes away when the list filters at each key, and Enter still searches", async ({
    page,
    baseURL,
  }) => {
    await addProduct(page.request, baseURL!, "Graines de lin");
    await page.goto("/inventaire");
    await expect(page.getByRole("button", { name: "Rechercher" })).toHaveCount(
      0,
    );
    const field = page.getByLabel("Rechercher ou ajouter");
    // Close to a name, but a new one: Enter must not create it.
    await field.pressSequentially("graines de li");
    await expect(
      page.getByRole("button", { name: "Créer « graines de li »" }),
    ).toBeVisible();

    await field.press("Enter");

    await expect(page).toHaveURL("/inventaire?q=graines+de+li");
    await expect(
      page.getByRole("link", { name: "Graines de lin" }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: /^graines de li$/ }),
    ).toHaveCount(0);
  });

  test("offers to create the name as it will be stored", async ({ page }) => {
    await page.goto("/inventaire");

    await page
      .getByLabel("Rechercher ou ajouter")
      .pressSequentially("  Crème   fouettée ");

    // Exact text: accessible names collapse spaces, which would hide the bug.
    const create = page.locator("button.create");
    await expect(create).toBeVisible();
    expect(await create.textContent()).toBe("Créer « Crème fouettée »");
  });
});

// The made-up products and recipes of tests/support/recipes.sql. Every
// deletion here is refused, so these tests change nothing.
test.describe("a product or variant that a recipe uses", () => {
  const product = (n: string) =>
    `/inventaire/f1c71f00-0000-4000-8000-000000000${n}`;

  test.beforeEach(async ({ context, baseURL }) => {
    await signIn(context, baseURL!);
  });

  test("can't be deleted, and the page names the one recipe", async ({
    page,
  }) => {
    await page.goto(product("106"));
    await page.getByRole("link", { name: "Supprimer ce produit" }).click();

    await expect(
      page.getByText(
        "Impossible de supprimer « Farine fictive » : une recette l’utilise.",
        { exact: true },
      ),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Supprimer" })).toHaveCount(
      0,
    );
    await page
      .getByRole("link", { name: "Marmite fictive du dimanche" })
      .click();
    await expect(page).toHaveURL("/recettes/marmite-fictive");
  });

  test("names every recipe, drafts too, in alphabetical order", async ({
    page,
  }) => {
    const response = await page.goto(product("111") + "?supprimer");

    expect(response!.status()).toBe(200);
    await expect(
      page.getByText(
        "Impossible de supprimer « Miel fictif » : des recettes l’utilisent.",
        { exact: true },
      ),
    ).toBeVisible();
    await expect(page.getByRole("list").getByRole("link")).toHaveText([
      "Assiette fictive",
      "Marmite fictive du dimanche",
    ]);
  });

  test("a direct post is refused with 409 and the same page", async ({
    page,
    baseURL,
  }) => {
    const response = await page.request.post(product("106"), {
      headers: { Origin: baseURL! },
      form: { intent: "delete" },
      maxRedirects: 0,
    });

    expect(response.status()).toBe(409);
    expect(await response.text()).toContain(
      "Impossible de supprimer « Farine fictive » : une recette l’utilise.",
    );
    expect((await page.goto(product("106")))!.status()).toBe(200);
  });

  test("a variant: the refusal is next to it, and the free one has none", async ({
    page,
  }) => {
    await page.goto(product("114"));
    await variantRow(page, "kalamata").click();
    const answered = page.waitForResponse(
      (one) => one.request().method() === "POST",
    );

    await page.getByRole("button", { name: "Supprimer kalamata" }).click();

    expect((await answered).status()).toBe(409);
    const item = page
      .getByRole("listitem")
      .filter({ has: page.getByLabel("Variante kalamata") });
    await expect(item).toContainText(
      "Impossible de supprimer « kalamata » : des recettes l’utilisent.",
    );
    await expect(item.getByRole("link")).toHaveText([
      "Marmite fictive du dimanche",
      "Salade fictive",
    ]);
    await expect(page.getByText(/^Impossible de supprimer/)).toHaveCount(1);
    // Both variants are still there.
    await page.goto(product("114"));
    await expect(page.getByLabel(/^Variante /)).toHaveCount(2);
  });

  test("Supprimer has a red border and text, and is not filled", async ({
    page,
  }) => {
    await page.goto(product("114"));
    await variantRow(page, "vertes").click();

    // This red on the card has a contrast of more than 7:1.
    const button = page.getByRole("button", { name: "Supprimer vertes" });
    await expect(button).toBeVisible();
    await expect(button).toHaveCSS("border-top-color", "rgb(164, 22, 26)");
    await expect(button).toHaveCSS("color", "rgb(164, 22, 26)");
    await expect(button).not.toHaveCSS("background-color", "rgb(164, 22, 26)");
  });

  test("the inventaire links to the recipes", async ({ page }) => {
    await page.goto("/inventaire");
    await page.getByRole("link", { name: "Recettes" }).click();
    await expect(page).toHaveURL("/");
  });
});
