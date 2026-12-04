// POST: adds a product (and maybe a variant) to the shopping list. Private
// (the /api prefix): signed out gets 401. See src/lib/server/list/api.ts.
import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { handleAddEntry } from "../../../lib/server/list/api";

export const POST: APIRoute = ({ request }) =>
  handleAddEntry(request, env.DB, Date.now());
