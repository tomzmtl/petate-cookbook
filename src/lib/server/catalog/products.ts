import { cleanName, nameKey, validateName } from "../../normalize";
import { keyBetween } from "./positions";

export interface Variant {
  id: string;
  name: string;
}

export interface Product {
  id: string;
  name: string;
  position: string;
  variants: Variant[];
}

export type CreateProductResult =
  | { ok: true; product: Product }
  | { ok: false; reason: "empty" | "too-long" }
  | { ok: false; reason: "duplicate"; existing: { id: string; name: string } };

/** The key for a new product, given the current last one (null if none). */
type NextKey = (last: string | null) => string;

const afterLast: NextKey = (last) => keyBetween(last, null);

/**
 * Adds a product at the end of the store order. Refuses a name that's empty,
 * too long, or the same as an existing product's once accents and capitals
 * are ignored. If another request takes the same position first, the UNIQUE
 * constraint refuses ours and it tries once more with a fresh key.
 * `nextKey` is a parameter so that race can be tested.
 */
export async function createProduct(
  db: D1Database,
  name: string,
  now: number,
  nextKey: NextKey = afterLast,
): Promise<CreateProductResult> {
  const problem = validateName(name);
  if (problem) return { ok: false, reason: problem };
  const cleaned = cleanName(name);
  const key = nameKey(cleaned);

  for (let attempt = 1; ; attempt++) {
    const existing = await findByKey(db, key);
    if (existing) return { ok: false, reason: "duplicate", existing };

    const last = await db
      .prepare("SELECT position FROM products ORDER BY position DESC LIMIT 1")
      .first<{ position: string }>();
    const product: Product = {
      id: crypto.randomUUID(),
      name: cleaned,
      position: nextKey(last?.position ?? null),
      variants: [],
    };
    try {
      await db
        .prepare(
          `INSERT INTO products (id, name, name_key, position, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .bind(product.id, product.name, key, product.position, now, now)
        .run();
      return { ok: true, product };
    } catch (error) {
      // Lost a race: for the name, the next loop reports the duplicate; for
      // the position, it picks a key after the new last product.
      if (attempt < 2 && isUniqueViolation(error)) continue;
      throw error;
    }
  }
}

/** Every product with its variants, alphabetical by name key. */
export async function listProducts(db: D1Database): Promise<Product[]> {
  const [products, variants] = await db.batch<Record<string, unknown>>([
    db.prepare("SELECT id, name, position FROM products ORDER BY name_key, id"),
    db.prepare(
      "SELECT id, product_id, name FROM product_variants ORDER BY product_id, position",
    ),
  ]);

  const byProduct = new Map<string, Variant[]>();
  for (const row of variants.results) {
    const productId = row.product_id as string;
    const list = byProduct.get(productId) ?? [];
    list.push({ id: row.id as string, name: row.name as string });
    byProduct.set(productId, list);
  }
  return products.results.map((row) => ({
    id: row.id as string,
    name: row.name as string,
    position: row.position as string,
    variants: byProduct.get(row.id as string) ?? [],
  }));
}

async function findByKey(
  db: D1Database,
  key: string,
): Promise<{ id: string; name: string } | null> {
  return db
    .prepare("SELECT id, name FROM products WHERE name_key = ?")
    .bind(key)
    .first<{ id: string; name: string }>();
}

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Error && error.message.includes("UNIQUE constraint");
}
