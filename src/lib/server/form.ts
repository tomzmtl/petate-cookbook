// Reads the small urlencoded forms the private pages post. (The sign-in page
// has its own copy of this logic in auth/sign-in.ts.)

const FORM_TYPE = "application/x-www-form-urlencoded";
// Far more than any catalog form needs (names are 80 characters at most).
export const MAX_FORM_BYTES = 16 * 1024;

/**
 * The posted fields, or a status to answer with instead of an exception:
 * 400 for a body that isn't a urlencoded form, 413 for one over the limit.
 */
export async function readForm(
  request: Request,
  limit = MAX_FORM_BYTES,
): Promise<URLSearchParams | { status: 400 | 413 }> {
  const type = request.headers.get("Content-Type") ?? "";
  if (!type.toLowerCase().startsWith(FORM_TYPE)) return { status: 400 };
  if (Number(request.headers.get("Content-Length")) > limit) {
    return { status: 413 };
  }
  const body = await readUpTo(request.body, limit);
  if (body === null) return { status: 413 };
  return new URLSearchParams(body);
}

/** The stream as text, or null once it exceeds `limit` bytes (it's then cancelled). */
export async function readUpTo(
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
