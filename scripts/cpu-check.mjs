// Measures the CPU time of the pages and of the sign-in in production.
//   npm run cpu:check     asks for the passphrase, and prints a report
// `npm run deploy` runs it as its last step, with --after-deploy.
//
// It sends its own requests, and reads the CPU time of each one from
// `wrangler tail`. It changes no data. The passphrase and the session cookie
// stay in the memory of this process, and go only to the site.
//
// Only for the tests:
//   --test-url <address>   a site on this computer, in place of production. The
//                          passphrase can then come from a pipe.
//   --test-waits <json>    other waits, in ms, for example {"late":500}

import { randomInt } from "node:crypto";
import {
  setImmediate as nextTurn,
  setTimeout as wait,
} from "node:timers/promises";
import { parseArgs } from "node:util";
import { exitCode, formatReport, judgeLine, LINES } from "./lib/cpu-rules.mjs";
import { openHiddenInput } from "./lib/hidden-input.mjs";
import { createObjectReader, readFigure } from "./lib/tail-events.mjs";
import { activeVersions, openTail } from "./lib/wrangler.mjs";

const PRODUCTION = "https://recettes.petate.workers.dev";
const WAITS = {
  trialEvery: 2000,
  tailStart: 60_000,
  request: 30_000,
  late: 30_000,
  stop: 10_000,
};
const LOOK_EVERY_MS = 25;
const WRONG_TRIES = 3;
const RUN_LETTERS = "abcdefghijklmnopqrstuvwxyz0123456789";

const USAGE = "Usage: node scripts/cpu-check.mjs [--after-deploy]";
const IN_PRODUCTION = "The new version is already in production.";
const HELP =
  "Is Wrangler signed in, with the permission workers_tail (read)? See: npx wrangler whoami";

/**
 * @typedef {ReturnType<typeof openHiddenInput>} HiddenInput
 * @typedef {{
 *   sent: { item: string, status: number | null }[],
 *   problem: import("./lib/cpu-rules.mjs").Problem | null,
 * }} Requests the requests that count for one line of the report
 */

/** @type {Requests} */
const NO_REQUESTS = { sent: [], problem: null };

/** An error with a message for the person. It never holds a secret. */
class CheckError extends Error {}
/** The person gave no passphrase, so there is no check. */
class NoPassphrase extends Error {}

// Also when the arguments are wrong.
const afterDeploy = process.argv.includes("--after-deploy");

/** Ends each wait and each request. */
const stop = new AbortController();
let stopCode = 0;

/** @param {number} code the exit code; a second signal does nothing */
function interrupt(code) {
  if (stop.signal.aborted) return;
  stopCode = code;
  stop.abort();
}

process.on("SIGINT", () => interrupt(130));
process.on("SIGTERM", () => interrupt(143));
process.on("SIGHUP", () => interrupt(129));
// A closed terminal must not end the process before the tail is stopped.
process.stdout.on("error", () => {});
process.stderr.on("error", () => {});

let tailLeftOpen = false;
process.exit(await main());

/** Does the check, prints how it ended, and gives the exit code. */
async function main() {
  try {
    const { judgements, tailEnded } = await check();
    const code = exitCode(judgements, { tailEnded });
    console.log(withNotes(code, `\n${formatReport(judgements)}`));
    return code;
  } catch (error) {
    if (stop.signal.aborted) {
      const text = "The CPU check was stopped.";
      console.error(
        withNotes(stopCode, afterDeploy ? `${IN_PRODUCTION} ${text}` : text),
      );
      return stopCode;
    }
    if (error instanceof NoPassphrase) {
      const code = afterDeploy ? 0 : 1;
      console.error(
        withNotes(
          code,
          "The CPU was not checked: there was no passphrase. To check it: npm run cpu:check",
        ),
      );
      return code;
    }
    console.error(withNotes(1, describe(error)));
    return 1;
  }
}

/**
 * Adds what the person must know first. The text stays the last.
 *
 * @param {number} code
 * @param {string} text
 */
function withNotes(code, text) {
  return [
    ...(afterDeploy && code === 1
      ? [`${IN_PRODUCTION} Only the CPU check failed or did not finish.`]
      : []),
    ...(tailLeftOpen
      ? [
          "Warning: Wrangler did not stop in time. Its live session can stay open on the account for some time.",
        ]
      : []),
    text,
  ].join("\n");
}

