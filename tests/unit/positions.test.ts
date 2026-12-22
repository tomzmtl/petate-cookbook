import { describe, expect, it } from "vitest";
import {
  keyBetween,
  keysInOrder,
} from "../../src/lib/server/catalog/positions";

// Keys are compared the way SQLite's BINARY collation compares them: by code
// unit, which is what `<` does for these ASCII keys.
describe("keyBetween", () => {
  it("gives a first key when there are no neighbours", () => {
    expect(typeof keyBetween(null, null)).toBe("string");
  });

  it("gives a key after the last one", () => {
    const last = keyBetween(null, null);

    expect(keyBetween(last, null) > last).toBe(true);
  });

  it("gives a key before the first one", () => {
    const first = keyBetween(null, null);

    expect(keyBetween(null, first) < first).toBe(true);
  });

  it("gives a key strictly between two neighbours", () => {
    const a = keyBetween(null, null);
    const b = keyBetween(a, null);
    const middle = keyBetween(a, b);

    expect(middle > a && middle < b).toBe(true);
  });

  it("keeps finding room between ever-closer neighbours", () => {
    const low = keyBetween(null, null);
    let high = keyBetween(low, null);
    for (let i = 0; i < 50; i++) {
      const middle = keyBetween(low, high);
      expect(middle > low && middle < high).toBe(true);
      high = middle;
    }
  });
});

describe("keysInOrder", () => {
  it("gives no keys for 0", () => {
    expect(keysInOrder(0)).toEqual([]);
  });

  it("gives as many keys as asked, each strictly after the one before", () => {
    const keys = keysInOrder(300);

    expect(keys).toHaveLength(300);
    for (let i = 1; i < keys.length; i++) {
      expect(keys[i] > keys[i - 1]).toBe(true);
    }
  });

  it("leaves room for keyBetween before, between and after", () => {
    const keys = keysInOrder(300);
    const first = keys[0];
    const last = keys[299];

    expect(keyBetween(null, first) < first).toBe(true);
    expect(keyBetween(last, null) > last).toBe(true);
    for (let i = 1; i < keys.length; i++) {
      const middle = keyBetween(keys[i - 1], keys[i]);
      expect(middle > keys[i - 1] && middle < keys[i]).toBe(true);
    }
  });
});
