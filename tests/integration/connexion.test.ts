import { beforeAll, describe, expect, it } from "vitest";
import { hashPassword } from "../../src/lib/server/auth/password";
import { verifySession } from "../../src/lib/server/auth/session";
import { attemptSignIn } from "../../src/lib/server/auth/sign-in";

const PASSPHRASE = "gratin poireau bouillon cannelle tiroir";
const SECRET = "test-session-secret-not-a-real-one";
const NOW = Date.UTC(2026, 11, 1, 12, 0, 0);

let storedHash: string;
beforeAll(async () => {
  storedHash = await hashPassword(PASSPHRASE, 1_000);
});

/** Records the delays instead of waiting. */
function fakeSleep() {
  const calls: number[] = [];
  return { calls, sleep: async (ms: number) => void calls.push(ms) };
}

describe("attemptSignIn", () => {
  it("signs in with the correct passphrase and goes to /liste by default", async () => {
    const result = await attemptSignIn({
      password: PASSPHRASE,
      storedHash,
      secret: SECRET,
      next: null,
      now: NOW,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.location).toBe("/liste");
    expect(
      await verifySession(result.setCookie.split(";")[0], SECRET, NOW),
    ).toBe(true);
  });

  it("goes back to the requested page", async () => {
    const result = await attemptSignIn({
      password: PASSPHRASE,
      storedHash,
      secret: SECRET,
      next: "/liste?tri=rayon",
      now: NOW,
    });

    expect(result.ok && result.location).toBe("/liste?tri=rayon");
  });

  it("ignores a next that points to another site", async () => {
    const result = await attemptSignIn({
      password: PASSPHRASE,
      storedHash,
      secret: SECRET,
      next: "//evil.example/piege",
      now: NOW,
    });

    expect(result.ok && result.location).toBe("/liste");
  });

  it("sets a Secure cookie unless told otherwise", async () => {
    const secure = await attemptSignIn({
      password: PASSPHRASE,
      storedHash,
      secret: SECRET,
      next: null,
    });
    const local = await attemptSignIn({
      password: PASSPHRASE,
      storedHash,
      secret: SECRET,
      next: null,
      secure: false,
    });

    expect(secure.ok && secure.setCookie).toContain("; Secure");
    expect(local.ok && local.setCookie).not.toContain("Secure");
  });

  it("doesn't wait when the passphrase is correct", async () => {
    const { calls, sleep } = fakeSleep();

    await attemptSignIn({
      password: PASSPHRASE,
      storedHash,
      secret: SECRET,
      next: null,
      sleep,
    });

    expect(calls).toEqual([]);
  });

  it.each([
    ["a wrong passphrase", "gratin poireau bouillon cannelle tiroirs"],
    ["an empty passphrase", ""],
  ])("refuses %s after a 500 ms delay", async (_, password) => {
    const { calls, sleep } = fakeSleep();

    const result = await attemptSignIn({
      password,
      storedHash,
      secret: SECRET,
      next: null,
      sleep,
    });

    expect(result).toEqual({ ok: false });
    expect(calls).toEqual([500]);
  });

  it("really takes at least 500 ms to refuse", async () => {
    const start = Date.now();

    await attemptSignIn({
      password: "mauvais",
      storedHash,
      secret: SECRET,
      next: null,
    });

    expect(Date.now() - start).toBeGreaterThanOrEqual(500);
  });

  it("fails loudly when OWNER_PASSWORD_HASH is missing", async () => {
    await expect(
      attemptSignIn({
        password: PASSPHRASE,
        storedHash: "",
        secret: SECRET,
        next: null,
      }),
    ).rejects.toThrow("OWNER_PASSWORD_HASH is missing");
  });
});
