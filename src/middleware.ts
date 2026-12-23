import { defineMiddleware } from "astro:middleware";
import { env } from "cloudflare:workers";
import { protect } from "./lib/server/auth/guard";
import { sessionSigningSecret } from "./lib/server/auth/session";

// All access rules live in protect(); this only wires them into Astro.
export const onRequest = defineMiddleware((context, next) =>
  protect(
    context.request,
    sessionSigningSecret(
      env.SESSION_SECRET ?? "",
      env.OWNER_PASSWORD_HASH ?? "",
    ),
    Date.now(),
    (signedIn) => {
      context.locals.signedIn = signedIn;
      return next();
    },
  ),
);
