import { describe, expect, it } from "vitest";
import {
  isStrongPassphrase,
  passphraseProblem,
} from "../../src/lib/server/auth/passphrase";

// The code is public, so the passphrase is the only real defence:
// at least 5 words and at least 25 characters.
describe("isStrongPassphrase", () => {
  it("refuses 4 words, however long", () => {
    expect(
      isStrongPassphrase("bouillabaisse ratatouille vichyssoise clafoutis"),
    ).toBe(false);
  });

  it("refuses 5 words shorter than 25 characters", () => {
    expect(isStrongPassphrase("sel poivre ail thym miel")).toBe(false);
  });

  it("accepts 5 words of 25 characters or more", () => {
    expect(isStrongPassphrase("gratin poireau bouillon cannelle tiroir")).toBe(
      true,
    );
  });

  it("counts hyphen-separated words", () => {
    expect(isStrongPassphrase("gratin-poireau-bouillon-cannelle-tiroir")).toBe(
      true,
    );
  });

  it("doesn't count padding spaces as characters or words", () => {
    expect(isStrongPassphrase("   sel   poivre   ail   thym   miel   ")).toBe(
      false,
    );
  });
});

// The script can't show the passphrase, so it says what it counted instead.
describe("passphraseProblem", () => {
  it("is null for a strong passphrase", () => {
    expect(
      passphraseProblem("gratin poireau bouillon cannelle tiroir"),
    ).toBeNull();
  });

  it("explains a missing word, with the counts", () => {
    expect(
      passphraseProblem("bouillabaisse ratatouille vichyssoise clafoutis"),
    ).toBe(
      "4 words found, at least 5 needed (words are separated by spaces or hyphens).",
    );
  });

  it("counts words joined by other characters as one word", () => {
    expect(passphraseProblem("gratin_poireau_bouillon_cannelle")).toBe(
      "1 word found, at least 5 needed (words are separated by spaces or hyphens).",
    );
  });

  it("explains a passphrase that's too short", () => {
    expect(passphraseProblem("sel poivre ail thym miel")).toBe(
      "24 characters found, at least 25 needed.",
    );
  });

  it("refuses a passphrase the sign-in page would reject as too long", () => {
    expect(passphraseProblem("mot ".repeat(300))).toBe(
      "1200 characters found, at most 1024 allowed.",
    );
  });

  it("explains both problems at once", () => {
    expect(passphraseProblem("sel poivre ail")).toBe(
      "3 words found, at least 5 needed (words are separated by spaces or hyphens). 14 characters found, at least 25 needed.",
    );
  });
});
