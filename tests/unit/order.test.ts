import { describe, expect, it } from "vitest";
import { dropNeighbours } from "../../src/lib/list/order";

/** List entries by product id: "B" twice is B plain and a variant of B. */
const list = (...productIds: string[]) =>
  productIds.map((productId) => ({ productId }));

describe("dropNeighbours", () => {
  it("moves a product to the top: before the first one", () => {
    expect(dropNeighbours(list("A", "B", "C"), 2, 0)).toEqual({
      productId: "C",
      after: null,
      before: "A",
    });
  });

  it("moves a product to the bottom: after the last one", () => {
    expect(dropNeighbours(list("A", "B", "C"), 0, 2)).toEqual({
      productId: "A",
      after: "C",
      before: null,
    });
  });

  it("moves a product between two others", () => {
    expect(dropNeighbours(list("A", "B", "C", "D"), 3, 1)).toEqual({
      productId: "D",
      after: "A",
      before: "B",
    });
  });

  it("moves a product down between two others", () => {
    expect(dropNeighbours(list("A", "B", "C", "D"), 0, 2)).toEqual({
      productId: "A",
      after: "C",
      before: "D",
    });
  });

  it("moves the whole product when one of its variants is dragged", () => {
    expect(dropNeighbours(list("A", "B", "B", "C"), 2, 0)).toEqual({
      productId: "B",
      after: null,
      before: "A",
    });
  });

  it("goes after a product whose entries it was dropped between", () => {
    // X dropped between Y and Y's variant: after Y's whole group.
    expect(dropNeighbours(list("X", "Y", "Y", "Z"), 0, 1)).toEqual({
      productId: "X",
      after: "Y",
      before: "Z",
    });
  });

  it("does nothing when dropped back in its place", () => {
    expect(dropNeighbours(list("A", "B", "C"), 1, 1)).toBeNull();
  });

  it("does nothing when moved among its own entries", () => {
    expect(dropNeighbours(list("A", "B", "B", "C"), 1, 2)).toBeNull();
  });

  it("does nothing when the list holds a single product", () => {
    expect(dropNeighbours(list("X", "X"), 1, 0)).toBeNull();
  });

  it("does nothing for an index outside the list", () => {
    expect(dropNeighbours(list("A", "B"), 0, 5)).toBeNull();
    expect(dropNeighbours(list("A", "B"), 7, 0)).toBeNull();
  });
});
