import { describe, expect, it } from "vitest";
import {
  arrive,
  readVisit,
  stateOf,
  tapLine,
  tapStep,
  type Visit,
} from "../../src/lib/recipes/reading";

const SIZE = { lines: 5, steps: 3 };
const NEW: Visit = {
  doubled: false,
  reading: false,
  used: [],
  step: null,
  scroll: 0,
};
const FULL: Visit = {
  doubled: true,
  reading: true,
  used: [0, 4],
  step: 2,
  scroll: 312.5,
};

/** As the browser keeps it: a copy, not the same object. */
function kept(visit: Visit): unknown {
  return structuredClone(stateOf(visit, SIZE));
}

describe("readVisit", () => {
  it.each([
    ["null", null],
    ["undefined", undefined],
    ["a text", "reading"],
    ["a number", 3],
    ["an empty object", {}],
    ["a list", [1, 2]],
  ])("starts a new visit from %s", (_, state) => {
    expect(readVisit(state, SIZE)).toEqual(NEW);
  });

  it("reads a state from before the read mode, which has only ×2", () => {
    expect(readVisit({ doubled: true }, SIZE)).toEqual({
      ...NEW,
      doubled: true,
    });
  });

  it("reads back all that stateOf wrote", () => {
    expect(readVisit(kept(FULL), SIZE)).toEqual(FULL);
    expect(readVisit(kept(NEW), SIZE)).toEqual(NEW);
  });

  it.each([
    ["an ingredient more", { lines: 6, steps: 3 }],
    ["an ingredient less", { lines: 4, steps: 3 }],
    ["a step more", { lines: 5, steps: 4 }],
    ["a step less", { lines: 5, steps: 2 }],
  ])("with %s, drops all the taps, and keeps the rest", (_, size) => {
    expect(readVisit(kept(FULL), size)).toEqual({
      doubled: true,
      reading: true,
      used: [],
      step: null,
      scroll: 312.5,
    });
  });

  it("drops a place that is not a whole number in the range", () => {
    const state = kept(FULL) as object;
    expect(
      readVisit(
        { ...state, used: [-1, 0, 1.5, "2", null, NaN, 4, 5], step: 3 },
        SIZE,
      ),
    ).toEqual({ ...FULL, used: [0, 4], step: null });
    for (const step of [-1, 0.5, "1", undefined]) {
      expect(readVisit({ ...state, step }, SIZE).step).toBeNull();
    }
  });

  it.each([
    ["no place on the page", undefined],
    ["a place that is a text", "312"],
    ["a place that is not a number", NaN],
  ])("goes back to the top with %s", (_, scroll) => {
    const state = kept(FULL) as object;
    expect(readVisit({ ...state, scroll }, SIZE).scroll).toBe(0);
  });

  it("does not break on taps that are not a list, nor on other types", () => {
    const state = kept(FULL) as object;
    expect(
      readVisit({ ...state, used: "04", doubled: "yes", reading: 1 }, SIZE),
    ).toEqual({ ...NEW, step: 2, scroll: 312.5 });
  });
});

describe("tapLine", () => {
  it("crosses an ingredient out, and keeps the others", () => {
    const one = tapLine(NEW, 3);
    expect(one.used).toEqual([3]);
    expect(tapLine(one, 0).used).toEqual([3, 0]);
  });

  it("brings an ingredient back, and keeps the others", () => {
    expect(tapLine(FULL, 0)).toEqual({ ...FULL, used: [4] });
  });

  it("does not change the visit that it gets", () => {
    const before = structuredClone(FULL);
    tapLine(FULL, 0);
    tapLine(FULL, 1);
    expect(FULL).toEqual(before);
  });
});

describe("tapStep", () => {
  it("highlights a step", () => {
    expect(tapStep(NEW, 0)).toEqual({ ...NEW, step: 0 });
  });

  it("moves the highlight to another step", () => {
    expect(tapStep(FULL, 1)).toEqual({ ...FULL, step: 1 });
  });

  it("removes the highlight with a second tap", () => {
    expect(tapStep(tapStep(FULL, 0), 0)).toEqual({ ...FULL, step: null });
  });
});

describe("arrive", () => {
  it("does not bring back the older taps and the older ×2 of an entry", () => {
    const older = kept({ ...NEW, used: [1], step: 0 });
    expect(arrive(FULL, older)).toEqual({ ...FULL, reading: false });
  });

  // "Quitter", a scroll in the normal view, Forward, Back.
  it("goes back to the newest place on the page, not to the one of the entry", () => {
    const older = kept({ ...NEW, scroll: 300 });
    expect(arrive({ ...FULL, scroll: 900 }, older).scroll).toBe(900);
  });

  it("takes the mode of the entry", () => {
    expect(arrive({ ...FULL, reading: false }, kept(FULL)).reading).toBe(true);
    expect(arrive(FULL, null).reading).toBe(false);
    expect(arrive(FULL, "reading").reading).toBe(false);
  });
});
