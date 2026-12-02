import { verifyPassword } from "./password";
import { safeNextPath } from "./routes";
import { createSessionCookie } from "./session";

const FAILURE_DELAY_MS = 500;

export type SignInResult =
  { ok: true; location: string; setCookie: string } | { ok: false };

/**
 * Checks the submitted passphrase. On success, returns the session cookie and
 * where to go next. On failure, waits 500 ms first: that slows guessing
 * without stored state, and a timer costs no CPU.
 * `url` is the sign-in page's own URL: it carries `?next=` and decides
 * whether the cookie is `Secure`.
 */
export async function attemptSignIn(input: {
  password: string;
  storedHash: string;
  secret: string;
  url: URL;
  now?: number;
  sleep?: (ms: number) => Promise<void>;
}): Promise<SignInResult> {
  const { password, storedHash, secret, url } = input;
  const sleep = input.sleep ?? wait;
  // Without this, a missing secret would look like a wrong passphrase forever.
  if (storedHash === "") throw new Error("OWNER_PASSWORD_HASH is missing");

  if (!(await verifyPassword(password, storedHash))) {
    await sleep(FAILURE_DELAY_MS);
    return { ok: false };
  }
  return {
    ok: true,
    location: safeNextPath(url.searchParams.get("next")),
    setCookie: await createSessionCookie(secret, url, input.now ?? Date.now()),
  };
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
