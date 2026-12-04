import { describe, expect, it } from "vitest";
import { protect } from "../../src/lib/server/auth/guard";
import { createSessionCookie } from "../../src/lib/server/auth/session";

const SITE = "https://recettes.example";
const SECRET = "test-session-secret-not-a-real-one";
const NOW = Date.UTC(2026, 11, 1, 12, 0, 0);
const ONE_YEAR_MS = 365 * 24 * 60 * 60 * 1000;

/** Stands in for the Astro page that would render behind the middleware. */
const page = async () => new Response("page", { status: 200 });

async function sessionCookie(now = NOW): Promise<string> {
  return (await createSessionCookie(SECRET, new URL(SITE), now)).split(";")[0];
}

function get(path: string, headers: Record<string, string> = {}): Request {
  return new Request(SITE + path, { headers });
}

function post(path: string, headers: Record<string, string> = {}): Request {
  return new Request(SITE + path, { method: "POST", headers });
}

describe("signed out", () => {
  it("redirects a private page to the sign-in page, keeping the path", async () => {
    const response = await protect(get("/liste"), SECRET, NOW, page);

    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe("/connexion?next=/liste");
  });

  it("keeps the query string in next, encoded", async () => {
    const response = await protect(get("/liste?tri=rayon"), SECRET, NOW, page);

    expect(response.headers.get("Location")).toBe(
      "/connexion?next=/liste%3Ftri%3Drayon",
    );
  });

  it("answers a private API route with 401", async () => {
    const response = await protect(get("/api/x"), SECRET, NOW, page);

    expect(response.status).toBe(401);
  });

  it("answers the shopping list's API with 401, never a redirect", async () => {
    const response = await protect(
      post("/api/liste/entrees", { Origin: SITE }),
      SECRET,
      NOW,
      page,
    );

    expect(response.status).toBe(401);
    expect(response.headers.get("Location")).toBeNull();
  });

  it("serves public pages", async () => {
    const response = await protect(get("/"), SECRET, NOW, page);

    expect(response.status).toBe(200);
  });

  it("can't reach a private page through a dot-segment in a public path", async () => {
    const response = await protect(
      get("/recettes/%2e%2e/liste"),
      SECRET,
      NOW,
      page,
    );

    expect(response.status).toBe(302);
  });

  it("sends a POST to the sign-in page without next (you can't go back to a POST)", async () => {
    const response = await protect(
      post("/deconnexion", { Origin: SITE }),
      SECRET,
      NOW,
      page,
    );

    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe("/connexion");
  });
});

describe("with a session cookie", () => {
  it("serves a private page when the cookie is valid", async () => {
    const request = get("/liste", { Cookie: await sessionCookie() });

    const response = await protect(request, SECRET, NOW, page);

    expect(response.status).toBe(200);
  });

  it("marks a private page as not cacheable", async () => {
    const request = get("/liste", { Cookie: await sessionCookie() });

    const response = await protect(request, SECRET, NOW, page);

    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  });

  it("handles a private page that answers with a redirect", async () => {
    const request = get("/liste", { Cookie: await sessionCookie() });
    // Response.redirect() has immutable headers.
    const redirectingPage = async () => Response.redirect(SITE + "/", 302);

    const response = await protect(request, SECRET, NOW, redirectingPage);

    expect(response.status).toBe(302);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  });

  it("leaves caching of public pages alone", async () => {
    const response = await protect(get("/"), SECRET, NOW, page);

    expect(response.headers.get("Cache-Control")).toBeNull();
  });

  it("treats a tampered cookie as signed out", async () => {
    const tampered = (await sessionCookie()).replace(/\.(\d+)\./, (_, e) => {
      return `.${Number(e) + 1}.`;
    });

    const response = await protect(
      get("/liste", { Cookie: tampered }),
      SECRET,
      NOW,
      page,
    );

    expect(response.status).toBe(302);
  });

  it("treats an expired cookie as signed out", async () => {
    const request = get("/liste", { Cookie: await sessionCookie() });

    const response = await protect(
      request,
      SECRET,
      NOW + ONE_YEAR_MS + 1000,
      page,
    );

    expect(response.status).toBe(302);
  });

  it("fails loudly when SESSION_SECRET is missing", async () => {
    const request = get("/liste", { Cookie: await sessionCookie() });

    await expect(protect(request, "", NOW, page)).rejects.toThrow(
      "SESSION_SECRET is empty",
    );
  });
});

