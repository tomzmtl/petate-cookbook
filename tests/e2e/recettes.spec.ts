import { expect, test, type Locator, type Page } from "@playwright/test";
import { signIn } from "./session";
import { E2E_PASSPHRASE } from "./test-secrets";

// The public recipe pages on the kitchen iPad (spec/SPEC-recipes.md): the list
// at /, a recipe, ×2, and who sees what. The recipes come from
// tests/support/recipes.sql and prepare-db.mjs, and these tests only read
// them. "Add to list" is in recettes-ajout.spec.ts.

const MARMITE = "/recettes/marmite-fictive";
const MARMITE_ID = "f1c71f00-0000-4000-8000-000000000301";
const DRAFT = "/recettes/assiette-fictive";
/** 30 lines and 20 steps: both columns are higher than the screen. */
const LONG = "/recettes/recette-de-budget";

/** Each line of the marmite, at ×1 and at ×2. */
const LINES: [once: string, twice: string][] = [
  ["1500 g · Farine fictive", "3000 g · Farine fictive"],
  ["1,5 kg · Courge fictive, en cubes", "3 kg · Courge fictive, en cubes"],
  ["750 ml · Bouillon fictif, chaud", "1500 ml · Bouillon fictif, chaud"],
  ["0,25 l · Eau fictive", "0,5 l · Eau fictive"],
  [
    "2 ½ lb · Haricots fictifs, trempés la veille",
    "5 lb · Haricots fictifs, trempés la veille",
  ],
  ["5,4 oz · Fromage fictif · râpé", "10,8 oz · Fromage fictif · râpé"],
  ["⅛ c. à thé · Muscade fictive", "¼ c. à thé · Muscade fictive"],
  [
    "¾ c. à soupe · Huile fictive · noisette",
    "1 ½ c. à soupe · Huile fictive · noisette",
  ],
  ["1 ½ tasse · Riz fictif", "3 tasses · Riz fictif"],
  ["2 tasses · Lentilles fictives", "4 tasses · Lentilles fictives"],
  ["⅓ tasse · Miel fictif", "⅔ tasse · Miel fictif"],
  [
    "3 gousses d’ail · Ail fictif, émincées",
    "6 gousses d’ail · Ail fictif, émincées",
  ],
  [
    "2 petites boîtes · Tomates du jardin",
    "4 petites boîtes · Tomates du jardin",
  ],
  ["⅔ branche · Céleri fictif", "1 ⅓ branche · Céleri fictif"],
  ["2 · Oignon fictif, en quartiers", "4 · Oignon fictif, en quartiers"],
  ["Sel fictif", "Sel fictif"],
  ["1 pincée · Poivre du moulin", "2 pincées · Poivre du moulin"],
  [
    "½ tasse · Olives fictives · kalamata",
    "1 tasse · Olives fictives · kalamata",
  ],
  ["Quelques olives, pour décorer", "Quelques olives, pour décorer"],
  ["1 ¼ pinch · Épices mélangées", "2 ½ pinch · Épices mélangées"],
];
const ONCE = LINES.map(([once]) => once);
const TWICE = LINES.map(([, twice]) => twice);

let errors: string[] = [];

// A CSP violation is a console error too.
test.beforeEach(({ page }) => {
  errors = [];
  page.on("console", (message) => {
    if (
      message.type() === "error" ||
      /content security policy/i.test(message.text())
    ) {
      errors.push(message.text());
    }
  });
  page.on("pageerror", (error) => errors.push(error.message));
});

/** No error on the page, except the browser's own line about a 404. */
function expectNoErrors() {
  expect(errors.filter((text) => !/status of 404/.test(text))).toEqual([]);
}

function ingredients(page: Page) {
  return page.getByRole("region", { name: /^Ingrédients/ });
}

function lines(page: Page) {
  return ingredients(page).getByRole("listitem");
}

function steps(page: Page) {
  return page.getByRole("region", { name: "Préparation" });
}

function double(page: Page) {
  return page.getByRole("button", { name: "×2" });
}

async function box(locator: Locator) {
  return (await locator.boundingBox())!;
}

