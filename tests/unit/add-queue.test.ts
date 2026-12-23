import { describe, expect, it, vi } from "vitest";
import type { ApiResult } from "../../src/islands/api";
import type { ListEntry } from "../../src/lib/list/types";
import { createAddQueue, type Pair } from "../../src/lib/recipes/add-queue";
import type { ControlState } from "../../src/lib/recipes/control";

const RECIPE = "r1";
const AIL: Pair = { productId: "ail", variantId: null };
const OLIVES: Pair = { productId: "olives", variantId: "kalamata" };
const SEL: Pair = { productId: "sel", variantId: null };

type Answer = ApiResult<{ entries: ListEntry[] }>;

function entry(
  { productId, variantId }: Pair,
  { recipes = [RECIPE], inCart = false } = {},
): ListEntry {
  return {
    id: `entry-${productId}`,
    productId,
    productName: productId,
    variantId,
    variantName: variantId,
    inCart,
    position: "a0",
    recipes: recipes.map((id) => ({ id, name: id })),
  };
}

const ok = (...entries: ListEntry[]): Answer => ({
  ok: true,
  data: { entries },
});
const failure = (status: number): Answer => ({ ok: false, status });

/** Requests that the test answers itself, in the order it chooses. */
function requests<A extends unknown[]>() {
  const answers: ((answer: Answer) => void)[] = [];
  const send = vi.fn(
    (..._: A) => new Promise<Answer>((resolve) => answers.push(resolve)),
  );
  return {
    send,
    /** Answers request number `index`, then lets the queue go on. */
    async answer(index: number, answer: Answer) {
      answers[index](answer);
      await new Promise((resolve) => setTimeout(resolve));
    },
  };
}

function setUp(
  states: Partial<Record<"ail" | "olives" | "sel", ControlState>>,
) {
  const adds = requests<[Pair]>();
  const reads = requests<[]>();
  const signIn = vi.fn();
  const screen = { ail: "", olives: "", sel: "", failed: false };
  const show = vi.fn((stateOf: (pair: Pair) => ControlState, failed: boolean) =>
    Object.assign(screen, {
      ail: stateOf(AIL),
      olives: stateOf(OLIVES),
      sel: stateOf(SEL),
      failed,
    }),
  );
  const queue = createAddQueue({
    recipeId: RECIPE,
    initial: [
      { pair: AIL, state: states.ail ?? "absent" },
      { pair: OLIVES, state: states.olives ?? "absent" },
      { pair: SEL, state: states.sel ?? "absent" },
    ],
    add: adds.send,
    read: reads.send,
    show,
    signIn,
  });
  return { queue, adds, reads, signIn, screen, show };
}

describe("a tap", () => {
  it.each(["absent", "listed", "cart"] as const)(
    "shows a pair that is %s as added at once, and sends it",
    (state) => {
      const { queue, adds, screen } = setUp({ olives: state, sel: "cart" });

      queue.tap(OLIVES);

      expect(screen).toEqual({
        ail: "absent",
        olives: "added",
        sel: "cart",
        failed: false,
      });
      expect(adds.send.mock.calls).toEqual([[OLIVES]]);
    },
  );

  it("does nothing on a pair that is already added", () => {
    const { queue, adds, show } = setUp({ ail: "added" });

    queue.tap(AIL);

    expect(adds.send).not.toHaveBeenCalled();
    expect(show).not.toHaveBeenCalled();
  });

  it("does nothing on a pair that waits, as on its second line", async () => {
    const { queue, adds } = setUp({});

    queue.tap(AIL);
    queue.tap({ ...AIL });
    await adds.answer(0, ok(entry(AIL)));

    expect(adds.send).toHaveBeenCalledTimes(1);
  });

  it("tells the variants of one product apart", () => {
    const { queue, adds } = setUp({ olives: "added" });

    queue.tap({ productId: "olives", variantId: null });

    expect(adds.send).toHaveBeenCalledTimes(1);
  });
});

describe("the answer to a tap", () => {
  it("sets the state of every pair", async () => {
    const { queue, adds, screen } = setUp({ sel: "added" });

    queue.tap(AIL);
    await adds.answer(
      0,
      ok(entry(AIL), entry(OLIVES, { recipes: ["r2"] })), // sel is gone
    );

    expect(screen).toEqual({
      ail: "added",
      olives: "listed",
      sel: "absent",
      failed: false,
    });
  });

  it("leaves a pair that still waits as added", async () => {
    const { queue, adds, screen } = setUp({});

    queue.tap(AIL);
    queue.tap(OLIVES);
    await adds.answer(0, ok(entry(AIL)));

    expect(screen.olives).toBe("added");
  });
});

describe("several taps", () => {
  it("go one at a time, in order", async () => {
    const { queue, adds } = setUp({});

    queue.tap(SEL);
    queue.tap(AIL);
    queue.tap(OLIVES);
    expect(adds.send.mock.calls).toEqual([[SEL]]);
    await adds.answer(0, ok(entry(SEL)));
    expect(adds.send.mock.calls).toEqual([[SEL], [AIL]]);
    await adds.answer(1, ok(entry(SEL), entry(AIL)));

    expect(adds.send.mock.calls).toEqual([[SEL], [AIL], [OLIVES]]);
  });

  it("continue after one that fails", async () => {
    const { queue, adds, screen } = setUp({});

    queue.tap(AIL);
    queue.tap(OLIVES);
    await adds.answer(0, failure(0));

    expect(adds.send.mock.calls).toEqual([[AIL], [OLIVES]]);
    expect(screen).toMatchObject({
      ail: "absent",
      olives: "added",
      failed: true,
    });
  });
});

