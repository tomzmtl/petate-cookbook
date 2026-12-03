import { execFileSync, spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { pbkdf2Sync, timingSafeEqual } from "node:crypto";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// Runs the real script from a temp folder that stands in for the repo, with a
// fake `npx` first on PATH in place of Wrangler. Every value here is made up;
// nothing reads or writes the repo's own .dev.vars.
const SCRIPT = resolve("scripts/set-password.mjs");
const PASSPHRASE = "sel poivre thym laurier romarin";
const OTHER_LINES = "SESSION_SECRET='made-up-session-secret'\nOTHER='1'\n";
const HASH_PATTERN = /pbkdf2\$\d+\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+/;

let root: string;
let repo: string;
let npxLog: string;
let fakeBin: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "set-password-"));
  repo = join(root, "repo");
  npxLog = join(root, "npx-log");
  fakeBin = join(root, "bin");
  mkdirSync(repo);
  mkdirSync(npxLog);
  mkdirSync(fakeBin);
  // Records what the script hands to `npx wrangler secret put`.
  writeFileSync(
    join(fakeBin, "npx"),
    '#!/bin/sh\nprintf \'%s\\n\' "$*" > "$NPX_LOG/args"\ncat > "$NPX_LOG/stdin"\n',
    { mode: 0o755 },
  );
  execFileSync("git", ["init", "-q"], { cwd: repo, env: isolatedEnv() });
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

/**
 * The environment every child process runs with. The fake `npx` comes first
 * on PATH. In case it couldn't run and the real one were found instead, the
 * made-up API token and the temp HOME keep the owner's Cloudflare login out
 * of reach. Git ignores the machine's own config, so a global ignore file
 * can't hide a missing .gitignore entry.
 */
function isolatedEnv(): NodeJS.ProcessEnv {
  return {
    ...process.env,
    PATH: fakeBin + delimiter + process.env.PATH,
    NPX_LOG: npxLog,
    CLOUDFLARE_API_TOKEN: "made-up-not-a-real-token",
    HOME: root,
    XDG_CONFIG_HOME: join(root, ".config"),
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
  };
}

function gitignoreDevVars() {
  writeFileSync(join(repo, ".gitignore"), ".dev.vars\n");
}

function devVarsPath() {
  return join(repo, ".dev.vars");
}

function runScript(args: string[], input = "") {
  const result = spawnSync(process.execPath, [SCRIPT, ...args], {
    cwd: repo,
    input,
    encoding: "utf8",
    env: isolatedEnv(),
  });
  return { ...result, output: result.stdout + result.stderr };
}

/**
 * Whether `stored` (pbkdf2$<iterations>$<salt>$<hash>) is the hash of
 * `passphrase`. Recomputed with node:crypto: the app's verifyPassword needs
 * workerd, and an independent check is worth having anyway.
 */
function matches(passphrase: string, stored: string): boolean {
  const [algorithm, iterations, salt, hash] = stored.split("$");
  expect(algorithm).toBe("pbkdf2");
  const expected = Buffer.from(hash, "base64");
  const actual = pbkdf2Sync(
    passphrase.normalize("NFKC"),
    Buffer.from(salt, "base64"),
    Number(iterations),
    expected.length,
    "sha256",
  );
  return timingSafeEqual(actual, expected);
}

function storedHash(devVars: string): string {
  const line = devVars
    .split("\n")
    .find((l) => l.startsWith("OWNER_PASSWORD_HASH="));
  expect(line, "OWNER_PASSWORD_HASH line").toBeDefined();
  return line!.slice("OWNER_PASSWORD_HASH='".length, -1);
}

function npxWasCalled() {
  return existsSync(join(npxLog, "args"));
}

describe("set-password --local", () => {
  it("writes the hash to .dev.vars, keeping the other lines, readable by the owner only", async () => {
    gitignoreDevVars();
    writeFileSync(devVarsPath(), OTHER_LINES, { mode: 0o644 });

    const result = runScript(["--local"], `${PASSPHRASE}\n${PASSPHRASE}\n`);

    expect(result.status, result.output).toBe(0);
    const devVars = readFileSync(devVarsPath(), "utf8");
    expect(devVars.startsWith(OTHER_LINES)).toBe(true);
    expect(statSync(devVarsPath()).mode & 0o777).toBe(0o600);
    expect(matches(PASSPHRASE, storedHash(devVars))).toBe(true);
    expect(result.output).not.toMatch(HASH_PATTERN);
  });

  it("drops spaces typed around the passphrase, so the iPad can match it", async () => {
    gitignoreDevVars();

    const result = runScript(
      ["--local"],
      `  ${PASSPHRASE} \n${PASSPHRASE}  \n`,
    );

    expect(result.status, result.output).toBe(0);
    const hash = storedHash(readFileSync(devVarsPath(), "utf8"));
    expect(matches(PASSPHRASE, hash)).toBe(true);
  });
});

