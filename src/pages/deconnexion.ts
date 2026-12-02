// Private (not on the public allowlist), POST only: the middleware has already
// checked the Origin. Clears the session cookie and goes back home.
import type { APIRoute } from "astro";
import { clearSessionCookie, cookieIsSecure } from "../lib/server/auth/session";

export const POST: APIRoute = ({ url }) =>
  new Response(null, {
    status: 303,
    headers: {
      Location: "/",
      "Set-Cookie": clearSessionCookie({ secure: cookieIsSecure(url) }),
    },
  });
