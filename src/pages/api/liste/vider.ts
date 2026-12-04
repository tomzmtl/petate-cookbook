// POST: "Vider le panier", deletes the cart entries the phone shows.
// Private (the /api prefix): signed out gets 401. See
// src/lib/server/list/api.ts.
import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { handleClearCart } from "../../../lib/server/list/api";

export const POST: APIRoute = ({ request }) => handleClearCart(request, env.DB);
