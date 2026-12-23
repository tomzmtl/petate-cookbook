// Reads, checks and writes the JSON bodies of the private APIs.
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

// Ids are UUIDs (apisserie's are kept on import). This only rejects what can't
// be an id; the database decides if it exists.
const ID = /^[A-Za-z0-9-]{1,64}$/;

export function isId(value: unknown): value is string {
  return typeof value === "string" && ID.test(value);
}

/**
 * An id, or null where the field may be empty (no variant, or no neighbour
 * at that end of the list). Absent isn't allowed: the client says which.
 */
export function isIdOrNull(value: unknown): value is string | null {
  return value === null || isId(value);
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
