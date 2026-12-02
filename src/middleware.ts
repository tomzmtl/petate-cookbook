import { defineMiddleware } from "astro:middleware";
import { env } from "cloudflare:workers";
import { protect } from "./lib/server/auth/guard";

// All access rules live in protect(); this only wires them into Astro.
export const onRequest = defineMiddleware((context, next) =>
  protect(context.request, env.SESSION_SECRET ?? "", Date.now(), next),
);
