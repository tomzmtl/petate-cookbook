import { beforeAll, describe, expect, it } from "vitest";
import { hashPassword } from "../../src/lib/server/auth/password";
import {
  sessionSigningSecret,
  verifySession,
} from "../../src/lib/server/auth/session";
import {
  attemptSignIn,
  readSignInForm,
} from "../../src/lib/server/auth/sign-in";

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
    sessionSecret: SECRET,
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
      await verifySession(
        result.setCookie.split(";")[0],
        sessionSigningSecret(SECRET, storedHash),
        NOW,
      ),
    ).toBe(true);
  });

  it("issues a session that stops working once the passphrase is changed", async () => {
    const result = await attempt();
    const hashAfterChange = await hashPassword(PASSPHRASE, 1_000); // new salt

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(
      await verifySession(
        result.setCookie.split(";")[0],
        sessionSigningSecret(SECRET, hashAfterChange),
        NOW,
      ),
    ).toBe(false);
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

  it("fails loudly when OWNER_PASSWORD_HASH is corrupted", async () => {
    // e.g. a `$` expanded by a shell or a truncated paste
    await expect(
      attempt({ storedHash: storedHash.slice(0, -10) }),
    ).rejects.toThrow("OWNER_PASSWORD_HASH is missing or malformed");
  });

  it("refuses a passphrase over 1,024 characters without hashing it", async () => {
    const huge = "mot ".repeat(300); // 1,200 characters
    const hashOfHuge = await hashPassword(huge, 1_000);
    const { calls, sleep } = fakeSleep();

    // It would match if it were hashed, so a refusal proves it wasn't.
    const result = await attempt({
      password: huge,
      storedHash: hashOfHuge,
      sleep,
    });

    expect(result).toEqual({ ok: false });
    expect(calls).toEqual([500]);
  });
});

describe("readSignInForm", () => {
  const FORM = { "Content-Type": "application/x-www-form-urlencoded" };

  function post(body: BodyInit | null, headers: Record<string, string> = FORM) {
    return new Request(SITE + "/connexion", { method: "POST", body, headers });
  }

  it("reads the passphrase from the form, accents and spaces included", async () => {
    const form = await readSignInForm(
      post("password=cr%C3%A8me+br%C3%BBl%C3%A9e+au+four"),
    );

    expect(form).toEqual({ password: "crème brûlée au four" });
  });

  it("reads a missing field as an empty passphrase", async () => {
    expect(await readSignInForm(post("autre=1"))).toEqual({ password: "" });
  });

  it.each([
    ["a JSON body", '{"password":"x"}', { "Content-Type": "application/json" }],
    [
      "a multipart body",
      "x",
      { "Content-Type": "multipart/form-data; boundary=x" },
    ],
    ["no content type", "password=x", {}],
    ["no body", null, {}],
  ])("answers 400 to %s instead of crashing", async (_, body, headers) => {
    expect(await readSignInForm(post(body, headers))).toEqual({ status: 400 });
  });

  it("answers 413 when Content-Length is over the limit, without reading", async () => {
    const request = post("password=x", { ...FORM, "Content-Length": "20000" });

    expect(await readSignInForm(request)).toEqual({ status: 413 });
  });

  it("answers 413 when the body itself is over the limit", async () => {
    const request = post("password=" + "a".repeat(20_000));

    expect(await readSignInForm(request)).toEqual({ status: 413 });
  });

  it("accepts a body just under the limit", async () => {
    const form = await readSignInForm(post("password=" + "a".repeat(16_000)));

    expect("password" in form && form.password.length).toBe(16_000);
  });
});
