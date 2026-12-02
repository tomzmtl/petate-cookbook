// Sets the owner's passphrase.
//   npm run auth:set-password -- --local    writes OWNER_PASSWORD_HASH to .dev.vars
//   npm run auth:set-password -- --remote   pipes it to `wrangler secret put`
// The passphrase is read twice with hidden input. The hash is never printed
// and never written anywhere else.

import { execFileSync, spawn } from "node:child_process";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { passphraseProblem } from "../src/lib/server/auth/passphrase.ts";
import {
  DEFAULT_ITERATIONS,
  hashPassword,
} from "../src/lib/server/auth/password.ts";
import { setDevVar } from "./lib/dev-vars.mjs";

const KEY = "OWNER_PASSWORD_HASH";
const DEV_VARS = ".dev.vars";

const target = process.argv.includes("--remote")
  ? "remote"
  : process.argv.includes("--local")
    ? "local"
    : null;
if (
  target === null ||
  process.argv.includes("--local") === process.argv.includes("--remote")
) {
  fail("Pass exactly one of --local or --remote.");
}

const [first, second] = await askHidden([
  "Passphrase (at least 5 words, 25 characters): ",
  "Same passphrase again: ",
]);
if (first !== second)
  fail("The two passphrases don't match. Nothing was written.");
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
    answers.push(value);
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
