import { describe, expect, it } from "vitest";
import { isStrongPassphrase } from "../../src/lib/server/auth/passphrase";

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
