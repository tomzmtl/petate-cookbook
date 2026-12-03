import { describe, expect, it } from "vitest";
import { canCreate, matchesQuery } from "../../src/lib/search";

const olives = { name: "Olives", variants: ["vertes", "noires", "kalamata"] };
const creme = { name: "Crème", variants: [] };
const oeufs = { name: "Œufs", variants: [] };

describe("matchesQuery", () => {
  it("matches everything when the query is empty or blank", () => {
    expect(matchesQuery("", creme)).toBe(true);
    expect(matchesQuery("   ", creme)).toBe(true);
  });

  it.each([
    ["creme", creme],
    ["CRÈM", creme],
    ["oeuf", oeufs],
    ["ufs", oeufs],
    ["kalamata", olives],
    ["olives kal", olives],
    ["kal  olives", olives],
  ])("%j matches %o", (query, product) => {
    expect(matchesQuery(query, product)).toBe(true);
  });

  it.each([
    ["olives xyz", olives],
    ["kalamata", creme],
    ["cremes", creme],
  ])("%j doesn't match %o", (query, product) => {
    expect(matchesQuery(query, product)).toBe(false);
  });
});

describe("canCreate", () => {
  const names = ["Crème", "Pâte", "Olives"];

  it("offers nothing for an empty or blank query", () => {
    expect(canCreate("", names)).toBe(false);
    expect(canCreate("  ", names)).toBe(false);
  });

  it("offers nothing for a query of invisible characters only", () => {
    // The server cleans these away and would refuse an empty name.
    expect(canCreate("\u200b\u2060", names)).toBe(false);
    expect(canCreate(" \u00ad ", names)).toBe(false);
  });

  it("offers nothing for a name longer than the server accepts", () => {
    expect(canCreate("a".repeat(81), names)).toBe(false);
    expect(canCreate("a".repeat(80), names)).toBe(true);
  });

  it("offers a name no product has", () => {
    expect(canCreate("Miel", names)).toBe(true);
  });

  it("offers a name that only starts like an existing one", () => {
    expect(canCreate("Olive", names)).toBe(true);
  });

  it("doesn't offer an existing name, whatever the capitals", () => {
    expect(canCreate("CRÈME", names)).toBe(false);
  });

  it("doesn't offer an existing name typed without its accents", () => {
    expect(canCreate("creme", names)).toBe(false);
  });

  it("offers a name that differs from an existing one by a typed accent", () => {
    expect(canCreate("Pâté", names)).toBe(true);
  });

  it("offers anything in an empty catalog", () => {
    expect(canCreate("Miel", [])).toBe(true);
  });
});
