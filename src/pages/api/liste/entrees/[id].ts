// POST: puts a list entry in the cart or takes it out. Private (the /api
// prefix): signed out gets 401. See src/lib/server/list/api.ts.
import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { handleSetInCart } from "../../../../lib/server/list/api";

export const POST: APIRoute = ({ request, params }) =>
  handleSetInCart(request, env.DB, params.id, Date.now());
