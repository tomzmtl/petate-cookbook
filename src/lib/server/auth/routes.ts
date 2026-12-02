// Routes are private by default. Only this allowlist is public, so a route
// nobody remembered to classify stays private.

export type RouteKind = "public" | "private-page" | "private-api";

const PUBLIC_PATHS = new Set([
  "/",
  "/connexion",
  "/favicon.svg",
  "/favicon.ico",
]);
const PUBLIC_PREFIXES = ["/recettes/", "/_astro/"];
const DEFAULT_NEXT = "/liste";

export function classifyRoute(pathname: string): RouteKind {
  const path =
    pathname.length > 1 && pathname.endsWith("/")
      ? pathname.slice(0, -1)
      : pathname;
  if (path === "/api" || path.startsWith("/api/")) return "private-api";
  if (PUBLIC_PATHS.has(path)) return "public";
  // On `path`, not `pathname`: "/recettes/" must be classified like "/recettes".
  if (PUBLIC_PREFIXES.some((prefix) => path.startsWith(prefix))) {
    return "public";
  }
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