/**
 * The message of an error. One that this file didn't write can hold a value
 * that nobody may see, such as a header, so only its place is shown.
 *
 * @param {unknown} error
 */
function describe(error) {
  if (error instanceof CheckError) return error.message;
  const { name, stack } = error instanceof Error ? error : new Error();
  const places = (stack ?? "").split("\n").filter((l) => /^\s+at /.test(l));
  return [`The CPU check has an unexpected error: ${name}`, ...places].join(
    "\n",
  );
}

/** Asks, then measures. Throws when there is no result. */
async function check() {
  const { site, waits } = readOptions(process.argv.slice(2));
  if (site === PRODUCTION && !process.stdin.isTTY) throw new NoPassphrase();

  // One input for all the tries: a second one would lose the lines that the
  // first one already read. While it is open in a terminal, Ctrl+C comes from
  // it, and not as a signal.
  const input = openHiddenInput({ onInterrupt: () => interrupt(130) });
  stop.signal.addEventListener("abort", () => input.close());
  try {
    const passphrase = await askPassphrase(input);
    return await measure({ site, waits, input, passphrase });
  } finally {
    input.close();
  }
}

/**
 * Finds the version, opens the tail, sends the requests, and stops the tail.
 *
 * @param {{ site: string, waits: typeof WAITS, input: HiddenInput, passphrase: string }} options
 */
async function measure({ site, waits, input, passphrase }) {
  const versionId = await findVersion();

  const run = Array.from(
    { length: 12 },
    () => RUN_LETTERS[randomInt(RUN_LETTERS.length)],
  ).join("");
  /** @type {Map<string, import("./lib/cpu-rules.mjs").Figure>} */
  const figures = new Map();
  const readOutput = createObjectReader((event) => {
    const figure = readFigure(event, run);
    if (figure !== null) figures.set(figure.item, figure);
  });

  /**
   * Sends one request, and reads the answer to its end. The only place that
   * talks to the site. It follows no redirect.
   *
   * @param {string} item
   * @param {string} path
   * @param {{ form?: Record<string, string>, signals?: AbortSignal[] }} [options]
   *   `form` makes it a POST; `signals` end it, besides the stop and the time
   *   limit
   */
  async function send(item, path, { form, signals = [] } = {}) {
    const response = await fetch(site + path, {
      redirect: "manual",
      headers: {
        "X-Cpu-Check-Run": run,
        "X-Cpu-Check-Item": item,
        // The site refuses a form that comes from elsewhere.
        ...(form && { Origin: site }),
      },
      ...(form && { method: "POST", body: new URLSearchParams(form) }),
      signal: AbortSignal.any([
        stop.signal,
        AbortSignal.timeout(waits.request),
        ...signals,
      ]),
    });
    await response.arrayBuffer();
    return response;
  }

  /** @type {Map<string, Requests>} by the id of the line */
  const lines = new Map();
  let tailEnded;
  const tail = openTail({
    versionId,
    header: `X-Cpu-Check-Run:${run}`,
    onOutput: readOutput,
  });
  // From here, each way out must stop the tail: it holds a live session open.
  try {
    await waitForTail({ tail, figures, send, waits });
    lines.set("sign-in", await signIn({ send, waits, input, passphrase }));
    input.close(); // also when no sign-in succeeded

    const items = [...lines.values()].flatMap(({ sent }) =>
      sent.map(({ item }) => item),
    );
    await waitUntil(
      () => tail.hasEnded() || items.every((item) => figures.has(item)),
      waits.late,
    );
    tailEnded = tail.hasEnded();
  } finally {
    tailLeftOpen = !(await tail.stop(waits.stop));
  }
  stop.signal.throwIfAborted();
  return {
    judgements: LINES.map((line) => {
      const { sent, problem } = lines.get(line.id) ?? NO_REQUESTS;
      const measured = sent.map(({ item, status }) => ({
        status,
        figure: figures.get(item) ?? null,
      }));
      return judgeLine(line, measured, problem);
    }),
    tailEnded,
  };
}

/**
 * The site and the waits. The passphrase goes to the site, so a test address
 * must be on this computer. No message repeats an argument: a person can type
 * the passphrase there by mistake.
 *
 * @param {string[]} args
 * @returns {{ site: string, waits: typeof WAITS }}
 */
