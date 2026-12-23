import { randomUUID } from "node:crypto";
import {
  type APIRequestContext,
  type Browser,
  expect,
  type Locator,
  type Page,
  type Route,
  test,
} from "@playwright/test";
import { readDataBlock } from "../../src/lib/list/data-block";
import type { EditorProps } from "../../src/lib/recipes/types";
import { addProduct } from "./catalog";
import { signIn } from "./session";
import { E2E_PASSPHRASE } from "./test-secrets";

// The recipe editor on a PC (spec/SPEC-recipe-editor.md): Safari's engine,
// with a mouse and a keyboard. All the end-to-end tests share one database, so
// each test has recipes and products with names of its own, and the recipes go
// away after it.

const CHANGED = "Cette recette a été modifiée ailleurs.";
const FAILED = "La recette n’a pas pu être enregistrée. Réessayez.";
const SIGNED_OUT = "Votre session est terminée.";
const NEEDS =
  "Pour être publiée, la recette a besoin d’au moins un ingrédient et une étape.";
const OLD_LINKS =
  "Les liens déjà partagés vers cette recette ne fonctionneront plus.";

type Recipe = EditorProps["recipe"];

interface Line {
  quantity: number | null;
  unit: string | null;
  unitWord: string | null;
  productId: string | null;
  variantId: string | null;
  label: string | null;
  note: string | null;
}

let errors: string[] = [];
let recipeIds: string[] = [];

test.beforeEach(async ({ page, context, baseURL }) => {
  await signIn(context, baseURL!);
  recipeIds = [];
  errors = [];
  listen(page);
});

test.afterEach(async ({ page, context, baseURL }) => {
  // Some tests make a request fail, and the browser reports that itself.
  expect(
    errors.filter((text) => !/Failed to load resource/.test(text)),
  ).toEqual([]);
  // Some tests end the session.
  await signIn(context, baseURL!);
  for (const id of recipeIds) await deleteRecipe(page.request, baseURL!, id);
});

/** A CSP violation is a console error too. */
function listen(page: Page) {
  page.on("console", (message) => {
    if (
      message.type() === "error" ||
      /content security policy/i.test(message.text())
    ) {
      errors.push(message.text());
    }
  });
  page.on("pageerror", (error) => errors.push(error.message));
}

test.describe("écrire une recette", () => {
  test("is written from an empty page, saved, published, read by the public, changed, and hidden again", async ({
    page,
    browser,
    baseURL,
  }) => {
    await addProduct(page.request, baseURL!, "Panais raconté", ["en purée"]);
    await page.goto("/");
    await page.getByRole("link", { name: "Nouvelle recette" }).click();
    await expect(page).toHaveURL("/editeur");
    await ready(page);
    await expect(page).toHaveTitle("Nouvelle recette");
    await expect(state(page)).toHaveText("Brouillon");
    await expect(row(page, 1).locator("input")).toHaveCount(4);
    await expect(button(page, "Supprimer")).toHaveCount(0);
    await expect(
      page.getByRole("link", { name: "Voir la recette" }),
    ).toHaveCount(0);

    await field(page, "Nom").fill("Poulet raconté à la mijoteuse");
    await expect(field(page, "Adresse")).toHaveValue(
      "poulet-raconte-a-la-mijoteuse",
    );
    await field(page, "Quantité, ingrédient 1").fill("1 1/2");
    await field(page, "Unité, ingrédient 1").fill("tasses");
    await field(page, "Ingrédient 1").fill("panais rac");
    await page
      .getByRole("option", { name: "Panais raconté · en purée" })
      .click();
    await expect(field(page, "Ingrédient 1")).toHaveValue("Panais raconté");
    await expect(
      field(page, "Variante, ingrédient 1").locator("option:checked"),
    ).toHaveText("en purée");
    await field(page, "Note, ingrédient 1").fill("bien chaud");
    // Enter in the note adds a row.
    await page.keyboard.press("Enter");
    await expect(field(page, "Quantité, ingrédient 2")).toBeFocused();
    await field(page, "Ingrédient 2").fill("Sel raconté du moulin");
    await field(page, "Étape 1").fill("Couper le panais.");
    await page.keyboard.press("Enter");
    await expect(field(page, "Étape 2")).toBeFocused();
    await page.keyboard.type("Servir.");
    await expect(unsaved(page)).toBeVisible();

    await button(page, "Enregistrer").click();
    await expect(status(page)).toHaveText("Enregistré");
    await expect(unsaved(page)).toHaveCount(0);
    await expect(page).toHaveURL(/\/editeur\/[0-9a-f-]{36}$/);
    await expect(page).toHaveTitle("Modifier : Poulet raconté à la mijoteuse");
    const id = trackPage(page);
    const path = "/recettes/poulet-raconte-a-la-mijoteuse";
    await expect(
      page.getByRole("link", { name: "Voir la recette" }),
    ).toHaveAttribute("href", path);
    expect(await publicStatus(browser, baseURL!, path)).toBe(404);

    // A reload opens the recipe.
    await page.reload();
    await ready(page);
    await expect(field(page, "Quantité, ingrédient 1")).toHaveValue("1 ½");
    await expect(field(page, "Ingrédient 2")).toHaveValue(
      "Sel raconté du moulin",
    );
    await expect(field(page, "Étape 2")).toHaveValue("Servir.");

    // Publishing saves the text of the page too.
    await field(page, "Étape 2").fill("Servir chaud.");
    await button(page, "Publier").click();
    await expect(status(page)).toHaveText("Publiée");
    await expect(state(page)).toHaveText("Publiée");
    await expect(button(page, "Publier")).toHaveCount(0);

    const reader = await browser.newContext({ baseURL });
    const publicPage = await reader.newPage();
    listen(publicPage);
    await publicPage.goto("/");
    await publicPage
      .getByRole("link", { name: "Poulet raconté à la mijoteuse" })
      .click();
    await expect(publicPage).toHaveURL(path);
    const lines = publicPage
      .getByRole("region", { name: /^Ingrédients/ })
      .getByRole("listitem");
    await expect(lines).toHaveText([
      "1 ½ tasse · Panais raconté · en purée, bien chaud",
      "Sel raconté du moulin",
    ]);
    const steps = publicPage
      .getByRole("region", { name: "Préparation" })
      .getByRole("listitem");
    await expect(steps).toHaveText(["Couper le panais.", "Servir chaud."]);

    // A change of a published recipe is public as soon as it is saved.
    await field(page, "Quantité, ingrédient 1").fill("2");
    await expect(status(page)).toHaveText("");
    await button(page, "Enregistrer").click();
    await expect(status(page)).toHaveText("Enregistré");
    await expect(state(page)).toHaveText("Publiée");
    await publicPage.reload();
    await expect(lines.first()).toContainText("2 tasses · Panais raconté");

    await button(page, "Remettre en brouillon").click();
    await expect(status(page)).toHaveText("Remise en brouillon");
    await expect(state(page)).toHaveText("Brouillon");
    expect((await publicPage.reload())!.status()).toBe(404);
    expect((await stored(page.request, id)).draft).toBe(true);
    await reader.close();
  });

  test("the owner opens the editor of a recipe from its page", async ({
    page,
    baseURL,
  }) => {
    const { id, slug } = await saveRecipe(page.request, baseURL!, {
      name: "Soupe entrouverte",
    });
    await page.goto(`/recettes/${slug}`);
    await page.getByRole("link", { name: "Modifier" }).click();
    await expect(page).toHaveURL(`/editeur/${id}`);
    await ready(page);
    await expect(field(page, "Nom")).toHaveValue("Soupe entrouverte");
  });

  test("an unknown recipe gives a 404 with a link to the recipes", async ({
    page,
  }) => {
    const response = await page.goto(`/editeur/${randomUUID()}`);
    expect(response!.status()).toBe(404);
    await expect(page.getByText("Recette introuvable.")).toBeVisible();
    await page.getByRole("link", { name: "Recettes" }).click();
    await expect(page).toHaveURL("/");
  });

  test("a public recipe needs an ingredient and a step, and nothing is saved without them", async ({
    page,
    baseURL,
  }) => {
    const { id } = await saveRecipe(page.request, baseURL!, {
      name: "Vide exigeant",
      lines: [],
      steps: [],
    });
    await open(page, id);

    await button(page, "Publier").click();
    await expect(page.getByText(NEEDS)).toBeVisible();
    await field(page, "Ingrédient 1").fill("Sel exigeant");
    await button(page, "Publier").click();
    await expect(page.getByText(NEEDS)).toBeVisible();
    await expect(state(page)).toHaveText("Brouillon");
    expect(await stored(page.request, id)).toMatchObject({
      draft: true,
      lines: [],
    });

    await field(page, "Étape 1").fill("Saler.");
    await button(page, "Publier").click();
    await expect(status(page)).toHaveText("Publiée");

    // The same needs for a save of the published recipe.
    await button(page, "Retirer l’étape 1").click();
    await button(page, "Enregistrer").click();
    await expect(page.getByText(NEEDS)).toBeVisible();
    expect((await stored(page.request, id)).steps).toEqual(["Saler."]);
  });
});

