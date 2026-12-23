import { describe, expect, it } from "vitest";
import { coveredByGrowth, listPlace } from "../../src/islands/editor/visible";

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
    // Only a part of it is under the bar.
    expect(covered(660, 704, 0)).toBe(false);
  });
});

describe("listPlace", () => {
  const FULL = 352;
  const place = (top: number, bottom = 738, areaTop = 0) =>
    listPlace({ top, bottom: top + 45 }, { top: areaTop, bottom }, FULL);

  it("opens downward if the full list has the place", () => {
    expect(place(100)).toEqual({ up: false, height: FULL });
    // Also with more place above.
    expect(place(370, 775)).toEqual({ up: false, height: FULL });
  });

  it("opens upward if there is more place above", () => {
    expect(place(690)).toEqual({ up: true, height: FULL });
    expect(place(350)).toEqual({ up: true, height: 342 });
  });

  it("limits its height to the larger place", () => {
    expect(place(200, 500)).toEqual({ up: false, height: 247 });
    expect(place(300, 500)).toEqual({ up: true, height: 292 });
  });

  // The navigation covers the first 61 px of the window.
  it("counts the place above from the lower edge of the navigation", () => {
    expect(place(690, 738, 61)).toEqual({ up: true, height: FULL });
    expect(place(400, 738, 61)).toEqual({ up: true, height: 331 });
  });

  it("opens downward if the navigation takes the place above", () => {
    expect(place(350, 738)).toEqual({ up: true, height: 342 });
    expect(place(350, 738, 61)).toEqual({ up: false, height: 335 });
  });
});
