// The shopping list (spec/SPEC-shopping-list.md). Astro renders it to HTML on
// the server with no `client:` directive, so no inline script; then
// src/scripts/shopping-list.tsx hydrates it in the browser with the same
// props, read from the page's JSON data block. Ships to the browser: no
// imports from src/lib/server/.
import { useEffect, useState } from "react";
import type { CatalogItem, ListEntry, ListState } from "../lib/list/types";
import { nameKey, uniqueKey } from "../lib/normalize";
import AddField from "./AddField";
import type { Move } from "../lib/list/order";
import EntryRow from "./EntryRow";
import SortableList from "./SortableList";
import { postJson } from "./api";

export type ShoppingListProps = ListState;

export default function ShoppingList(props: ShoppingListProps) {
  const [entries, setEntries] = useState(props.entries);
  const [catalog, setCatalog] = useState(props.catalog);
  const [message, setMessage] = useState<string | null>(null);
  // "Vider le panier" asks first, in the page (no window.confirm).
  const [confirmingEmpty, setConfirmingEmpty] = useState(false);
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

  async function toggleCart(entry: ListEntry) {
    const result = await postJson<{ entries: ListEntry[] }>(
      `/api/liste/entrees/${entry.id}`,
      { inCart: !entry.inCart },
    );
    if (result.ok) {
      setEntries(result.data.entries);
      setMessage(null);
    }
  }

  async function emptyCart(ids: string[]) {
    setConfirmingEmpty(false);
    const result = await postJson<{ entries: ListEntry[] }>(
      "/api/liste/vider",
      { ids },
    );
    if (result.ok) {
      setEntries(result.data.entries);
      setMessage(null);
    }
  }

  async function move(change: Move, from: number, to: number) {
    // The row stays where it was dropped while the server answers; the
    // answer then puts each product's entries back together.
    setEntries((current) => {
      const list = current.filter((entry) => !entry.inCart);
      const [dragged] = list.splice(from, 1);
      list.splice(to, 0, dragged);
      return [...list, ...current.filter((entry) => entry.inCart)];
    });
    const result = await postJson<{ entries: ListEntry[] }>(
      "/api/liste/deplacer",
      change,
    );
    if (result.ok) {
      setEntries(result.data.entries);
      setMessage(null);
    }
  }

  const toBuy = entries.filter((entry) => !entry.inCart);
  const inCart = entries.filter((entry) => entry.inCart);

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
        <SortableList entries={toBuy} onTap={toggleCart} onMove={move} />
      )}
      {inCart.length > 0 && (
        <section className="cart" aria-labelledby="cart-title">
          <h2 id="cart-title">Dans le panier ({inCart.length})</h2>
          <ul className="entries" aria-label="Dans le panier">
            {inCart.map((entry) => (
              <EntryRow key={entry.id} entry={entry} onTap={toggleCart} />
            ))}
          </ul>
          {confirmingEmpty ? (
            <div
              className="confirm"
              role="group"
              aria-labelledby="empty-question"
            >
              <p id="empty-question">
                Vider le panier ({articles(inCart.length)}) ?
              </p>
              <button type="button" onClick={() => setConfirmingEmpty(false)}>
                Annuler
              </button>
              <button
                type="button"
                className="danger"
                onClick={() => emptyCart(inCart.map((entry) => entry.id))}
              >
                Vider
              </button>
            </div>
          ) : (
            <button type="button" onClick={() => setConfirmingEmpty(true)}>
              Vider le panier
            </button>
          )}
        </section>
      )}
    </div>
  );
}

/** "1 article", "7 articles". */
function articles(count: number): string {
  return `${count} article${count === 1 ? "" : "s"}`;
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