test.describe("les champs", () => {
  test("an error of form shows when the owner leaves the field, a missing value only at a save", async ({
    page,
  }) => {
    await open(page);
    const name = field(page, "Nom");
    const quantity = field(page, "Quantité, ingrédient 1");
    const unit = field(page, "Unité, ingrédient 1");
    const item = field(page, "Ingrédient 1");
    const badQuantity = page.getByText(
      "Écrivez un nombre, par exemple 2, 1,5 ou 1/2.",
    );

    await name.focus();
    await page.keyboard.press("Tab");
    await quantity.fill("2 à 3");
    await expect(badQuantity).toHaveCount(0);
    await page.keyboard.press("Tab");
    await expect(badQuantity).toBeVisible();
    await expect(quantity).toHaveAttribute("aria-invalid", "true");
    await quantity.fill("2");
    await expect(badQuantity).toHaveCount(0);
    await quantity.fill("");
    await unit.fill("gousse");
    await name.focus();
    await expect(page.locator(".error")).toHaveCount(0);

    await button(page, "Enregistrer").click();

    for (const text of [
      "Donnez un nom à la recette.",
      "Ajoutez une quantité, par exemple 1.",
      "Écrivez un ingrédient, ou retirez la ligne.",
    ]) {
      await expect(page.getByText(text)).toBeVisible();
    }
    await expect(name).toBeFocused();
    await expect(page).toHaveURL("/editeur");

    await name.fill("x".repeat(81));
    await item.focus();
    await expect(
      page.getByText("Ce texte est trop long : 80 caractères au maximum."),
    ).toBeVisible();
    await expect(name).toHaveValue("x".repeat(81));
  });

  test("Enter in the name, the address, the quantity and the unit never saves", async ({
    page,
  }) => {
    const saves = countSaves(page);
    await open(page);
    await field(page, "Nom").fill("Entrée immobile");
    for (const label of [
      "Nom",
      "Adresse",
      "Quantité, ingrédient 1",
      "Unité, ingrédient 1",
    ]) {
      await field(page, label).press("Enter");
      await expect(field(page, label)).toBeFocused();
    }
    await expect(rows(page)).toHaveCount(1);
    expect(saves()).toBe(0);
    await expect(page).toHaveURL("/editeur");
  });

  test("the address follows the name of a draft until the owner edits it", async ({
    page,
    baseURL,
  }) => {
    const taken = await saveRecipe(page.request, baseURL!, {
      name: "Tarte déjà prise",
    });
    await open(page);
    const name = field(page, "Nom");
    const slug = field(page, "Adresse");

    await name.fill("Crème d’été n° 2");
    await expect(slug).toHaveValue("creme-d-ete-n-2");
    await slug.fill("Mon adresse");
    await name.focus();
    await expect(
      page.getByText(
        "Utilisez seulement des lettres minuscules sans accent, des chiffres et des tirets simples.",
      ),
    ).toBeVisible();
    await expect(slug).toHaveValue("Mon adresse");
    await slug.fill("mon-adresse");
    await name.fill("Crème d’hiver");
    await expect(slug).toHaveValue("mon-adresse");
    // Emptied: it follows again, when the owner leaves it.
    await slug.fill("");
    await expect(slug).toHaveValue("");
    await name.focus();
    await expect(slug).toHaveValue("creme-d-hiver");
    await name.fill("Crème de printemps");
    await expect(slug).toHaveValue("creme-de-printemps");

    // The address of another recipe.
    await slug.fill(taken.slug);
    await button(page, "Enregistrer").click();
    await expect(
      page.getByText(
        "Cette adresse est déjà utilisée par « Tarte déjà prise ».",
      ),
    ).toBeVisible();
    await expect(slug).toBeFocused();
    await expect(name).toHaveValue("Crème de printemps");
    await expect(page).toHaveURL("/editeur");
  });

  test("the address of a published recipe stays, and its change warns about the old links", async ({
    page,
    browser,
    baseURL,
  }) => {
    const { id, slug } = await saveRecipe(page.request, baseURL!, {
      name: "Gratin partagé",
      draft: false,
    });
    await open(page, id);

    await field(page, "Nom").fill("Gratin repartagé");
    await expect(field(page, "Adresse")).toHaveValue(slug);
    await expect(page.getByText(OLD_LINKS)).toHaveCount(0);
    await field(page, "Adresse").fill("");
    await button(page, "Enregistrer").click();
    await expect(page.getByText("Écrivez une adresse.")).toBeVisible();
    await field(page, "Adresse").fill("gratin-repartage");
    await expect(page.getByText(OLD_LINKS)).toBeVisible();
    await button(page, "Enregistrer").click();

    await expect(status(page)).toHaveText("Enregistré");
    await expect(page.getByText(OLD_LINKS)).toHaveCount(0);
    await expect(
      page.getByRole("link", { name: "Voir la recette" }),
    ).toHaveAttribute("href", "/recettes/gratin-repartage");
    expect(
      await publicStatus(browser, baseURL!, "/recettes/gratin-repartage"),
    ).toBe(200);
    expect(await publicStatus(browser, baseURL!, `/recettes/${slug}`)).toBe(
      404,
    );
  });

  test("a stored quantity and a stored display text stay the same if the owner does not change them", async ({
    page,
    baseURL,
  }) => {
    const productId = await addProduct(
      page.request,
      baseURL!,
      "Tomates conservées",
    );
    const { id } = await saveRecipe(page.request, baseURL!, {
      name: "Sauce conservée",
      lines: [
        line({ quantity: 5.004, unit: "g", productId, label: "Sauce tomate" }),
      ],
    });
    await open(page, id);
    await expect(field(page, "Quantité, ingrédient 1")).toHaveValue("5");
    await expect(field(page, "Ingrédient 1")).toHaveValue("Tomates conservées");
    await expect(row(page, 1)).toContainText("Affiché : Sauce tomate");

    await field(page, "Note, ingrédient 1").fill("tiède");
    await button(page, "Enregistrer").click();
    await expect(status(page)).toHaveText("Enregistré");
    expect((await stored(page.request, id)).lines).toMatchObject([
      { quantity: 5.004, productId, label: "Sauce tomate", note: "tiède" },
    ]);

    await button(page, "Retirer le texte affiché, ingrédient 1").click();
    await expect(row(page, 1)).not.toContainText("Affiché");
    await button(page, "Enregistrer").click();
    await expect(status(page)).toHaveText("Enregistré");
    expect((await stored(page.request, id)).lines).toMatchObject([
      { productId, label: null },
    ]);
  });
});

