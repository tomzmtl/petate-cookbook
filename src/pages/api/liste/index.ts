// GET: the list and the catalog, for the phone to refresh when the app
// comes back to the foreground. Private (the /api prefix): signed out gets
// 401. See src/lib/server/list/api.ts.
import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { handleGetList } from "../../../lib/server/list/api";

export const GET: APIRoute = () => handleGetList(env.DB);
