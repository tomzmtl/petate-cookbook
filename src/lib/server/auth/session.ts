// The owner's session: a cookie holding `owner.<expiry>.<signature>`, where
// the signature is HMAC-SHA256 over `owner.<expiry>`. The key is
// SESSION_SECRET plus the stored passphrase hash (sessionSigningSecret).
// There's no server-side session table: setting a new passphrase or rotating
// SESSION_SECRET signs out every device.

const COOKIE = "session";
const SUBJECT = "owner";
const ONE_YEAR_S = 60 * 60 * 24 * 365;
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * Whether the cookie should be `Secure` for this request: always, except on
 * http://localhost, where WebKit refuses to store Secure cookies (local dev
 * and the e2e tests). Production is never localhost.
 */
export function cookieIsSecure(url: URL): boolean {
  return !LOCAL_HOSTS.has(url.hostname);
}

// The cookie functions take the request URL and decide `Secure` here, so a
// caller can't switch it off by mistake.
function attributes(url: URL): string {
  return cookieIsSecure(url)
    ? "Path=/; HttpOnly; Secure; SameSite=Lax"
    : "Path=/; HttpOnly; SameSite=Lax";
}

/**
 * The key sessions are signed with. Including the stored passphrase hash
 * means a cookie taken from a lost device dies when the owner sets a new
 * passphrase. Empty when SESSION_SECRET is missing, which makes signing and
 * verifying fail loudly.
 */
export function sessionSigningSecret(
  sessionSecret: string,
  passwordHash: string,
): string {
  return sessionSecret === "" ? "" : `${sessionSecret}\n${passwordHash}`;
}

/** A `Set-Cookie` value that signs the owner in for one year. */
export async function createSessionCookie(
  secret: string,
  url: URL,
  now = Date.now(),
): Promise<string> {
  const expires = Math.floor(now / 1000) + ONE_YEAR_S;
  const payload = `${SUBJECT}.${expires}`;
  const signature = await crypto.subtle.sign(
    "HMAC",
    await hmacKey(secret),
    new TextEncoder().encode(payload),
  );
  return `${COOKIE}=${payload}.${toBase64Url(new Uint8Array(signature))}; ${attributes(url)}; Max-Age=${ONE_YEAR_S}`;
}

/** Whether a `Cookie` request header holds a valid, unexpired session. */
export async function verifySession(
  cookieHeader: string | null,
  secret: string,
  now = Date.now(),
): Promise<boolean> {
  const value = readCookie(cookieHeader, COOKIE);
  const match = value?.match(/^(owner\.(\d+))\.([A-Za-z0-9_-]+)$/);
  if (!match) return false;
  const [, payload, expires, signature] = match;
  if (Math.floor(now / 1000) >= Number(expires)) return false;

  const bytes = fromBase64Url(signature);
  if (bytes === null) return false;
  // subtle.verify compares in constant time.
  return crypto.subtle.verify(
    "HMAC",
    await hmacKey(secret),
    bytes,
    new TextEncoder().encode(payload),
  );
}

/** A `Set-Cookie` value that signs the owner out. */
export function clearSessionCookie(url: URL): string {
  return `${COOKIE}=; ${attributes(url)}; Max-Age=0`;
}

async function hmacKey(secret: string): Promise<CryptoKey> {
  if (secret === "") throw new Error("SESSION_SECRET is empty");
  return crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

function readCookie(header: string | null, name: string): string | null {
  for (const part of header?.split(";") ?? []) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return rest.join("=");
  }
  return null;
}

function toBase64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

function fromBase64Url(text: string): Uint8Array<ArrayBuffer> | null {
  try {
    const base64 = text.replaceAll("-", "+").replaceAll("_", "/");
    return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
  } catch {
    return null;
  }
}