test.describe("l’ingrédient", () => {
  test("a text with no product stays a free label, and an exact name links its product", async ({
    page,
    baseURL,
  }) => {
    const productId = await addProduct(
      page.request,
      baseURL!,
      "Crème libérée",
      ["légère"],
    );
    await open(page);
    await field(page, "Nom").fill("Mélange libéré");
    const item = field(page, "Ingrédient 1");
    await item.fill("Un reste libéré");
    await expect(row(page, 1)).not.toContainText("Sans produit");
    // Enter with nothing selected creates nothing, and links nothing.
    await item.press("Enter");
    await expect(page.getByRole("listbox")).toHaveCount(0);
    await expect(item).toBeFocused();
    await expect(row(page, 1)).toContainText("Sans produit");

    await button(page, "Ajouter un ingrédient").click();
    await expect(field(page, "Quantité, ingrédient 2")).toBeFocused();
    await field(page, "Ingrédient 2").fill("creme liberee");
    await field(page, "Nom").focus();
    await expect(field(page, "Ingrédient 2")).toHaveValue("Crème libérée");
    await expect(row(page, 2)).not.toContainText("Sans produit");
    await expect(field(page, "Variante, ingrédient 2")).toHaveValue("");

    await button(page, "Enregistrer").click();
    await expect(status(page)).toHaveText("Enregistré");
    const id = trackPage(page);
    expect((await stored(page.request, id)).lines).toMatchObject([
      { productId: null, label: "Un reste libéré" },
      { productId, variantId: null, label: null },
    ]);

    // The removal of the link keeps the text, and a save does not link it again.
    await button(page, "Retirer le lien, ingrédient 2").click();
    await expect(field(page, "Ingrédient 2")).toHaveValue("Crème libérée");
    await button(page, "Enregistrer").click();
    await expect(status(page)).toHaveText("Enregistré");
    await expect(row(page, 2)).toContainText("Sans produit");
    expect((await stored(page.request, id)).lines[1]).toMatchObject({
      productId: null,
      label: "Crème libérée",
    });
  });

  test("a linked row keeps its link while the text changes, and loses it for a new text", async ({
    page,
    baseURL,
  }) => {
    const productId = await addProduct(page.request, baseURL!, "Olives liées", [
      "vertes liées",
    ]);
    const other = await addProduct(page.request, baseURL!, "Câpres liées");
    await open(page);
    await field(page, "Nom").fill("Tapenade liée");
    const item = field(page, "Ingrédient 1");
    const variant = field(page, "Variante, ingrédient 1");
    const chooseGreen = async () => {
      await item.fill("olives liées");
      await page
        .getByRole("option", { name: "Olives liées · vertes liées" })
        .click();
      await expect(variant.locator("option:checked")).toHaveText(
        "vertes liées",
      );
    };

    await chooseGreen();
    await item.fill("Oliv");
    await expect(variant.locator("option:checked")).toHaveText("vertes liées");
    await item.press("Escape");
    await expect(item).toHaveValue("Olives liées");
    // Its own name changes nothing.
    await item.fill("OLIVES liées");
    await field(page, "Nom").focus();
    await expect(item).toHaveValue("Olives liées");
    await expect(variant.locator("option:checked")).toHaveText("vertes liées");

    // The name of another product.
    await item.fill("capres liees");
    await field(page, "Nom").focus();
    await expect(item).toHaveValue("Câpres liées");
    await expect(variant).toHaveCount(0);

    // No product has this name.
    await chooseGreen();
    await item.fill("Olives du voisin");
    await field(page, "Nom").focus();
    await expect(row(page, 1)).toContainText("Sans produit");
    await expect(variant).toHaveCount(0);

    await button(page, "Enregistrer").click();
    await expect(status(page)).toHaveText("Enregistré");
    const id = trackPage(page);
    const [saved] = (await stored(page.request, id)).lines;
    expect(saved).toMatchObject({
      productId: null,
      variantId: null,
      label: "Olives du voisin",
    });
    expect([productId, other]).not.toContain(saved.productId);
  });

  test("a product and a variant are created in the row, for all rows, and not on the shopping list", async ({
    page,
  }) => {
    await open(page);
    await field(page, "Nom").fill("Salade inventée");
    await field(page, "Ingrédient 1").fill("Topinambour inventé");
    await page
      .getByRole("option", {
        name: "Créer le produit « Topinambour inventé »",
      })
      .click();
    await expect(
      button(page, "Nouvelle variante…, ingrédient 1"),
    ).toBeVisible();
    await expect(row(page, 1)).not.toContainText("Sans produit");

    await button(page, "Nouvelle variante…, ingrédient 1").click();
    const name = field(page, "Nouvelle variante, ingrédient 1");
    await expect(name).toBeFocused();
    await name.fill("en rondelles");
    await name.press("Enter");
    await expect(
      field(page, "Variante, ingrédient 1").locator("option:checked"),
    ).toHaveText("en rondelles");

    await button(page, "Ajouter un ingrédient").click();
    await field(page, "Ingrédient 2").fill("topinambour inv");
    await page
      .getByRole("option", { name: "Topinambour inventé · en rondelles" })
      .click();
    await expect(field(page, "Ingrédient 2")).toHaveValue(
      "Topinambour inventé",
    );
    await button(page, "Enregistrer").click();
    await expect(status(page)).toHaveText("Enregistré");

    const { lines } = await stored(page.request, trackPage(page));
    expect(lines[0].productId).not.toBeNull();
    expect(lines[0].variantId).not.toBeNull();
    expect(lines[1]).toMatchObject({
      productId: lines[0].productId,
      variantId: lines[0].variantId,
    });
    const list = (await (await page.request.get("/api/liste")).json()) as {
      catalog: { id: string }[];
      entries: { productId: string }[];
    };
    expect(list.catalog.map(({ id }) => id)).toContain(lines[0].productId);
    expect(list.entries.map(({ productId }) => productId)).not.toContain(
      lines[0].productId,
    );
  });

  test("a creation that fails says so at the row, and a save waits for a creation", async ({
    page,
  }) => {
    await open(page);
    await field(page, "Nom").fill("Bouillon patient");
    await page.route("**/api/produits", (route) => route.abort());
    const create = page.getByRole("option", {
      name: "Créer le produit « Livèche patiente »",
    });
    await field(page, "Ingrédient 1").fill("Livèche patiente");
    await create.click();
    await expect(
      page.getByText("Le produit n’a pas pu être créé. Réessayez."),
    ).toBeVisible();
    await expect(field(page, "Ingrédient 1")).toHaveValue("Livèche patiente");
    await page.unroute("**/api/produits");

    const creation = await hold(page, "**/api/produits");
    const saves = countSaves(page);
    await field(page, "Ingrédient 1").focus();
    await page.keyboard.press("ArrowDown");
    await create.click();
    await creation.arrived;
    await page.keyboard.press("Meta+s");
    await expect(button(page, "Enregistrer")).toBeDisabled();
    expect(saves()).toBe(0);
    creation.release();
    await expect(status(page)).toHaveText("Enregistré");
    const { lines } = await stored(page.request, trackPage(page));
    expect(lines[0].productId).not.toBeNull();
    expect(lines[0].label).toBeNull();
  });

  test("a deleted product refuses the save, and is created again from the same row", async ({
    page,
    baseURL,
  }) => {
    const productId = await addProduct(
      page.request,
      baseURL!,
      "Rutabaga disparu",
    );
    await open(page);
    await field(page, "Nom").fill("Purée disparue");
    await field(page, "Ingrédient 1").fill("Rutabaga disparu");
    await field(page, "Étape 1").fill("Écraser le rutabaga.");
    await expect(button(page, "Retirer le lien, ingrédient 1")).toBeVisible();
    await inventaire(page.request, baseURL!, productId, { intent: "delete" });

    await button(page, "Enregistrer").click();
    await expect(row(page, 1)).toContainText("Ce produit n’existe plus.");
    await expect(field(page, "Ingrédient 1")).toBeFocused();
    await expect(field(page, "Ingrédient 1")).toHaveValue("Rutabaga disparu");
    await expect(field(page, "Étape 1")).toHaveValue("Écraser le rutabaga.");
    await expect(page).toHaveURL("/editeur");

    // With no change of the text.
    await page
      .getByRole("option", { name: "Créer le produit « Rutabaga disparu »" })
      .click();
    await expect(row(page, 1)).not.toContainText("Ce produit n’existe plus.");
    await button(page, "Enregistrer").click();
    await expect(status(page)).toHaveText("Enregistré");
    const { lines } = await stored(page.request, trackPage(page));
    expect(lines[0]).toMatchObject({ productName: "Rutabaga disparu" });
    expect(lines[0].productId).not.toBe(productId);
  });

  test("a deleted variant refuses the save, until the owner chooses another one or none", async ({
    page,
    baseURL,
  }) => {
    const productId = await addProduct(page.request, baseURL!, "Riz effacé", [
      "rond effacé",
    ]);
    await open(page);
    await field(page, "Nom").fill("Risotto effacé");
    await field(page, "Ingrédient 1").fill("riz effacé");
    await page
      .getByRole("option", { name: "Riz effacé · rond effacé" })
      .click();
    const variant = field(page, "Variante, ingrédient 1");
    const variantId = await variant.inputValue();
    await inventaire(page.request, baseURL!, productId, {
      intent: "delete-variant",
      "variant-id": variantId,
    });

    await button(page, "Enregistrer").click();
    await expect(row(page, 1)).toContainText("Cette variante n’existe plus.");
    await expect(field(page, "Ingrédient 1")).toHaveValue("Riz effacé");
    await variant.selectOption({ label: "aucune" });
    await expect(row(page, 1)).not.toContainText("n’existe plus");
    await button(page, "Enregistrer").click();
    await expect(status(page)).toHaveText("Enregistré");
    expect(
      (await stored(page.request, trackPage(page))).lines[0],
    ).toMatchObject({ productId, variantId: null });
  });
});