/** The contrast of the text with the first background behind it. */
function contrast(locator: Locator): Promise<number> {
  return locator.evaluate((element) => {
    const rgba = (color: string) => color.match(/[\d.]+/g)!.map(Number);
    const luminance = (color: string) => {
      const [r, g, b] = rgba(color)
        .slice(0, 3)
        .map((value) => value / 255)
        .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    let behind: Element | null = element;
    while (behind && rgba(getComputedStyle(behind).backgroundColor)[3] === 0) {
      behind = behind.parentElement;
    }
    const text = luminance(getComputedStyle(element).color);
    const back = behind
      ? luminance(getComputedStyle(behind).backgroundColor)
      : 1;
    return (Math.max(text, back) + 0.05) / (Math.min(text, back) + 0.05);
  });
}

test.describe("la liste des recettes", () => {
  test("shows the public the published recipes in alphabetical order, and no trace of a draft", async ({
    page,
  }) => {
    const response = await page.goto("/");

    const links = page.getByRole("list").getByRole("link");
    const names = await links.allInnerTexts();
    expect(names.filter((name) => name.includes("fictive"))).toEqual([
      "Marmite fictive du dimanche",
      "Salade fictive",
      "Trempette fictive",
    ]);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, "fr")));
    const html = await response!.text();
    expect(html).not.toMatch(/assiette|brouillon|draft/i);
    await expect(page.getByRole("link", { name: "Liste" })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Inventaire" })).toHaveCount(0);
    expect(response!.headers()["cache-control"] ?? "").not.toContain("private");

    await links.filter({ hasText: "Salade fictive" }).click();
    await expect(page).toHaveURL("/recettes/salade-fictive");
    await expect(
      page.getByRole("heading", { level: 1, name: "Salade fictive" }),
    ).toBeVisible();
    expectNoErrors();
  });

  test("Connexion signs the owner in, and comes back to the list with its drafts", async ({
    page,
  }) => {
    await page.goto("/");
    await page.getByRole("link", { name: "Connexion" }).click();
    await expect(page).toHaveURL("/connexion?next=/");
    await page.getByLabel("Mot de passe").fill(E2E_PASSPHRASE);
    await page.getByRole("button", { name: "Se connecter" }).click();

    await expect(page).toHaveURL("/");
    const rows = page.getByRole("list").getByRole("listitem");
    // By name, the draft is before all the others.
    await expect(rows.first()).toContainText("Assiette fictive");
    await expect(rows.first()).toContainText("Brouillon");
    await expect(page.getByText("Brouillon")).toHaveCount(1);
    await expect(page.getByRole("link", { name: "Connexion" })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Liste" })).toHaveAttribute(
      "href",
      "/liste",
    );
    await expect(
      page.getByRole("link", { name: "Inventaire" }),
    ).toHaveAttribute("href", "/inventaire");
    const again = await page.request.get("/");
    expect(again.headers()["cache-control"]).toBe("private, no-store");

    await rows.first().getByRole("link").click();
    await expect(page).toHaveURL(DRAFT);
    expectNoErrors();
  });
});

