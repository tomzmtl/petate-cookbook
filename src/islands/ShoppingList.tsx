// The shopping list (spec/SPEC-shopping-list.md). Astro renders it to HTML on
// the server with no `client:` directive, so no inline script; then
// src/scripts/shopping-list.tsx hydrates it in the browser with the same
// props, read from the page's JSON data block. Ships to the browser: no
// imports from src/lib/server/.
import { useEffect, useState } from "react";
import type { ListEntry, ListState } from "../lib/list/types";
import AddField from "./AddField";
import { postJson } from "./api";

export type ShoppingListProps = ListState;

export default function ShoppingList(props: ShoppingListProps) {
  const [entries, setEntries] = useState(props.entries);
  // False on the server and in the first browser render, so both render the
  // same markup; true once React runs the page (the e2e tests wait for it).
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);

  async function add(productId: string, variantId: string | null) {
    const result = await postJson<{ entries: ListEntry[] }>(
      "/api/liste/entrees",
      { productId, variantId },
    );
    if (result.ok) setEntries(result.data.entries);
  }

  const toBuy = entries.filter((entry) => !entry.inCart);

  return (
    <div className="shopping-list" data-ready={ready ? "" : undefined}>
      <AddField catalog={props.catalog} entries={entries} onAdd={add} />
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