test.describe("les étapes", () => {
  test("Enter splits a step, Backspace removes an empty one, and a paste makes several", async ({
    page,
  }) => {
    await open(page);
    await field(page, "Nom").fill("Étapes découpées");
    const first = field(page, "Étape 1");
    await first.fill("Laver le riz. Cuire.");
    await caret(first, "Laver le riz.".length);
    await page.keyboard.press("Enter");
    await expect
      .poll(() => stepTexts(page))
      .toEqual(["Laver le riz.", " Cuire."]);
    await expect(field(page, "Étape 2")).toBeFocused();
    await field(page, "Étape 2").fill("");
    await page.keyboard.press("Backspace");
    await expect.poll(() => stepTexts(page)).toEqual(["Laver le riz."]);
    await expect(first).toBeFocused();
    await page.keyboard.type("!");
    await expect(first).toHaveValue("Laver le riz.!");

    await first.fill("AvantAprès");
    await caret(first, "Avant".length);
    await paste(first, " un.\r\n\r\n2. Deux.\nTrois. ");
    // The numbers stay, and the blank line makes no step.
    await expect
      .poll(() => stepTexts(page))
      .toEqual(["Avant un.", "2. Deux.", "Trois. Après"]);

    await button(page, "Ajouter une étape").click();
    await expect(field(page, "Étape 4")).toBeFocused();
    await button(page, "Retirer l’étape 2").click();
    await button(page, "Enregistrer").click();
    await expect(status(page)).toHaveText("Enregistré");
    // The empty step is ignored.
    expect((await stored(page.request, trackPage(page))).steps).toEqual([
      "Avant un.",
      "Trois. Après",
    ]);
  });

  test("a step grows with its text, and shrinks again", async ({ page }) => {
    await open(page);
    const step = field(page, "Étape 1");
    const height = async () => (await step.boundingBox())!.height;
    const before = await height();
    await step.fill("Remuer longtemps la soupe. ".repeat(30));
    await expect.poll(height).toBeGreaterThan(before * 3);
    expect(
      await step.evaluate((area) => area.scrollHeight - area.clientHeight),
    ).toBeLessThanOrEqual(1);
    await step.fill("Remuer.");
    await expect.poll(height).toBe(before);
  });

  test("a recipe that is too long keeps its text", async ({ page }) => {
    await open(page);
    await field(page, "Nom").fill("Recette interminable");
    const long = "a".repeat(1900);
    await field(page, "Étape 1").focus();
    await paste(field(page, "Étape 1"), Array(80).fill(long).join("\n"));
    await expect(field(page, "Étape 80")).toHaveValue(long);

    await button(page, "Enregistrer").click();

    await expect(page.getByText("La recette est trop longue.")).toBeVisible();
    await expect(field(page, "Étape 80")).toHaveValue(long);
    await expect(unsaved(page)).toBeVisible();
  });
});

test.describe("l’ordre", () => {
  test("ingredients and steps move by their handle, with the mouse", async ({
    page,
    baseURL,
  }) => {
    const { id } = await threeOfEach(page, baseURL!, "Ordre glissé");
    await open(page, id);

    await mouseDrag(
      page,
      button(page, "Déplacer l’ingrédient 3"),
      button(page, "Déplacer l’ingrédient 1"),
    );
    await expect
      .poll(() => itemTexts(page))
      .toEqual(["Cumin", "Ail", "Basilic"]);
    await mouseDrag(
      page,
      button(page, "Déplacer l’étape 1"),
      button(page, "Déplacer l’étape 3"),
    );
    await expect
      .poll(() => stepTexts(page))
      .toEqual(["Deux.", "Trois.", "Un."]);

    await button(page, "Enregistrer").click();
    await expect(status(page)).toHaveText("Enregistré");
    const recipe = await stored(page.request, id);
    expect(recipe.lines.map(({ label }) => label)).toEqual([
      "Cumin",
      "Ail",
      "Basilic",
    ]);
    expect(recipe.steps).toEqual(["Deux.", "Trois.", "Un."]);
  });

  test("a recipe is found, ordered and saved with the keyboard only", async ({
    page,
    baseURL,
  }) => {
    await addProduct(page.request, baseURL!, "Fenouil clavier", [
      "émincé clavier",
    ]);
    const { id } = await threeOfEach(page, baseURL!, "Ordre au clavier");
    await open(page, id);

    // Order: each handle is a stop of the Tab key.
    await tabTo(page, button(page, "Déplacer l’ingrédient 1"));
    const list = page.locator("[id^=DndLiveRegion]").first();
    const steps = page.locator("[id^=DndLiveRegion]").last();
    await keyboardMove(page, list, "Space", "au-dessus de « Ail »");
    await keyboardMove(page, list, "ArrowDown", "au-dessus de « Basilic »");
    await keyboardMove(page, list, "Space", "« Ail » déposé.");
    await expect
      .poll(() => itemTexts(page))
      .toEqual(["Basilic", "Ail", "Cumin"]);

    // Search: the product, then its variant.
    await tabTo(page, field(page, "Ingrédient 3"));
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("fenouil clav");
    await expect(page.getByRole("option", { selected: true })).toHaveCount(0);
    await page.keyboard.press("ArrowDown");
    await expect(page.getByRole("option", { selected: true })).toHaveText(
      "Fenouil clavier",
    );
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await expect(field(page, "Ingrédient 3")).toHaveValue("Fenouil clavier");
    await expect(field(page, "Ingrédient 3")).toBeFocused();

    await tabTo(page, button(page, "Déplacer l’étape 2"));
    await keyboardMove(page, steps, "Space", "au-dessus de Étape 2");
    await keyboardMove(page, steps, "ArrowUp", "au-dessus de Étape 1");
    await keyboardMove(page, steps, "Space", "Étape 2 déposé");
    await expect
      .poll(() => stepTexts(page))
      .toEqual(["Deux.", "Un.", "Trois."]);

    await tabTo(page, button(page, "Enregistrer"));
    await page.keyboard.press("Enter");
    await expect(status(page)).toHaveText("Enregistré");
    await expect(button(page, "Enregistrer")).toBeFocused();
    const recipe = await stored(page.request, id);
    expect(recipe.steps).toEqual(["Deux.", "Un.", "Trois."]);
    expect(recipe.lines).toMatchObject([
      { label: "Basilic" },
      { label: "Ail" },
      { productName: "Fenouil clavier", variantName: "émincé clavier" },
    ]);
  });
});

