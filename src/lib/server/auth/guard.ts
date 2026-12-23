import { classifyRoute } from "./routes";
import { verifySession } from "./session";

// Every other method must come from this site. A list of safe methods rather
// than unsafe ones: any token is a valid method, so a list of unsafe ones
// would miss a made-up or oddly cased one.
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

// Defaults for every response that goes through the Worker. A page that sets
// one of these itself keeps its own value.
// - The policy allows nothing from other sites and no inline script. Styles
//   may be inline because Astro inlines the CSS. React pages keep to it with
//   no `client:` directive (that would bring Astro's inline hydration
//   script): a script file hydrates them from a JSON data block, see
//   src/pages/liste.astro. Don't loosen this for an island.
// - Referrer-Policy must not be "no-referrer": browsers would then send
//   `Origin: null` on the sign-in form post, and the Origin check below would
//   refuse it.
// - X-Robots-Tag asks search engines not to list the site, until its domain is
//   chosen (spec/SPEC-recipes.md, R9). It is here, and not in each page, so
//   that it covers every answer. Don't block the pages in a robots.txt: a
//   search engine must read a page to see this header.
const SECURITY_HEADERS = {
  "Content-Security-Policy":
    "default-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  "X-Frame-Options": "DENY",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "same-origin",
  "X-Robots-Tag": "noindex",
};

/**
 * The access rules applied to every request, before the page runs:
 * 1. Any request other than GET, HEAD or OPTIONS must come from this site
 *    (`Origin` matches), otherwise 403. This blocks cross-site form posts,
 *    sign-in included.
 * 2. Public routes (the sign-in page, static files) are served, with no check
 *    of the session.
 * 3. Public pages (the list of recipes, a recipe) are for reading: any method
 *    other than GET and HEAD gets 405, OPTIONS included.
 * 4. The session is checked. A public page is served in both cases, and learns
 *    the result. A private route needs a valid session: otherwise a page
 *    redirects to /connexion?next=<path>, and an API route answers 401.
 * A session cookie that can't be checked because SESSION_SECRET is missing
 * throws, on public pages too: that is a fault in the configuration.
 * Every response, refusals included, gets the default headers above.
 * `next` renders the page. It gets whether the owner is signed in; for a
 * public route, `false` means "not checked".
 * The secret and the time are parameters so this is testable as is.
 */
export async function protect(
  request: Request,
  secret: string,
  now: number,
  next: (signedIn: boolean) => Promise<Response>,
): Promise<Response> {
  const response = await decide(request, secret, now, next);
  return withDefaultHeaders(response, SECURITY_HEADERS);
}

async function decide(
  request: Request,
  secret: string,
  now: number,
  next: (signedIn: boolean) => Promise<Response>,
): Promise<Response> {
  const url = new URL(request.url);

  if (
    !SAFE_METHODS.has(request.method) &&
    request.headers.get("Origin") !== url.origin
  ) {
    return new Response("Forbidden", { status: 403 });
  }

  const kind = classifyRoute(url.pathname);
  if (kind === "public") return next(false); // not checked
  if (
    kind === "public-page" &&
    request.method !== "GET" &&
    request.method !== "HEAD"
  ) {
    return new Response("Method Not Allowed", {
      status: 405,
      headers: { Allow: "GET, HEAD" },
    });
  }

  if (await verifySession(request.headers.get("Cookie"), secret, now)) {
    // Keep what only the owner sees out of caches and the back/forward
    // history, so it can't be seen again after signing out on a shared device.
    const response = withDefaultHeaders(await next(true), {});
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  }
  if (kind === "public-page") return next(false);
  if (kind === "private-api") {
    return new Response("Unauthorized", { status: 401 });
  }
  // Only a page you can navigate to (GET) is worth coming back to.
  const location =
    request.method === "GET"
      ? signInUrl(url.pathname + url.search)
      : "/connexion";
  return new Response(null, { status: 302, headers: { Location: location } });
}

/**
 * A copy of the response with each header set unless it's already there.
 * A copy, because some responses (e.g. Response.redirect) have immutable
 * headers.
 */
function withDefaultHeaders(
  response: Response,
  defaults: Record<string, string>,
): Response {
  const copy = new Response(response.body, response);
  for (const [name, value] of Object.entries(defaults)) {
    if (!copy.headers.has(name)) copy.headers.set(name, value);
  }
  return copy;
}

function signInUrl(path: string): string {
  // Slashes stay readable (`next=/liste`); everything else is encoded.
  return "/connexion?next=" + encodeURIComponent(path).replaceAll("%2F", "/");
}
