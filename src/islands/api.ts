// Calls to the shopping list's JSON API, from the browser. Same-origin, so
// the session cookie and the Origin header the server checks go along.

export type ApiResult<T> =
  | { ok: true; data: T }
  // status 0: the request didn't reach the server (no signal, say). `body`
  // is the server's JSON answer, when it sent one (a 422's reason, say).
  | { ok: false; status: number; body?: unknown };

export async function postJson<T>(
  path: string,
  body: unknown,
): Promise<ApiResult<T>> {
  let response: Response;
  try {
    response = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    return { ok: false, status: 0 };
  }
  if (!response.ok) {
    const body: unknown = await response.json().catch(() => undefined);
    return { ok: false, status: response.status, body };
  }
  return { ok: true, data: (await response.json()) as T };
}

export async function getJson<T>(path: string): Promise<ApiResult<T>> {
  let response: Response;
  try {
    response = await fetch(path);
  } catch {
    return { ok: false, status: 0 };
  }
  if (!response.ok) return { ok: false, status: response.status };
  return { ok: true, data: (await response.json()) as T };
}
