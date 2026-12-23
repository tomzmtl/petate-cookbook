// POST: deletes the recipe. Private (the /api prefix): signed out gets 401.
// See src/lib/server/recipes/api.ts.
import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { handleDeleteRecipe } from "../../../../lib/server/recipes/api";

export const POST: APIRoute = ({ params }) =>
  handleDeleteRecipe(env.DB, params.id);
