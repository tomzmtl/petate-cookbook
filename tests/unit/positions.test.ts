import { describe, expect, it } from "vitest";
import { keyBetween } from "../../src/lib/server/catalog/positions";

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
