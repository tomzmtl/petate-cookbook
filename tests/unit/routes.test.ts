import { describe, expect, it } from "vitest";
import { classifyRoute, safeNextPath } from "../../src/lib/server/auth/routes";

describe("classifyRoute", () => {
  it.each([
    "/",
    "/connexion",
    "/connexion/",
    "/recettes/tarte-aux-pommes",
    "/recettes/tarte-aux-pommes/",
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
    "/_astro",
    "/_astro/",
    "/Connexion",
  ])("treats %s as a private page", (path) => {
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