test.describe("une recette", () => {
  test("shows each line, the numbered steps as plain text, and the way back", async ({
    page,
  }) => {
    await page.goto(MARMITE);

    await expect(page).toHaveTitle("Marmite fictive du dimanche");
    await expect(
      page.getByRole("heading", {
        level: 1,
        name: "Marmite fictive du dimanche",
      }),
    ).toBeVisible();
    await expect(lines(page)).toHaveText(ONCE);
    await expect(steps(page).locator("ol > li")).toHaveCount(7);
    await expect(steps(page).locator("ol > li").nth(3)).toHaveText(
      "Cette étape contient <b>texte</b> : la page montre les signes, et rien n’est en gras.",
    );
    await expect(steps(page).locator("b")).toHaveCount(0);

    await page.getByRole("link", { name: "← Recettes" }).click();
    await expect(page).toHaveURL("/");
    expectNoErrors();
  });

  test("has no empty section, and no ×2 without a quantity", async ({
    page,
  }) => {
    await page.goto("/recettes/trempette-fictive");
    await expect(lines(page)).toHaveText([
      "Yogourt nature",
      "Ciboulette, hachée",
    ]);
    await expect(steps(page)).toHaveCount(0);
    await expect(double(page)).toHaveCount(0);

    // No lines and no steps.
    await page.goto("/recettes/recette-de-budget-002");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "Recette de budget 002",
    );
    await expect(page.getByRole("heading", { level: 2 })).toHaveCount(0);
    expectNoErrors();
  });

  test("gives the public the same 404 for a draft and for an unknown address", async ({
    page,
    request,
  }) => {
    const draft = await request.get(DRAFT);
    const unknown = await request.get("/recettes/recette-inconnue");

    expect(draft.status()).toBe(404);
    expect(unknown.status()).toBe(404);
    expect(await draft.text()).toBe(await unknown.text());
    // Except the date, and the length of time that it took.
    const headers = (all: Record<string, string>) =>
      Object.fromEntries(
        Object.entries(all).filter(([name]) => !/date|timing/.test(name)),
      );
    expect(headers(draft.headers())).toEqual(headers(unknown.headers()));

    await page.goto(DRAFT);
    await expect(
      page.getByRole("heading", { name: "Recette introuvable" }),
    ).toBeVisible();
    await page.getByRole("link", { name: "← Recettes" }).click();
    await expect(page).toHaveURL("/");
    expectNoErrors();
  });

  test("opens a draft for the signed-in owner, with its mark", async ({
    page,
    context,
    baseURL,
  }) => {
    await signIn(context, baseURL!);

    const response = await page.goto(DRAFT);

    expect(response!.status()).toBe(200);
    expect(response!.headers()["cache-control"]).toBe("private, no-store");
    await expect(page.getByText("Brouillon", { exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "Liste" })).toHaveAttribute(
      "href",
      "/liste",
    );
    await expect(
      page.getByRole("link", { name: "Inventaire" }),
    ).toHaveAttribute("href", "/inventaire");
    await page.goto(MARMITE);
    await expect(page.getByText("Brouillon", { exact: true })).toHaveCount(0);
    expectNoErrors();
  });

  test("gives the public no control, no product id and no code for the list", async ({
    page,
    request,
  }) => {
    const scripts: string[] = [];
    page.on("request", (one) => {
      if (one.resourceType() === "script") scripts.push(one.url());
    });
    const response = await page.goto(MARMITE, { waitUntil: "load" });
    await expect(double(page)).toBeEnabled();

    const html = await response!.text();
    // Every id of the made-up rows starts in this way.
    expect(html).not.toContain("f1c71f00");
    expect(html).not.toMatch(/data-(product|variant|recipe|state)|panier/i);
    expect(html).not.toMatch(/Ajouter .* à la liste/);
    // The label hides the product from the public too.
    expect(html).not.toContain("Tomates fictives");
    await expect(ingredients(page).getByRole("button")).toHaveCount(1);
    await expect(page.getByRole("link", { name: "Inventaire" })).toHaveCount(0);
    expect(scripts.length).toBeGreaterThan(0);
    for (const script of scripts) {
      const code = await (await request.get(script)).text();
      expect(code, script).not.toContain("/api/liste");
    }
    expectNoErrors();
  });

  test("can be read without JavaScript, and shows nothing that is false", async ({
    browser,
    baseURL,
  }) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    await signIn(context, baseURL!);
    const page = await context.newPage();

    await page.goto(baseURL + MARMITE);

    await expect(lines(page)).toHaveCount(LINES.length);
    await expect(steps(page).locator("ol > li")).toHaveCount(7);
    // Each control waits for its script: hidden or disabled.
    for (const button of await page.getByRole("button").all()) {
      await expect(button).toBeDisabled();
    }
    await context.close();
  });
});

test.describe("×2", () => {
  test("doubles each quantity and says so, and leaves the steps alone", async ({
    page,
  }) => {
    await page.goto(MARMITE);
    const before = await steps(page).innerText();
    await expect(double(page)).toHaveAttribute("aria-pressed", "false");
    const plain = await double(page).evaluate(
      (button) => getComputedStyle(button).backgroundColor,
    );

    await double(page).click();

    await expect(lines(page)).toHaveText(TWICE);
    await expect(double(page)).toHaveAttribute("aria-pressed", "true");
    await expect(double(page)).not.toHaveCSS("background-color", plain);
    await expect(
      page.getByRole("heading", { name: "Ingrédients ×2", exact: true }),
    ).toBeVisible();
    expect(await steps(page).innerText()).toBe(before);

    await double(page).click();

    await expect(lines(page)).toHaveText(ONCE);
    await expect(
      page.getByRole("heading", { name: "Ingrédients", exact: true }),
    ).toBeVisible();
    expectNoErrors();
  });

  test("stays after a reload, and is off when the recipe is opened again", async ({
    page,
  }) => {
    await page.goto(MARMITE);
    await double(page).click();
    await expect(page).toHaveURL(MARMITE);

    await page.reload();
    await expect(lines(page)).toHaveText(TWICE);
    await expect(double(page)).toHaveAttribute("aria-pressed", "true");
    await page.reload();
    await expect(lines(page)).toHaveText(TWICE);

    // From the list.
    await page.getByRole("link", { name: "← Recettes" }).click();
    await page
      .getByRole("link", { name: "Marmite fictive du dimanche" })
      .click();
    await expect(double(page)).toBeEnabled();
    await expect(double(page)).toHaveAttribute("aria-pressed", "false");
    await expect(lines(page)).toHaveText(ONCE);

    // From a link.
    await double(page).click();
    await page.goto(MARMITE + "?lien");
    await expect(double(page)).toBeEnabled();
    await expect(lines(page)).toHaveText(ONCE);
    expectNoErrors();
  });

  test("turned off again, stays off after a reload", async ({ page }) => {
    await page.goto(MARMITE);
    await double(page).click();
    await double(page).click();

    await page.reload();

    await expect(double(page)).toBeEnabled();
    await expect(lines(page)).toHaveText(ONCE);
  });

  for (const signedIn of [false, true]) {
    test(`is still on after the Back button, signed ${signedIn ? "in" : "out"}`, async ({
      page,
      context,
      baseURL,
    }) => {
      if (signedIn) await signIn(context, baseURL!);
      await page.goto(MARMITE);
      await double(page).click();
      await page
        .getByRole("link", { name: signedIn ? "Liste" : "← Recettes" })
        .click();
      await expect(page).toHaveURL(signedIn ? "/liste" : "/");

      await page.goBack();

      await expect(page).toHaveURL(MARMITE);
      await expect(double(page)).toHaveAttribute("aria-pressed", "true");
      await expect(ingredients(page)).toContainText("3000 g");
      expectNoErrors();
    });
  }
});

