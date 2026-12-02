import { MAX_PASSPHRASE_LENGTH } from "./passphrase";
import { isStoredHash, verifyPassword } from "./password";
import { safeNextPath } from "./routes";
import { createSessionCookie, sessionSigningSecret } from "./session";

const FAILURE_DELAY_MS = 500;
// Room for a 1,024-character passphrase, percent-encoded, and nothing more.
const MAX_FORM_BYTES = 16 * 1024;
const FORM_TYPE = "application/x-www-form-urlencoded";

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
  sessionSecret: string;
  url: URL;
  now?: number;
  sleep?: (ms: number) => Promise<void>;
}): Promise<SignInResult> {
  const { password, storedHash, sessionSecret, url } = input;
  const sleep = input.sleep ?? wait;
  // Without this, a missing or corrupted secret would look like a wrong
  // passphrase forever.
  if (!isStoredHash(storedHash)) {
    throw new Error("OWNER_PASSWORD_HASH is missing or malformed");
  }

  // An oversized passphrase is refused unhashed: hashing cost grows with it.
  const plausible = password.length <= MAX_PASSPHRASE_LENGTH;
  if (!plausible || !(await verifyPassword(password, storedHash))) {
    await sleep(FAILURE_DELAY_MS);
    return { ok: false };
  }
  return {
    ok: true,
    location: safeNextPath(url.searchParams.get("next")),
    setCookie: await createSessionCookie(
      sessionSigningSecret(sessionSecret, storedHash),
      url,
      input.now ?? Date.now(),
    ),
  };
}

/**
 * Reads the passphrase from the sign-in form post. Anything that isn't a
 * small urlencoded form gets a status to answer with instead of an exception:
 * 400 for the wrong kind of body, 413 for one over the size limit.
 */
export async function readSignInForm(
  request: Request,
): Promise<{ password: string } | { status: 400 | 413 }> {
  const type = request.headers.get("Content-Type") ?? "";
  if (!type.toLowerCase().startsWith(FORM_TYPE)) return { status: 400 };
  if (Number(request.headers.get("Content-Length")) > MAX_FORM_BYTES) {
    return { status: 413 };
  }
  const body = await readUpTo(request.body, MAX_FORM_BYTES);
  if (body === null) return { status: 413 };
  return { password: new URLSearchParams(body).get("password") ?? "" };
}

/** The stream as text, or null once it exceeds `limit` bytes (it's then cancelled). */
async function readUpTo(
  stream: ReadableStream<Uint8Array> | null,
  limit: number,
): Promise<string | null> {
  if (stream === null) return "";
  const decoder = new TextDecoder();
  let text = "";
  let size = 0;
  const reader = stream.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