test.describe("enregistrer", () => {
  for (const keys of ["Meta+s", "Control+s"]) {
    test(`${keys} saves, also from a field`, async ({ page }) => {
      await open(page);
      await field(page, "Nom").fill(`Raccourci ${keys}`);
      await page.keyboard.press(keys);
      await expect(status(page)).toHaveText("Enregistré");
      const id = trackPage(page);
      expect((await stored(page.request, id)).name).toBe(`Raccourci ${keys}`);
      await expect(field(page, "Nom")).toBeFocused();
    });
  }

  test("a text typed during a save is a change that is not saved, and a second Cmd+S does nothing", async ({
    page,
    baseURL,
  }) => {
    const { id } = await saveRecipe(page.request, baseURL!, {
      name: "Lenteur mesurée",
    });
    await open(page, id);
    const saves = countSaves(page);
    const save = await hold(page, `**/api/recettes/${id}`);
    await field(page, "Étape 1").fill("Envoyé.");
    await page.keyboard.press("Meta+s");
    await save.arrived;
    for (const name of ["Enregistrer", "Publier", "Supprimer"]) {
      await expect(button(page, name)).toBeDisabled();
    }
    await page.keyboard.press("Meta+s");
    await field(page, "Étape 1").fill("Envoyé. Puis changé.");
    save.release();

    await expect(button(page, "Enregistrer")).toBeEnabled();
    await expect(unsaved(page)).toBeVisible();
    await expect(field(page, "Étape 1")).toHaveValue("Envoyé. Puis changé.");
    expect(saves()).toBe(1);
    expect((await stored(page.request, id)).steps).toEqual(["Envoyé."]);
  });

  test("the browser warns before unsaved changes are lost, and only then", async ({
    page,
    baseURL,
  }) => {
    const { id } = await saveRecipe(page.request, baseURL!, {
      name: "Départ surveillé",
    });
    const warnings: string[] = [];
    let leave = false;
    page.on("dialog", (dialog) => {
      warnings.push(dialog.type());
      return leave ? dialog.accept() : dialog.dismiss();
    });
    const back = page.getByRole("link", { name: "Recettes" });

    await open(page, id);
    await back.click();
    await expect(page).toHaveURL("/");
    expect(warnings).toEqual([]);

    await open(page, id);
    await field(page, "Nom").fill("Départ surveillé de près");
    await back.click({ noWaitAfter: true });
    await expect.poll(() => warnings).toEqual(["beforeunload"]);
    await expect(page).toHaveURL(`/editeur/${id}`);
    await expect(field(page, "Nom")).toHaveValue("Départ surveillé de près");

    // Saved: no warning any more.
    await button(page, "Enregistrer").click();
    await expect(status(page)).toHaveText("Enregistré");
    leave = true;
    await back.click();
    await expect(page).toHaveURL("/");
    expect(warnings).toEqual(["beforeunload"]);
  });
});

test.describe("un enregistrement refusé", () => {
  for (const [what, answer] of [
    ["no answer", (route: Route) => route.abort()],
    ["a fault of the server", (route: Route) => route.fulfill({ status: 500 })],
  ] as const) {
    test(`${what} keeps the text, and a second save works`, async ({
      page,
    }) => {
      await open(page);
      const name = `Panne : ${what}`;
      await field(page, "Nom").fill(name);
      await field(page, "Ingrédient 1").fill("Orge en panne");
      await field(page, "Étape 1").fill("Attendre.");
      await page.route("**/api/recettes/*", answer);

      await button(page, "Enregistrer").click();
      await expect(page.getByText(FAILED)).toBeVisible();
      await expect(field(page, "Nom")).toHaveValue(name);
      await expect(field(page, "Ingrédient 1")).toHaveValue("Orge en panne");
      await expect(field(page, "Étape 1")).toHaveValue("Attendre.");
      await expect(unsaved(page)).toBeVisible();

      await page.unroute("**/api/recettes/*");
      await button(page, "Enregistrer").click();
      await expect(status(page)).toHaveText("Enregistré");
      await expect(page.getByText(FAILED)).toHaveCount(0);
      expect(await stored(page.request, trackPage(page))).toMatchObject({
        name,
        steps: ["Attendre."],
      });
    });
  }

  test("a first save whose answer is lost never makes a second recipe", async ({
    page,
  }) => {
    await open(page);
    await field(page, "Nom").fill("Réponse perdue");
    let id = "";
    await page.route("**/api/recettes/*", async (route) => {
      id = route.request().url().split("/").pop()!;
      recipeIds.push(id);
      await route.fetch();
      await route.abort();
    });
    await button(page, "Enregistrer").click();
    await expect(page.getByText(FAILED)).toBeVisible();
    await page.unroute("**/api/recettes/*");

    await button(page, "Enregistrer").click();
    await expect(page.getByText(CHANGED)).toBeVisible();
    await button(page, "Enregistrer quand même").click();
    await expect(status(page)).toHaveText("Enregistré");
    await expect(page).toHaveURL(`/editeur/${id}`);
    await page.goto("/");
    await expect(
      page.getByRole("link", { name: "Réponse perdue" }),
    ).toHaveCount(1);
  });

  test("the end of the session keeps the text, and the owner signs in again in a new tab", async ({
    page,
    context,
    baseURL,
  }) => {
    const { id } = await saveRecipe(page.request, baseURL!, {
      name: "Session finie",
    });
    await open(page, id);
    await field(page, "Étape 1").fill("Écrit avant la fin.");
    await context.clearCookies();

    await button(page, "Enregistrer").click();
    await expect(page.getByText(SIGNED_OUT)).toBeVisible();
    await expect(field(page, "Étape 1")).toHaveValue("Écrit avant la fin.");
    const opened = context.waitForEvent("page");
    await page.getByRole("link", { name: "Se connecter" }).click();
    const tab = await opened;
    await expect(tab).toHaveURL("/connexion?next=/");
    await tab.getByLabel("Mot de passe").fill(E2E_PASSPHRASE);
    await tab.getByRole("button", { name: "Se connecter" }).click();
    await expect(tab).toHaveURL("/");
    await tab.close();

    await expect(field(page, "Étape 1")).toHaveValue("Écrit avant la fin.");
    await button(page, "Enregistrer").click();
    await expect(status(page)).toHaveText("Enregistré");
    await expect(page.getByText(SIGNED_OUT)).toHaveCount(0);
    expect((await stored(page.request, id)).steps).toEqual([
      "Écrit avant la fin.",
    ]);
  });

  test("a newer version is never replaced with no answer to the question, and each question says that the recipe is public", async ({
    page,
    baseURL,
  }) => {
    const { id, version } = await saveRecipe(page.request, baseURL!, {
      name: "Conflit répété",
    });
    await open(page, id);
    await field(page, "Étape 1").fill("Du vieil onglet.");
    await saveRecipe(page.request, baseURL!, {
      id,
      version,
      name: "Conflit répété",
      draft: false,
      steps: ["Du nouvel onglet."],
    });
    const question = page.getByText(`${CHANGED} Elle est maintenant publiée.`);
    const saves = countSaves(page);

    // Each other save asks again.
    for (const [index, save] of [
      () => page.keyboard.press("Meta+s"),
      () => page.keyboard.press("Meta+s"),
      () => button(page, "Enregistrer").click(),
      () => page.keyboard.press("Control+s"),
    ].entries()) {
      await save();
      await expect.poll(saves).toBe(index + 1);
      await expect(button(page, "Enregistrer")).toBeEnabled();
      await expect(question).toBeVisible();
      await expect(button(page, "Recharger")).toBeVisible();
      await expect(field(page, "Étape 1")).toHaveValue("Du vieil onglet.");
      expect(await stored(page.request, id)).toMatchObject({
        draft: false,
        steps: ["Du nouvel onglet."],
      });
    }
    // The page knows the state now.
    await expect(state(page)).toHaveText("Publiée");
    await expect(button(page, "Remettre en brouillon")).toBeVisible();

    // An old draft page does not hide the published recipe.
    await button(page, "Enregistrer quand même").click();
    await expect(status(page)).toHaveText("Enregistré");
    await expect(question).toHaveCount(0);
    expect(await stored(page.request, id)).toMatchObject({
      draft: false,
      steps: ["Du vieil onglet."],
    });
  });

  test("Recharger shows the newer version, with no warning", async ({
    page,
    baseURL,
  }) => {
    const { id, version } = await saveRecipe(page.request, baseURL!, {
      name: "Conflit rechargé",
    });
    const dialogs: string[] = [];
    page.on("dialog", (dialog) => {
      dialogs.push(dialog.type());
      return dialog.accept();
    });
    await open(page, id);
    await field(page, "Étape 1").fill("Du vieil onglet.");
    await saveRecipe(page.request, baseURL!, {
      id,
      version,
      name: "Conflit rechargé",
      steps: ["Du nouvel onglet."],
    });
    await button(page, "Enregistrer").click();
    // The state did not change, so the message does not name it.
    await expect(page.getByText(CHANGED, { exact: true })).toBeVisible();

    await button(page, "Recharger").click();
    await expect(field(page, "Étape 1")).toHaveValue("Du nouvel onglet.");
    await ready(page);
    await expect(page.getByText(CHANGED)).toHaveCount(0);
    expect(dialogs).toEqual([]);
    expect((await stored(page.request, id)).steps).toEqual([
      "Du nouvel onglet.",
    ]);
  });

  test("a deleted recipe is saved again as a draft, also if it was published", async ({
    page,
    browser,
    baseURL,
  }) => {
    const { id, slug } = await saveRecipe(page.request, baseURL!, {
      name: "Recette ressuscitée",
      draft: false,
    });
    await open(page, id);
    await field(page, "Étape 1").fill("Écrit après la fin.");
    await deleteRecipe(page.request, baseURL!, id);

    await button(page, "Enregistrer").click();
    await expect(
      page.getByText("Cette recette a été supprimée."),
    ).toBeVisible();
    await expect(field(page, "Étape 1")).toHaveValue("Écrit après la fin.");
    await button(page, "Enregistrer comme nouvelle recette").click();
    await expect(status(page)).toHaveText("Enregistré");
    await expect(state(page)).toHaveText("Brouillon");
    expect(await stored(page.request, id)).toMatchObject({
      draft: true,
      steps: ["Écrit après la fin."],
    });
    expect(await publicStatus(browser, baseURL!, `/recettes/${slug}`)).toBe(
      404,
    );
  });
});

