// POST: a drag on the list, which moves the product in the global store
// order. Private (the /api prefix): signed out gets 401. See
// src/lib/server/list/api.ts.
import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { handleMove } from "../../../lib/server/list/api";

export const POST: APIRoute = ({ request }) =>
  handleMove(request, env.DB, Date.now());
