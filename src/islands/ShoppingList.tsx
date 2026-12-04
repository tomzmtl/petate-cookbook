// The shopping list (spec/SPEC-shopping-list.md). Astro renders it to HTML on
// the server with no `client:` directive, so no inline script; then
// src/scripts/shopping-list.tsx hydrates it in the browser with the same
// props, read from the page's JSON data block. Ships to the browser: no
// imports from src/lib/server/.
import { useEffect, useState } from "react";
import type { CatalogItem, ListEntry, ListState } from "../lib/list/types";
import { nameKey, uniqueKey } from "../lib/normalize";
import AddField from "./AddField";
import { postJson } from "./api";

export type ShoppingListProps = ListState;

export default function ShoppingList(props: ShoppingListProps) {
  const [entries, setEntries] = useState(props.entries);
  const [catalog, setCatalog] = useState(props.catalog);
  const [message, setMessage] = useState<string | null>(null);
  // False on the server and in the first browser render, so both render the
  // same markup; true once React runs the page (the e2e tests wait for it).
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);

  async function add(productId: string, variantId: string | null) {
    const result = await postJson<{ entries: ListEntry[] }>(
      "/api/liste/entrees",
      { productId, variantId },
    );
    if (result.ok) {
      setEntries(result.data.entries);
      setMessage(null);
    }
  }

  async function create(name: string) {
    const result = await postJson<{
      entries: ListEntry[];
      product: CatalogItem;
    }>("/api/liste/produits", { name });
    if (result.ok) {
      const { product } = result.data;
      setCatalog((items) => [...items, product].sort(alphabetical));
      setEntries(result.data.entries);
      setMessage(null);
    } else if (result.status === 422 && hasMessage(result.body)) {
      setMessage(result.body.message);
    }
  }

  const toBuy = entries.filter((entry) => !entry.inCart);

  return (
    <div className="shopping-list" data-ready={ready ? "" : undefined}>
      <AddField
        catalog={catalog}
        entries={entries}
        onAdd={add}
        onCreate={create}
      />
      {message && (
        <p className="error" role="alert">
          {message}
        </p>
      )}
      {entries.length === 0 ? (
        <p className="empty">La liste est vide.</p>
      ) : (
        <ul className="entries" aria-label="À acheter">
          {toBuy.map((entry) => (
            <li key={entry.id}>{label(entry)}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** "Olives · kalamata", or just "Olives". */
function label(entry: ListEntry): string {
  return entry.variantName
    ? `${entry.productName} · ${entry.variantName}`
    : entry.productName;
}

/** The catalog's order: by name without accents or capitals, as on the server. */
function alphabetical(a: CatalogItem, b: CatalogItem): number {
  const [ka, kb] = [nameKey(a.name), nameKey(b.name)];
  if (ka !== kb) return ka < kb ? -1 : 1;
  const [ua, ub] = [uniqueKey(a.name), uniqueKey(b.name)];
  return ua < ub ? -1 : ua > ub ? 1 : 0;
}

function hasMessage(body: unknown): body is { message: string } {
  return (
    typeof body === "object" &&
    body !== null &&
    typeof (body as { message?: unknown }).message === "string"
  );
}