test.describe("supprimer", () => {
  test("asks in the page, says what goes away, and then opens the recipes", async ({
    page,
    browser,
    baseURL,
  }) => {
    const { id, slug } = await saveRecipe(page.request, baseURL!, {
      name: "Adieu publié",
      draft: false,
    });
    const dialogs: string[] = [];
    page.on("dialog", (dialog) => {
      dialogs.push(dialog.type());
      return dialog.accept();
    });
    await open(page, id);
    // Unsaved, so a warning would show.
    await field(page, "Étape 1").fill("Jamais enregistré.");
    const question = page.getByRole("group", {
      name: "Supprimer « Adieu publié » ?",
    });

    await button(page, "Supprimer").click();
    await expect(question).toContainText(
      "Son lien public ne fonctionnera plus.",
    );
    await expect(question).toContainText(
      "Son nom disparaîtra aussi de la liste de courses. Les articles y resteront.",
    );
    await question.getByRole("button", { name: "Annuler" }).click();
    await expect(question).toHaveCount(0);
    expect((await stored(page.request, id)).name).toBe("Adieu publié");

    await button(page, "Supprimer").click();
    await question.getByRole("button", { name: "Supprimer" }).click();
    await expect(page).toHaveURL("/");
    await expect(page.getByRole("link", { name: "Adieu publié" })).toHaveCount(
      0,
    );
    expect(dialogs).toEqual([]);
    expect(await publicStatus(browser, baseURL!, `/recettes/${slug}`)).toBe(
      404,
    );
    expect((await page.request.get(`/editeur/${id}`)).status()).toBe(404);
  });

  test("a deletion that fails keeps the page, its text and the recipe", async ({
    page,
    context,
    baseURL,
  }) => {
    const { id } = await saveRecipe(page.request, baseURL!, {
      name: "Adieu manqué",
    });
    await open(page, id);
    await field(page, "Étape 1").fill("Toujours là.");
    const question = page.getByRole("group", {
      name: "Supprimer « Adieu manqué » ?",
    });
    const remove = async () => {
      await button(page, "Supprimer").click();
      // A draft has no public link.
      await expect(question).not.toContainText("lien public");
      await question.getByRole("button", { name: "Supprimer" }).click();
    };
    const path = "**/api/recettes/*/supprimer";

    await page.route(path, (route) => route.abort());
    await remove();
    await expect(
      page.getByText("La recette n’a pas pu être supprimée. Réessayez."),
    ).toBeVisible();
    await expect(field(page, "Étape 1")).toHaveValue("Toujours là.");
    await expect(page).toHaveURL(`/editeur/${id}`);
    await page.unroute(path);

    await context.clearCookies();
    await remove();
    await expect(page.getByText(SIGNED_OUT)).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Se connecter" }),
    ).toHaveAttribute("href", "/connexion?next=/");
    await expect(field(page, "Étape 1")).toHaveValue("Toujours là.");

    await signIn(context, baseURL!);
    expect((await stored(page.request, id)).name).toBe("Adieu manqué");
    // Gone in another tab: the result is the same.
    await deleteRecipe(page.request, baseURL!, id);
    await remove();
    await expect(page).toHaveURL("/");
  });
});

