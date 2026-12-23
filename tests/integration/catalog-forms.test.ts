import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { nameKey } from "../../src/lib/normalize";
import {
  handleInventoryPost,
  handleProductPost,
  inUseMessage,
} from "../../src/lib/server/catalog/forms";
import {
  createProduct,
  getProduct,
  listProducts,
} from "../../src/lib/server/catalog/products";
import { addVariant } from "../../src/lib/server/catalog/variants";

const NOW = Date.UTC(2026, 11, 2, 12, 0, 0);
const FORM = { "Content-Type": "application/x-www-form-urlencoded" };

beforeEach(async () => {
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
  await env.DB.batch([
    env.DB.prepare("DELETE FROM recipes"),
    env.DB.prepare("DELETE FROM product_variants"),
    env.DB.prepare("DELETE FROM products"),
  ]);
});

/** A recipe with one line that uses the product, and maybe a variant. */
async function givenRecipe(
  name: string,
  productId: string,
  variantId: string | null = null,
) {
  const id = nameKey(name);
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO recipes (id, slug, name, name_key, created_at, updated_at)
       VALUES (?1, ?1, ?2, ?1, ?3, ?3)`,
    ).bind(id, name, NOW),
    env.DB.prepare(
      `INSERT INTO recipe_ingredients (id, recipe_id, position, product_id, variant_id)
       VALUES (?1, ?1, 0, ?2, ?3)`,
    ).bind(id, productId, variantId),
  ]);
}

function post(
  fields: Record<string, string>,
  headers: HeadersInit = FORM,
  path = "/inventaire",
) {
  return new Request(`https://recettes.example${path}`, {
    method: "POST",
    headers,
    body: new URLSearchParams(fields).toString(),
  });
}

describe("handleInventoryPost: create", () => {
  it("creates the product and goes to its page", async () => {
    const outcome = await handleInventoryPost(
      post({ intent: "create", q: "Crème sure" }),
      env.DB,
      NOW,
    );

    const [product] = await listProducts(env.DB);
    expect(product.name).toBe("Crème sure");
    expect(outcome).toEqual({
      kind: "redirect",
      location: `/inventaire/${product.id}`,
    });
  });

  it("refuses a duplicate, naming and linking the existing product", async () => {
    await handleInventoryPost(
      post({ intent: "create", q: "Crème" }),
      env.DB,
      NOW,
    );
    const [existing] = await listProducts(env.DB);

    const outcome = await handleInventoryPost(
      post({ intent: "create", q: "creme" }),
      env.DB,
      NOW,
    );

    expect(outcome).toEqual({
      kind: "invalid",
      message: "« Crème » existe déjà.",
      value: "creme",
      existing: { id: existing.id, name: "Crème" },
    });
    expect(await listProducts(env.DB)).toHaveLength(1);
  });

  it("refuses an empty name", async () => {
    const outcome = await handleInventoryPost(
      post({ intent: "create", q: "  " }),
      env.DB,
      NOW,
    );

    expect(outcome).toEqual({
      kind: "invalid",
      message: "Le nom est vide.",
      value: "  ",
    });
  });

  it("refuses a name over 80 characters", async () => {
    const long = "a".repeat(81);

    const outcome = await handleInventoryPost(
      post({ intent: "create", q: long }),
      env.DB,
      NOW,
    );

    expect(outcome).toEqual({
      kind: "invalid",
      message: "Le nom dépasse 80 caractères.",
      value: long,
    });
  });

  it("treats a missing name as empty", async () => {
    const outcome = await handleInventoryPost(
      post({ intent: "create" }),
      env.DB,
      NOW,
    );

    expect(outcome).toMatchObject({
      kind: "invalid",
      message: "Le nom est vide.",
    });
  });
});

