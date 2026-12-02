import { describe, expect, it } from "vitest";
import {
  generatePassphrase,
  parseWordList,
} from "../../scripts/lib/generate-passphrase.mjs";
import effList from "../../scripts/lib/eff-large-wordlist.txt?raw";
import { passphraseProblem } from "../../src/lib/server/auth/passphrase";

describe("parseWordList", () => {
  it("keeps the words and drops comments and blank lines", () => {
    expect(parseWordList("# a comment\nabacus\n\nabdomen\n")).toEqual([
      "abacus",
      "abdomen",
    ]);
  });
});

describe("the EFF word list in the repo", () => {
  const words = parseWordList(effList);

  // Fewer or repeated words would quietly weaken every generated passphrase.
  it("has exactly 7,776 different words", () => {
    expect(words.length).toBe(7776);
    expect(new Set(words).size).toBe(7776);
  });

  it("contains only plain lowercase words", () => {
    expect(words.filter((w) => !/^[a-z]+(-[a-z]+)*$/.test(w))).toEqual([]);
  });
});

describe("generatePassphrase", () => {
  const words = ["sel", "poivre", "thym", "laurier"];

  it("joins the words picked by the random source with spaces", () => {
    const picks = [3, 0, 0, 2];
    const randomInt = () => picks.shift()!;

    expect(generatePassphrase(words, 4, randomInt)).toBe(
      "laurier sel sel thym",
    );
  });

  it("asks the random source for an index within the whole list each time", () => {
    const asked: number[] = [];
    const randomInt = (max: number) => {
      asked.push(max);
      return 0;
    };

    generatePassphrase(words, 6, randomInt);

    expect(asked).toEqual([4, 4, 4, 4, 4, 4]);
  });

  it("draws again when the result is refused", () => {
    // The six shortest EFF words make 23 characters, under the 25 minimum.
    const eff = parseWordList(effList);
    const shortest = [...eff].sort((a, b) => a.length - b.length).slice(0, 6);
    const longest = [...eff].sort((a, b) => b.length - a.length).slice(0, 6);
    const picks = [...shortest, ...longest].map((word) => eff.indexOf(word));
    const randomInt = () => picks.shift()!;
    const accept = (passphrase: string) =>
      passphraseProblem(passphrase) === null;

    const passphrase = generatePassphrase(eff, 6, randomInt, accept);

    expect(passphraseProblem(shortest.join(" "))).not.toBeNull();
    expect(passphrase).toBe(longest.join(" "));
  });
});
