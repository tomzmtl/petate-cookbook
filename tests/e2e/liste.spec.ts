import { expect, test, type Locator, type Page } from "@playwright/test";
import { addProduct } from "./catalog";
import { signIn } from "./session";

// The shopping list on the phone (spec/SPEC-shopping-list.md). React is
// mounted by a script served from /_astro/, not by an Astro island, so the
// CSP header stays as it is: no inline script anywhere.

/** Every console error and page error, CSP violations and React's included. */
function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (
      message.type() === "error" ||
      /content security policy/i.test(message.text())
    ) {
      errors.push(message.text());
    }
  });
  page.on("pageerror", (error) => errors.push(error.message));
  return errors;
}

test.beforeEach(async ({ context, baseURL }) => {
  await signIn(context, baseURL!);
});

test.describe("liste", () => {
  test("ships no executable inline script, only the JSON data block", async ({
    page,
    baseURL,
  }) => {
    // A name that would end the data block early if it weren't escaped.
    await addProduct(page.request, baseURL!, "Sauce </script> piquante");
    const response = await page.request.get("/liste");
    const html = await response.text();

    const inline = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>/g)].map(
      ([tag]) => tag,
    );
    expect(inline).toEqual([
      '<script type="application/json" id="liste-data">',
    ]);
    expect(html).toMatch(/<script[^>]*\bsrc="\/_astro\/[^"]+\.js"/);
    // Escaped wherever it appears: as text, and as \u003c in the block.
    expect(html).not.toContain("</script> piquante");
    expect(html).toContain("Sauce \\u003c/script\\u003e piquante");
  });

  test("React takes over the page cleanly, under the real CSP", async ({
    page,
  }) => {
    const errors = collectErrors(page);

    await page.goto("/liste");

    await expect(page.locator("#liste-root > [data-ready]")).toBeAttached();
    // A hydration mismatch is reported by now (React reports it before it
    // runs effects), as a console error or a page error.
    expect(errors).toEqual([]);
    await expect(page.getByLabel("Ajouter un article")).toBeVisible();
    await expect(page.getByRole("link", { name: "Inventaire" })).toBeVisible();
  });
});