test.describe("la mise en page d'une recette", () => {
  test("has the ingredients on the left in landscape, in view while the steps scroll", async ({
    page,
  }) => {
    await page.goto(LONG);
    const left = await box(ingredients(page));
    const right = await box(steps(page));
    expect(left.x + left.width).toBeLessThanOrEqual(right.x);
    expect(Math.abs(left.y - right.y)).toBeLessThan(1);

    await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
    await expect(steps(page).locator("ol > li").last()).toBeInViewport();
    const height = page.viewportSize()!.height;
    const after = await box(ingredients(page));
    expect(after.y).toBeGreaterThanOrEqual(-1);
    expect(after.y + after.height).toBeLessThanOrEqual(height + 1);
    await expect(
      page.getByRole("heading", { name: /^Ingrédients/ }),
    ).toBeInViewport();

    // Higher than the screen, so the column scrolls by itself.
    const scrolled = await page.evaluate(() => scrollY);
    await ingredients(page).evaluate((column) => {
      column.scrollTop = column.scrollHeight;
    });
    await expect(lines(page).last()).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => scrollY)).toBe(scrolled);
  });

  test("has the ingredients above the steps in portrait, and below 1000 px", async ({
    page,
  }) => {
    for (const size of [
      { width: 768, height: 1024 },
      { width: 999, height: 460 },
    ]) {
      await page.setViewportSize(size);
      await page.goto(LONG);
      const above = await box(ingredients(page));
      const below = await box(steps(page));
      expect(above.y + above.height).toBeLessThanOrEqual(below.y);
    }

    await page.setViewportSize({ width: 1000, height: 768 });
    expect((await box(steps(page))).x).toBeGreaterThan(
      (await box(ingredients(page))).width,
    );
  });

  test("can be read at arm's length, with large controls", async ({
    page,
    context,
    baseURL,
  }) => {
    await signIn(context, baseURL!);
    await page.goto(LONG);
    await expect(double(page)).toBeEnabled();

    const texts = [
      ingredients(page).locator(".line").first(),
      ingredients(page).locator(".note").first(),
      steps(page).locator("ol > li").first(),
    ];
    for (const text of texts) {
      const size = await text.evaluate((e) => getComputedStyle(e).fontSize);
      expect(parseFloat(size)).toBeGreaterThanOrEqual(20);
      expect(await contrast(text)).toBeGreaterThanOrEqual(4.5);
    }
    for (const control of [
      ...(await page.getByRole("button").all()),
      ...(await page.getByRole("link").all()),
    ]) {
      expect((await box(control)).height).toBeGreaterThanOrEqual(44);
      expect(await contrast(control)).toBeGreaterThanOrEqual(4.5);
    }
    // Pressed, the colours change.
    await double(page).click();
    expect(await contrast(double(page))).toBeGreaterThanOrEqual(4.5);
  });

  test("nothing scrolls sideways at 375 px", async ({
    page,
    context,
    baseURL,
  }) => {
    await signIn(context, baseURL!);
    await page.setViewportSize({ width: 375, height: 667 });

    for (const path of ["/", MARMITE, LONG, DRAFT, "/recettes/inconnue"]) {
      await page.goto(path);
      const { scrollWidth, clientWidth } = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      expect(scrollWidth, path).toBeLessThanOrEqual(clientWidth);
    }
  });
});

