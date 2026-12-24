import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { makeScriptRepo } from "../support/script-repo";

// Runs openHiddenInput with a simulated keyboard: a stream that says it is a
// terminal. set-password.test.ts and cpu-check.test.ts cover the pipe.
const LIB = pathToFileURL(resolve("scripts/lib/hidden-input.mjs")).href;
const OPTIONS = { concurrent: true, timeout: 30_000 };

const repo = makeScriptRepo();
afterAll(() => repo.remove());

/**
 * Runs `body`, which can use `type(keys)`, `pause()`, `open(options)` and
 * `show(value)`. Gives back each shown value.
 */
async function withKeyboard(body: string): Promise<unknown[]> {
  const { status, output } = await repo.evaluate(
    `import { PassThrough } from "node:stream";
     import { setTimeout as wait } from "node:timers/promises";
     import { openHiddenInput } from "${LIB}";
     const keyboard = new PassThrough();
     Object.assign(keyboard, { isTTY: true, setRawMode() {} });
     Object.defineProperty(process, "stdin", { value: keyboard });
     const type = (keys) => keyboard.write(keys);
     const pause = () => wait(300);
     const open = openHiddenInput;
     const show = (value) => console.log("RESULT " + JSON.stringify(value));
     ${body}
     process.exit(0);`,
  );
  expect(status, output).toBe(0);
  return [...output.matchAll(/RESULT (.*)$/gm)].map((m) => JSON.parse(m[1]));
}

/** Answers a question, types `early`, then asks a second time. */
const secondQuestion = (early: string, answer: string, options: string) =>
  withKeyboard(`
    const input = open(${options});
    const first = input.ask("? ");
    await pause();
    type("one\\r");
    show(await first);
    type(${JSON.stringify(early)});
    await pause();
    const second = input.ask("? ");
    await pause();
    type(${JSON.stringify(answer)});
    show(await second);`);

describe("openHiddenInput with dropEarly, in a terminal", OPTIONS, () => {
  const DROP = "{ dropEarly: true }";

  it.each([
    ["an empty line", "\r"],
    ["several lines", "\rabc\r\r"],
    ["the start of a line", "abc"],
    ["the start of a line, with the cursor in it", "abc\u001b[D"],
    ["a line and the start of a line", "\rabc"],
  ])("drops %s typed before the question", async (_, early) => {
    expect(await secondQuestion(early, "two\r", DROP)).toEqual(["one", "two"]);
  });

  it("drops what was typed before the input was open", async () => {
    const answers = await withKeyboard(`
      type("\\rabc");
      const answer = open(${DROP}).ask("? ");
      await pause();
      type("one\\r");
      show(await answer);`);

    expect(answers).toEqual(["one"]);
  });

  it.each([
    ["Ctrl+D", "\u0004"],
    ["a line and Ctrl+D", "abc\r\u0004"],
    ["Ctrl+C", "\u0003"],
  ])("gives the end of the input after %s", async (_, early) => {
    expect(await secondQuestion(early, "two\r", DROP)).toEqual(["one", null]);
  });
});

it("keeps the early lines without dropEarly, as when two lines are pasted", async () => {
  expect(await secondQuestion("two\r", "three\r", "{}")).toEqual([
    "one",
    "two",
  ]);
});