// The list is shared by every test in the run, so each test uses product
// names of its own and only looks at its own rows.
test.describe("liste: adding", () => {
  test("finds a product without its accent and adds it", async ({
    page,
    baseURL,
  }) => {
    await addProduct(page.request, baseURL!, "Crème de coco");
    const errors = collectErrors(page);
    await page.goto("/liste");
    const field = page.getByLabel("Ajouter un article");

    await field.pressSequentially("creme de co");
    await results(page).getByRole("button", { name: "Crème de coco" }).click();

    await expect(row(page, "Crème de coco")).toBeVisible();
    await expect(field).toHaveValue("");
    await expect(field).toBeFocused();
    await reloadWhenSaved(page);
    await expect(row(page, "Crème de coco")).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("finds a product by its variant and adds that variant", async ({
    page,
    baseURL,
  }) => {
    await addProduct(page.request, baseURL!, "Olives de l’essai", [
      "vertes",
      "kalamatas",
    ]);
    await page.goto("/liste");

    await page.getByLabel("Ajouter un article").pressSequentially("kalamatas");
    const result = results(page)
      .getByRole("listitem")
      .filter({ hasText: "Olives de l’essai" });
    await expect(result.getByRole("button", { name: "vertes" })).toBeVisible();
    await result.getByRole("button", { name: "kalamatas" }).click();

    await expect(row(page, "Olives de l’essai · kalamatas")).toBeVisible();
    // Only the variant: the plain product isn't added with it.
    await expect(row(page, "Olives de l’essai")).toHaveCount(0);
  });

  test("marks what's already on the list, and doesn't add it twice", async ({
    page,
    baseURL,
  }) => {
    await addProduct(page.request, baseURL!, "Riz à sushi", ["rond"]);
    await page.goto("/liste");
    const field = page.getByLabel("Ajouter un article");
    await field.pressSequentially("riz a sushi");
    await results(page).getByRole("button", { name: "Riz à sushi" }).click();

    await field.pressSequentially("riz a sushi");

    const result = results(page)
      .getByRole("listitem")
      .filter({ hasText: "Riz à sushi" });
    await expect(
      result.getByRole("button", { name: /Riz à sushi.*sur la liste/ }),
    ).toBeDisabled();
    await expect(result.getByRole("button", { name: "rond" })).toBeEnabled();
    await expect(row(page, "Riz à sushi")).toHaveCount(1);
  });

  test("shows at most 10 results, and × clears the search", async ({
    page,
    baseURL,
  }) => {
    for (let i = 1; i <= 12; i++) {
      await addProduct(page.request, baseURL!, `Épice d’essai ${i}`);
    }
    await page.goto("/liste");
    const field = page.getByLabel("Ajouter un article");

    await field.pressSequentially("epice d'essai");
    await expect(results(page).getByRole("listitem")).toHaveCount(10);

    await page.getByRole("button", { name: "Effacer" }).click();
    await expect(field).toHaveValue("");
    await expect(results(page).getByRole("listitem")).toHaveCount(0);
  });
});

test("liste: the search field has one ×, ours, and keeps the focus", async ({
  page,
}) => {
  await page.goto("/liste");
  const field = page.getByRole("searchbox");
  const clear = page.getByRole("button", { name: "Effacer" });
  await field.fill("i");
  await expect(clear).toBeVisible();
  // Without ours, the end of the field is as empty as before the text: the ×
  // of Safari, which no script can find, does not show.
  await clear.evaluate((button) => (button.style.opacity = "0"));
  const { x, y, width, height } = (await field.boundingBox())!;
  const end = {
    x: x + width / 2,
    y: y + 4,
    width: width / 2 - 4,
    height: height - 8,
  };
  const withText = await page.screenshot({ clip: end });
  await clear.evaluate((button) => (button.style.opacity = ""));

  await clear.tap();

  await expect(field).toHaveValue("");
  await expect(field).toBeFocused();
  await expect(clear).toBeHidden();
  expect((await page.screenshot({ clip: end })).equals(withText)).toBe(true);
});

test.describe("liste: a new product", () => {
  test("creates a product from the search and puts it on the list", async ({
    page,
  }) => {
    const errors = collectErrors(page);
    await page.goto("/liste");
    const field = page.getByLabel("Ajouter un article");

    await field.pressSequentially("Chutney  de mangue");
    await page
      .getByRole("button", { name: "Ajouter « Chutney de mangue »" })
      .click();

    await expect(row(page, "Chutney de mangue")).toBeVisible();
    await expect(field).toHaveValue("");
    // The phone's copy of the catalog has it now: found, already on the list.
    await field.pressSequentially("chutney de m");
    await expect(
      results(page).getByRole("button", {
        name: /Chutney de mangue.*sur la liste/,
      }),
    ).toBeDisabled();
    expect(errors).toEqual([]);
  });

  test("a name another device just created: says so, then finds it", async ({
    page,
    baseURL,
  }) => {
    await page.goto("/liste");
    await expect(page.locator("#liste-root > [data-ready]")).toBeAttached();
    // Created elsewhere after this page loaded: the phone's catalog lacks it.
    await addProduct(page.request, baseURL!, "Fenouil confit");
    const field = page.getByLabel("Ajouter un article");

    await field.pressSequentially("fenouil confit");
    await page
      .getByRole("button", { name: "Ajouter « fenouil confit »" })
      .click();

    await expect(page.getByRole("alert")).toHaveText(
      "« Fenouil confit » existe déjà.",
    );
    // The phone has caught up: the search finds it, and it can be added.
    await field.pressSequentially("fenouil confit");
    await expect(page.getByRole("button", { name: /^Ajouter « / })).toHaveCount(
      0,
    );
    await results(page).getByRole("button", { name: "Fenouil confit" }).click();
    await expect(row(page, "Fenouil confit")).toBeVisible();
  });

  test("doesn't offer to create a name the catalog already has", async ({
    page,
    baseURL,
  }) => {
    await addProduct(page.request, baseURL!, "Pâte de tamarin");
    await page.goto("/liste");
    const field = page.getByLabel("Ajouter un article");

    await field.pressSequentially("pate de tamarin");

    await expect(
      results(page).getByRole("button", { name: "Pâte de tamarin" }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: /^Ajouter « / })).toHaveCount(
      0,
    );
    // A typed accent makes it another name (the catalog's rule).
    await field.fill("Pâté de tamarin");
    await expect(
      page.getByRole("button", { name: "Ajouter « Pâté de tamarin »" }),
    ).toBeVisible();
  });
});

test.describe("liste: the cart", () => {
  test("a tap puts an item in the cart, crossed out; a tap brings it back in its place", async ({
    page,
    baseURL,
  }) => {
    const names = ["Panier essai A", "Panier essai B", "Panier essai C"];
    for (const name of names) {
      await putOnList(
        page,
        baseURL!,
        await addProduct(page.request, baseURL!, name),
      );
    }
    const errors = collectErrors(page);
    await page.goto("/liste");

    await row(page, "Panier essai B").click();

    await expect(cartRow(page, "Panier essai B")).toBeVisible();
    await expect(
      cartRow(page, "Panier essai B").getByText("Panier essai B"),
    ).toHaveCSS("text-decoration-line", "line-through");
    await expect(row(page, "Panier essai B")).toHaveCount(0);
    expect(await mine(page, "À acheter", names)).toEqual([
      "Panier essai A",
      "Panier essai C",
    ]);

    await cartRow(page, "Panier essai B").click();

    await expect(cartRow(page, "Panier essai B")).toHaveCount(0);
    expect(await mine(page, "À acheter", names)).toEqual(names);
    await reloadWhenSaved(page);
    expect(await mine(page, "À acheter", names)).toEqual(names);
    expect(errors).toEqual([]);
  });

  test("each item has a check circle, filled in the cart, that a screen reader does not name", async ({
    page,
    baseURL,
  }) => {
    const name = "Panier rond";
    await putOnList(
      page,
      baseURL!,
      await addProduct(page.request, baseURL!, name),
    );
    await page.goto("/liste");
    const circle = (one: Locator) => one.locator(".check-circle");
    const button = row(page, name).getByRole("button").first();
    await expect(button).toHaveAccessibleName(name);
    await expect(circle(row(page, name))).toHaveCSS(
      "background-color",
      "rgba(0, 0, 0, 0)",
    );
    // At the left of the name, in the target of the tap.
    expect((await circle(button).boundingBox())!.x).toBeLessThan(
      (await button.getByText(name).boundingBox())!.x,
    );

    await circle(button).tap();

    // Filled with the pen colour.
    await expect(circle(cartRow(page, name))).toHaveCSS(
      "background-color",
      "rgb(31, 70, 145)",
    );
    await expect(
      cartRow(page, name).getByRole("button").first(),
    ).toHaveAccessibleName(name);
  });

  test("shows the cart under the list, with how many are in it", async ({
    page,
    baseURL,
  }) => {
    const names = ["Panier essai D", "Panier essai E"];
    for (const name of names) {
      await putOnList(
        page,
        baseURL!,
        await addProduct(page.request, baseURL!, name),
      );
    }
    await page.goto("/liste");

    await row(page, "Panier essai D").click();
    await row(page, "Panier essai E").click();

    const cart = page.getByRole("list", { name: "Dans le panier" });
    const count = await cart.getByRole("listitem").count();
    await expect(
      page.getByRole("heading", { name: `Dans le panier (${count})` }),
    ).toBeVisible();
    // The most recently put in comes first.
    expect(await mine(page, "Dans le panier", names)).toEqual([
      "Panier essai E",
      "Panier essai D",
    ]);
    // Below what's left to buy.
    const listBox = await page
      .getByRole("list", { name: "À acheter" })
      .boundingBox();
    const cartBox = await cart.boundingBox();
    expect(cartBox!.y).toBeGreaterThan(listBox!.y);
  });
});

test.describe("liste: emptying the cart", () => {
  test("asks first; Annuler keeps the cart, Vider empties it and only it", async ({
    page,
    baseURL,
  }) => {
    const names = ["Vider essai A", "Vider essai B", "Vider essai C"];
    for (const name of names) {
      await putOnList(
        page,
        baseURL!,
        await addProduct(page.request, baseURL!, name),
      );
    }
    await page.goto("/liste");
    await row(page, "Vider essai A").click();
    await row(page, "Vider essai B").click();
    await expect(cartRow(page, "Vider essai B")).toBeVisible();
    const inCart = await page
      .getByRole("list", { name: "Dans le panier" })
      .getByRole("listitem")
      .count();

    await page.getByRole("button", { name: "Vider le panier" }).click();
    await expect(
      page.getByText(`Vider le panier (${inCart} articles) ?`),
    ).toBeVisible();
    await page.getByRole("button", { name: "Annuler" }).click();
    await expect(cartRow(page, "Vider essai A")).toBeVisible();

    await page.getByRole("button", { name: "Vider le panier" }).click();
    await page.getByRole("button", { name: "Vider", exact: true }).click();

    await expect(
      page.getByRole("list", { name: "Dans le panier" }),
    ).toHaveCount(0);
    expect(await mine(page, "À acheter", names)).toEqual(["Vider essai C"]);
    await reloadWhenSaved(page);
    expect(await mine(page, "À acheter", names)).toEqual(["Vider essai C"]);
  });

  test("doesn't reopen on the question when the cart empties another way", async ({
    page,
    baseURL,
  }) => {
    await putOnList(
      page,
      baseURL!,
      await addProduct(page.request, baseURL!, "Question essai"),
    );
    await page.goto("/liste");
    const inCart = page
      .getByRole("list", { name: "Dans le panier" })
      .getByRole("listitem");
    // Start from an empty cart: earlier tests may have left items in it.
    while ((await inCart.count()) > 0) {
      const before = await inCart.count();
      await inCart.first().click();
      await expect(inCart).toHaveCount(before - 1);
    }
    await row(page, "Question essai").click();
    await page.getByRole("button", { name: "Vider le panier" }).click();
    await expect(page.getByText("Vider le panier (1 article) ?")).toBeVisible();

    // Taken back out instead: the cart is gone, question and all.
    await cartRow(page, "Question essai").click();
    await row(page, "Question essai").click();

    await expect(
      page.getByRole("button", { name: "Vider le panier" }),
    ).toBeVisible();
    await expect(page.getByText(/Vider le panier \(.*\) \?/)).toHaveCount(0);
  });

  test("says the list is empty only once nothing is left, cart included", async ({
    page,
    baseURL,
  }) => {
    await putOnList(
      page,
      baseURL!,
      await addProduct(page.request, baseURL!, "Vider essai D"),
    );
    await page.goto("/liste");
    const toBuy = page
      .getByRole("list", { name: "À acheter" })
      .getByRole("listitem");

    // Everything into the cart: nothing left to buy, but not "empty".
    while ((await toBuy.count()) > 0) {
      const before = await toBuy.count();
      await toBuy.first().click();
      await expect(toBuy).toHaveCount(before - 1);
    }
    await expect(page.getByText("La liste est vide.")).toHaveCount(0);

    await page.getByRole("button", { name: "Vider le panier" }).click();
    await page.getByRole("button", { name: "Vider", exact: true }).click();

    await expect(page.getByText("La liste est vide.")).toBeVisible();
  });
});

test.describe("liste: reordering", () => {
  /** Three products of the test's own, on the list in this store order. */
  async function threeOnTheList(page: Page, baseURL: string, prefix: string) {
    const names = [`${prefix} A`, `${prefix} B`, `${prefix} C`];
    for (const name of names) {
      await putOnList(
        page,
        baseURL,
        await addProduct(page.request, baseURL, name),
      );
    }
    return names;
  }

  const handle = (page: Page, text: string) =>
    row(page, text).getByRole("button", { name: `Déplacer ${text}` });

  test("dragging a handle with the mouse reorders, for good", async ({
    page,
    baseURL,
  }) => {
    const [a, b, c] = await threeOnTheList(page, baseURL!, "Glisser souris");
    const errors = collectErrors(page);
    await page.goto("/liste");

    await mouseDrag(page, handle(page, c), row(page, a));

    await expect
      .poll(() => mine(page, "À acheter", [a, b, c]))
      .toEqual([c, a, b]);
    await reloadWhenSaved(page);
    expect(await mine(page, "À acheter", [a, b, c])).toEqual([c, a, b]);
    expect(errors).toEqual([]);
  });

  test("after a drag, a new variant shows at once next to its product", async ({
    page,
    baseURL,
  }) => {
    // Unique per repeat, so --repeat-each can be used to chase flakiness.
    const tag = `Position essai ${test.info().repeatEachIndex}`;
    const names = [`${tag} A`, `${tag} B`, `${tag} C`];
    for (const name of names) {
      await putOnList(
        page,
        baseURL!,
        await addProduct(page.request, baseURL!, name, ["variante"]),
      );
    }
    await page.goto("/liste");
    const moved = page.waitForResponse("**/api/liste/deplacer");
    await mouseDrag(page, handle(page, names[2]), row(page, names[0]));
    expect((await moved).status()).toBe(200);
    // Adds are held: what shows is the phone's own guess.
    await page.route("**/api/liste/entrees", () => {});

    // Tap the field first, as a person would: pressing the mouse on the
    // handle moved the focus there.
    const field = page.getByLabel("Ajouter un article");
    await field.click();
    await field.pressSequentially(names[2]);
    await results(page)
      .getByRole("listitem")
      .filter({ hasText: names[2] })
      .getByRole("button", { name: "variante" })
      .click();

    await expect
      .poll(() => mine(page, "À acheter", [...names, `${names[2]} · variante`]))
      .toEqual([names[2], `${names[2]} · variante`, names[0], names[1]]);
  });

  test("dragging a handle with a finger reorders", async ({
    page,
    baseURL,
  }) => {
    const [a, b, c] = await threeOnTheList(page, baseURL!, "Glisser doigt");
    await page.goto("/liste");

    await touchDrag(handle(page, a), row(page, c));

    await expect
      .poll(() => mine(page, "À acheter", [a, b, c]))
      .toEqual([b, c, a]);
    await reloadWhenSaved(page);
    expect(await mine(page, "À acheter", [a, b, c])).toEqual([b, c, a]);
  });

  test("a finger drag leaves the search field ready for the next letters", async ({
    page,
    baseURL,
  }) => {
    // Unique per repeat, so --repeat-each can be used on it.
    const tag = `Glisser saisie ${test.info().repeatEachIndex}`;
    const [a, b, c] = await threeOnTheList(page, baseURL!, tag);
    await page.goto("/liste");
    // As after every add: the field keeps the focus, and the phone its
    // keyboard. A finger on a handle doesn't take the focus away.
    const field = page.getByLabel("Ajouter un article");
    await field.click();

    await touchDrag(handle(page, a), row(page, c));
    // Typed at once: dnd-kit still listens for 50 ms after a drop.
    await page.keyboard.type("lait");

    await expect(field).toBeFocused();
    await expect(field).toHaveValue("lait");
    await expect
      .poll(() => mine(page, "À acheter", [a, b, c]))
      .toEqual([b, c, a]);
  });

  test("dragging the row itself (not the handle) never reorders", async ({
    page,
    baseURL,
  }) => {
    const [a, b, c] = await threeOnTheList(page, baseURL!, "Glisser ligne");
    await page.goto("/liste");

    await mouseDrag(
      page,
      row(page, c).getByRole("button", { name: c, exact: true }),
      row(page, a),
    );

    await page.reload();
    expect(await mine(page, "À acheter", [a, b, c])).toEqual([a, b, c]);
  });

  test("the keyboard reorders too: Space, arrows, Space", async ({
    page,
    baseURL,
  }) => {
    const [a, b, c] = await threeOnTheList(page, baseURL!, "Glisser clavier");
    await page.goto("/liste");

    await handle(page, c).focus();
    await page.keyboard.press("Space");
    await keyboardMove(page, "ArrowUp", `« ${c} » au-dessus de « ${b} »`);
    await keyboardMove(page, "ArrowUp", `« ${c} » au-dessus de « ${a} »`);
    await page.keyboard.press("Space");

    await expect
      .poll(() => mine(page, "À acheter", [a, b, c]))
      .toEqual([c, a, b]);
    await reloadWhenSaved(page);
    expect(await mine(page, "À acheter", [a, b, c])).toEqual([c, a, b]);
  });
});

test.describe("liste: changes show at once", () => {
  async function oneOnTheList(page: Page, baseURL: string, name: string) {
    await putOnList(
      page,
      baseURL,
      await addProduct(page.request, baseURL, name),
    );
  }

  test("a tap moves the row before the server answers", async ({
    page,
    baseURL,
  }) => {
    await oneOnTheList(page, baseURL!, "Instant essai");
    await page.goto("/liste");
    let answer = () => {};
    const held = new Promise<void>((resolve) => (answer = resolve));
    await page.route("**/api/liste/entrees/*", async (route) => {
      await held;
      await route.continue();
    });

    await row(page, "Instant essai").click();

    await expect(cartRow(page, "Instant essai")).toBeVisible();
    const saved = page.waitForResponse("**/api/liste/entrees/*");
    answer();
    expect((await saved).status()).toBe(200);
    await page.reload();
    await expect(cartRow(page, "Instant essai")).toBeVisible();
  });

  test("an add shows at once too", async ({ page, baseURL }) => {
    await addProduct(page.request, baseURL!, "Instant ajout");
    await page.goto("/liste");
    await page.route("**/api/liste/entrees", () => {
      // Never answered: the row must show anyway.
    });

    await page
      .getByLabel("Ajouter un article")
      .pressSequentially("instant ajout");
    await results(page).getByRole("button", { name: "Instant ajout" }).click();

    await expect(row(page, "Instant ajout")).toBeVisible();
  });

  test("a change the server refuses goes back, with a message", async ({
    page,
    baseURL,
  }) => {
    await oneOnTheList(page, baseURL!, "Refus essai");
    await page.goto("/liste");
    await page.route("**/api/liste/entrees/*", (route) =>
      route.fulfill({ status: 500, body: "" }),
    );

    await row(page, "Refus essai").click();

    await expect(page.getByRole("alert")).toHaveText(
      "La modification n’a pas pu être enregistrée.",
    );
    await expect(row(page, "Refus essai")).toBeVisible();
    await expect(cartRow(page, "Refus essai")).toHaveCount(0);
  });

  test("a failure message goes away once the app has caught up", async ({
    page,
    baseURL,
  }) => {
    await oneOnTheList(page, baseURL!, "Message essai");
    await page.goto("/liste");
    await page.route("**/api/liste/entrees/*", (route) =>
      route.fulfill({ status: 500, body: "" }),
    );
    await row(page, "Message essai").click();
    await expect(page.getByRole("alert")).toBeVisible();

    await page.evaluate(() =>
      document.dispatchEvent(new Event("visibilitychange")),
    );

    await expect(page.getByRole("alert")).toHaveCount(0);
  });

  test("with no signal, the change goes back, with the same message", async ({
    page,
    baseURL,
  }) => {
    await oneOnTheList(page, baseURL!, "Hors ligne essai");
    await page.goto("/liste");
    await page.route("**/api/liste/entrees/*", (route) =>
      route.abort("internetdisconnected"),
    );

    await row(page, "Hors ligne essai").click();

    await expect(page.getByRole("alert")).toHaveText(
      "La modification n’a pas pu être enregistrée.",
    );
    await expect(row(page, "Hors ligne essai")).toBeVisible();
  });

  test("an answer cut off mid-way doesn't stop later changes from saving", async ({
    page,
    baseURL,
  }) => {
    await oneOnTheList(page, baseURL!, "Coupure essai A");
    await oneOnTheList(page, baseURL!, "Coupure essai B");
    await page.goto("/liste");
    // The server's answer arrives, but its body can't be read (the phone
    // changed cell mid-way, say).
    await page.route("**/api/liste/entrees/*", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: "{",
      }),
    );
    await row(page, "Coupure essai A").click();
    await expect(page.getByRole("alert")).toHaveText(
      "La modification n’a pas pu être enregistrée.",
    );
    await page.unroute("**/api/liste/entrees/*");

    const saved = page.waitForResponse("**/api/liste/entrees/*");
    await row(page, "Coupure essai B").click();

    expect((await saved).status()).toBe(200);
    await page.reload();
    await expect(cartRow(page, "Coupure essai B")).toBeVisible();
  });

  test("a quick double tap ends where the last tap left it", async ({
    page,
    baseURL,
  }) => {
    await oneOnTheList(page, baseURL!, "Double essai");
    await page.goto("/liste");
    // Slow answers, so the second tap happens while the first is on its way.
    await page.route("**/api/liste/entrees/*", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 300));
      await route.continue();
    });
    const answers: number[] = [];
    page.on("response", (response) => {
      if (response.url().includes("/api/liste/entrees/")) {
        answers.push(response.status());
      }
    });

    await row(page, "Double essai").click();
    await cartRow(page, "Double essai").click();

    await expect(row(page, "Double essai")).toBeVisible();
    await expect.poll(() => answers).toEqual([200, 200]);
    await page.reload();
    await expect(row(page, "Double essai")).toBeVisible();
  });

  test("a tap on an item another device deleted reloads quietly", async ({
    page,
    baseURL,
  }) => {
    const id = await addProduct(page.request, baseURL!, "Supprimé ailleurs");
    await putOnList(page, baseURL!, id);
    await page.goto("/liste");
    await expect(page.locator("#liste-root > [data-ready]")).toBeAttached();
    // Another device deletes the product, which takes it off the list.
    const deleted = await page.request.post(`/inventaire/${id}?supprimer`, {
      headers: { Origin: baseURL! },
      form: { intent: "delete" },
      maxRedirects: 0,
    });
    expect(deleted.status()).toBe(303);
    const answers: number[] = [];
    page.on("response", (response) => {
      if (response.url().includes("/api/liste/entrees/")) {
        answers.push(response.status());
      }
    });

    await row(page, "Supprimé ailleurs").click();

    await expect.poll(() => answers).toEqual([404]);
    await expect(row(page, "Supprimé ailleurs")).toHaveCount(0);
    await expect(cartRow(page, "Supprimé ailleurs")).toHaveCount(0);
    await expect(page.getByRole("alert")).toHaveCount(0);
  });

  test("a drag on an out-of-date list reloads quietly to the real order", async ({
    page,
    baseURL,
  }) => {
    const names = ["Périmé A", "Périmé B", "Périmé C", "Périmé D"];
    const ids: string[] = [];
    for (const name of names) {
      const id = await addProduct(page.request, baseURL!, name);
      await putOnList(page, baseURL!, id);
      ids.push(id);
    }
    await page.goto("/liste");
    await expect(page.locator("#liste-root > [data-ready]")).toBeAttached();
    // Another device moves C to the top: the store order is now C, A, B, D.
    const moved = await page.request.post("/api/liste/deplacer", {
      headers: { Origin: baseURL! },
      data: { productId: ids[2], after: null, before: ids[0] },
    });
    expect(moved.status()).toBe(200);
    const answers: number[] = [];
    page.on("response", (response) => {
      if (response.url().includes("/api/liste/deplacer")) {
        answers.push(response.status());
      }
    });

    // This phone still shows A, B, C, D: A goes between B and C, which no
    // longer follow each other in the store.
    await row(page, "Périmé A")
      .getByRole("button", { name: "Déplacer Périmé A" })
      .focus();
    await page.keyboard.press("Space");
    await keyboardMove(
      page,
      "ArrowDown",
      "« Périmé A » au-dessus de « Périmé B »",
    );
    await page.keyboard.press("Space");

    await expect.poll(() => answers).toEqual([409]);
    await expect
      .poll(() => mine(page, "À acheter", names))
      .toEqual(["Périmé C", "Périmé A", "Périmé B", "Périmé D"]);
    await expect(page.getByRole("alert")).toHaveCount(0);
  });

  test("an item tapped before its add was answered still goes in the cart", async ({
    page,
    baseURL,
  }) => {
    await addProduct(page.request, baseURL!, "Ajout lent");
    await page.goto("/liste");
    let answer = () => {};
    const held = new Promise<void>((resolve) => (answer = resolve));
    await page.route("**/api/liste/entrees", async (route) => {
      await held;
      await route.continue();
    });

    await page.getByLabel("Ajouter un article").pressSequentially("ajout lent");
    await results(page).getByRole("button", { name: "Ajout lent" }).click();
    // Shown at once, but the server hasn't given it an id yet.
    await row(page, "Ajout lent").click();
    await expect(cartRow(page, "Ajout lent")).toBeVisible();
    answer();

    await reloadWhenSaved(page);
    await expect(cartRow(page, "Ajout lent")).toBeVisible();
  });

  test("signed out meanwhile, a change leads to the sign-in page", async ({
    page,
    baseURL,
  }) => {
    await oneOnTheList(page, baseURL!, "Session essai");
    await page.goto("/liste");
    await page.route("**/api/liste/entrees/*", (route) =>
      route.fulfill({ status: 401, body: "Unauthorized" }),
    );

    await row(page, "Session essai").click();

    await expect(page).toHaveURL("/connexion?next=/liste");
  });

  test("coming back to the app shows what another device changed", async ({
    page,
    baseURL,
  }) => {
    await page.goto("/liste");
    await expect(page.locator("#liste-root > [data-ready]")).toBeAttached();

    // Another device adds an item while this one is in the background.
    await oneOnTheList(page, baseURL!, "Retour essai");
    await page.evaluate(() =>
      document.dispatchEvent(new Event("visibilitychange")),
    );

    await expect(row(page, "Retour essai")).toBeVisible();
  });
});

