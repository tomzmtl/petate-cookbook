// PBKDF2-SHA256 via WebCrypto. Stored format:
//   pbkdf2$<iterations>$<salt-base64>$<hash-base64>
// Hashing also runs in Node (scripts/set-password.mjs), so it only uses
// standard WebCrypto. Verifying runs in the Worker only.

const ALGORITHM = "pbkdf2";
const SALT_BYTES = 16;
const HASH_BYTES = 32;

/**
 * Sized from production measurements (December 2026): hashing costs about
 * 0.25 ms per 1,000 iterations on Cloudflare, about 3x slower than locally,
 * against the free plan's 10 ms CPU limit. At 40,000, sign-ins measured
 * 9-20 ms; at 20,000 they measure 3-5 ms, including ~1 ms of page work.
 * Each stored hash records its own count, so changing this only affects
 * hashes made afterwards.
 */
export const DEFAULT_ITERATIONS = 20_000;

export async function hashPassword(
  passphrase: string,
  iterations: number,
): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const hash = await derive(passphrase, salt, iterations);
  return [ALGORITHM, iterations, toBase64(salt), toBase64(hash)].join("$");
}

export async function verifyPassword(
  passphrase: string,
  stored: string,
): Promise<boolean> {
  const parsed = parse(stored);
  if (parsed === null) return false;

  const actual = await derive(passphrase, parsed.salt, parsed.iterations);
  return (crypto.subtle as WorkersSubtleCrypto).timingSafeEqual(
    actual,
    parsed.hash,
  );
}

/** Whether a stored value has the expected `pbkdf2$…` shape. */
export function isStoredHash(stored: string): boolean {
  return parse(stored) !== null;
}

// Workers' constant-time comparison. Astro's tsconfig includes the DOM lib,
// whose SubtleCrypto type doesn't declare it.
type WorkersSubtleCrypto = SubtleCrypto & {
  timingSafeEqual(a: ArrayBufferView, b: ArrayBufferView): boolean;
};

type Bytes = Uint8Array<ArrayBuffer>;

function parse(
  stored: string,
): { iterations: number; salt: Bytes; hash: Bytes } | null {
  const parts = stored.split("$");
  if (parts.length !== 4) return null;
  const [algorithm, iterations, salt, hash] = parts;
  if (algorithm !== ALGORITHM || !/^[1-9]\d*$/.test(iterations)) return null;
  try {
    const decoded = { salt: fromBase64(salt), hash: fromBase64(hash) };
    if (decoded.hash.length !== HASH_BYTES) return null;
    return { iterations: Number(iterations), ...decoded };
  } catch {
    return null; // invalid base64
  }
}

async function derive(
  passphrase: string,
  salt: Bytes,
  iterations: number,
): Promise<Bytes> {
  const key = await crypto.subtle.importKey(
    "raw",
    // NFKC, so the same passphrase matches however a keyboard encodes its
    // accents and spaces. ASCII passphrases are unaffected.
    new TextEncoder().encode(passphrase.normalize("NFKC")),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations },
    key,
    HASH_BYTES * 8,
  );
  return new Uint8Array(bits);
}

function toBase64(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes));
}

function fromBase64(text: string): Bytes {
  return Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
}
