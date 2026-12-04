// The shopping list (spec/SPEC-shopping-list.md). Astro renders it to HTML on
// the server with no `client:` directive, so no inline script; then
// src/scripts/shopping-list.tsx hydrates it in the browser with the same
// props, read from the page's JSON data block. Ships to the browser: no
// imports from src/lib/server/. The list's state and its requests live in
// useListSync.
import { useEffect, useState } from "react";
import type { ListEntry, ListState } from "../lib/list/types";
import AddField from "./AddField";
import EntryRow from "./EntryRow";
import SortableList from "./SortableList";
import { useListSync } from "./useListSync";

export type ShoppingListProps = ListState;

export default function ShoppingList(props: ShoppingListProps) {
  const list = useListSync(props);
  // "Vider le panier" asks first, in the page (no window.confirm).
  const [confirmingEmpty, setConfirmingEmpty] = useState(false);
  // False on the server and in the first browser render, so both render the
  // same markup; true once React runs the page (the e2e tests wait for it).
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);

  const toBuy = list.entries.filter((entry) => !entry.inCart);
  const inCart = list.entries.filter((entry) => entry.inCart);
  const toggle = (entry: ListEntry) => list.setInCart(entry, !entry.inCart);
  // The question goes with the cart: if it empties another way (a tap back
  // out, another device), it mustn't be waiting when the cart comes back.
  if (confirmingEmpty && inCart.length === 0) setConfirmingEmpty(false);

  return (
    <div
      className="shopping-list"
      data-ready={ready ? "" : undefined}
      // Set while changes wait for the server: tests reload only once it's
      // gone, since a reload cancels a request still on its way.
      data-saving={list.saving ? "" : undefined}
    >
      <AddField
        catalog={list.catalog}
        entries={list.entries}
        onAdd={list.add}
        onCreate={list.create}
      />
      {list.message && (
        <p className="error" role="alert">
          {list.message}
        </p>
      )}
      {list.entries.length === 0 ? (
        <p className="empty">La liste est vide.</p>
      ) : (
        <SortableList entries={toBuy} onTap={toggle} onMove={list.move} />
      )}
      {inCart.length > 0 && (
        <section className="cart" aria-labelledby="cart-title">
          <h2 id="cart-title">Dans le panier ({inCart.length})</h2>
          <ul className="entries" aria-label="Dans le panier">
            {inCart.map((entry) => (
              <EntryRow key={entry.id} entry={entry} onTap={toggle} />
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
                onClick={() => {
                  setConfirmingEmpty(false);
                  list.emptyCart(inCart);
                }}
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