function readOptions(args) {
  let values;
  try {
    ({ values } = parseArgs({
      args,
      options: {
        "after-deploy": { type: "boolean" },
        "test-url": { type: "string" },
        "test-waits": { type: "string" },
      },
    }));
  } catch {
    throw new CheckError(`An argument is not known.\n${USAGE}`);
  }
  const { "test-url": testUrl, "test-waits": testWaits } = values;
  if (testUrl === undefined) {
    if (testWaits !== undefined) {
      throw new CheckError(`--test-waits needs --test-url.\n${USAGE}`);
    }
    return { site: PRODUCTION, waits: WAITS };
  }

  const url = URL.canParse(testUrl) ? new URL(testUrl) : null;
  if (
    url?.protocol !== "http:" ||
    !["localhost", "127.0.0.1"].includes(url.hostname) ||
    url.username !== "" ||
    url.password !== ""
  ) {
    throw new CheckError(
      `--test-url accepts only an http address of localhost or 127.0.0.1.\n${USAGE}`,
    );
  }
  return { site: url.origin, waits: { ...WAITS, ...readWaits(testWaits) } };
}

/** @param {string | undefined} text */
function readWaits(text = "{}") {
  let waits;
  try {
    waits = JSON.parse(text);
  } catch {
    waits = null;
  }
  const valid =
    typeof waits === "object" &&
    waits !== null &&
    Object.entries(waits).every(
      ([name, ms]) =>
        Object.hasOwn(WAITS, name) && Number.isFinite(ms) && ms > 0,
    );
  if (!valid) {
    throw new CheckError(
      `--test-waits accepts only JSON with ${Object.keys(WAITS).join(", ")}, in ms.\n${USAGE}`,
    );
  }
  return waits;
}

/**
 * Asks for the passphrase. Throws NoPassphrase when there is none.
 *
 * @param {HiddenInput} input
 * @returns {Promise<string>}
 */
async function askPassphrase(input) {
  const passphrase = await input.ask(
    "Passphrase of the site (not shown; Enter alone skips the CPU check): ",
  );
  // After Ctrl+C the input also ends, and that isn't "no passphrase".
  stop.signal.throwIfAborted();
  if (!passphrase) throw new NoPassphrase();
  return passphrase;
}

/** The id of the one active version: figures of two would mix. */
async function findVersion() {
  let versions;
  try {
    versions = activeVersions();
  } catch (error) {
    await seeSignals();
    throw new CheckError(`${error.message.trimEnd()}\n${HELP}`);
  }
  await seeSignals();
  if (versions.length === 0) {
    throw new CheckError("No version of the Worker is active.");
  }
  if (versions.length > 1) {
    throw new CheckError(
      `${versions.length} versions of the Worker are active, so the figures would mix them. Make one version active, then run the check again.`,
    );
  }
  return versions[0];
}

/**
 * Lets a signal arrive that came while a call to Wrangler blocked the process,
 * and stops then. One turn isn't always enough: Node looks for signals before
 * the first one only when it isn't already past that point of its loop.
 */
async function seeSignals() {
  await nextTurn();
  await nextTurn();
  stop.signal.throwIfAborted();
}

/**
 * Sends trial requests until the tail shows one of them. Wrangler doesn't say
 * when the tail is connected, and a new version can need some seconds.
 *
 * @param {{
 *   tail: ReturnType<typeof openTail>,
 *   figures: Map<string, unknown>,
 *   send: (item: string, path: string, options: { signals: AbortSignal[] }) => Promise<Response>,
 *   waits: typeof WAITS,
 * }} run
 */
