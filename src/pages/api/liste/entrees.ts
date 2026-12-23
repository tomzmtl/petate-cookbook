// GET: the entries of the shopping list without the catalog, for a recipe page
// to refresh its controls. POST: adds a product (and maybe a variant) to the
// list, also for a recipe. Private (the /api prefix): signed out gets 401. See
// src/lib/server/list/api.ts.
import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { handleAddEntry, handleGetEntries } from "../../../lib/server/list/api";

export const GET: APIRoute = () => handleGetEntries(env.DB);

export const POST: APIRoute = ({ request }) =>
  handleAddEntry(request, env.DB, Date.now());
