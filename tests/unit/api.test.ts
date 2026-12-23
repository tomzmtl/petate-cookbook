import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getJson, postJson } from "../../src/islands/api";

const TOO_LATE = 15_000;

function answerWith(answer: (signal: AbortSignal) => Promise<Response>) {
  const fetchStub = vi.fn((_path: string, init: RequestInit) =>
    answer(init.signal!),
  );
  vi.stubGlobal("fetch", fetchStub);
  return fetchStub;
}

/** As a real `fetch` does: rejects when the signal aborts, else waits. */
function waitForAbort(signal: AbortSignal): Promise<never> {
  return new Promise((_, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason));
  });
}

/** An answer whose headers arrive, and whose body never ends. */
async function endlessBody(signal: AbortSignal): Promise<Response> {
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('{"entries":['));
      signal.addEventListener("abort", () => controller.error(signal.reason));
    },
  });
  return new Response(body);
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("a call to the list's API", () => {
  it("gives the data of the answer, and leaves no timer", async () => {
    const fetchStub = answerWith(async () => Response.json({ entries: [] }));

    const result = await postJson("/api/liste/entrees", { productId: "p1" });

    expect(result).toEqual({ ok: true, data: { entries: [] } });
    expect(fetchStub).toHaveBeenCalledWith(
      "/api/liste/entrees",
      expect.objectContaining({
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: '{"productId":"p1"}',
      }),
    );
    expect(vi.getTimerCount()).toBe(0);
  });

  it("gives the status and the JSON body of an error", async () => {
    answerWith(async () => Response.json({ reason: "empty" }, { status: 422 }));

    expect(await getJson("/api/liste")).toEqual({
      ok: false,
      status: 422,
      body: { reason: "empty" },
    });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("gives status 0 for a network error, and leaves no timer", async () => {
    answerWith(async () => {
      throw new TypeError("Load failed");
    });

    expect(await getJson("/api/liste")).toEqual({ ok: false, status: 0 });
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([
    ["no answer", waitForAbort],
    ["a body that never ends", endlessBody],
  ])("gives up after 15 s with %s", async (_, answer) => {
    answerWith(answer);
    const done = vi.fn();
    const result = getJson("/api/liste").then((value) => {
      done();
      return value;
    });

    await vi.advanceTimersByTimeAsync(TOO_LATE - 1);
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);

    expect(done).toHaveBeenCalled();
    expect(await result).toEqual({ ok: false, status: 0 });
  });

  // Safari has it only from version 16; the kitchen iPad has 15.
  it("works without AbortSignal.timeout", async () => {
    const original = Object.getOwnPropertyDescriptor(AbortSignal, "timeout")!;
    Object.defineProperty(AbortSignal, "timeout", {
      value: undefined,
      configurable: true,
    });
    try {
      answerWith(async () => Response.json({ entries: [] }));

      expect((await getJson("/api/liste")).ok).toBe(true);
    } finally {
      Object.defineProperty(AbortSignal, "timeout", original);
    }
  });
});
