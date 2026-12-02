import { beforeAll, describe, expect, it } from "vitest";
import { hashPassword } from "../../src/lib/server/auth/password";
import { verifySession } from "../../src/lib/server/auth/session";
import { attemptSignIn } from "../../src/lib/server/auth/sign-in";

const SITE = "https://recettes.example";
const PASSPHRASE = "gratin poireau bouillon cannelle tiroir";
const SECRET = "test-session-secret-not-a-real-one";
const NOW = Date.UTC(2026, 11, 1, 12, 0, 0);

let storedHash: string;
beforeAll(async () => {
  storedHash = await hashPassword(PASSPHRASE, 1_000);
});

/** A sign-in attempt on the production-like site; each test overrides what it's about. */
function attempt(overrides: Partial<Parameters<typeof attemptSignIn>[0]> = {}) {
  return attemptSignIn({
    password: PASSPHRASE,
    storedHash,
    secret: SECRET,
    url: new URL(SITE + "/connexion"),
    now: NOW,
    ...overrides,
  });
}

/** Records the delays instead of waiting. */
function fakeSleep() {
  const calls: number[] = [];
  return { calls, sleep: async (ms: number) => void calls.push(ms) };
}

describe("attemptSignIn", () => {
  it("signs in with the correct passphrase and goes to /liste by default", async () => {
    const result = await attempt();

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.location).toBe("/liste");
    expect(
      await verifySession(result.setCookie.split(";")[0], SECRET, NOW),
    ).toBe(true);
  });

  it("goes back to the page named in ?next=", async () => {
    const result = await attempt({
      url: new URL(SITE + "/connexion?next=/liste%3Ftri%3Drayon"),
    });

    expect(result.ok && result.location).toBe("/liste?tri=rayon");
  });

  it("ignores a next that points to another site", async () => {
    const result = await attempt({
      url: new URL(SITE + "/connexion?next=/.//evil.example/piege"),
    });

    expect(result.ok && result.location).toBe("/liste");
  });

  it("sets a Secure cookie on the real site", async () => {
    const result = await attempt();

    expect(result.ok && result.setCookie).toContain("; Secure");
  });

  it("omits Secure on http://localhost only", async () => {
    const result = await attempt({
      url: new URL("http://localhost:4321/connexion"),
    });

    expect(result.ok && result.setCookie).not.toContain("Secure");
  });

  it("doesn't wait when the passphrase is correct", async () => {
    const { calls, sleep } = fakeSleep();

    await attempt({ sleep });

    expect(calls).toEqual([]);
  });

  it.each([
    ["a wrong passphrase", "gratin poireau bouillon cannelle tiroirs"],
    ["an empty passphrase", ""],
  ])("refuses %s after a 500 ms delay", async (_, password) => {
    const { calls, sleep } = fakeSleep();

    const result = await attempt({ password, sleep });

    expect(result).toEqual({ ok: false });
    expect(calls).toEqual([500]);
  });

  it("really takes at least 500 ms to refuse", async () => {
    const start = Date.now();

    await attempt({ password: "mauvais" });

    expect(Date.now() - start).toBeGreaterThanOrEqual(500);
  });

  it("fails loudly when OWNER_PASSWORD_HASH is missing", async () => {
    await expect(attempt({ storedHash: "" })).rejects.toThrow(
      "OWNER_PASSWORD_HASH is missing",
    );
  });
});
