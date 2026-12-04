// Keeps the list on screen and the server in step (spec: "Responsiveness and
// staying in sync"). Each change shows at once (src/lib/list/optimistic.ts),
// then waits in a queue: one request at a time, in order, so a quick double
// tap can't arrive out of order. The screen is always the server's latest
// list with the changes still waiting applied on top, so when a change
// fails it simply drops out and the screen goes back.
import { useEffect, useReducer, useRef } from "react";
import {
  addPair,
  emptyCart,
  moveProduct,
  pairKey,
  setPairInCart,
  withPositions,
} from "../lib/list/optimistic";
import type { Move } from "../lib/list/order";
import type { CatalogItem, ListEntry, ListState } from "../lib/list/types";
import { nameKey, uniqueKey } from "../lib/normalize";
import { getJson, postJson, type ApiResult } from "./api";

export const FAILED = "La modification n’a pas pu être enregistrée.";
const SIGN_IN = "/connexion?next=/liste";

type Answer = { entries: ListEntry[]; product?: CatalogItem };

interface Change {
  /** What the change does to the list on screen until the server answers. */
  show: (entries: ListEntry[], catalog: CatalogItem[]) => ListEntry[];
  /**
   * The request, made just before it's sent from the server's latest list
   * (an entry added a moment ago has its id by then). Null when what it
   * was about is gone.
   */
  send: (server: ListEntry[]) => Promise<ApiResult<Answer>> | null;
}

export function useListSync(initial: ListState) {
  const state = useRef({
    server: initial.entries,
    catalog: initial.catalog,
    queue: [] as Change[],
    message: null as string | null,
    sending: false,
    /** Counts changes, so a refresh that started before one is dropped. */
    changes: 0,
  });
  const [, render] = useReducer((count: number) => count + 1, 0);
  const s = state.current;

  async function load() {
    const result = await getJson<ListState>("/api/liste");
    if (result.ok) {
      s.server = result.data.entries;
      s.catalog = result.data.catalog;
    } else if (result.status === 401) {
      window.location.assign(SIGN_IN);
    }
  }

  async function sendAll() {
    if (s.sending) return;
    s.sending = true;
    try {
      while (s.queue.length > 0) {
        const request = s.queue[0].send(s.server);
        const result = request ? await request : null;
        s.queue.shift();
        if (result?.ok) {
          s.server = result.data.entries;
          const product = result.data.product;
          if (product) s.catalog = [...s.catalog, product].sort(alphabetical);
          s.catalog = withPositions(s.catalog, s.server);
          s.message = null;
        } else if (result?.status === 401) {
          window.location.assign(SIGN_IN);
          return;
        } else if (!result || result.status === 404 || result.status === 409) {
          // Another device changed the list: take its version, quietly.
          await load();
        } else if (result.status === 422 && hasMessage(result.body)) {
          s.message = result.body.message;
          // The name is taken by a product this phone doesn't know yet
          // (created on another device): catch up, so the search finds it.
          await load();
        } else {
          s.message = FAILED;
        }
        render();
      }
    } finally {
      // Whatever happens, the next change can be sent: a queue stuck as
      // "sending" would keep showing changes that are never saved.
      s.sending = false;
    }
  }

  function queue(change: Change) {
    s.queue.push(change);
    s.changes++;
    render();
    void sendAll();
  }

  // Coming back to the app: the list may have changed on another device.
  useEffect(() => {
    async function refresh() {
      if (s.sending || s.queue.length > 0) return;
      const changes = s.changes;
      const result = await getJson<ListState>("/api/liste");
      if (!result.ok) {
        if (result.status === 401) window.location.assign(SIGN_IN);
        return;
      }
      if (changes !== s.changes || s.queue.length > 0) return;
      s.server = result.data.entries;
      s.catalog = result.data.catalog;
      // Caught up with the server: an earlier failure no longer applies.
      s.message = null;
      render();
    }
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    const onShow = (event: PageTransitionEvent) => {
      if (event.persisted) void refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("pageshow", onShow);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("pageshow", onShow);
    };
  }, [s]);

  /** The id the server knows this pair by now, if it's still there. */
  const idOf = (server: ListEntry[], key: string) =>
    server.find((e) => pairKey(e.productId, e.variantId) === key)?.id;

  return {
    entries: s.queue.reduce(
      (list, change) => change.show(list, s.catalog),
      s.server,
    ),
    catalog: s.catalog,
    message: s.message,
    /** Changes still waiting for the server (queued or on their way). */
    saving: s.queue.length > 0,

    add(productId: string, variantId: string | null) {
      queue({
        show: (list, catalog) => addPair(list, productId, variantId, catalog),
        send: () =>
          postJson<Answer>("/api/liste/entrees", { productId, variantId }),
      });
    },

    /** "Ajouter « … »": shown once the server has created the product. */
    create(name: string) {
      queue({
        show: (list) => list,
        send: () => postJson<Answer>("/api/liste/produits", { name }),
      });
    },

    setInCart(entry: ListEntry, inCart: boolean) {
      const key = pairKey(entry.productId, entry.variantId);
      queue({
        show: (list, catalog) => setPairInCart(list, key, inCart, catalog),
        send: (server) => {
          const id = idOf(server, key);
          return id
            ? postJson<Answer>(`/api/liste/entrees/${id}`, { inCart })
            : null;
        },
      });
    },

    /** Empties the cart as shown: only these entries, by their pairs. */
    emptyCart(shown: ListEntry[]) {
      const keys = shown.map((e) => pairKey(e.productId, e.variantId));
      queue({
        show: (list) => emptyCart(list, keys),
        send: (server) => {
          const ids = keys
            .map((key) => idOf(server, key))
            .filter((id): id is string => id !== undefined);
          return postJson<Answer>("/api/liste/vider", { ids });
        },
      });
    },

    move(change: Move) {
      queue({
        show: (list) => moveProduct(list, change),
        send: () => postJson<Answer>("/api/liste/deplacer", change),
      });
    },
  };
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