describe("set-password --remote", () => {
  it("pipes the hash to wrangler secret put, and never prints it", async () => {
    const result = runScript(["--remote"], `${PASSPHRASE}\n${PASSPHRASE}\n`);

    expect(result.status, result.output).toBe(0);
    expect(readFileSync(join(npxLog, "args"), "utf8")).toBe(
      "wrangler secret put OWNER_PASSWORD_HASH\n",
    );
    const piped = readFileSync(join(npxLog, "stdin"), "utf8");
    expect(matches(PASSPHRASE, piped)).toBe(true);
    expect(result.output).not.toContain(piped);
    expect(result.output).not.toMatch(HASH_PATTERN);
    expect(existsSync(devVarsPath())).toBe(false);
  });

  it("fails when Wrangler fails, instead of saying the secret was sent", () => {
    writeFileSync(
      join(fakeBin, "npx"),
      '#!/bin/sh\ncat > /dev/null\necho "made-up wrangler failure" >&2\nexit 1\n',
    );

    const result = runScript(["--remote"], `${PASSPHRASE}\n${PASSPHRASE}\n`);

    expect(result.status).not.toBe(0);
    expect(result.output).toContain("made-up wrangler failure");
    expect(result.output).not.toContain("sent to Wrangler");
    expect(result.output).not.toContain("signed out");
    expect(result.output).not.toMatch(HASH_PATTERN);
  });
});

describe("set-password refusals write nothing", () => {
  it.each([
    [
      "the two entries differ (--local)",
      ["--local"],
      `${PASSPHRASE}\nsel poivre thym laurier sauge\n`,
      "don't match",
    ],
    [
      "the two entries differ (--remote)",
      ["--remote"],
      `${PASSPHRASE}\nsel poivre thym laurier sauge\n`,
      "don't match",
    ],
    [
      "the passphrase is weak (--local)",
      ["--local"],
      "trop court\ntrop court\n",
      "Too weak",
    ],
    [
      "the passphrase is weak (--remote)",
      ["--remote"],
      "trop court\ntrop court\n",
      "Too weak",
    ],
    ["neither --local nor --remote", [], "", "exactly one"],
    ["both --local and --remote", ["--local", "--remote"], "", "exactly one"],
  ])("when %s", (_, args, input, message) => {
    gitignoreDevVars();
    writeFileSync(devVarsPath(), OTHER_LINES);

    const result = runScript(args, input);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain(message);
    expect(readFileSync(devVarsPath(), "utf8")).toBe(OTHER_LINES);
    expect(npxWasCalled()).toBe(false);
  });

  it("when .dev.vars isn't gitignored", () => {
    const result = runScript(["--local"], `${PASSPHRASE}\n${PASSPHRASE}\n`);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("isn't gitignored");
    expect(existsSync(devVarsPath())).toBe(false);
  });
});

describe("set-password --generate", () => {
  /**
   * Starts the script and answers the confirmation with `answer(shown)`.
   * Gives up after 4 s, so a changed prompt fails with the output so far.
   */
  function runGenerate(answer: (shown: string) => string) {
    return new Promise<{
      status: number | null;
      output: string;
      shown: string;
    }>((done) => {
      const child = spawn(process.execPath, [SCRIPT, "--local", "--generate"], {
        cwd: repo,
        env: isolatedEnv(),
      });
      let output = "";
      let shown = "";
      const timer = setTimeout(() => {
        output += "\n[test: no passphrase prompt after 4 s]";
        child.kill();
      }, 4000);
      const collect = (chunk: Buffer) => {
        output += chunk.toString();
        const match = output.match(/only this once\):\n\n {4}(.+)\n/);
        if (match && shown === "") {
          shown = match[1];
          child.stdin.end(answer(shown) + "\n");
        }
      };
      child.stdout.on("data", collect);
      child.stderr.on("data", collect);
      child.on("close", (status) => {
        clearTimeout(timer);
        done({ status, output, shown });
      });
    });
  }

  it("shows six words and stores them once typed back", async () => {
    gitignoreDevVars();

    const result = await runGenerate((shown) => shown);

    expect(result.status, result.output).toBe(0);
    expect(result.shown.split(" ")).toHaveLength(6);
    const hash = storedHash(readFileSync(devVarsPath(), "utf8"));
    expect(matches(result.shown, hash)).toBe(true);
  });

  it("refuses a confirmation that doesn't match", async () => {
    gitignoreDevVars();

    const result = await runGenerate((shown) => shown + " sel");

    expect(result.status).toBe(1);
    expect(result.output).toContain("doesn't match");
    expect(existsSync(devVarsPath())).toBe(false);
  });
});
