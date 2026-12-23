import { describe, expect, it } from "vitest";
import {
  classifyRoute,
  type RouteKind,
  safeNextPath,
} from "../../src/lib/server/auth/routes";

describe("classifyRoute", () => {
  it.each([
    "/",
    "/recettes/tarte-aux-pommes",
    "/recettes/tarte-aux-pommes/",
    `/recettes/${"a".repeat(80)}`,
  ])("treats %s as a public page", (path) => {
    expect(classifyRoute(path)).toBe("public-page");
  });

  it.each([
    "/connexion",
    "/connexion/",
    "/_astro/client.2n-DNJQV.js",
    "/favicon.svg",
    "/favicon.ico",
  ])("treats %s as public", (path) => {
    expect(classifyRoute(path)).toBe("public");
  });

  it.each([
    "/liste",
    "/liste/",
    "/deconnexion",
    "/recettes",
    "/recettes/",
    "/recettes/a/b",
    "/recettes/Tarte",
    "/recettes/tarte--x",
    "/recettes/tarte//",
    "/recettes/t%61rte",
    `/recettes/${"a".repeat(81)}`,
    "/_astro",
    "/_astro/",
    "/Connexion",
  ])("treats %s as a private page", (path) => {
    expect(classifyRoute(path)).toBe("private-page");
  });

  // Astro's own routes. No module uses them, so they stay private on purpose.
  it.each([
    "/_image",
    "/_server-islands",
    "/_server-islands/x",
    "/_actions",
    "/_actions/x",
  ])("keeps Astro's route %s private", (path) => {
    expect(classifyRoute(path)).toBe("private-page");
  });

  it("treats an unknown path as private", () => {
    expect(classifyRoute("/une-page-oubliee")).toBe("private-page");
  });

  it.each(["/api", "/api/", "/api/liste/articles"])(
    "treats %s as a private API route",
    (path) => {
      expect(classifyRoute(path)).toBe("private-api");
    },
  );

  it("doesn't let a public prefix match a longer name", () => {
    expect(classifyRoute("/connexion-admin")).toBe("private-page");
    expect(classifyRoute("/recettes-secretes/x")).toBe("private-page");
    expect(classifyRoute("/_astroturf")).toBe("private-page");
  });
});

describe("safeNextPath", () => {
  it.each([
    ["/liste", "/liste"],
    ["/liste?tri=rayon", "/liste?tri=rayon"],
    ["/recettes/tarte#etapes", "/recettes/tarte"],
    ["/./liste", "/liste"],
    ["/recettes/../liste", "/liste"],
  ])("keeps the same-site path %s", (next, expected) => {
    expect(safeNextPath(next)).toBe(expected);
  });

  // The attack paths end in /piege, not /liste, so a test can tell "blocked
  // and fell back" apart from "followed the attacker's path".
  it.each([
    ["missing", null],
    ["empty", ""],
    ["an absolute URL", "https://evil.example/piege"],
    ["a protocol-relative URL", "//evil.example/piege"],
    ["a backslash trick", "/\\evil.example/piege"],
    ["a tab inside the slashes", "/\t/evil.example/piege"],
    ["a javascript: URL", "javascript:alert(1)"],
    ["a relative path without a slash", "piege"],
    // The URL parser removes dot segments, which can leave a leading "//".
    ["a dot segment before //", "/.//evil.example/piege"],
    ["a double-dot segment before //", "/..//evil.example/piege"],
    ["an encoded dot segment before //", "/%2e//evil.example/piege"],
    ["a dot segment after a real path", "/liste/..//evil.example/piege"],
    ["a dot segment before ///", "/.///evil.example/piege"],
  ])("falls back to /liste for %s", (_, next) => {
    expect(safeNextPath(next)).toBe("/liste");
  });
});

// Every page must be listed here with the access it's meant to have. A new
// page fails this test until someone decides, on purpose, whether it's public.
describe("every page in src/pages", () => {
  const EXPECTED: Record<string, RouteKind> = {
    "/": "public-page",
    "/connexion": "public",
    "/deconnexion": "private-page",
    "/editeur": "private-page",
    "/editeur/[id]": "private-page",
    "/inventaire": "private-page",
    "/inventaire/[id]": "private-page",
    "/liste": "private-page",
    "/recettes/[slug]": "public-page",
    "/api/liste": "private-api",
    "/api/liste/deplacer": "private-api",
    "/api/liste/entrees": "private-api",
    "/api/liste/entrees/[id]": "private-api",
    "/api/liste/produits": "private-api",
    "/api/liste/vider": "private-api",
    "/api/produits": "private-api",
    "/api/produits/[id]/variantes": "private-api",
    "/api/recettes/[id]": "private-api",
    "/api/recettes/[id]/supprimer": "private-api",
  };

  // Lazy glob: only the file names are used, the pages are never loaded.
  const pageFiles = Object.keys(
    import.meta.glob("../../src/pages/**/*.{astro,ts,js,md,mdx}"),
  );
  const routes = pageFiles.map((file) => {
    const route = file
      .replace("../../src/pages", "")
      .replace(/\.(astro|ts|js|md|mdx)$/, "")
      .replace(/\/index$/, "");
    return route === "" ? "/" : route;
  });

  it("finds the pages", () => {
    expect(routes.length).toBeGreaterThan(0);
  });

  it("has a deliberate classification for each page", () => {
    const unclassified = routes.filter((route) => !(route in EXPECTED));

    expect(
      unclassified,
      "add these routes to EXPECTED, deciding whether each is public",
    ).toEqual([]);
  });

  it("lists no page that no longer exists", () => {
    const stale = Object.keys(EXPECTED).filter((r) => !routes.includes(r));

    expect(stale).toEqual([]);
  });

  it.each(Object.entries(EXPECTED))(
    "classifies %s as %s",
    (route, expected) => {
      // A dynamic segment like [slug] stands for any value.
      const example = route.replace(/\[[^\]]+\]/g, "exemple");

      expect(classifyRoute(example)).toBe(expected);
    },
  );
});
