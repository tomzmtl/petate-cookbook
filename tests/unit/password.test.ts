import { describe, expect, it } from "vitest";
import {
  hashPassword,
  verifyPassword,
} from "../../src/lib/server/auth/password";

// A low count keeps the tests fast; the real count is sized from production
// measurements (see DEFAULT_ITERATIONS).
const FAST = 1_000;
const PASSPHRASE = "gratin poireau bouillon cannelle tiroir";

describe("hashPassword", () => {
  it("stores the algorithm, iteration count, salt and hash", async () => {
    const stored = await hashPassword(PASSPHRASE, FAST);

    expect(stored).toMatch(
      /^pbkdf2\$1000\$[A-Za-z0-9+/]+=*\$[A-Za-z0-9+/]+=*$/,
    );
  });

  it("uses a fresh random salt each time", async () => {
    const first = await hashPassword(PASSPHRASE, FAST);
    const second = await hashPassword(PASSPHRASE, FAST);

    expect(first).not.toBe(second);
  });
});

describe("verifyPassword", () => {
  it("accepts the correct passphrase", async () => {
    const stored = await hashPassword(PASSPHRASE, FAST);

    expect(await verifyPassword(PASSPHRASE, stored)).toBe(true);
  });

  it("rejects a wrong passphrase", async () => {
    const stored = await hashPassword(PASSPHRASE, FAST);

    expect(
      await verifyPassword("gratin poireau bouillon cannelle tiroirs", stored),
    ).toBe(false);
  });

  it("rejects a stored value whose hash was tampered with", async () => {
    const stored = await hashPassword(PASSPHRASE, FAST);
    const [algo, iterations, salt, hash] = stored.split("$");
    const flipped = (hash[0] === "A" ? "B" : "A") + hash.slice(1);

    expect(
      await verifyPassword(
        PASSPHRASE,
        [algo, iterations, salt, flipped].join("$"),
      ),
    ).toBe(false);
  });

  // Keyboards disagree on how to send "é" (one code point or "e" plus an
  // accent) and French ones insert non-breaking spaces.
  it("accepts the same accented passphrase in another Unicode form", async () => {
    const typedOnAMac = "crème brûlée au gratin dauphinois".normalize("NFC");
    const typedOnAnIpad = typedOnAMac.normalize("NFD");
    expect(typedOnAnIpad).not.toBe(typedOnAMac);

    const stored = await hashPassword(typedOnAMac, FAST);

    expect(await verifyPassword(typedOnAnIpad, stored)).toBe(true);
  });

  it("treats non-breaking spaces as spaces", async () => {
    const stored = await hashPassword(PASSPHRASE, FAST);
    const withNbsp = PASSPHRASE.replaceAll(" ", "\u00a0");
    const withNarrowNbsp = PASSPHRASE.replaceAll(" ", "\u202f");

    expect(await verifyPassword(withNbsp, stored)).toBe(true);
    expect(await verifyPassword(withNarrowNbsp, stored)).toBe(true);
  });

  it("reads the iteration count back from the stored value", async () => {
    const stored = await hashPassword(PASSPHRASE, 1_234);
    const withOtherCount = stored.replace("$1234$", "$1235$");

    expect(await verifyPassword(PASSPHRASE, stored)).toBe(true);
    expect(await verifyPassword(PASSPHRASE, withOtherCount)).toBe(false);
  });

  it.each([
    ["an empty string", ""],
    ["another algorithm", "bcrypt$1000$c2FsdA==$aGFzaA=="],
    ["a non-numeric count", "pbkdf2$many$c2FsdA==$aGFzaA=="],
    ["missing parts", "pbkdf2$1000$c2FsdA=="],
    ["a hash of the wrong length", "pbkdf2$1000$c2FsdA==$aGFzaA=="],
    ["invalid base64", "pbkdf2$1000$!!!!$!!!!"],
  ])(
    "rejects a malformed stored value (%s) without throwing",
    async (_, stored) => {
      expect(await verifyPassword(PASSPHRASE, stored)).toBe(false);
    },
  );
});
