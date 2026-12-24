import { describe, expect, it } from "vitest";
import { createProgress } from "../../scripts/lib/progress.mjs";

/** A stream that keeps its text. */
function open(isTTY: boolean) {
  let text = "";
  const stream = { isTTY, write: (piece: string) => (text += piece) };
  return { progress: createProgress(stream), text: () => text };
}

describe("createProgress", () => {
  it("counts in one line of a terminal", () => {
    const { progress, text } = open(true);

    progress.start("Measuring /liste…", "step 4 of 9");
    progress.count(1, 20);
    progress.count(2, 20);
    progress.end();

    expect(text()).toBe(
      "\r\x1b[KMeasuring /liste…" +
        "\r\x1b[KMeasuring /liste… 1 of 20 (step 4 of 9)" +
        "\r\x1b[KMeasuring /liste… 2 of 20 (step 4 of 9)" +
        "\n",
    );
  });

  it("ends the line before a new one, and only once", () => {
    const { progress, text } = open(true);

    progress.end();
    progress.start("one", "a");
    progress.start("two", "b");
    progress.end();
    progress.end();

    expect(text()).toBe("\r\x1b[Kone\n\r\x1b[Ktwo\n");
  });

  it("prints a plain line for each start outside a terminal", () => {
    const { progress, text } = open(false);

    progress.start("one", "a");
    progress.count(1, 20);
    progress.start("two", "b");
    progress.end();

    expect(text()).toBe("one\ntwo\n");
  });
});