describe("requests other than GET, HEAD and OPTIONS", () => {
  it("accepts a same-site POST", async () => {
    const request = post("/deconnexion", {
      Origin: SITE,
      Cookie: await sessionCookie(),
    });

    const response = await protect(request, SECRET, NOW, page);

    expect(response.status).toBe(200);
  });

  it("rejects a JSON POST to the shopping list's API from another site", async () => {
    const request = new Request(SITE + "/api/liste/entrees", {
      method: "POST",
      headers: {
        Origin: "https://evil.example",
        Cookie: await sessionCookie(),
        "Content-Type": "application/json",
      },
      body: "{}",
    });

    const response = await protect(request, SECRET, NOW, page);

    expect(response.status).toBe(403);
  });

  it.each(["POST", "PUT", "PATCH", "DELETE"])(
    "rejects a %s from another site with 403, even when signed in",
    async (method) => {
      const request = new Request(SITE + "/deconnexion", {
        method,
        headers: {
          Origin: "https://evil.example",
          Cookie: await sessionCookie(),
        },
      });

      const response = await protect(request, SECRET, NOW, page);

      expect(response.status).toBe(403);
    },
  );

  // Any token is a valid method, so only a list of safe methods can't be
  // sidestepped: PURGE got through the old list of unsafe ones. The fetch
  // spec doesn't upper-case "patch"; workerd does, so that case only guards
  // against the runtime changing.
  it.each(["PURGE", "patch"])("rejects a cross-site %s too", async (method) => {
    const request = new Request(SITE + "/deconnexion", {
      method,
      headers: {
        Origin: "https://evil.example",
        Cookie: await sessionCookie(),
      },
    });

    const response = await protect(request, SECRET, NOW, page);

    expect(response.status).toBe(403);
  });

  it.each(["HEAD", "OPTIONS"])(
    "lets a cross-site %s through to a public page",
    async (method) => {
      const request = new Request(SITE + "/", {
        method,
        headers: { Origin: "https://evil.example" },
      });

      const response = await protect(request, SECRET, NOW, page);

      expect(response.status).toBe(200);
    },
  );

  it("rejects a POST with no Origin header", async () => {
    const request = post("/deconnexion", { Cookie: await sessionCookie() });

    const response = await protect(request, SECRET, NOW, page);

    expect(response.status).toBe(403);
  });

  // The whole origin must match, not just the host: SITE is
  // https://recettes.example.
  it.each([
    ["the same host over http", "http://recettes.example"],
    ["the same host on another port", "https://recettes.example:8443"],
    ["a subdomain of the site", "https://evil.recettes.example"],
    ["an opaque origin (sandboxed frame, file://)", "null"],
  ])("rejects a POST from %s", async (_, origin) => {
    const request = post("/deconnexion", {
      Origin: origin,
      Cookie: await sessionCookie(),
    });

    const response = await protect(request, SECRET, NOW, page);

    expect(response.status).toBe(403);
  });

  it("rejects a cross-site POST to the public sign-in page", async () => {
    const request = post("/connexion", { Origin: "https://evil.example" });

    const response = await protect(request, SECRET, NOW, page);

    expect(response.status).toBe(403);
  });

  it("lets a cross-site GET through to a public page", async () => {
    const request = get("/", { Origin: "https://evil.example" });

    const response = await protect(request, SECRET, NOW, page);

    expect(response.status).toBe(200);
  });
});

describe("security headers", () => {
  const cases: [string, () => Promise<Request>][] = [
    ["a public page", async () => get("/")],
    [
      "a private page",
      async () => get("/liste", { Cookie: await sessionCookie() }),
    ],
    ["a redirect to sign-in", async () => get("/liste")],
    ["a 401", async () => get("/api/x")],
    [
      "a 403",
      async () => post("/connexion", { Origin: "https://evil.example" }),
    ],
  ];

  it.each(cases)("are set on %s", async (_, makeRequest) => {
    const response = await protect(await makeRequest(), SECRET, NOW, page);

    const csp = response.headers.get("Content-Security-Policy") ?? "";
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("form-action 'self'");
    expect(csp).toContain("base-uri 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(response.headers.get("X-Frame-Options")).toBe("DENY");
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
    // Not "no-referrer": browsers would then send `Origin: null` on the
    // sign-in form post, and the Origin check would refuse it.
    expect(response.headers.get("Referrer-Policy")).toBe("same-origin");
  });

  it("doesn't allow scripts from anywhere but the site", async () => {
    const response = await protect(get("/"), SECRET, NOW, page);

    const csp = response.headers.get("Content-Security-Policy") ?? "";
    expect(csp).not.toMatch(/script-src[^;]*'unsafe-inline'/);
    expect(csp).not.toContain("'unsafe-eval'");
    expect(csp).not.toContain("*");
  });

  it("keeps a policy that the page set itself", async () => {
    const ownPolicy = async () =>
      new Response("page", {
        headers: { "Content-Security-Policy": "default-src 'none'" },
      });

    const response = await protect(get("/"), SECRET, NOW, ownPolicy);

    expect(response.headers.get("Content-Security-Policy")).toBe(
      "default-src 'none'",
    );
    expect(response.headers.get("X-Frame-Options")).toBe("DENY");
  });
});