describe("handleInventoryPost: anything else", () => {
  it("answers 400 to an unknown intent", async () => {
    const outcome = await handleInventoryPost(
      post({ intent: "pirater", q: "x" }),
      env.DB,
      NOW,
    );

    expect(outcome).toEqual({ kind: "status", status: 400 });
  });

  it("answers 400 to a body that isn't a form", async () => {
    const outcome = await handleInventoryPost(
      post(
        { intent: "create", q: "x" },
        { "Content-Type": "application/json" },
      ),
      env.DB,
      NOW,
    );

    expect(outcome).toEqual({ kind: "status", status: 400 });
  });

  it("answers 413 to a body over the size limit", async () => {
    const outcome = await handleInventoryPost(
      post({ intent: "create", q: "x".repeat(20_000) }),
      env.DB,
      NOW,
    );

    expect(outcome).toEqual({ kind: "status", status: 413 });
    expect(await listProducts(env.DB)).toEqual([]);
  });
});

describe("handleProductPost", () => {
  async function given(name: string) {
    const result = await createProduct(env.DB, name, NOW);
    if (!result.ok) throw new Error(`setup: couldn't create ${name}`);
    return result.product;
  }

  /** A post to the product's page, as its forms send it. */
  function postTo(id: string, fields: Record<string, string>, query = "") {
    return post(fields, FORM, `/inventaire/${id}${query}`);
  }

  it("renames and comes back to the product", async () => {
    const product = await given("Lait");

    const outcome = await handleProductPost(
      postTo(product.id, { intent: "rename", name: "Lait d’avoine" }),
      env.DB,
      product.id,
      NOW,
    );

    expect(outcome).toEqual({
      kind: "redirect",
      location: `/inventaire/${product.id}`,
    });
    expect((await getProduct(env.DB, product.id))?.name).toBe("Lait d’avoine");
  });

  it("keeps the list's search when coming back", async () => {
    const product = await given("Lait");

    const outcome = await handleProductPost(
      postTo(product.id, { intent: "rename", name: "Lait entier" }, "?q=lait"),
      env.DB,
      product.id,
      NOW,
    );

    expect(outcome).toEqual({
      kind: "redirect",
      location: `/inventaire/${product.id}?q=lait`,
    });
  });

  it("carries at most 200 characters of the search back", async () => {
    const product = await given("Lait");

    const outcome = await handleProductPost(
      postTo(
        product.id,
        { intent: "rename", name: "Lait entier" },
        `?q=${"l".repeat(5000)}`,
      ),
      env.DB,
      product.id,
      NOW,
    );

    expect(outcome).toEqual({
      kind: "redirect",
      location: `/inventaire/${product.id}?q=${"l".repeat(200)}`,
    });
  });

  it("refuses a duplicate name, keeping what was typed", async () => {
    const creme = await given("Crème");
    const product = await given("Lait");

    const outcome = await handleProductPost(
      postTo(product.id, { intent: "rename", name: "creme" }),
      env.DB,
      product.id,
      NOW,
    );

    expect(outcome).toEqual({
      kind: "invalid",
      field: "name",
      message: "« Crème » existe déjà.",
      value: "creme",
      existing: { id: creme.id, name: "Crème" },
    });
  });

  it("refuses an empty name", async () => {
    const product = await given("Lait");

    const outcome = await handleProductPost(
      postTo(product.id, { intent: "rename", name: "" }),
      env.DB,
      product.id,
      NOW,
    );

    expect(outcome).toEqual({
      kind: "invalid",
      field: "name",
      message: "Le nom est vide.",
      value: "",
    });
  });

  it("deletes and goes back to the list, keeping its search", async () => {
    const product = await given("Lait");

    const outcome = await handleProductPost(
      postTo(product.id, { intent: "delete" }, "?q=lait&supprimer"),
      env.DB,
      product.id,
      NOW,
    );

    expect(outcome).toEqual({
      kind: "redirect",
      location: "/inventaire?q=lait",
    });
    expect(await getProduct(env.DB, product.id)).toBeNull();
  });

  it("says which recipes use a product that it can't delete", async () => {
    const ail = await given("Ail");
    await givenRecipe("Salade", ail.id);

    const outcome = await handleProductPost(
      postTo(ail.id, { intent: "delete" }),
      env.DB,
      ail.id,
      NOW,
    );

    expect(outcome).toEqual({
      kind: "in-use",
      recipes: [{ name: "Salade", slug: "salade" }],
    });
    expect(await getProduct(env.DB, ail.id)).not.toBeNull();
  });

  it("goes back to the plain list when there was no search", async () => {
    const product = await given("Lait");

    const outcome = await handleProductPost(
      postTo(product.id, { intent: "delete" }),
      env.DB,
      product.id,
      NOW,
    );

    expect(outcome).toEqual({ kind: "redirect", location: "/inventaire" });
  });

  it("answers 404 to a rename of an unknown product", async () => {
    const outcome = await handleProductPost(
      postTo("inconnu", { intent: "rename", name: "Lait" }),
      env.DB,
      "inconnu",
      NOW,
    );

    expect(outcome).toEqual({ kind: "status", status: 404 });
  });

  it("goes back to the list when the product is already deleted (a double-tap)", async () => {
    const outcome = await handleProductPost(
      postTo("inconnu", { intent: "delete" }, "?q=lait&supprimer"),
      env.DB,
      "inconnu",
      NOW,
    );

    expect(outcome).toEqual({
      kind: "redirect",
      location: "/inventaire?q=lait",
    });
  });

  it("answers 400 to an unknown intent", async () => {
    const product = await given("Lait");

    const outcome = await handleProductPost(
      postTo(product.id, { intent: "pirater" }),
      env.DB,
      product.id,
      NOW,
    );

    expect(outcome).toEqual({ kind: "status", status: 400 });
  });
});

