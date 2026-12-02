import { classifyRoute } from "./routes";
import { verifySession } from "./session";

const STATE_CHANGING = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * The access rules applied to every request, before the page runs:
 * 1. A state-changing request must come from this site (`Origin` matches),
 *    otherwise 403. This blocks cross-site form posts, sign-in included.
 * 2. Public routes are served.
 * 3. Private routes need a valid session: otherwise a page redirects to
 *    /connexion?next=<path>, and an API route answers 401.
 * The secret and the time are parameters so this is testable as is.
 */
export async function protect(
  request: Request,
  secret: string,
  now: number,
  next: () => Promise<Response>,
): Promise<Response> {
  const url = new URL(request.url);

  if (
    STATE_CHANGING.has(request.method) &&
    request.headers.get("Origin") !== url.origin
  ) {
    return new Response("Forbidden", { status: 403 });
  }

  const kind = classifyRoute(url.pathname);
  if (kind === "public") return next();
  if (await verifySession(request.headers.get("Cookie"), secret, now)) {
    return next();
  }
  if (kind === "private-api") {
    return new Response("Unauthorized", { status: 401 });
  }
  return new Response(null, {
    status: 302,
    headers: { Location: signInUrl(url.pathname + url.search) },
  });
}

function signInUrl(path: string): string {
  // Slashes stay readable (`next=/liste`); everything else is encoded.
  return "/connexion?next=" + encodeURIComponent(path).replaceAll("%2F", "/");
}