// The recipes come from tests/support/recipes.sql. The products are the
// tests' own: the API takes any pair for a recipe.
test.describe("liste: the recipes that want an item", () => {
  const MARMITE = "f1c71f00-0000-4000-8000-000000000301";
  const SALADE = "f1c71f00-0000-4000-8000-000000000302";
  const HINT = "Marmite fictive du dimanche, Salade fictive";

  /** The entry with this name, on the list or in the cart, by its own text. */
  function entryNamed(page: Page, list: string, name: string) {
    return page
      .getByRole("list", { name: list })
      .getByRole("listitem")
      .filter({ has: page.getByText(name, { exact: true }) });
  }

  test("are named under it, on the list and in the cart, where only the item is crossed out", async ({
    page,
    baseURL,
  }) => {
    const name = "Indice essai A";
    const id = await addProduct(page.request, baseURL!, name);
    await putOnList(page, baseURL!, id, null, MARMITE);
    await putOnList(page, baseURL!, id, null, SALADE);
    const errors = collectErrors(page);
    await page.goto("/liste");
    const toBuy = entryNamed(page, "À acheter", name);
    const hint = toBuy.getByText(HINT, { exact: true });
    const nameBox = (await toBuy
      .getByText(name, { exact: true })
      .boundingBox())!;
    expect((await hint.boundingBox())!.y).toBeGreaterThanOrEqual(
      nameBox.y + nameBox.height - 1,
    );
    const size = (one: Locator) =>
      one.evaluate((e) => parseFloat(getComputedStyle(e).fontSize));
    expect(await size(hint)).toBeLessThan(
      await size(toBuy.getByText(name, { exact: true })),
    );
    await expect(toBuy.getByRole("link")).toHaveCount(0);

    // The hint is part of the row: a tap on it is a tap on the row.
    await hint.click();

    const inCart = entryNamed(page, "Dans le panier", name);
    await expect(inCart.getByText(name, { exact: true })).toHaveCSS(
      "text-decoration-line",
      "line-through",
    );
    const cartHint = inCart.getByText(HINT, { exact: true });
    await expect(cartHint).toBeVisible();
    // A decoration also shows on what is inside, so look at the parents too.
    expect(
      await cartHint.evaluate((element) => {
        const found: string[] = [];
        for (let e: Element | null = element; e; e = e.parentElement) {
          found.push(getComputedStyle(e).textDecorationLine);
        }
        return found.filter((line) => line !== "none");
      }),
    ).toEqual([]);

    await inCart.getByRole("button").click();
    await expect(toBuy.getByText(HINT, { exact: true })).toBeVisible();
    await reloadWhenSaved(page);
    await expect(toBuy.getByText(HINT, { exact: true })).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("go to a second line when they are long, and never sideways", async ({
    page,
    baseURL,
  }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    const id = await addProduct(page.request, baseURL!, "Indice essai B");
    for (const recipe of [MARMITE, SALADE]) {
      await putOnList(page, baseURL!, id, null, recipe);
    }
    // Budget recipes, for more names (prepare-db.mjs).
    for (const n of ["002", "003"]) {
      await putOnList(
        page,
        baseURL!,
        id,
        null,
        `b0d6e700-0000-4000-8000-000000003${n}`,
      );
    }
    await page.goto("/liste");

    const hint = entryNamed(page, "À acheter", "Indice essai B").getByText(
      `${HINT}, Recette de budget 002, Recette de budget 003`,
      { exact: true },
    );
    const { height, line } = await hint.evaluate((e) => ({
      height: e.getBoundingClientRect().height,
      line: parseFloat(getComputedStyle(e).lineHeight),
    }));
    expect(height).toBeGreaterThan(line * 1.5);
    const { scrollWidth, clientWidth } = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
  });

  test("an item added by hand names none", async ({ page, baseURL }) => {
    await addProduct(page.request, baseURL!, "Indice essai C");
    await page.goto("/liste");

    await page
      .getByLabel("Ajouter un article")
      .pressSequentially("indice essai c");
    await results(page).getByRole("button", { name: "Indice essai C" }).click();

    // Nothing but the name, at once and after a reload.
    await expect(row(page, "Indice essai C")).toBeVisible();
    await reloadWhenSaved(page);
    await expect(row(page, "Indice essai C")).toBeVisible();
  });
});

test.describe("liste: the changes that came with the recipes", () => {
  test("a drag can't select the text of a row", async ({ page, baseURL }) => {
    await putOnList(
      page,
      baseURL!,
      await addProduct(page.request, baseURL!, "Texte essai"),
    );
    await page.goto("/liste");

    const select = await row(page, "Texte essai").evaluate((element) =>
      getComputedStyle(element).getPropertyValue("-webkit-user-select"),
    );
    expect(select).toBe("none");
  });

  test("the confirmation of a deletion says that the item is on the list", async ({
    page,
    baseURL,
  }) => {
    const LOSES = "La liste de courses perdra aussi cet article.";
    const id = await addProduct(page.request, baseURL!, "Perte essai", [
      "en vrac",
    ]);
    await page.goto(`/inventaire/${id}?supprimer`);
    await expect(page.getByRole("button", { name: "Supprimer" })).toBeVisible();
    await expect(page.getByText(LOSES)).toHaveCount(0);

    // One of its variants, on the list and then in the cart.
    const catalog = await (await page.request.get("/api/liste")).json();
    const variantId = catalog.catalog.find(
      (product: { id: string }) => product.id === id,
    ).variants[0].id;
    await putOnList(page, baseURL!, id, variantId);
    await page.reload();
    await expect(page.getByText(LOSES)).toBeVisible();

    await page.goto("/liste");
    await row(page, "Perte essai · en vrac").click();
    await expect(cartRow(page, "Perte essai · en vrac")).toBeVisible();
    await reloadWhenSaved(page);
    await page.goto(`/inventaire/${id}?supprimer`);
    await expect(page.getByText(LOSES)).toBeVisible();
  });

  test("Vider has a red background of its own", async ({ page, baseURL }) => {
    await putOnList(
      page,
      baseURL!,
      await addProduct(page.request, baseURL!, "Rouge essai"),
    );
    await page.goto("/liste");
    await row(page, "Rouge essai").click();
    await page.getByRole("button", { name: "Vider le panier" }).click();

    // White on this red has a contrast of more than 7:1.
    const vider = page.getByRole("button", { name: "Vider", exact: true });
    await expect(vider).toHaveCSS("background-color", "rgb(164, 22, 26)");
    await expect(vider).toHaveCSS("color", "rgb(255, 255, 255)");
  });

  test("links to the recipes", async ({ page }) => {
    await page.goto("/liste");
    await page.getByRole("link", { name: "Recettes" }).click();
    await expect(page).toHaveURL("/");
  });
});

test.describe("liste: the home-screen app", () => {
  test("/liste links the manifest and the iPhone icon", async ({ page }) => {
    await page.goto("/liste");

    await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
      "href",
      "/manifest.webmanifest",
    );
    await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveAttribute(
      "href",
      "/icons/apple-touch-icon.png",
    );
  });

  test("the manifest opens Apisserie on /liste, standalone, with its icons", async ({
    playwright,
    baseURL,
  }) => {
    // Fetched signed out, as the browser does (no cookies for a manifest).
    const anonymous = await playwright.request.newContext({ baseURL });
    const response = await anonymous.get("/manifest.webmanifest");
    expect(response.status()).toBe(200);
    const manifest = await response.json();

    expect(manifest).toMatchObject({
      name: "Apisserie",
      short_name: "Apisserie",
      lang: "fr",
      start_url: "/liste",
      scope: "/",
      display: "standalone",
    });
    const sizes = manifest.icons.map((icon: { sizes: string }) => icon.sizes);
    expect(sizes).toEqual(expect.arrayContaining(["192x192", "512x512"]));
    for (const src of [
      ...manifest.icons.map((icon: { src: string }) => icon.src),
      "/icons/apple-touch-icon.png",
    ]) {
      const icon = await anonymous.get(src);
      expect(icon.status(), src).toBe(200);
    }
    await anonymous.dispose();
  });

  test("static files get security headers, and the SVGs can't run script", async ({
    playwright,
    baseURL,
    page,
  }) => {
    // Cloudflare serves these before the Worker, so they come from
    // public/_headers, not from guard.ts.
    const anonymous = await playwright.request.newContext({ baseURL });
    const html = await (await page.request.get("/liste")).text();
    const script = html.match(/<script[^>]*src="(\/_astro\/[^"]+\.js)"/)![1];

    for (const path of [
      "/icons/icon.svg",
      "/icons/icon-192.png",
      "/favicon.svg",
      "/manifest.webmanifest",
      script,
    ]) {
      const headers = (await anonymous.get(path)).headers();
      // Exactly once: two matching rules would join into "nosniff, nosniff".
      expect(headers["x-content-type-options"], path).toBe("nosniff");
      expect(headers["x-frame-options"], path).toBe("DENY");
    }
    for (const path of ["/icons/icon.svg", "/favicon.svg"]) {
      const headers = (await anonymous.get(path)).headers();
      expect(headers["content-security-policy"], path).toBe(
        "default-src 'none'",
      );
    }
    // A page from the Worker keeps guard.ts's own headers, not doubled by
    // the static rules.
    const workerPage = (await anonymous.get("/connexion")).headers();
    expect(workerPage["x-content-type-options"]).toBe("nosniff");
    expect(workerPage["x-frame-options"]).toBe("DENY");
    expect(workerPage["content-security-policy"]).toContain(
      "default-src 'self'",
    );
    await anonymous.dispose();
  });

  test("other pages don't link it", async ({ page }) => {
    for (const path of ["/", "/inventaire"]) {
      await page.goto(path);
      await expect(page.locator('link[rel="manifest"]'), path).toHaveCount(0);
    }
  });
});

