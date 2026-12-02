import { describe, expect, it } from "vitest";
import {
  clearSessionCookie,
  cookieIsSecure,
  createSessionCookie,
  verifySession,
} from "../../src/lib/server/auth/session";

const SECRET = "test-session-secret-not-a-real-one";
const NOW = Date.UTC(2026, 11, 1, 12, 0, 0);
const ONE_YEAR_MS = 365 * 24 * 60 * 60 * 1000;

/** The `Cookie` request header a browser sends back for a `Set-Cookie`. */
function cookieHeaderFrom(setCookie: string): string {
  return setCookie.split(";")[0];
}

describe("createSessionCookie", () => {
  it("sets a private, year-long cookie", async () => {
    const setCookie = await createSessionCookie(SECRET, NOW);

    expect(setCookie).toMatch(/^session=owner\.\d+\.[A-Za-z0-9_-]+; /);
    expect(setCookie).toContain("; Path=/");
    expect(setCookie).toContain("; HttpOnly");
    expect(setCookie).toContain("; Secure");
    expect(setCookie).toContain("; SameSite=Lax");
    expect(setCookie).toContain("; Max-Age=31536000");
  });

  it("can omit Secure, for http://localhost only", async () => {
    const setCookie = await createSessionCookie(SECRET, NOW, { secure: false });

    expect(setCookie).not.toContain("Secure");
    expect(setCookie).toContain("; HttpOnly");
    expect(setCookie).toContain("; SameSite=Lax");
  });

  it("refuses an empty secret, naming the missing variable", async () => {
    await expect(createSessionCookie("", NOW)).rejects.toThrow(
      "SESSION_SECRET is empty",
    );
  });
});

describe("verifySession", () => {
  it("accepts a fresh cookie", async () => {
    const cookie = cookieHeaderFrom(await createSessionCookie(SECRET, NOW));

    expect(await verifySession(cookie, SECRET, NOW)).toBe(true);
  });

  it("finds the session among other cookies", async () => {
    const session = cookieHeaderFrom(await createSessionCookie(SECRET, NOW));

    expect(
      await verifySession(`theme=dark; ${session}; lang=fr`, SECRET, NOW),
    ).toBe(true);
  });

  it("still accepts it one second before expiry", async () => {
    const cookie = cookieHeaderFrom(await createSessionCookie(SECRET, NOW));

    expect(await verifySession(cookie, SECRET, NOW + ONE_YEAR_MS - 1000)).toBe(
      true,
    );
  });

  it("rejects it one second past expiry", async () => {
    const cookie = cookieHeaderFrom(await createSessionCookie(SECRET, NOW));

    expect(await verifySession(cookie, SECRET, NOW + ONE_YEAR_MS + 1000)).toBe(
      false,
    );
  });

  it("rejects a cookie whose expiry was pushed back", async () => {
    const cookie = cookieHeaderFrom(await createSessionCookie(SECRET, NOW));
    const extended = cookie.replace(/\.(\d+)\./, (_, expiry: string) => {
      return `.${Number(expiry) + ONE_YEAR_MS / 1000}.`;
    });

    expect(await verifySession(extended, SECRET, NOW)).toBe(false);
  });

  it("rejects a cookie whose signature was modified", async () => {
    const cookie = cookieHeaderFrom(await createSessionCookie(SECRET, NOW));
    // Change the signature's first character: its 6 bits all count, unlike
    // the last character's, whose low bits are base64 padding.
    const start = cookie.lastIndexOf(".") + 1;
    const flipped = cookie[start] === "A" ? "B" : "A";
    const tampered = cookie.slice(0, start) + flipped + cookie.slice(start + 1);

    expect(await verifySession(tampered, SECRET, NOW)).toBe(false);
  });

  it("rejects a cookie signed with another secret", async () => {
    const cookie = cookieHeaderFrom(
      await createSessionCookie("another-secret-entirely", NOW),
    );

    expect(await verifySession(cookie, SECRET, NOW)).toBe(false);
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
    expect(clearSessionCookie()).toBe(
      "session=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0",
    );
  });

  it("matches a session cookie set without Secure", () => {
    expect(clearSessionCookie({ secure: false })).toBe(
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