test.describe("la mise en page de l’éditeur", () => {
  test("the actions stay in view on a long recipe, and nothing scrolls sideways at 1000 px", async ({
    page,
  }) => {
    // prepare-db.mjs makes it: 30 ingredients and 20 steps. Only read here.
    for (const width of [1000, 1440]) {
      await page.setViewportSize({ width, height: 800 });
      await open(page, "b0d6e700-0000-4000-8000-000000003001");
      await expect(rows(page)).toHaveCount(30);
      for (const y of [0, 1000, 100_000]) {
        await page.evaluate((top) => scrollTo(0, top), y);
        await expect(button(page, "Enregistrer")).toBeInViewport({ ratio: 1 });
        await expect(button(page, "Remettre en brouillon")).toBeInViewport({
          ratio: 1,
        });
      }
      const { scrollWidth, clientWidth } = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
    }
  });

  test("the field with the focus stays above the actions when they grow, and with each Tab after that", async ({
    page,
    baseURL,
  }) => {
    const lines = Array.from({ length: 20 }, (_, index) =>
      line({ label: `Couvert ${index + 1}` }),
    );
    for (const width of [1280, 1000]) {
      await page.setViewportSize({ width, height: 800 });
      const name = `Champ couvert ${width}`;
      const { id, version } = await saveRecipe(page.request, baseURL!, {
        name,
        lines,
      });
      await open(page, id);
      const note = field(page, "Note, ingrédient 10");
      await note.fill("Du vieil onglet.");
      // Just above the actions, where the owner can still see it.
      await note.evaluate((element) => {
        const bar = document.querySelector(".recipe-editor .actions")!;
        const gap =
          bar.getBoundingClientRect().top -
          element.getBoundingClientRect().bottom;
        scrollBy(0, 4 - gap);
      });
      await expectVisible(page, note);
      const before = (await actions(page).boundingBox())!.height;

      await saveRecipe(page.request, baseURL!, { id, version, name, lines });
      await page.keyboard.press("ControlOrMeta+s");

      await expect(page.getByText(CHANGED)).toBeVisible();
      expect((await actions(page).boundingBox())!.height).toBeGreaterThan(
        before,
      );
      await expect(note).toBeFocused();
      await expectVisible(page, note);
      // The browser scrolls for the higher bar too.
      for (let stops = 0; stops < 15; stops++) {
        await page.keyboard.press("Alt+Tab");
        await expectVisible(page, page.locator(":focus"));
      }
    }
  });

  test("a field with the focus is never behind the navigation", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    // prepare-db.mjs makes it: 30 ingredients and 20 steps. Only read here.
    await open(page, "b0d6e700-0000-4000-8000-000000003001");
    const bar = (await page.getByRole("navigation").boundingBox())!;
    await field(page, "Étape 20").click();

    // Backwards, so that each field comes from above the window.
    for (let stops = 0; stops < 60; stops++) {
      await page.keyboard.press("Shift+Tab");
      await expectVisible(page, page.locator(":focus"));
      const box = (await page.locator(":focus").boundingBox())!;
      expect(box.y).toBeGreaterThanOrEqual(bar.y + bar.height);
    }
  });

  test("the two buttons of a linked row show only with the focus or the mouse, and no row moves", async ({
    page,
    baseURL,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const productId = await addProduct(page.request, baseURL!, "Oseille liée", [
      "hachée liée",
    ]);
    const { id } = await saveRecipe(page.request, baseURL!, {
      name: "Boutons à la demande",
      lines: [1, 2, 3].map(() => line({ productId })),
    });
    await open(page, id);
    await field(page, "Nom").click();
    const pair = (number: number) => [
      row(page, number).getByRole("button", { name: /^Nouvelle variante/ }),
      row(page, number).getByRole("button", { name: /^Retirer le lien/ }),
    ];
    /** Only these rows show their two buttons. */
    const expectShown = async (shown: number[]) => {
      for (const number of [1, 2, 3]) {
        for (const one of pair(number)) {
          await expect(one).toHaveCSS(
            "opacity",
            shown.includes(number) ? "1" : "0",
          );
        }
      }
    };
    const places = () =>
      rows(page).evaluateAll((all) =>
        all.map((one) => one.getBoundingClientRect().y),
      );
    const before = await places();
    await expectShown([]);

    await row(page, 2).hover();
    await expectShown([2]);
    expect(await places()).toEqual(before);

    await field(page, "Note, ingrédient 1").focus();
    await expectShown([1, 2]);
    await field(page, "Nom").hover();
    await expectShown([1]);
    expect(await places()).toEqual(before);

    // With the keyboard. An open field stays when the focus leaves the row.
    await tabTo(page, pair(1)[0]);
    await expectShown([1]);
    await page.keyboard.press("Enter");
    await page.keyboard.type("ciselée");
    await field(page, "Nom").click();
    const typed = row(page, 1).locator(".new-variant input");
    await expect(typed).toHaveValue("ciselée");
    await expect(typed).toBeVisible();
    await expect(page.locator(".new-variant")).toHaveCSS("opacity", "1");
  });

  test("the number of step 100 is on one line", async ({ page, baseURL }) => {
    await page.setViewportSize({ width: 1000, height: 800 });
    const { id } = await saveRecipe(page.request, baseURL!, {
      name: "Cent étapes courtes",
      steps: Array.from({ length: 100 }, () => "Cuire."),
    });
    await open(page, id);

    const heights = await page
      .locator(".recipe-editor .step .number")
      .evaluateAll((all) =>
        all.map((one) => {
          const range = document.createRange();
          range.selectNodeContents(one);
          return range.getBoundingClientRect().height;
        }),
      );

    expect(heights).toHaveLength(100);
    // A second line would double it.
    expect(heights[99]).toBeCloseTo(heights[0], 1);
  });

  test("the search results open where the window has the place, in each row, and the page does not move", async ({
    page,
    baseURL,
  }) => {
    // Enough products for a list of the full height.
    for (let number = 10; number < 20; number++) {
      await addProduct(page.request, baseURL!, `Topinambour placé ${number}`);
    }
    const { id } = await saveRecipe(page.request, baseURL!, {
      name: "Résultats placés",
      lines: Array.from({ length: 20 }, (_, index) =>
        line({ label: `Rang ${index + 1}` }),
      ),
    });
    for (const width of [1280, 1000]) {
      await page.setViewportSize({ width, height: 800 });
      for (const [recipe, number] of [
        [undefined, 1],
        [id, 1],
        [id, 10],
        [id, 20],
      ] as const) {
        await open(page, recipe);
        const item = field(page, `Ingrédient ${number}`);
        // The lowest place where the owner sees the full field.
        await item.evaluate((one) => one.scrollIntoView({ block: "end" }));
        await item.click();
        await page.keyboard.press("ControlOrMeta+a");
        const scrolled = await page.evaluate(() => scrollY);

        await page.keyboard.type("topinambour pl");

        const list = page.getByRole("listbox");
        await expect(list.getByRole("option")).toHaveCount(11);
        await expectVisible(page, list);
        await expectVisible(page, item);
        // Not a visible list with the place of one or two results.
        expect((await list.boundingBox())!.height).toBeGreaterThan(300);
        expect(await page.evaluate(() => scrollY)).toBe(scrolled);

        await page
          .getByRole("option", { name: "Topinambour placé 11" })
          .click();
        await expect(item).toHaveValue("Topinambour placé 11");
      }
    }
  });

  test("a save with more than 100 ingredients or steps shows its reason, and works again without the last one", async ({
    page,
    baseURL,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const saves = countSaves(page);
    for (const { name, lines, steps, add, last, message, remove } of [
      {
        name: "Cent ingrédients",
        lines: Array.from({ length: 100 }, () => line({ label: "Sel" })),
        steps: ["Cuire."],
        add: "Ajouter un ingrédient",
        last: "Ingrédient 101",
        message: "100 ingrédients au maximum.",
        remove: "Retirer l’ingrédient 101",
      },
      {
        name: "Cent étapes",
        lines: [line({ label: "Sel" })],
        steps: Array.from({ length: 100 }, () => "Cuire."),
        add: "Ajouter une étape",
        last: "Étape 101",
        message: "100 étapes au maximum.",
        remove: "Retirer l’étape 101",
      },
    ]) {
      const { id } = await saveRecipe(page.request, baseURL!, {
        name,
        lines,
        steps,
      });
      await open(page, id);
      await button(page, add).click();
      await field(page, last).fill("De trop");
      // Far from the message.
      await field(page, "Nom").click();
      const sent = saves();

      await page.keyboard.press("ControlOrMeta+s");

      await expect(button(page, add)).toBeFocused();
      await expectVisible(page, page.getByText(message));
      await expect(button(page, add)).toHaveAccessibleDescription(message);
      await expect(field(page, last)).toHaveValue("De trop");
      expect(saves()).toBe(sent);

      await button(page, remove).click();
      await page.keyboard.press("ControlOrMeta+s");
      await expect(status(page)).toHaveText("Enregistré");
    }
  });
});

// ---- The page ----

/** The editor of this recipe, or of a new one, when its controls work. */
async function open(page: Page, id?: string) {
  await page.goto(id ? `/editeur/${id}` : "/editeur");
  await ready(page);
}

async function ready(page: Page) {
  await expect(page.locator(".recipe-editor[data-ready]")).toBeAttached();
}

function field(page: Page, name: string): Locator {
  return page.getByLabel(name, { exact: true });
}

/** Not a button of the question before a deletion. */
function button(page: Page, name: string): Locator {
  return page.getByRole("button", { name, exact: true });
}

function rows(page: Page): Locator {
  return page
    .getByRole("region", { name: "Ingrédients" })
    .getByRole("listitem");
}

function row(page: Page, number: number): Locator {
  return rows(page).nth(number - 1);
}

function status(page: Page): Locator {
  return page.locator(".recipe-editor .actions").getByRole("status");
}

function actions(page: Page): Locator {
  return page.locator(".recipe-editor .actions");
}

/** All of it is in the window, and the bar with the actions covers none. */
async function expectVisible(page: Page, element: Locator) {
  await expect(async () => {
    const box = (await element.boundingBox())!;
    const bar = (await actions(page).boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(bar.y);
  }).toPass({ timeout: 2000 });
}

function state(page: Page): Locator {
  return page.locator(".recipe-editor header .state");
}

function unsaved(page: Page): Locator {
  return page.getByText("Modifications non enregistrées", { exact: true });
}

function itemTexts(page: Page): Promise<string[]> {
  return values(page.getByRole("combobox", { name: /^Ingrédient \d+$/ }));
}

function stepTexts(page: Page): Promise<string[]> {
  return values(page.getByRole("textbox", { name: /^Étape \d+$/ }));
}

function values(fields: Locator): Promise<string[]> {
  return fields.evaluateAll((all) =>
    all.map((one) => (one as HTMLInputElement | HTMLTextAreaElement).value),
  );
}

async function caret(area: Locator, position: number) {
  await area.focus();
  await area.evaluate(
    (element, at) => (element as HTMLTextAreaElement).setSelectionRange(at, at),
    position,
  );
}

/** A paste event with this text: the clipboard of the computer is not used. */
async function paste(area: Locator, text: string) {
  await area.evaluate((element, pasted) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", pasted);
    element.dispatchEvent(
      new ClipboardEvent("paste", {
        clipboardData,
        bubbles: true,
        cancelable: true,
      }),
    );
  }, text);
}

/** Presses Tab until the control has the focus, as a person does. */
async function tabTo(page: Page, control: Locator) {
  for (let presses = 0; presses < 80; presses++) {
    if (await control.evaluate((one) => one === document.activeElement)) return;
    // Safari's Tab goes to the buttons too with Alt.
    await page.keyboard.press("Alt+Tab");
  }
  await expect(control).toBeFocused();
}

/** Drags with the mouse from one handle to the middle of another. */
async function mouseDrag(page: Page, from: Locator, to: Locator) {
  // The mouse works in screen coordinates: both ends must be on screen.
  await to.scrollIntoViewIfNeeded();
  await from.scrollIntoViewIfNeeded();
  const start = (await from.boundingBox())!;
  const end = (await to.boundingBox())!;
  const x = start.x + start.width / 2;
  await page.mouse.move(x, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, end.y + end.height / 2, { steps: 12 });
  await page.mouse.up();
  // dnd-kit stops each click for 50 ms after a drag. No person is that fast.
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 60)));
}