/**
 * Presses an arrow during a keyboard drag and waits for dnd-kit to announce
 * the new place. dnd-kit only starts listening for arrows on a timer after
 * Space, which a test can beat (a person can't): if the announcement hasn't
 * come, the press was lost, so it presses again.
 */
async function keyboardMove(page: Page, key: string, announcement: string) {
  const live = page.locator('[id^="DndLiveRegion"]');
  await expect(async () => {
    if (!(await live.textContent())?.includes(announcement)) {
      await page.keyboard.press(key);
    }
    await expect(live).toContainText(announcement, { timeout: 500 });
  }).toPass();
}

/** Drags with the mouse from the middle of one element to another's top edge. */
async function mouseDrag(page: Page, from: Locator, to: Locator) {
  // The mouse works in screen coordinates: both ends must be on screen.
  await to.scrollIntoViewIfNeeded();
  await from.scrollIntoViewIfNeeded();
  const start = (await from.boundingBox())!;
  const end = (await to.boundingBox())!;
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(start.x + start.width / 2, end.y + 2, { steps: 12 });
  await page.mouse.up();
}

/**
 * Drags with touch pointer events (pointerType "touch"), as a finger on the
 * iPhone sends them. Playwright's own mouse only sends "mouse" ones.
 */
async function touchDrag(from: Locator, to: Locator) {
  await to.scrollIntoViewIfNeeded();
  await from.scrollIntoViewIfNeeded();
  const start = (await from.boundingBox())!;
  const end = (await to.boundingBox())!;
  await from.evaluate(
    async (handle, { start, end }) => {
      const frame = () =>
        new Promise((resolve) => requestAnimationFrame(resolve));
      const x = start.x + start.width / 2;
      const at = (type: string, y: number) =>
        new PointerEvent(type, {
          bubbles: true,
          cancelable: true,
          composed: true,
          pointerId: 11,
          pointerType: "touch",
          isPrimary: true,
          button: 0,
          buttons: type === "pointerup" ? 0 : 1,
          clientX: x,
          clientY: y,
        });
      const y0 = start.y + start.height / 2;
      const y1 = end.y + end.height - 2;
      handle.dispatchEvent(at("pointerdown", y0));
      await frame();
      for (let step = 1; step <= 12; step++) {
        document.dispatchEvent(at("pointermove", y0 + ((y1 - y0) * step) / 12));
        await frame();
      }
      document.dispatchEvent(at("pointerup", y1));
      await frame();
    },
    { start, end },
  );
}