describe("handleProductPost: variants", () => {
  async function given(name: string, variants: string[] = []) {
    const created = await createProduct(env.DB, name, NOW);
    if (!created.ok) throw new Error(`setup: couldn't create ${name}`);
    for (const variant of variants) {
      await addVariant(env.DB, created.product.id, variant, NOW);
    }
    return (await getProduct(env.DB, created.product.id))!;
  }

  function postTo(id: string, fields: Record<string, string>, query = "") {
    return post(fields, FORM, `/inventaire/${id}${query}`);
  }

  async function variantNames(id: string) {
    return (await getProduct(env.DB, id))!.variants.map((v) => v.name);
  }

  it("adds a variant and comes back, keeping the list's search", async () => {
    const olives = await given("Olives");

    const outcome = await handleProductPost(
      postTo(
        olives.id,
        { intent: "add-variant", variant: "kalamata" },
        "?q=ol",
      ),
      env.DB,
      olives.id,
      NOW,
    );

    expect(outcome).toEqual({
      kind: "redirect",
      location: `/inventaire/${olives.id}?q=ol`,
    });
    expect(await variantNames(olives.id)).toEqual(["kalamata"]);
  });

  it("refuses a duplicate variant next to the add field", async () => {
    const olives = await given("Olives", ["vertes"]);

    const outcome = await handleProductPost(
      postTo(olives.id, { intent: "add-variant", variant: "VERTES" }),
      env.DB,
      olives.id,
      NOW,
    );

    expect(outcome).toEqual({
      kind: "invalid",
      field: "new-variant",
      message: "« vertes » existe déjà.",
      value: "VERTES",
    });
  });

  it("answers 404 when adding to an unknown product", async () => {
    const outcome = await handleProductPost(
      postTo("inconnu", { intent: "add-variant", variant: "x" }),
      env.DB,
      "inconnu",
      NOW,
    );

    expect(outcome).toEqual({ kind: "status", status: 404 });
  });

  it("renames a variant", async () => {
    const olives = await given("Olives", ["vertes"]);

    const outcome = await handleProductPost(
      postTo(olives.id, {
        intent: "rename-variant",
        "variant-id": olives.variants[0].id,
        "variant-name": "vertes farcies",
      }),
      env.DB,
      olives.id,
      NOW,
    );

    expect(outcome).toEqual({
      kind: "redirect",
      location: `/inventaire/${olives.id}`,
    });
    expect(await variantNames(olives.id)).toEqual(["vertes farcies"]);
  });

  it("refuses a bad variant name next to that variant's field", async () => {
    const olives = await given("Olives", ["vertes"]);
    const id = olives.variants[0].id;

    const outcome = await handleProductPost(
      postTo(olives.id, {
        intent: "rename-variant",
        "variant-id": id,
        "variant-name": " ",
      }),
      env.DB,
      olives.id,
      NOW,
    );

    expect(outcome).toEqual({
      kind: "invalid",
      field: `variant-${id}`,
      message: "Le nom est vide.",
      value: " ",
    });
  });

  it("deletes a variant", async () => {
    const olives = await given("Olives", ["vertes", "noires"]);

    const outcome = await handleProductPost(
      postTo(olives.id, {
        intent: "delete-variant",
        "variant-id": olives.variants[0].id,
      }),
      env.DB,
      olives.id,
      NOW,
    );

    expect(outcome).toEqual({
      kind: "redirect",
      location: `/inventaire/${olives.id}`,
    });
    expect(await variantNames(olives.id)).toEqual(["noires"]);
  });

  it("says which recipes use a variant that it can't delete", async () => {
    const olives = await given("Olives", ["vertes", "noires"]);
    const noires = olives.variants[1].id;
    await givenRecipe("Salade", olives.id, noires);

    const outcome = await handleProductPost(
      postTo(olives.id, { intent: "delete-variant", "variant-id": noires }),
      env.DB,
      olives.id,
      NOW,
    );

    expect(outcome).toEqual({
      kind: "in-use",
      variantId: noires,
      recipes: [{ name: "Salade", slug: "salade" }],
    });
    expect(await variantNames(olives.id)).toEqual(["vertes", "noires"]);
  });

  it.each([
    ["variant-up", ["kalamata", "vertes"]],
    ["variant-down", ["kalamata", "vertes"]],
  ])("handles %s", async (intent, expected) => {
    const olives = await given("Olives", ["vertes", "kalamata"]);
    const moved =
      intent === "variant-up" ? olives.variants[1] : olives.variants[0];

    const outcome = await handleProductPost(
      postTo(olives.id, { intent, "variant-id": moved.id }),
      env.DB,
      olives.id,
      NOW,
    );

    // It names the variant, so that the page opens it and shows it.
    expect(outcome).toEqual({
      kind: "redirect",
      location: `/inventaire/${olives.id}?variante=${moved.id}#variante-${moved.id}`,
    });
    expect(await variantNames(olives.id)).toEqual(expected);
  });

  it("keeps the list's search when it names the variant that moved", async () => {
    const olives = await given("Olives", ["vertes", "kalamata"]);
    const id = olives.variants[1].id;

    const outcome = await handleProductPost(
      postTo(
        olives.id,
        { intent: "variant-up", "variant-id": id },
        "?q=ol+%26+x",
      ),
      env.DB,
      olives.id,
      NOW,
    );

    expect(outcome).toEqual({
      kind: "redirect",
      location: `/inventaire/${olives.id}?q=ol+%26+x&variante=${id}#variante-${id}`,
    });
  });

  it.each(["rename-variant", "delete-variant", "variant-up"])(
    "comes back without error when %s targets a variant that's gone",
    async (intent) => {
      const olives = await given("Olives");

      const outcome = await handleProductPost(
        postTo(olives.id, {
          intent,
          "variant-id": "disparue",
          "variant-name": "x",
        }),
        env.DB,
        olives.id,
        NOW,
      );

      expect(outcome).toEqual({
        kind: "redirect",
        location: `/inventaire/${olives.id}`,
      });
    },
  );
});

describe("inUseMessage", () => {
  it.each([
    [1, "Impossible de supprimer « Ail » : une recette l’utilise."],
    [2, "Impossible de supprimer « Ail » : des recettes l’utilisent."],
  ])("for %i", (count, message) => {
    expect(inUseMessage("Ail", count)).toBe(message);
  });
});
