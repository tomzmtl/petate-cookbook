// Asks for text in the terminal without showing what is typed.

import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";

/**
 * Opens the keyboard (or a pipe) once, for any number of questions. `ask`
 * gives the typed text without the spaces around it, or null at the end of the
 * input (Ctrl+D, Ctrl+C, or a pipe with no more lines).
 *
 * While the input is open in a terminal, Ctrl+C is not a signal of the process:
 * readline reads it as a key. `onInterrupt` tells the caller about it. Close
 * the input as soon as there is nothing more to ask.
 *
 * @param {{ onInterrupt?: () => void }} [options]
 * @returns {{ ask: (prompt: string) => Promise<string | null>, close: () => void }}
 */
export function openHiddenInput({ onInterrupt } = {}) {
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

  return {
    async ask(prompt) {
      process.stdout.write(prompt);
      const { value, done } = await lines.next();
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