describe("a failed request", () => {
  it.each([0, 404, 500])(
    "with status %i goes back to the old state and says so",
    async (status) => {
      const { queue, adds, screen, signIn } = setUp({ ail: "cart" });

      queue.tap(AIL);
      await adds.answer(0, failure(status));

      expect(screen).toMatchObject({ ail: "cart", failed: true });
      expect(signIn).not.toHaveBeenCalled();
    },
  );

  // The page keeps the state of its controls in the objects that it gives.
  it("goes back also when the page changes what it gave at the start", async () => {
    const adds = requests<[Pair]>();
    const control = { pair: AIL, state: "absent" as ControlState };
    const queue = createAddQueue({
      recipeId: RECIPE,
      initial: [control],
      add: adds.send,
      read: requests<[]>().send,
      show: (stateOf) => {
        control.state = stateOf(AIL);
      },
      signIn: vi.fn(),
    });

    queue.tap(AIL);
    expect(control.state).toBe("added");
    await adds.answer(0, failure(0));

    expect(control.state).toBe("absent");
  });

  it("can be tapped again, and a success clears the message", async () => {
    const { queue, adds, screen } = setUp({});
    queue.tap(AIL);
    await adds.answer(0, failure(500));

    queue.tap(AIL);
    expect(screen).toMatchObject({ ail: "added", failed: true });
    await adds.answer(1, ok(entry(AIL)));

    expect(screen).toMatchObject({ ail: "added", failed: false });
  });

  it("is cleared by a refresh that succeeds", async () => {
    const { queue, adds, reads, screen } = setUp({});
    queue.tap(AIL);
    await adds.answer(0, failure(500));

    void queue.refresh();
    await reads.answer(0, ok());

    expect(screen.failed).toBe(false);
  });
});

describe("a tap when signed out", () => {
  it("goes to the sign-in page, and drops the taps that wait", async () => {
    const { queue, adds, screen, signIn } = setUp({});

    queue.tap(AIL);
    queue.tap(OLIVES);
    await adds.answer(0, failure(401));

    expect(signIn).toHaveBeenCalledTimes(1);
    expect(adds.send).toHaveBeenCalledTimes(1);
    expect(screen).toMatchObject({
      ail: "absent",
      olives: "absent",
      failed: false,
    });
  });

  it("blocks nothing if the page comes back", async () => {
    const { queue, adds, reads, screen } = setUp({});
    queue.tap(AIL);
    await adds.answer(0, failure(401));

    void queue.refresh();
    await reads.answer(0, ok(entry(OLIVES)));
    expect(screen.olives).toBe("added");
    queue.tap(AIL);

    expect(adds.send).toHaveBeenCalledTimes(2);
  });
});

describe("a refresh", () => {
  it("sets the state of every pair", async () => {
    const { queue, reads, screen } = setUp({ ail: "added" });

    void queue.refresh();
    await reads.answer(0, ok(entry(SEL, { inCart: true })));

    expect(screen).toMatchObject({ ail: "absent", sel: "cart" });
  });

  it("doesn't start while a request waits", async () => {
    const { queue, adds, reads } = setUp({});
    queue.tap(AIL);

    await queue.refresh();
    expect(reads.send).not.toHaveBeenCalled();
    await adds.answer(0, ok(entry(AIL)));
    void queue.refresh();

    expect(reads.send).toHaveBeenCalledTimes(1);
  });

  it("is ignored if a tap came after its start", async () => {
    const { queue, reads, adds, screen } = setUp({});

    void queue.refresh();
    queue.tap(AIL);
    await reads.answer(0, ok(entry(SEL)));
    expect(screen).toMatchObject({ ail: "added", sel: "absent" });
    await adds.answer(0, failure(500));

    expect(screen).toMatchObject({ ail: "absent", sel: "absent" });
  });

  it("is ignored also when that tap is already answered", async () => {
    const { queue, reads, adds, screen } = setUp({});

    void queue.refresh();
    queue.tap(AIL);
    await adds.answer(0, ok(entry(AIL)));
    await reads.answer(0, ok()); // from before the tap

    expect(screen.ail).toBe("added");
  });

  it("is ignored if a newer refresh started", async () => {
    const { queue, reads, screen } = setUp({});

    void queue.refresh();
    void queue.refresh();
    await reads.answer(1, ok(entry(AIL)));
    await reads.answer(0, ok());

    expect(screen.ail).toBe("added");
  });

  it.each([0, 401, 500])(
    "that fails with status %i changes nothing",
    async (status) => {
      const { queue, reads, show, signIn } = setUp({ ail: "added" });

      void queue.refresh();
      await reads.answer(0, failure(status));

      expect(show).not.toHaveBeenCalled();
      expect(signIn).not.toHaveBeenCalled();
    },
  );

  it("that fails leaves the message of a failed tap", async () => {
    const { queue, adds, reads, screen } = setUp({});
    queue.tap(AIL);
    await adds.answer(0, failure(500));

    void queue.refresh();
    await reads.answer(0, failure(0));

    expect(screen.failed).toBe(true);
  });
});
