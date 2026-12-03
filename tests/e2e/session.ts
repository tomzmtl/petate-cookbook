import type { BrowserContext } from "@playwright/test";
import {
  createSessionCookie,
  sessionSigningSecret,
} from "../../src/lib/server/auth/session";
import { E2E_PASSWORD_HASH, E2E_SESSION_SECRET } from "./test-secrets";

/** Signs the context in, with a session cookie made from the e2e secrets. */
export async function signIn(context: BrowserContext, baseURL: string) {
  const secret = sessionSigningSecret(E2E_SESSION_SECRET, E2E_PASSWORD_HASH);
  const cookie = await createSessionCookie(
    secret,
    new URL(baseURL),
    Date.now(),
  );
  const [name, value] = cookie.split(";")[0].split(/=(.*)/s);
  await context.addCookies([{ name, value, url: baseURL }]);
}