async function waitForTail({ tail, figures, send, waits }) {
  console.log("Waiting for the live tail of Cloudflare…");
  const phase = new AbortController();
  const trials = [];
  let answers = 0;
  const hasFigure = () =>
    [...figures.keys()].some((item) => item.startsWith("trial-"));
  const isOver = () => hasFigure() || tail.hasEnded();

  const end = performance.now() + waits.tailStart;
  try {
    while (!isOver() && performance.now() < end) {
      const item = itemName("trial", trials.length + 1);
      // The error is handled here: a rejection with no handler would end the
      // process, and the tail would stay open.
      trials.push(
        send(item, "/connexion", { signals: [phase.signal] }).then(
          () => (answers += 1),
          () => {},
        ),
      );
      await waitUntil(
        isOver,
        Math.min(waits.trialEvery, end - performance.now()),
      );
    }
  } finally {
    phase.abort();
    await Promise.all(trials);
  }

  if (hasFigure()) return;
  if (tail.hasEnded()) {
    const { reason, output } = await tail.ended;
    throw new CheckError(
      [`The tail ended: ${reason}`, output.trim(), HELP]
        .filter((text) => text !== "")
        .join("\n"),
    );
  }
  const seconds = waits.tailStart / 1000;
  throw new CheckError(
    answers === 0
      ? `The site does not answer: no trial request got an answer in ${seconds} s.`
      : `The tail showed no request in ${seconds} s, so there are no figures.`,
  );
}

/**
 * Signs in until enough requests count. A 401 before the first success is a
 * wrong passphrase: it doesn't count, and the person types it again. Every
 * other answer counts, also an error: a sign-in that Cloudflare stops is what
 * the check looks for.
 *
 * @param {{
 *   send: (item: string, path: string, options: { form: Record<string, string> }) => Promise<Response>,
 *   waits: typeof WAITS,
 *   input: HiddenInput,
 *   passphrase: string,
 * }} options
 * @returns {Promise<Requests & { cookie: string | null }>} `cookie` is the
 *   session of the first success. Never print it.
 */
async function signIn({ send, waits, input, passphrase }) {
  const { count, status: success } = LINES.find(({ id }) => id === "sign-in");
  /** @type {Requests["sent"]} */
  const sent = [];
  let signedIn = false;
  let cookie = null;
  let wrongTries = 0;

  // Also counts the wrong tries: no two requests may have the same item.
  for (let number = 1; sent.length < count; number++) {
    const item = itemName("sign-in", number);
    let response;
    try {
      response = await send(item, "/connexion", {
        form: { password: passphrase },
      });
    } catch (error) {
      sent.push({ item, status: null });
      return { sent, problem: { text: whyNoAnswer(error, waits) }, cookie };
    }

    if (response.status === 401 && !signedIn) {
      wrongTries += 1;
      if (wrongTries === WRONG_TRIES) {
        throw new CheckError(
          "The passphrase was wrong three times. The CPU was not checked.",
        );
      }
      console.log("Wrong passphrase.");
      passphrase = await askPassphrase(input);
      continue;
    }

    sent.push({ item, status: response.status });
    if (response.status === success && !signedIn) {
      signedIn = true;
      cookie = readSession(response);
      input.close(); // nothing more to ask, so Ctrl+C is a signal again
    }
  }
  return { sent, problem: null, cookie };
}

/**
 * The session cookie of an answer, as a request sends it back.
 *
 * @param {Response} response
 */
function readSession(response) {
  const cookie = response.headers
    .getSetCookie()
    .find((text) => text.startsWith("session="));
  return cookie?.split(";")[0] ?? null;
}

/**
 * Why a request got no answer. Throws at a stop, and for an error that doesn't
 * come from the connection.
 *
 * @param {any} error
 * @param {typeof WAITS} waits
 */
function whyNoAnswer(error, waits) {
  stop.signal.throwIfAborted();
  if (error.name === "TimeoutError") {
    return `no answer in ${waits.request / 1000} s`;
  }
  // `fetch` gives the error of the connection as the cause. Only its code is
  // shown: a message can hold a part of the request.
  if (error instanceof TypeError && error.cause instanceof Error) {
    const { code, name } = /** @type {NodeJS.ErrnoException} */ (error.cause);
    return `the site did not answer (${code ?? name})`;
  }
  throw error;
}

/**
 * The value of X-Cpu-Check-Item, for example `trial-02`.
 *
 * @param {string} id
 * @param {number} number
 */
function itemName(id, number) {
  return `${id}-${String(number).padStart(2, "0")}`;
}

/**
 * Waits until `condition` is true, for at most `limit` ms. Throws at a stop.
 *
 * @param {() => boolean} condition
 * @param {number} limit
 */
async function waitUntil(condition, limit) {
  const end = performance.now() + limit;
  while (!condition()) {
    const left = end - performance.now();
    if (left <= 0) return;
    await wait(Math.min(left, LOOK_EVERY_MS), undefined, {
      signal: stop.signal,
    });
  }
}
