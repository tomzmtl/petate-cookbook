import { describe, expect, it } from "vitest";
import { isSlug } from "../../src/lib/recipes/slug";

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
