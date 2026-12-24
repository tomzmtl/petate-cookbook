import {
  expect,
  test,
  type APIRequestContext,
  type Locator,
  type Page,
} from "@playwright/test";
import { signIn } from "./session";

// "Add to list" on a recipe, on the kitchen iPad (spec/SPEC-recipes.md). The
// recipes are those of tests/support/recipes.sql.
//
// Each test starts from an empty list, and the list is shared by the whole
// run. So this file has a Playwright project of its own, which runs after
// every other test that uses the list (playwright.config.ts).

const MARMITE = "/recettes/marmite-fictive";
const SALADE = "/recettes/salade-fictive";
const ENTRIES = "/api/liste/entrees";
const FAILED = "La modification n’a pas pu être enregistrée.";

const id = (end: string) => `f1c71f00-0000-4000-8000-000000000${end}`;
const FARINE = { productId: id("106"), variantId: null };
const COURGE = { productId: id("104"), variantId: null };
const RIZ = { productId: id("115"), variantId: null };
const KALAMATA = { productId: id("114"), variantId: id("204") };
const MARMITE_ID = id("301");
const SALADE_ID = id("302");

interface Entry {
  id: string;
  productId: string;
  variantId: string | null;
  inCart: boolean;
  recipes: { id: string; name: string }[];
}

let errors: string[] = [];

