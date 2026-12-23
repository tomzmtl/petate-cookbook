// Routes are private by default. Only this allowlist is public, so a route
// nobody remembered to classify stays private.

import { isSlug } from "../../recipes/slug";

/**
 * - "public-page": everybody can read it (GET and HEAD only), and it knows
 *   whether the owner is signed in.
 * - "public": everybody can use it, with any method, and the session is not
 *   checked.
 */
export type RouteKind =
  "public-page" | "public" | "private-page" | "private-api";

const PUBLIC_PATHS = new Set(["/connexion", "/favicon.svg", "/favicon.ico"]);
const PUBLIC_PREFIX = "/_astro/";
const RECIPE_PREFIX = "/recettes/";
const DEFAULT_NEXT = "/liste";

export function classifyRoute(pathname: string): RouteKind {
  const path =
    pathname.length > 1 && pathname.endsWith("/")
      ? pathname.slice(0, -1)
      : pathname;
  if (path === "/api" || path.startsWith("/api/")) return "private-api";
  if (path === "/") return "public-page";
  // Only the exact address of a recipe: all else under /recettes is private.
  if (
    path.startsWith(RECIPE_PREFIX) &&
    isSlug(path.slice(RECIPE_PREFIX.length))
  ) {
    return "public-page";
  }
  if (PUBLIC_PATHS.has(path)) return "public";
  // On `path`, not `pathname`: "/_astro/" must be classified like "/_astro".
  if (path.startsWith(PUBLIC_PREFIX)) return "public";
  return "private-page";
}

/**
 * Where to send the owner after signing in. Only a path on this site is
 * accepted; anything else (another site, `//host`, `\`, `javascript:`…)
 * falls back to /liste, so `?next=` can't be used as an open redirect.
 */
export function safeNextPath(next: string | null): string {
  if (!next || !next.startsWith("/") || next.startsWith("//")) {
    return DEFAULT_NEXT;
  }
  if (next.includes("\\")) return DEFAULT_NEXT;
  const base = "https://next.invalid";
  let url: URL;
  try {
    url = new URL(next, base);
  } catch {
    return DEFAULT_NEXT;
  }
  // The URL parser drops tabs and newlines, so "/\t/evil" becomes "//evil";
  // checking the parsed origin catches that.
  if (url.origin !== base) return DEFAULT_NEXT;
  // It also removes dot segments, so "/.//evil" becomes the path "//evil",
  // which a browser would read as another site.
  const path = url.pathname + url.search;
  return path.startsWith("//") ? DEFAULT_NEXT : path;
}
