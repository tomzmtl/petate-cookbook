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

async function tamperedCookie(): Promise<string> {
  return (await sessionCookie()).replace(
    /\.(\d+)\./,
    (_, expires) => `.${Number(expires) + 1}.`,
  );
}

/** The addresses that everybody can read, and nobody can post to. */
const PUBLIC_PAGES = ["/", "/recettes/tarte"];

/** Every route of the private JSON APIs, with the methods that it has. */
const PRIVATE_API: [method: string, path: string][] = [
  ["GET", "/api/liste"],
  ["GET", "/api/liste/entrees"],
  ["POST", "/api/liste/entrees"],
  ["POST", "/api/liste/entrees/abc"],
  ["POST", "/api/liste/deplacer"],
  ["POST", "/api/liste/produits"],
  ["POST", "/api/liste/vider"],
  ["POST", "/api/produits"],
  ["POST", "/api/produits/abc/variantes"],
  ["POST", "/api/recettes/abc"],
  ["POST", "/api/recettes/abc/supprimer"],
];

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

  it.each(PRIVATE_API)(
    "answers %s %s with 401, never a redirect",
    async (method, path) => {
      const request = new Request(SITE + path, {
        method,
        headers: { Origin: SITE },
      });

      const response = await protect(request, SECRET, NOW, page);

      expect(response.status).toBe(401);
      expect(response.headers.get("Location")).toBeNull();
    },
  );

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
    const response = await protect(
      get("/liste", { Cookie: await tamperedCookie() }),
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

  it.each(PRIVATE_API.filter(([method]) => method === "POST"))(
    "rejects a JSON %s to %s from another site",
    async (method, path) => {
      const request = new Request(SITE + path, {
        method,
        headers: {
          Origin: "https://evil.example",
          Cookie: await sessionCookie(),
          "Content-Type": "application/json",
        },
        body: "{}",
      });

      const response = await protect(request, SECRET, NOW, page);

      expect(response.status).toBe(403);
    },
  );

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

  it.each([
    ["HEAD", "/"],
    ["HEAD", "/connexion"],
    ["OPTIONS", "/connexion"],
  ])("lets a cross-site %s through to the public %s", async (method, path) => {
    const request = new Request(SITE + path, {
      method,
      headers: { Origin: "https://evil.example" },
    });

    const response = await protect(request, SECRET, NOW, page);

    expect(response.status).toBe(200);
  });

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

describe.each(PUBLIC_PAGES)("the public page %s", (path) => {
  /** The answer, and what the page was told: is the owner signed in? */
  async function visit(request: Request, secret = SECRET, now = NOW) {
    const told: boolean[] = [];
    const response = await protect(request, secret, now, async (signedIn) => {
      told.push(signedIn);
      return page();
    });
    return { response, told };
  }

  it("knows the signed-in owner, and stays out of caches", async () => {
    const { response, told } = await visit(
      get(path, { Cookie: await sessionCookie() }),
    );

    expect(response.status).toBe(200);
    expect(told).toEqual([true]);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  });

  it.each<[string, () => Promise<Record<string, string>>, number]>([
    ["no cookie", async () => ({}), NOW],
    [
      "an expired cookie",
      async () => ({ Cookie: await sessionCookie() }),
      NOW + ONE_YEAR_MS + 1000,
    ],
    ["a changed cookie", async () => ({ Cookie: await tamperedCookie() }), NOW],
  ])("serves a reader with %s as signed out", async (_, headers, now) => {
    const { response, told } = await visit(
      get(path, await headers()),
      SECRET,
      now,
    );

    expect(response.status).toBe(200);
    expect(told).toEqual([false]);
    expect(response.headers.get("Cache-Control")).toBeNull();
  });

  it("fails loudly for a session cookie when SESSION_SECRET is missing", async () => {
    const request = get(path, { Cookie: await sessionCookie() });

    await expect(visit(request, "")).rejects.toThrow("SESSION_SECRET is empty");
  });

  it.each<[string, Record<string, string>]>([
    ["no cookie", {}],
    ["a cookie of another form", { Cookie: "session=abc" }],
  ])("needs no SESSION_SECRET for %s", async (_, headers) => {
    const { response, told } = await visit(get(path, headers), "");

    expect(response.status).toBe(200);
    expect(told).toEqual([false]);
  });

  it.each(["POST", "PUT", "DELETE", "OPTIONS"])(
    "answers a same-site %s with 405, signed in or not",
    async (method) => {
      const cookies: Record<string, string>[] = [
        {},
        { Cookie: await sessionCookie() },
      ];
      for (const cookie of cookies) {
        const { response, told } = await visit(
          new Request(SITE + path, {
            method,
            headers: { Origin: SITE, ...cookie },
          }),
        );

        expect(response.status).toBe(405);
        expect(response.headers.get("Allow")).toBe("GET, HEAD");
        expect(told).toEqual([]);
      }
    },
  );

  it("answers a cross-site OPTIONS with 405", async () => {
    const { response, told } = await visit(
      new Request(SITE + path, {
        method: "OPTIONS",
        headers: { Origin: "https://evil.example" },
      }),
    );

    expect(response.status).toBe(405);
    expect(told).toEqual([]);
  });

  it.each<[string, Record<string, string>]>([
    ["from another site", { Origin: "https://evil.example" }],
    ["with no Origin", {}],
  ])("rejects a POST %s with 403", async (_, headers) => {
    const { response, told } = await visit(post(path, headers));

    expect(response.status).toBe(403);
    expect(told).toEqual([]);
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
    ["a 405", async () => post("/", { Origin: SITE })],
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
    expect(response.headers.get("X-Robots-Tag")).toBe("noindex");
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
