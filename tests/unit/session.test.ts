import { describe, expect, it } from "vitest";
import {
  clearSessionCookie,
  cookieIsSecure,
  createSessionCookie,
  sessionSigningSecret,
  verifySession,
} from "../../src/lib/server/auth/session";

const SECRET = "test-session-secret-not-a-real-one";
const NOW = Date.UTC(2026, 11, 1, 12, 0, 0);
const ONE_YEAR_MS = 365 * 24 * 60 * 60 * 1000;
// The cookie functions take the request URL and decide `Secure` themselves.
const PROD = new URL("https://recettes.example/connexion");
const LOCAL = new URL("http://localhost:4321/connexion");

/** The `Cookie` request header a browser sends back for a `Set-Cookie`. */
function cookieHeaderFrom(setCookie: string): string {
  return setCookie.split(";")[0];
}

describe("createSessionCookie", () => {
  it("sets a private, year-long cookie", async () => {
    const setCookie = await createSessionCookie(SECRET, PROD, NOW);

    expect(setCookie).toMatch(/^session=owner\.\d+\.[A-Za-z0-9_-]+; /);
    expect(setCookie).toContain("; Path=/");
    expect(setCookie).toContain("; HttpOnly");
    expect(setCookie).toContain("; Secure");
    expect(setCookie).toContain("; SameSite=Lax");
    expect(setCookie).toContain("; Max-Age=31536000");
  });

  it("omits Secure on http://localhost only", async () => {
    const setCookie = await createSessionCookie(SECRET, LOCAL, NOW);

    expect(setCookie).not.toContain("Secure");
    expect(setCookie).toContain("; HttpOnly");
    expect(setCookie).toContain("; SameSite=Lax");
  });

  it("keeps Secure for a host that only looks local", async () => {
    const lookalike = new URL("https://localhost.evil.example/connexion");

    expect(await createSessionCookie(SECRET, lookalike, NOW)).toContain(
      "; Secure",
    );
  });

  it("refuses an empty secret, naming the missing variable", async () => {
    await expect(createSessionCookie("", PROD, NOW)).rejects.toThrow(
      "SESSION_SECRET is empty",
    );
  });
});

describe("verifySession", () => {
  it("accepts a fresh cookie", async () => {
    const cookie = cookieHeaderFrom(
      await createSessionCookie(SECRET, PROD, NOW),
    );

    expect(await verifySession(cookie, SECRET, NOW)).toBe(true);
  });

  it("finds the session among other cookies", async () => {
    const session = cookieHeaderFrom(
      await createSessionCookie(SECRET, PROD, NOW),
    );

    expect(
      await verifySession(`theme=dark; ${session}; lang=fr`, SECRET, NOW),
    ).toBe(true);
  });

  it("still accepts it one second before expiry", async () => {
    const cookie = cookieHeaderFrom(
      await createSessionCookie(SECRET, PROD, NOW),
    );

    expect(await verifySession(cookie, SECRET, NOW + ONE_YEAR_MS - 1000)).toBe(
      true,
    );
  });

  it("rejects it one second past expiry", async () => {
    const cookie = cookieHeaderFrom(
      await createSessionCookie(SECRET, PROD, NOW),
    );

    expect(await verifySession(cookie, SECRET, NOW + ONE_YEAR_MS + 1000)).toBe(
      false,
    );
  });

  it("rejects a cookie whose expiry was pushed back", async () => {
    const cookie = cookieHeaderFrom(
      await createSessionCookie(SECRET, PROD, NOW),
    );
    const extended = cookie.replace(/\.(\d+)\./, (_, expiry: string) => {
      return `.${Number(expiry) + ONE_YEAR_MS / 1000}.`;
    });

    expect(await verifySession(extended, SECRET, NOW)).toBe(false);
  });

  it("rejects a cookie whose signature was modified", async () => {
    const cookie = cookieHeaderFrom(
      await createSessionCookie(SECRET, PROD, NOW),
    );
    // Change the signature's first character: its 6 bits all count, unlike
    // the last character's, whose low bits are base64 padding.
    const start = cookie.lastIndexOf(".") + 1;
    const flipped = cookie[start] === "A" ? "B" : "A";
    const tampered = cookie.slice(0, start) + flipped + cookie.slice(start + 1);

    expect(await verifySession(tampered, SECRET, NOW)).toBe(false);
  });

  it("rejects a cookie signed with another secret", async () => {
    const cookie = cookieHeaderFrom(
      await createSessionCookie("another-secret-entirely", PROD, NOW),
    );

    expect(await verifySession(cookie, SECRET, NOW)).toBe(false);
  });

  it("rejects an unexpired cookie whose signature isn't valid base64", async () => {
    // The right shape and a future expiry get it past the cheap checks; a
    // single base64 character can't be decoded, so verification must stop
    // there instead of handing nothing to crypto.subtle.verify.
    const expires = Math.floor(NOW / 1000) + 3600;

    expect(await verifySession(`session=owner.${expires}.A`, SECRET, NOW)).toBe(
      false,
    );
  });

  it.each([
    ["no Cookie header", null],
    ["no session cookie", "theme=dark"],
    ["an empty session cookie", "session="],
    ["a malformed value", "session=owner.soon.abc"],
    ["another subject", "session=admin.9999999999.abc"],
  ])("rejects %s without throwing", async (_, header) => {
    expect(await verifySession(header, SECRET, NOW)).toBe(false);
  });
});

describe("clearSessionCookie", () => {
  it("expires the cookie with the same attributes", () => {
    expect(clearSessionCookie(PROD)).toBe(
      "session=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0",
    );
  });

  it("matches the cookie set on http://localhost", () => {
    expect(clearSessionCookie(LOCAL)).toBe(
      "session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0",
    );
  });
});

// WebKit won't store a Secure cookie over http://localhost, so local dev and
// the e2e tests drop it there. Everywhere else it stays.
describe("cookieIsSecure", () => {
  it.each([
    "http://localhost:4321/connexion",
    "http://127.0.0.1:4321/connexion",
    "http://[::1]:4321/connexion",
  ])("is false for local %s", (url) => {
    expect(cookieIsSecure(new URL(url))).toBe(false);
  });

  it.each([
    "https://recettes.petate.workers.dev/connexion",
    "http://recettes.petate.workers.dev/connexion",
    "https://localhost.evil.example/connexion",
    "https://evil-localhost/connexion",
    "https://127.0.0.1.evil.example/connexion",
  ])("is true for %s", (url) => {
    expect(cookieIsSecure(new URL(url))).toBe(true);
  });
});

// Sessions are signed with SESSION_SECRET plus the stored passphrase hash,
// so setting a new passphrase signs out every device.
describe("sessionSigningSecret", () => {
  it("changes when the passphrase hash changes", () => {
    expect(sessionSigningSecret(SECRET, "pbkdf2$1$a$b")).not.toBe(
      sessionSigningSecret(SECRET, "pbkdf2$1$a$c"),
    );
  });

  it("changes when SESSION_SECRET changes", () => {
    expect(sessionSigningSecret(SECRET, "pbkdf2$1$a$b")).not.toBe(
      sessionSigningSecret("another-secret-entirely", "pbkdf2$1$a$b"),
    );
  });

  it("is empty when SESSION_SECRET is missing, so signing fails loudly", async () => {
    const key = sessionSigningSecret("", "pbkdf2$1$a$b");

    expect(key).toBe("");
    await expect(createSessionCookie(key, PROD, NOW)).rejects.toThrow(
      "SESSION_SECRET is empty",
    );
  });
});
