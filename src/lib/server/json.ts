// Reads and writes the small JSON bodies of the shopping list's API.
import { MAX_FORM_BYTES, readUpTo } from "./form";

const JSON_TYPE = "application/json";

/**
 * The parsed body, or a status to answer with instead of an exception:
 * 400 for a body that isn't JSON (by its media type or its text), 413 for
 * one over the limit (16 KB, as for forms).
 */
export async function readJson(
  request: Request,
  limit = MAX_FORM_BYTES,
): Promise<{ body: unknown } | { status: 400 | 413 }> {
  // The media type exactly, parameters (a charset) aside: not
  // "application/jsonp" or "application/json-patch+json".
  const type = (request.headers.get("Content-Type") ?? "").split(";")[0];
  if (type.trim().toLowerCase() !== JSON_TYPE) return { status: 400 };
  if (Number(request.headers.get("Content-Length")) > limit) {
    return { status: 413 };
  }
  const text = await readUpTo(request.body, limit);
  if (text === null) return { status: 413 };
  try {
    return { body: JSON.parse(text) as unknown };
  } catch {
    return { status: 400 };
  }
}

/** A JSON response. */
export function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}
