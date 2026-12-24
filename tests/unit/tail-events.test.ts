import { describe, expect, it } from "vitest";
import {
  createObjectReader,
  readFigure,
} from "../../scripts/lib/tail-events.mjs";

/** What the reader finds in `chunks`. */
function read(...chunks: string[]) {
  const objects: unknown[] = [];
  const push = createObjectReader((object) => objects.push(object));
  for (const chunk of chunks) push(chunk);
  return objects;
}

const RUN = "abc123def456";

/** An event as `wrangler tail` prints it, with made-up values. */
function event(over: Record<string, unknown> = {}, headers = {}) {
  return {
    outcome: "ok",
    cpuTime: 3,
    event: {
      request: {
        url: "https://example.com/liste",
        method: "GET",
        headers: {
          "x-cpu-check-run": RUN,
          "x-cpu-check-item": "liste-07",
          ...headers,
        },
      },
      response: { status: 200 },
    },
    logs: [],
    ...over,
  };
}

/** Wrangler's own format: many lines, with an indent of 4. */
const printed = (value: unknown) => JSON.stringify(value, null, 4) + "\n";

describe("createObjectReader", () => {
  const two = [event(), event({ cpuTime: 8 })];
  const text = two.map(printed).join("");

  it("reads two events in one text", () => {
    expect(read(text)).toEqual(two);
  });

  it("reads the same text one character at a time", () => {
    expect(read(...text)).toEqual(two);
  });

  it("gives an event as soon as it is complete", () => {
    expect(read(printed(event()).trimEnd())).toEqual([event()]);
    expect(read(printed(event()).trimEnd().slice(0, -1))).toEqual([]);
  });

  it("reads compact events", () => {
    expect(read(two.map((e) => JSON.stringify(e) + "\n").join(""))).toEqual(
      two,
    );
  });

  it("isn't confused by braces, quotes and backslashes in a text", () => {
    const tricky = [
      { a: "}", b: "{", c: '\\"}', d: "ends with \\", e: { f: '"{' } },
      { a: 2 },
    ];
    const tricked = tricky.map(printed).join("");
    expect(read(tricked)).toEqual(tricky);
    expect(read(...tricked)).toEqual(tricky);
  });

  it("ignores the text outside an event", () => {
    const outside = `Connected {"not": "an event"}\n\n${printed(two[0])}"Unable to reconnect {"\n${printed(two[1])}`;
    expect(read(outside)).toEqual(two);
  });

  it.each([
    ["refused by JSON.parse", '{ "a": nothing }\n'],
    ["cut in the middle", '{\n    "a": {\n        "b": 1\n'],
    ["cut in a text", '{\n    "a": "half\n'],
  ])("drops an object %s, and continues", (_, broken) => {
    expect(read(broken + text)).toEqual(two);
  });
});

describe("readFigure", () => {
  const figure = { item: "liste-07", cpuTime: 3, outcome: "ok" };

  it("reads an event of this run", () => {
    expect(readFigure(event(), RUN)).toEqual(figure);
  });

  it("compares the names of the headers without case", () => {
    const request = {
      headers: { "X-Cpu-Check-Run": RUN, "X-CPU-CHECK-ITEM": "liste-07" },
    };
    expect(readFigure(event({ event: { request } }), RUN)).toEqual(figure);
  });

  it.each([
    ["another run", event({}, { "x-cpu-check-run": "zzz999zzz999" })],
    ["no run", event({}, { "x-cpu-check-run": undefined })],
    ["no item", event({}, { "x-cpu-check-item": undefined })],
    ["no headers", event({ event: { request: {} } })],
    ["no request", event({ event: { cron: "* * * * *" } })],
    ["no event", event({ event: null })],
    ["nothing", {}],
    ["null", null],
  ])("gives null with %s", (_, other) => {
    expect(readFigure(other, RUN)).toBeNull();
  });

  it.each([[undefined], [null], ["3"], [-1], [NaN], [Infinity]])(
    "gives no CPU time for %j",
    (cpuTime) => {
      expect(readFigure(event({ cpuTime }), RUN)).toEqual({
        ...figure,
        cpuTime: null,
      });
    },
  );

  it("keeps a real 0 ms", () => {
    expect(readFigure(event({ cpuTime: 0 }), RUN)?.cpuTime).toBe(0);
  });

  it("keeps the outcome", () => {
    const stopped = event({ outcome: "exceededCpu", cpuTime: 10 });
    expect(readFigure(stopped, RUN)).toEqual({
      ...figure,
      cpuTime: 10,
      outcome: "exceededCpu",
    });
  });

  it("never looks at the address", () => {
    const hidden = event();
    hidden.event.request.url = "https://example.com/inventaire/REDACTED";
    expect(readFigure(hidden, RUN)).toEqual(figure);
  });
});
