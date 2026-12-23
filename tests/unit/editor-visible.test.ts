import { describe, expect, it } from "vitest";
import { coveredByGrowth } from "../../src/islands/editor/visible";

describe("coveredByGrowth", () => {
  // The window is 800 px high. The bar goes from 62 to 115 px: its top is now
  // at 685 px.
  const covered = (top: number, bottom: number, grown = 53) =>
    coveredByGrowth({ top, bottom }, 685, grown);

  it("finds a field that was visible and is under the bar now", () => {
    expect(covered(690, 734)).toBe(true); // all of it
    expect(covered(660, 704)).toBe(true); // a part of it
  });

  it("leaves a field that is visible", () => {
    expect(covered(300, 344)).toBe(false);
    expect(covered(641, 685)).toBe(false);
  });

  it("leaves a field that the owner had scrolled away", () => {
    expect(covered(738, 782)).toBe(false); // it was under the bar already
    expect(covered(1200, 1244)).toBe(false);
    expect(covered(-100, -56)).toBe(false);
  });

  it("leaves the page if the bar did not grow", () => {
    expect(covered(690, 734, 0)).toBe(false);
    expect(covered(690, 734, -53)).toBe(false);
  });
});
