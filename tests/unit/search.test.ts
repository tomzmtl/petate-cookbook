import { describe, expect, it } from "vitest";
import {
  canCreate,
  limitQuery,
  matchesQuery,
  matchesWords,
  MAX_QUERY_LENGTH,
  queryWords,
  searchKeys,
} from "../../src/lib/search";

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

describe("queryWords and searchKeys, for matching many products", () => {
  it("normalise the query and the product once, with the same result as matchesQuery", () => {
    const words = queryWords("  OLIVES  Kal ");
    const keys = searchKeys(olives);

    expect(words).toEqual(["olives", "kal"]);
    expect(keys).toEqual(["olives", "vertes", "noires", "kalamata"]);
    expect(matchesWords(words, keys)).toBe(true);
    expect(matchesWords(queryWords("olives xyz"), keys)).toBe(false);
  });

  it("match everything with no words", () => {
    expect(matchesWords(queryWords("   "), searchKeys(creme))).toBe(true);
  });
});

describe("limitQuery", () => {
  it("reads 200 characters", () => {
    expect(MAX_QUERY_LENGTH).toBe(200);
  });

  it("leaves a query up to the limit as it is", () => {
    const query = "a".repeat(MAX_QUERY_LENGTH);
    expect(limitQuery(query)).toBe(query);
    expect(limitQuery("Crème")).toBe("Crème");
  });

  it("cuts a longer query to the limit", () => {
    expect(limitQuery("a".repeat(8000))).toBe("a".repeat(MAX_QUERY_LENGTH));
  });

  it("counts characters, never cutting an emoji in half", () => {
    const egg = "\u{1F95A}";
    expect(limitQuery(egg.repeat(MAX_QUERY_LENGTH + 5))).toBe(
      egg.repeat(MAX_QUERY_LENGTH),
    );
  });
});
