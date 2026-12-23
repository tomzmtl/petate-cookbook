import { describe, expect, it } from "vitest";
import {
  isSlug,
  MAX_SLUG_LENGTH,
  slugFromName,
} from "../../src/lib/recipes/slug";

describe("isSlug", () => {
  it.each([
    ["one word", "tarte"],
    ["one character", "a"],
    ["words and digits", "tarte-aux-4-fruits"],
    ["80 characters", "a".repeat(80)],
  ])("accepts %s", (_, text) => {
    expect(isSlug(text)).toBe(true);
  });

  it.each([
    ["an empty text", ""],
    ["81 characters", "a".repeat(81)],
    ["a double hyphen", "tarte--pommes"],
    ["a hyphen at the start", "-tarte"],
    ["a hyphen at the end", "tarte-"],
    ["a capital", "Tarte"],
    ["an accent", "pâte"],
    ["a space", "tarte pommes"],
    ["a slash", "tarte/pommes"],
    ["an encoded character", "t%61rte"],
    ["a line feed at the end", "tarte\n"],
  ])("refuses %s", (_, text) => {
    expect(isSlug(text)).toBe(false);
  });
});

describe("slugFromName", () => {
  it.each([
    ["Poulet Masala à la mijoteuse", "poulet-masala-a-la-mijoteuse"],
    ["Œufs & crème", "oeufs-creme"],
    ["Pâte d’amande", "pate-d-amande"],
    ["Pâte d'amande", "pate-d-amande"],
    ["Tarte aux 4 fruits", "tarte-aux-4-fruits"],
    ["(Vraie) soupe !", "vraie-soupe"],
    ["– Pain –", "pain"],
    ["Sel 🧂 et poivre", "sel-et-poivre"],
    ["a".repeat(80), "a".repeat(80)],
    ["é".repeat(81), "e".repeat(80)],
    // The cut leaves a hyphen at the end, which goes away.
    [`${"a".repeat(79)} bc`, "a".repeat(79)],
    // A ligature makes the slug longer than the name.
    ["œ".repeat(80), "oe".repeat(40)],
  ])("makes the slug of %j", (name, slug) => {
    expect(slugFromName(name)).toBe(slug);
    expect(isSlug(slug)).toBe(true);
    expect(slug.length).toBeLessThanOrEqual(MAX_SLUG_LENGTH);
  });

  it.each(["", "   ", "🍳🥚", "!?", "日本"])("gives no slug for %j", (name) => {
    expect(slugFromName(name)).toBe("");
  });
});
