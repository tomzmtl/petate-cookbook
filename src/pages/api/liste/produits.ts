// POST: creates a product from the list's search and adds it ("Ajouter
// « … »"). Private (the /api prefix): signed out gets 401. See
// src/lib/server/list/api.ts.
import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { handleCreateProduct } from "../../../lib/server/list/api";

export const POST: APIRoute = ({ request }) =>
  handleCreateProduct(request, env.DB, Date.now());
