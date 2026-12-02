// Sets the owner's passphrase.
//   npm run auth:set-password -- --local    writes OWNER_PASSWORD_HASH to .dev.vars
//   npm run auth:set-password -- --remote   pipes it to `wrangler secret put`
// Add --generate to have six random words chosen for you (recommended): the
// passphrase is the site's only real defence, and people are bad at random.
// Otherwise the passphrase is typed twice with hidden input. Spaces typed
// around an entry are dropped. The hash is never printed and never written
// anywhere else.

import { execFileSync, spawn } from "node:child_process";
import { randomInt } from "node:crypto";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { passphraseProblem } from "../src/lib/server/auth/passphrase.ts";
import {
  DEFAULT_ITERATIONS,
  hashPassword,
} from "../src/lib/server/auth/password.ts";
import { setDevVar } from "./lib/dev-vars.mjs";
import {
  generatePassphrase,
  parseWordList,
} from "./lib/generate-passphrase.mjs";

const KEY = "OWNER_PASSWORD_HASH";
const DEV_VARS = ".dev.vars";
const WORD_LIST = new URL("./lib/eff-large-wordlist.txt", import.meta.url);
const GENERATED_WORDS = 6; // 6 of 7,776 words: about 77 bits

const flags = new Set(process.argv.slice(2));
if (flags.has("--local") === flags.has("--remote")) {
  fail(
    "Pass exactly one of --local or --remote (and --generate to have a passphrase chosen for you).",
  );
}
const target = flags.has("--local") ? "local" : "remote";

const first = flags.has("--generate")
  ? await generateAndConfirm()
  : await askTwice();
const problem = passphraseProblem(first);
if (problem !== null) {
  fail(`Too weak: ${problem} Nothing was written.`);
}

const hash = await hashPassword(first, DEFAULT_ITERATIONS);

if (target === "local") {
  if (!isGitIgnored(DEV_VARS))
    fail(`${DEV_VARS} isn't gitignored. Nothing was written.`);
  const before = existsSync(DEV_VARS) ? readFileSync(DEV_VARS, "utf8") : "";
  writeFileSync(DEV_VARS, setDevVar(before, KEY, hash), { mode: 0o600 });
  chmodSync(DEV_VARS, 0o600); // `mode` only applies when the file is created
  console.log(
    `${KEY} written to ${DEV_VARS} (${DEFAULT_ITERATIONS} iterations).`,
  );
  console.log("Restart `npm run dev`; local sessions are signed out.");
} else {
  await putSecret(hash);
  console.log(`${KEY} sent to Wrangler (${DEFAULT_ITERATIONS} iterations).`);
  console.log("Every device is now signed out and has to sign in again.");
}

async function askTwice() {
  console.log(
    "Tip: add --generate to get six random words; a phrase you make up is easier to guess.",
  );
  const [first, second] = await askHidden([
    "Passphrase (at least 5 randomly chosen words, 25 characters): ",
    "Same passphrase again: ",
  ]);
  if (first !== second) {
    fail("The two passphrases don't match. Nothing was written.");
  }
  return first;
}

/** Shows a new random passphrase once, then has the owner type it back. */
async function generateAndConfirm() {
  const words = parseWordList(readFileSync(WORD_LIST, "utf8"));
  if (new Set(words).size !== 7776) {
    fail("The word list is incomplete. Nothing was written.");
  }
  const passphrase = generatePassphrase(
    words,
    GENERATED_WORDS,
    randomInt,
    (candidate) => passphraseProblem(candidate) === null,
  );
  console.log(
    `\nYour new passphrase (it is shown only this once):\n\n    ${passphrase}\n\n` +
      "Save it in your password manager or write it down, then clear this terminal.\n",
  );
  const [typed] = await askHidden(["Type it to confirm you have it: "]);
  if (typed !== passphrase) {
    fail("That doesn't match the passphrase above. Nothing was written.");
  }
  return passphrase;
}

/** Reads one line per prompt without echoing what's typed. */
async function askHidden(prompts) {
  let muted = false;
  const output = new Writable({
    write(chunk, encoding, done) {
      if (!muted) process.stdout.write(chunk, encoding);
      done();
    },
  });
  const rl = createInterface({
    input: process.stdin,
    output,
    terminal: process.stdin.isTTY,
  });
  // The line iterator buffers input, so piped lines aren't lost between prompts.
  const lines = rl[Symbol.asyncIterator]();
  const answers = [];
  for (const prompt of prompts) {
    process.stdout.write(prompt);
    muted = true;
    const { value, done } = await lines.next();
    muted = false;
    process.stdout.write("\n");
    if (done) fail("No input. Nothing was written.");
    // A stray space typed here would end up in the hash, and the owner would
    // never type it again on the iPad.
    answers.push(value.trim());
  }
  rl.close();
  return answers;
}

function isGitIgnored(path) {
  try {
    execFileSync("git", ["check-ignore", "-q", path]);
    return true;
  } catch {
    return false;
  }
}

function putSecret(value) {
  return new Promise((resolve, reject) => {
    const child = spawn("npx", ["wrangler", "secret", "put", KEY], {
      stdio: ["pipe", "inherit", "inherit"],
    });
    child.on("error", reject);
    child.on("exit", (code) =>
      code === 0
        ? resolve()
        : reject(new Error(`wrangler exited with ${code}`)),
    );
    child.stdin.end(value);
  });
}

function fail(message) {
  console.error(message);
  process.exit(1);
}
