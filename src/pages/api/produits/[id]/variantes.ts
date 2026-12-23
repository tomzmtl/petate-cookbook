// POST: creates a variant of the product from a row of the recipe editor.
// Private (the /api prefix): signed out gets 401. See
// src/lib/server/catalog/api.ts.
import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { handleCreateVariant } from "../../../../lib/server/catalog/api";

export const POST: APIRoute = ({ request, params }) =>
  handleCreateVariant(request, env.DB, params.id, Date.now());
