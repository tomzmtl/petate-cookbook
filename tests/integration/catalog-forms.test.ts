import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { handleInventoryPost } from "../../src/lib/server/catalog/forms";
import { listProducts } from "../../src/lib/server/catalog/products";

const NOW = Date.UTC(2026, 11, 2, 12, 0, 0);
const FORM = { "Content-Type": "application/x-www-form-urlencoded" };

beforeEach(async () => {
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
  await env.DB.batch([
    env.DB.prepare("DELETE FROM product_variants"),
    env.DB.prepare("DELETE FROM products"),
  ]);
});

function post(fields: Record<string, string>, headers: HeadersInit = FORM) {
  return new Request("https://recettes.example/inventaire", {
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
