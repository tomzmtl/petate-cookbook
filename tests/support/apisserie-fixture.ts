// Made-up apisserie items, in the JSON that `aws dynamodb scan` prints (the
// shapes seen in the snapshot of 2026-12-22). No real name goes in here.

/** One DynamoDB value with its type mark, for example `{ S: "Produit A" }`. */
export type Attribute = Record<string, unknown>;
export type Item = Record<string, Attribute>;

export const S = (value: string): Attribute => ({ S: value });
export const N = (value: string): Attribute => ({ N: value });
export const L = (...values: string[]): Attribute => ({ L: values.map(S) });
export const BOOL = (value: boolean): Attribute => ({ BOOL: value });
export const NULL: Attribute = { NULL: true };

/** A product with no zone, no tags and not checked, unless `fields` says so. */
export function product(id: string, name: string, fields: Item = {}): Item {
  return {
    discounted: BOOL(false),
    selected: BOOL(false),
    selection: { M: { tags: { L: [] } } },
    id: S(id),
    name: S(name),
    zoneId: NULL,
    tags: L(),
    ...fields,
  };
}

export function zone(id: string, name: string, order: number): Item {
  return { id: S(id), name: S(name), order: N(String(order)) };
}

/** What `products.json` or `zones.json` holds. */
export function scan(items: Item[]) {
  return {
    Items: items,
    Count: items.length,
    ScannedCount: items.length,
    ConsumedCapacity: null,
  };
}

/** The same item without some of its fields. */
export function without(item: Item, ...fields: string[]): Item {
  return Object.fromEntries(
    Object.entries(item).filter(([name]) => !fields.includes(name)),
  );
}

// A small snapshot with a bit of everything. Two zones share an order, and
// two share a name.
export const ZONES = scan([
  zone("z-fond", "Rayon du fond", 7),
  zone("z-b2", "Rayon B", 3),
  zone("z-entree", "Rayon de l'entrée", 1),
  zone("z-b1", "Rayon B", 3),
]);

export const PRODUCTS = scan([
  product("p-sans-zone", "Produit sans zone", { selected: BOOL(true) }),
  product("p-fond", "Produit du fond", { zoneId: S("z-fond") }),
  product("p-b2", "Produit A", { zoneId: S("z-b2"), selected: BOOL(true) }),
  product("p-b1", "Produit Z", { zoneId: S("z-b1") }),
  product("p-entree-2", "Produit été ", {
    zoneId: S("z-entree"),
    tags: L("étiquette 1", "l'autre ", "", "Étiquette 1", "🫒 étiquette 2"),
    selected: BOOL(true),
  }),
  product("p-entree-1", "Produit d'hiver", { zoneId: S("z-entree") }),
  // The same name as p-b1, without its zone: they become one product.
  product("p-double", "produit z", { tags: L("étiquette 3") }),
  without(product("p-perdu", "Produit perdu"), "zoneId", "discounted"),
]);

/** The ids of the merged products above, in the store order. */
export const STORE_ORDER = [
  "p-entree-1",
  "p-entree-2",
  "p-double",
  "p-b2",
  "p-fond",
  "p-perdu",
  "p-sans-zone",
];
