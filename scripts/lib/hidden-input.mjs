// Asks for text in the terminal without showing what is typed.

import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { setTimeout as wait } from "node:timers/promises";

const EARLY_KEYS_MS = 50;

/**
 * Opens the keyboard (or a pipe) once, for any number of questions. `ask`
 * gives the typed text without the spaces around it, or null at the end of the
 * input (Ctrl+D, Ctrl+C, or a pipe with no more lines).
 *
 * While the input is open in a terminal, Ctrl+C is not a signal of the process:
 * readline reads it as a key. `onInterrupt` tells the caller about it. Close
 * the input as soon as there is nothing more to ask.
 *
 * With `dropEarly`, a question in a terminal takes only what is typed after it:
 * a key pressed during a wait before it is no answer. A pipe keeps all its
 * lines.
 *
 * @param {{ onInterrupt?: () => void, dropEarly?: boolean }} [options]
 * @returns {{ ask: (prompt: string) => Promise<string | null>, close: () => void }}
 */
export function openHiddenInput({ onInterrupt, dropEarly = false } = {}) {
  // readline echoes each key to its output, so this one prints nothing.
  const output = new Writable({
    write(_chunk, _encoding, done) {
      done();
    },
  });
  const rl = createInterface({
    input: process.stdin,
    output,
    terminal: process.stdin.isTTY,
  });
  rl.on("SIGINT", () => {
    onInterrupt?.();
    rl.close();
  });
  // The line iterator buffers input, so piped lines aren't lost between prompts.
  const lines = rl[Symbol.asyncIterator]();
  let unread = 0; // the lines that the iterator holds
  rl.on("line", () => (unread += 1));
  let closed = false;
  rl.on("close", () => (closed = true));

  async function nextLine() {
    const line = await lines.next();
    if (!line.done) unread -= 1;
    return line;
  }

  async function dropEarlyKeys() {
    // Keys typed before the input was open, or while the process was blocked,
    // still wait in the terminal. Let them arrive first.
    await wait(EARLY_KEYS_MS);
    while (unread > 0) await nextLine();
    if (closed) return;
    // The start of a line: these keys delete it on both sides of the cursor.
    rl.write(null, { ctrl: true, name: "u" });
    rl.write(null, { ctrl: true, name: "k" });
  }

  return {
    async ask(prompt) {
      if (dropEarly && process.stdin.isTTY) await dropEarlyKeys();
      process.stdout.write(prompt);
      const { value, done } = await nextLine();
      process.stdout.write("\n");
      return done ? null : value.trim();
    },
    close() {
      rl.close();
    },
  };
}

/**
 * Reads one line for each prompt. Gives null when the input ends before the
 * last answer.
 *
 * @param {string[]} prompts
 * @returns {Promise<string[] | null>}
 */
export async function askHidden(prompts) {
  const input = openHiddenInput();
  try {
    const answers = [];
    for (const prompt of prompts) {
      const answer = await input.ask(prompt);
      if (answer === null) return null;
      answers.push(answer);
    }
    return answers;
  } finally {
    input.close();
  }
}