test.describe("l'accès aux recettes", () => {
  // `astro preview` answers OPTIONS itself, so only middleware.test.ts can
  // show the 405 for it.
  test("the public pages are for reading only", async ({
    request,
    baseURL,
  }) => {
    for (const path of ["/", MARMITE, DRAFT]) {
      for (const method of ["POST", "PUT", "DELETE"]) {
        const response = await request.fetch(path, {
          method,
          headers: { Origin: baseURL! },
          maxRedirects: 0,
        });
        expect(response.status(), `${method} ${path}`).toBe(405);
        expect(response.headers()["allow"]).toBe("GET, HEAD");
      }
      const elsewhere = await request.post(path, {
        headers: { Origin: "https://evil.example" },
        maxRedirects: 0,
      });
      expect(elsewhere.status(), path).toBe(403);
    }
    expect((await request.head(MARMITE)).status()).toBe(200);
    expect((await request.get(MARMITE + "/")).status()).toBe(200);
  });

  test("every other address under /recettes is private", async ({
    request,
  }) => {
    for (const path of [
      "/recettes",
      "/recettes/marmite-fictive/modifier",
      "/recettes/Marmite-fictive",
    ]) {
      const response = await request.get(path, { maxRedirects: 0 });
      expect(response.status(), path).toBe(302);
      expect(response.headers()["location"], path).toMatch(
        /^\/connexion\?next=/,
      );
    }
    const api = await request.get("/api/liste/entrees", { maxRedirects: 0 });
    expect(api.status()).toBe(401);
  });

  test("asks search engines not to index any page", async ({ request }) => {
    for (const path of ["/", MARMITE, DRAFT, "/connexion", "/liste"]) {
      const response = await request.get(path, { maxRedirects: 0 });
      expect(response.headers()["x-robots-tag"], path).toBe("noindex");
    }
    // A robots.txt that blocks the pages would hide that header.
    const robots = await request.get("/robots.txt", { maxRedirects: 0 });
    expect(robots.status()).not.toBe(200);
  });
});

test.describe("l'éditeur, vu de l'iPad", () => {
  test("the links to the editor are not visible to the signed-in owner", async ({
    page,
    context,
    baseURL,
  }) => {
    await signIn(context, baseURL!);
    for (const [path, href, name] of [
      ["/", "/editeur", "Nouvelle recette"],
      [MARMITE, `/editeur/${MARMITE_ID}`, "Modifier"],
    ]) {
      await page.goto(path);
      await expect(page.getByRole("link", { name: "Liste" })).toBeVisible();
      // In the page, for a device with a mouse or a trackpad.
      await expect(page.locator(`a[href="${href}"]`)).toHaveText(name);
      await expect(page.locator(`a[href="${href}"]`)).toBeHidden();
      await expect(page.getByRole("link", { name })).toHaveCount(0);
    }
    expectNoErrors();
  });

  test("the public pages have no trace of the editor, in their HTML, styles and scripts", async ({
    page,
    request,
  }) => {
    for (const path of ["/", MARMITE, DRAFT]) {
      const files: string[] = [];
      const add = (one: { url(): string; resourceType(): string }) => {
        if (/^(script|stylesheet)$/.test(one.resourceType())) {
          files.push(one.url());
        }
      };
      page.on("request", add);
      const response = await page.goto(path, { waitUntil: "load" });
      page.off("request", add);
      const texts = [await response!.text()];
      for (const file of files) {
        texts.push(await (await request.get(file)).text());
      }
      for (const text of texts) {
        expect(text, path).not.toMatch(
          /[ée]dit(eur|or)|modifier|nouvelle recette|mouse-only|\(hover: ?hover\)|pointer: ?fine/i,
        );
      }
    }
    expectNoErrors();
  });

  test("the editor and its API are not for the public", async ({
    request,
    baseURL,
  }) => {
    for (const path of ["/editeur", `/editeur/${MARMITE_ID}`]) {
      const response = await request.get(path, { maxRedirects: 0 });
      expect(response.status(), path).toBe(302);
      expect(response.headers()["location"], path).toMatch(
        /^\/connexion\?next=/,
      );
    }
    for (const path of [
      `/api/recettes/${MARMITE_ID}`,
      `/api/recettes/${MARMITE_ID}/supprimer`,
      "/api/produits",
      `/api/produits/${MARMITE_ID}/variantes`,
    ]) {
      const response = await request.post(path, {
        headers: { Origin: baseURL! },
        data: {},
      });
      expect(response.status(), path).toBe(401);
    }
    expect((await request.get(MARMITE)).status()).toBe(200);
  });
});
