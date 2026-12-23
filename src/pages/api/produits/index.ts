// POST: creates a product from a row of the recipe editor. It does not touch
// the shopping list. Private (the /api prefix): signed out gets 401. See
// src/lib/server/catalog/api.ts.
import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { handleCreateProduct } from "../../../lib/server/catalog/api";

export const POST: APIRoute = ({ request }) =>
  handleCreateProduct(request, env.DB, Date.now());
