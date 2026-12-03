import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import {
  handleInventoryPost,
  handleProductPost,
} from "../../src/lib/server/catalog/forms";
import {
  createProduct,
  getProduct,
  listProducts,
} from "../../src/lib/server/catalog/products";

const NOW = Date.UTC(2026, 11, 2, 12, 0, 0);
const FORM = { "Content-Type": "application/x-www-form-urlencoded" };

beforeEach(async () => {
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
  await env.DB.batch([
    env.DB.prepare("DELETE FROM product_variants"),
    env.DB.prepare("DELETE FROM products"),
  ]);
});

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

  it.each(["rename", "delete"])(
    "answers 404 to %s on an unknown product",
    async (intent) => {
      const outcome = await handleProductPost(
        postTo("inconnu", { intent, name: "Lait" }),
        env.DB,
        "inconnu",
        NOW,
      );

      expect(outcome).toEqual({ kind: "status", status: 404 });
    },
  );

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