/**
 * Reloads once every change has been saved. Changes show at once and go to
 * the server one at a time afterwards, so reloading straight away could
 * cancel one still waiting or on its way.
 */
async function reloadWhenSaved(page: Page) {
  await expect(
    page.locator("#liste-root > [data-ready]:not([data-saving])"),
  ).toBeAttached();
  await page.reload();
}

/** The search results under the field. */
function results(page: Page) {
  return page.getByRole("list", { name: "Résultats" });
}

/** A row of the cart, by its exact text. */
function cartRow(page: Page, text: string) {
  return page
    .getByRole("list", { name: "Dans le panier" })
    .getByRole("listitem")
    .filter({ hasText: new RegExp(`^${escapeRegExp(text)}$`) });
}

/** This test's own rows of a section, in the order shown. */
async function mine(page: Page, section: string, names: string[]) {
  const texts = await page
    .getByRole("list", { name: section })
    .getByRole("listitem")
    .allTextContents();
  return texts.filter((text) => names.includes(text));
}

/** Puts a product on the list through the API, as another device would. */
async function putOnList(
  page: Page,
  baseURL: string,
  productId: string,
  variantId: string | null = null,
  recipeId?: string,
) {
  const response = await page.request.post("/api/liste/entrees", {
    headers: { Origin: baseURL },
    data: { productId, variantId, recipeId },
  });
  expect(response.status()).toBe(200);
}

/** A row of the list still to buy, by its exact text. */
function row(page: Page, text: string) {
  return page
    .getByRole("list", { name: "À acheter" })
    .getByRole("listitem")
    .filter({ hasText: new RegExp(`^${escapeRegExp(text)}$`) });
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
