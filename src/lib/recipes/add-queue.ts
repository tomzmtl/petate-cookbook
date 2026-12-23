// What a tap on "add to list" does on a recipe page (spec/SPEC-recipes.md,
// "Add to list"), without the page itself. A tap shows at once, then waits in
// a queue: one request at a time, in order. The screen is always the server's
// last answer with the waiting taps applied on top, so a request that fails
// goes back by itself. Runs in Safari 15.
import type { ApiResult } from "../../islands/api";
import type { ListEntry } from "../list/types";
import { controlState, type ControlState } from "./control";

export interface Pair {
  productId: string;
  variantId: string | null;
}

export interface QueueOptions {
  recipeId: string;
  /** The state of each pair that the server put in the page. */
  initial: { pair: Pair; state: ControlState }[];
  /** Neither of these throws: a failure is a result too. */
  add: (pair: Pair) => Promise<ApiResult<{ entries: ListEntry[] }>>;
  read: () => Promise<ApiResult<{ entries: ListEntry[] }>>;
  /** Called after each change: the state of a pair, and if the last request failed. */
  show: (stateOf: (pair: Pair) => ControlState, failed: boolean) => void;
  signIn: () => void;
}

export function createAddQueue(options: QueueOptions): {
  tap(pair: Pair): void;
  refresh(): Promise<void>;
} {
  const { recipeId, add, read, show, signIn } = options;
  // A copy: the page may change its own objects when it shows a state.
  const initial = options.initial.map(({ pair, state }) => ({ pair, state }));
  /** The server's last answer. Null until the first one. */
  let entries: ListEntry[] | null = null;
  /** The taps with no answer yet, the one being sent first. */
  let waiting: Pair[] = [];
  let failed = false;
  // Counted, so that a refresh knows what happened since it started.
  let taps = 0;
  let refreshes = 0;

  function stateOf(pair: Pair): ControlState {
    if (waiting.some((one) => isSame(one, pair))) return "added";
    if (entries) {
      return controlState(entries, pair.productId, pair.variantId, recipeId);
    }
    return initial.find((one) => isSame(one.pair, pair))?.state ?? "absent";
  }

  async function sendAll() {
    while (waiting.length > 0) {
      const result = await add(waiting[0]);
      waiting.shift();
      if (result.ok) {
        entries = result.data.entries;
        failed = false;
      } else if (result.status === 401) {
        // Emptied, so nothing is blocked if the page comes back from the
        // browser's history.
        waiting = [];
        signIn();
      } else {
        failed = true;
      }
      show(stateOf, failed);
    }
  }

  return {
    tap(pair) {
      if (stateOf(pair) === "added") return;
      taps++;
      waiting.push(pair);
      show(stateOf, failed);
      // With more than one, the loop already runs and gets to this one.
      if (waiting.length === 1) void sendAll();
    },

    async refresh() {
      if (waiting.length > 0) return;
      const tapsBefore = taps;
      const mine = ++refreshes;
      const result = await read();
      // Quiet on a failure, also a 401: it must not disturb who cooks, and
      // the next tap reports the problem.
      if (!result.ok || taps !== tapsBefore || refreshes !== mine) return;
      entries = result.data.entries;
      failed = false;
      show(stateOf, failed);
    },
  };
}

function isSame(a: Pair, b: Pair): boolean {
  return a.productId === b.productId && a.variantId === b.variantId;
}
