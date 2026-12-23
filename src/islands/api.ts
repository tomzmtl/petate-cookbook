// Calls to the shopping list's JSON API, from the browser. Same-origin, so
// the session cookie and the Origin header the server checks go along.
// Never throws: whatever goes wrong comes back as a result.

export type ApiResult<T> =
  | { ok: true; data: T }
  // status 0: no usable answer (no signal, too slow, or cut off mid-way).
  // `body` is the server's JSON answer, when it sent one (a 422's reason).
  | { ok: false; status: number; body?: unknown };

// A request still unanswered after this is given up, so a change can't
// wait forever and hold up the ones behind it.
const TIMEOUT_MS = 15_000;

export function postJson<T>(
  path: string,
  body: unknown,
): Promise<ApiResult<T>> {
  return call<T>(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export function getJson<T>(path: string): Promise<ApiResult<T>> {
  return call<T>(path, {});
}

async function call<T>(path: string, init: RequestInit): Promise<ApiResult<T>> {
  // Not AbortSignal.timeout: the kitchen iPad's Safari 15 doesn't have it, and
  // every call would then fail. The timer covers the body of the answer too.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(path, {
      ...init,
      signal: controller.signal,
    });
    if (!response.ok) {
      const body: unknown = await response.json().catch(() => undefined);
      return { ok: false, status: response.status, body };
    }
    return { ok: true, data: (await response.json()) as T };
  } catch {
    return { ok: false, status: 0 };
  } finally {
    clearTimeout(timer);
  }
}
