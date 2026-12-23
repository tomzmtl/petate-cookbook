// POST: saves the full recipe from the editor: creates or replaces it. Private
// (the /api prefix): signed out gets 401. See src/lib/server/recipes/api.ts.
import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { handleSaveRecipe } from "../../../lib/server/recipes/api";

export const POST: APIRoute = ({ request, params }) =>
  handleSaveRecipe(request, env.DB, params.id, Date.now());
