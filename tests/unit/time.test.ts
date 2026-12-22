import { describe, expect, it } from "vitest";
import { localDate, localTime } from "../../scripts/lib/time.mjs";

// Made from local parts, so the test holds in every time zone.
const EARLY = new Date(2027, 0, 2, 3, 4, 5);
const LATE = new Date(2026, 11, 31, 23, 59, 58);

describe("the time in a file name", () => {
  it("is this machine's day, with two digits for each part", () => {
    expect(localDate(EARLY)).toBe("2027-01-02");
    expect(localDate(LATE)).toBe("2026-12-31");
  });

  it("is this machine's day and time", () => {
    expect(localTime(EARLY)).toBe("2027-01-02-030405");
    expect(localTime(LATE)).toBe("2026-12-31-235958");
  });
});