/**
 * Presses a key of a keyboard drag, and waits for its announcement. dnd-kit
 * listens for the arrows only after a timer, so a key can be too early.
 */
async function keyboardMove(
  page: Page,
  live: Locator,
  key: string,
  announcement: string,
) {
  await expect(async () => {
    if (!(await live.textContent())?.includes(announcement)) {
      await page.keyboard.press(key);
    }
    await expect(live).toContainText(announcement, { timeout: 500 });
  }).toPass();
}

// ---- The requests ----

/** How many times the page sent a save. */
function countSaves(page: Page): () => number {
  let saves = 0;
  page.on("request", (request) => {
    if (/\/api\/recettes\/[^/]+$/.test(request.url())) saves++;
  });
  return () => saves;
}

/** Holds the requests to this address until `release`. */
async function hold(page: Page, url: string) {
  let release = () => {};
  const released = new Promise<void>((resolve) => (release = resolve));
  let arrive = () => {};
  const arrived = new Promise<void>((resolve) => (arrive = resolve));
  await page.route(url, async (route) => {
    arrive();
    await released;
    await route.continue();
  });
  return { arrived, release };
}

/** The id in the address of a recipe that was just saved. */
function trackPage(page: Page): string {
  const id = new URL(page.url()).pathname.split("/").pop()!;
  recipeIds.push(id);
  return id;
}

function line(changes: Partial<Line>): Line {
  return {
    quantity: null,
    unit: null,
    unitWord: null,
    productId: null,
    variantId: null,
    label: null,
    note: null,
    ...changes,
  };
}

/** Saves a recipe as another tab does. A draft, if nothing else is said. */
async function saveRecipe(
  request: APIRequestContext,
  baseURL: string,
  recipe: {
    name: string;
    id?: string;
    version?: number;
    draft?: boolean;
    steps?: string[];
    lines?: Line[];
  },
): Promise<{ id: string; slug: string; version: number }> {
  const { name, id = randomUUID() } = recipe;
  const slug = name
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-");
  if (!recipeIds.includes(id)) recipeIds.push(id);
  const response = await request.post(`/api/recettes/${id}`, {
    headers: { Origin: baseURL },
    data: {
      version: recipe.version ?? null,
      name,
      slug,
      draft: recipe.draft ?? true,
      steps: recipe.steps ?? ["Cuire."],
      lines: recipe.lines ?? [line({ label: "Sel" })],
    },
  });
  expect(response.status(), await response.text()).toBe(200);
  const { version } = (await response.json()) as { version: number };
  return { id, slug, version };
}

function threeOfEach(page: Page, baseURL: string, name: string) {
  return saveRecipe(page.request, baseURL, {
    name,
    steps: ["Un.", "Deux.", "Trois."],
    lines: ["Ail", "Basilic", "Cumin"].map((label) => line({ label })),
  });
}

async function deleteRecipe(
  request: APIRequestContext,
  baseURL: string,
  id: string,
) {
  const response = await request.post(`/api/recettes/${id}/supprimer`, {
    headers: { Origin: baseURL },
  });
  expect([200, 404]).toContain(response.status());
}

/** What the database has: the page of the editor gives it. */
async function stored(request: APIRequestContext, id: string): Promise<Recipe> {
  const response = await request.get(`/editeur/${id}`);
  expect(response.status()).toBe(200);
  const html = await response.text();
  const block = /id="editeur-data"[^>]*>(.*?)<\/script>/s.exec(html)!;
  return readDataBlock<EditorProps>(block[1]).recipe;
}

/** Sends a form of the product's page. */
async function inventaire(
  request: APIRequestContext,
  baseURL: string,
  productId: string,
  form: Record<string, string>,
) {
  const response = await request.post(`/inventaire/${productId}`, {
    headers: { Origin: baseURL },
    form,
    maxRedirects: 0,
  });
  expect(response.status()).toBe(303);
}

/** What somebody who is not signed in gets. */
async function publicStatus(
  browser: Browser,
  baseURL: string,
  path: string,
): Promise<number> {
  const context = await browser.newContext({ baseURL });
  const response = await context.request.get(path);
  await context.close();
  return response.status();
}
