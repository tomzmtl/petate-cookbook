// "Ajouter un article": searches the catalog the page came with, in the
// browser, with the inventaire's rules (src/lib/search.ts), so "creme" finds
// "Crème" and "kalamata" finds Olives. A result adds the plain product; one
// of its chips adds that variant.
import { useMemo, useRef, useState } from "react";
import { check, cross, plus, search } from "../lib/icons";
import { pairKey } from "../lib/list/optimistic";
import type { CatalogItem, ListEntry } from "../lib/list/types";
import { cleanName } from "../lib/normalize";
import {
  canCreate,
  MAX_QUERY_LENGTH,
  matchesWords,
  queryWords,
  searchKeys,
} from "../lib/search";
import Icon from "./Icon";

const MAX_RESULTS = 10;

interface Props {
  catalog: CatalogItem[];
  entries: ListEntry[];
  onAdd: (productId: string, variantId: string | null) => void;
  /** "Ajouter « … »": creates the product and adds it. */
  onCreate: (name: string) => void;
}

export default function AddField({ catalog, entries, onAdd, onCreate }: Props) {
  const [query, setQuery] = useState("");
  const field = useRef<HTMLInputElement>(null);
  // Normalised once per catalog, not on every keystroke.
  const searchable = useMemo(
    () =>
      catalog.map((item) => ({
        item,
        keys: searchKeys({
          name: item.name,
          variants: item.variants.map((v) => v.name),
        }),
      })),
    [catalog],
  );
  const names = useMemo(() => catalog.map((item) => item.name), [catalog]);

  const words = queryWords(query);
  const results: CatalogItem[] = [];
  if (words.length > 0) {
    for (const { item, keys } of searchable) {
      if (results.length === MAX_RESULTS) break;
      if (matchesWords(words, keys)) results.push(item);
    }
  }
  // Pairs still to buy: adding one again would do nothing.
  const toBuy = new Set(
    entries
      .filter((e) => !e.inCart)
      .map((e) => pairKey(e.productId, e.variantId)),
  );

  function clear() {
    setQuery("");
    // Keeps the keyboard up, ready for the next item.
    field.current?.focus();
  }

  function add(productId: string, variantId: string | null) {
    clear();
    onAdd(productId, variantId);
  }

  function create() {
    const name = query;
    clear();
    onCreate(name);
  }

  return (
    <div className="add">
      <label htmlFor="add-field">Ajouter un article</label>
      <div className="search-field clearable">
        <Icon shape={search} />
        <input
          id="add-field"
          ref={field}
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          maxLength={MAX_QUERY_LENGTH}
          autoComplete="off"
          autoCapitalize="sentences"
        />
        {query !== "" && (
          <button
            type="button"
            className="icon-button"
            aria-label="Effacer"
            onClick={clear}
          >
            <Icon shape={cross} />
          </button>
        )}
      </div>
      {results.length > 0 && (
        <ul className="results" aria-label="Résultats">
          {results.map((item) => (
            <li key={item.id}>
              <AddButton
                className="product"
                label={item.name}
                onList={toBuy.has(pairKey(item.id, null))}
                onClick={() => add(item.id, null)}
              />
              {item.variants.length > 0 && (
                <div className="chips">
                  {item.variants.map((variant) => (
                    <AddButton
                      key={variant.id}
                      className="button chip"
                      label={variant.name}
                      onList={toBuy.has(pairKey(item.id, variant.id))}
                      onClick={() => add(item.id, variant.id)}
                    />
                  ))}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {canCreate(query, names) && (
        <button type="button" className="button create" onClick={create}>
          <Icon shape={plus} />
          Ajouter « {cleanName(query)} »
        </button>
      )}
    </div>
  );
}

function AddButton(props: {
  className: string;
  label: string;
  onList: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className={props.className}
      disabled={props.onList}
      onClick={props.onClick}
    >
      {props.label}
      {props.onList && (
        <>
          <Icon shape={check} />
          <span className="visually-hidden"> (sur la liste)</span>
        </>
      )}
    </button>
  );
}