test.beforeEach(async ({ page, context, baseURL }) => {
  await signIn(context, baseURL!);
  await emptyList(page.request, baseURL!);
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

test.afterEach(() => {
  // Some tests make a request fail, and the browser reports that itself.
  expect(
    errors.filter((text) => !/Failed to load resource/.test(text)),
  ).toEqual([]);
});

async function entries(request: APIRequestContext): Promise<Entry[]> {
  const response = await request.get(ENTRIES);
  expect(response.status()).toBe(200);
  return ((await response.json()) as { entries: Entry[] }).entries;
}

/** What another device does: a change through the API, not on this page. */
async function send(
  request: APIRequestContext,
  baseURL: string,
  path: string,
  data: object,
) {
  const response = await request.post(path, {
    headers: { Origin: baseURL },
    data,
  });
  expect(response.status(), path).toBe(200);
}

async function putInCart(
  request: APIRequestContext,
  baseURL: string,
  pair: { productId: string; variantId: string | null },
) {
  const entry = (await entries(request)).find(
    (one) =>
      one.productId === pair.productId && one.variantId === pair.variantId,
  )!;
  await send(request, baseURL, `${ENTRIES}/${entry.id}`, { inCart: true });
}

async function emptyList(request: APIRequestContext, baseURL: string) {
  const all = await entries(request);
  for (const { id, inCart } of all) {
    if (!inCart) {
      await send(request, baseURL, `${ENTRIES}/${id}`, { inCart: true });
    }
  }
  if (all.length > 0) {
    await send(request, baseURL, "/api/liste/vider", {
      ids: all.map((entry) => entry.id),
    });
  }
  expect(await entries(request)).toEqual([]);
}

async function open(page: Page, path: string) {
  await page.goto(path);
  // The controls are disabled until their script runs.
  await expect(
    page.locator("[data-product] button:not([hidden])").first(),
  ).toBeEnabled();
}

function line(page: Page, text: string): Locator {
  return page
    .getByRole("region", { name: /^Ingrédients/ })
    .getByRole("listitem")
    .filter({ has: page.locator(".line", { hasText: text }) });
}

/** The check mark of a control when it is no button. */
function checkMark(one: Locator): Locator {
  return one.locator(".action > span").filter({ visible: true });
}

/** "✓ Sur la liste" for a screen reader, no button: this recipe is a source. */
async function expectAdded(one: Locator) {
  await expect(checkMark(one)).toHaveText(/^✓ Sur la liste : /);
  await expect(one.getByRole("button")).toHaveCount(0);
}

async function comeBack(page: Page) {
  await page.evaluate(() =>
    document.dispatchEvent(new Event("visibilitychange")),
  );
}

test.describe("ajouter à la liste", () => {
  test("only a line with a product has a control, named as on /liste", async ({
    page,
  }) => {
    await open(page, MARMITE);

    // 20 lines, of which two have no product.
    await expect(page.getByRole("button", { name: /^Ajouter / })).toHaveCount(
      18,
    );
    await expect(
      line(page, "Poivre du moulin").getByRole("button"),
    ).toHaveCount(0);
    await expect(
      line(page, "Épices mélangées").getByRole("button"),
    ).toHaveCount(0);
    const tomates = line(page, "Tomates du jardin").getByRole("button");
    await expect(tomates).toHaveAccessibleName(
      "Ajouter Tomates fictives · en dés à la liste",
    );
    // To the eye, only the label.
    await expect(line(page, "Tomates du jardin").locator(".line")).toHaveText(
      "2 petites boîtes · Tomates du jardin",
    );
  });

  test("a tap adds the product and its variant, and /liste names the recipe", async ({
    page,
  }) => {
    await open(page, MARMITE);
    const tomates = line(page, "Tomates du jardin");

    await tomates.getByRole("button").click();

    await expectAdded(tomates);
    await expect(page.getByRole("status")).toHaveText(
      "✓ Sur la liste : Tomates fictives · en dés",
    );
    await page.reload();
    await expectAdded(tomates);
    await page.getByRole("link", { name: "Liste", exact: true }).click();
    const rows = page
      .getByRole("list", { name: "À acheter" })
      .getByRole("listitem");
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText("Tomates fictives · en dés");
    await expect(rows).toContainText("Marmite fictive du dimanche");
  });

  test("on the list by hand: a tap adds the name of the recipe", async ({
    page,
    baseURL,
  }) => {
    await send(page.request, baseURL!, ENTRIES, FARINE);
    await open(page, MARMITE);
    const farine = line(page, "Farine fictive");
    const button = farine.getByRole("button");
    await expect(button).toHaveAccessibleName(
      "✓ Sur la liste : Farine fictive. Ajouter cette recette",
    );

    await button.click();

    await expectAdded(farine);
    await expect
      .poll(async () => (await entries(page.request))[0].recipes)
      .toEqual([{ id: MARMITE_ID, name: "Marmite fictive du dimanche" }]);
    expect(await entries(page.request)).toHaveLength(1);
  });

  test("a second recipe adds its name to the same entry", async ({
    page,
    baseURL,
  }) => {
    await send(page.request, baseURL!, ENTRIES, {
      ...KALAMATA,
      recipeId: MARMITE_ID,
    });
    await open(page, SALADE);
    const olives = line(page, "Olives fictives · kalamata");
    await expect(olives.getByRole("button")).toHaveAccessibleName(
      "✓ Sur la liste : Olives fictives · kalamata. Ajouter cette recette",
    );

    await olives.getByRole("button").click();

    await expectAdded(olives);
    await expect(page.getByRole("status")).not.toBeEmpty();
    await page.getByRole("link", { name: "Liste", exact: true }).click();
    const rows = page
      .getByRole("list", { name: "À acheter" })
      .getByRole("listitem");
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText(
      "Marmite fictive du dimanche, Salade fictive",
    );
  });

  test("in the cart: a tap puts it back on the list, with the recipe", async ({
    page,
    baseURL,
  }) => {
    await send(page.request, baseURL!, ENTRIES, FARINE);
    await putInCart(page.request, baseURL!, FARINE);
    await open(page, MARMITE);
    const farine = line(page, "Farine fictive");
    await expect(farine.getByRole("button")).toHaveAccessibleName(
      "Dans le panier : Farine fictive. Remettre sur la liste",
    );

    await farine.getByRole("button").click();

    await expectAdded(farine);
    await expect
      .poll(async () => await entries(page.request))
      .toMatchObject([
        { ...FARINE, inCart: false, recipes: [{ id: MARMITE_ID }] },
      ]);
  });

  test("two lines with one product and variant change together", async ({
    page,
  }) => {
    await open(page, MARMITE);

    await line(page, "Quelques olives").getByRole("button").click();

    await expectAdded(line(page, "Quelques olives"));
    await expectAdded(line(page, "Olives fictives · kalamata"));
    await expect
      .poll(async () => await entries(page.request))
      .toMatchObject([KALAMATA]);
  });

  test("a draft is a source too, and ×2 changes nothing on the list", async ({
    page,
  }) => {
    await open(page, "/recettes/assiette-fictive");
    await page.getByRole("button", { name: "×2" }).click();
    const sent = page.waitForRequest((one) => one.method() === "POST");

    await line(page, "Miel fictif").getByRole("button").click();

    // The product, its variant and the recipe: no quantity.
    expect((await sent).postDataJSON()).toEqual({
      productId: id("111"),
      variantId: null,
      recipeId: id("304"),
    });
    await expect
      .poll(async () => await entries(page.request))
      .toMatchObject([{ recipes: [{ name: "Assiette fictive" }] }]);
    await expect(line(page, "Miel fictif")).toContainText("4 c. à table");
  });

  test("shows a tap at once, and sends the taps one after the other", async ({
    page,
  }) => {
    const sent: string[] = [];
    let answer = () => {};
    const held = new Promise<void>((resolve) => (answer = resolve));
    await page.route(`**${ENTRIES}`, async (route) => {
      sent.push(route.request().postDataJSON().productId);
      if (sent.length === 1) await held;
      await route.continue();
    });
    await open(page, MARMITE);

    await line(page, "Farine fictive").getByRole("button").click();
    await line(page, "Riz fictif").getByRole("button").click();

    await expectAdded(line(page, "Farine fictive"));
    await expectAdded(line(page, "Riz fictif"));
    expect(sent).toEqual([FARINE.productId]);
    answer();
    await expect.poll(() => sent).toEqual([FARINE.productId, RIZ.productId]);
    await expect.poll(async () => (await entries(page.request)).length).toBe(2);
  });

  test("each control is large, and has colours of its own", async ({
    page,
  }) => {
    await open(page, MARMITE);
    const button = line(page, "Farine fictive").getByRole("button");

    const size = (await button.boundingBox())!;
    expect(size.width).toBeGreaterThanOrEqual(44);
    expect(size.height).toBeGreaterThanOrEqual(44);
    // Not the button colours of the browser: the card, and the pen.
    await expect(button).toHaveCSS("background-color", "rgb(255, 254, 250)");
    await expect(button.locator("svg")).toHaveCSS("stroke", "rgb(31, 70, 145)");

    await button.click();
    const added = checkMark(line(page, "Farine fictive"));
    await expect(added).toHaveCSS("border-top-style", "none");
    // Muted: there is nothing to do.
    await expect(added.locator("svg")).toHaveCSS("stroke", "rgb(87, 96, 122)");
    expect((await added.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  });
});

test.describe("une demande qui échoue", () => {
  for (const [how, fail] of [
    ["an error of the server", { status: 500, body: "{}" }],
    ["no signal", null],
  ] as const) {
    test(`${how}: goes back with a message, until the next success`, async ({
      page,
    }) => {
      await open(page, MARMITE);
      await page.route(`**${ENTRIES}`, (route) =>
        fail ? route.fulfill(fail) : route.abort(),
      );
      const farine = line(page, "Farine fictive").getByRole("button");

      await farine.click();

      await expect(page.getByText(FAILED)).toBeVisible();
      await expect(page.getByText(FAILED)).toBeInViewport();
      await expect(farine).toHaveAccessibleName(
        "Ajouter Farine fictive à la liste",
      );
      expect(await entries(page.request)).toEqual([]);

      await page.unroute(`**${ENTRIES}`);
      await farine.click();
      await expectAdded(line(page, "Farine fictive"));
      await expect(page.getByText(FAILED)).toHaveCount(0);
    });
  }

  test("signed out meanwhile: leads to the sign-in page, and back here", async ({
    page,
    context,
  }) => {
    await open(page, MARMITE);
    await context.clearCookies();

    await line(page, "Farine fictive").getByRole("button").click();

    await expect(page).toHaveURL(`/connexion?next=${MARMITE}`);
  });
});

test.describe("le retour sur la recette", () => {
  test("shows that an item left the list on the phone, and one tap adds it again", async ({
    page,
    baseURL,
  }) => {
    for (const pair of [FARINE, COURGE]) {
      await send(page.request, baseURL!, ENTRIES, {
        ...pair,
        recipeId: MARMITE_ID,
      });
    }
    await open(page, MARMITE);
    await expectAdded(line(page, "Farine fictive"));
    await emptyList(page.request, baseURL!);
    await send(page.request, baseURL!, ENTRIES, COURGE);

    await comeBack(page);

    const farine = line(page, "Farine fictive");
    await expect(farine.getByRole("button")).toHaveAccessibleName(
      "Ajouter Farine fictive à la liste",
    );
    // On the list again, but no longer from this recipe.
    await expect(
      line(page, "Courge fictive").getByRole("button"),
    ).toHaveAccessibleName(
      "✓ Sur la liste : Courge fictive. Ajouter cette recette",
    );
    await farine.getByRole("button").click();
    await expectAdded(farine);
    await expect
      .poll(async () =>
        (await entries(page.request)).find(
          (one) => one.productId === FARINE.productId,
        ),
      )
      .toMatchObject({ inCart: false, recipes: [{ id: MARMITE_ID }] });
  });

  test("the Back button shows what changed on /liste", async ({ page }) => {
    await open(page, MARMITE);
    await line(page, "Farine fictive").getByRole("button").click();
    await expect(page.getByRole("status")).not.toBeEmpty();
    await page.getByRole("link", { name: "Liste", exact: true }).click();
    await page
      .getByRole("list", { name: "À acheter" })
      .getByRole("button", { name: /^Farine fictive/ })
      .click();
    await expect
      .poll(async () => (await entries(page.request))[0].inCart)
      .toBe(true);

    await page.goBack();

    await expect(
      line(page, "Farine fictive").getByRole("button"),
    ).toHaveAccessibleName(
      "Dans le panier : Farine fictive. Remettre sur la liste",
    );
  });

  for (const status of [401, 500]) {
    test(`a refresh that fails with ${status} changes nothing and says nothing`, async ({
      page,
      baseURL,
    }) => {
      await send(page.request, baseURL!, ENTRIES, {
        ...FARINE,
        recipeId: MARMITE_ID,
      });
      await open(page, MARMITE);
      await page.route(`**${ENTRIES}`, (route) =>
        route.fulfill({ status, body: "{}" }),
      );
      const answered = page.waitForResponse(`**${ENTRIES}`);

      await comeBack(page);
      await (await answered).finished();

      // The page had time to react to the answer.
      await page.evaluate(() => new Promise((done) => setTimeout(done, 200)));
      await expectAdded(line(page, "Farine fictive"));
      await expect(page.getByText(FAILED)).toHaveCount(0);
      await expect(page).toHaveURL(MARMITE);
    });
  }

  test("a tap during a refresh wins over its answer", async ({
    page,
    baseURL,
  }) => {
    await send(page.request, baseURL!, ENTRIES, {
      ...COURGE,
      recipeId: SALADE_ID,
    });
    await open(page, MARMITE);
    let answer = () => {};
    const held = new Promise<void>((resolve) => (answer = resolve));
    let started = () => {};
    const reading = new Promise<void>((resolve) => (started = resolve));
    await page.route(`**${ENTRIES}`, async (route) => {
      if (route.request().method() !== "GET") return route.continue();
      // The list from before the tap, answered after it.
      const old = await route.fetch();
      started();
      await held;
      await route.fulfill({ response: old });
    });

    await comeBack(page);
    await reading;
    await line(page, "Farine fictive").getByRole("button").click();
    await expect(page.getByRole("status")).not.toBeEmpty();
    const read = page.waitForResponse(
      (one) => one.request().method() === "GET" && one.url().endsWith(ENTRIES),
    );
    answer();
    await (await read).finished();

    await page.evaluate(() => new Promise((done) => setTimeout(done, 200)));
    await expectAdded(line(page, "Farine fictive"));
  });
});
