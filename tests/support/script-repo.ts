import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";

/** One call to a fake program, in the order the calls were made. */
export interface FakeCall {
  name: string;
  args: string[];
  localStateDir: string | null;
}

export interface RunOptions {
  env?: Record<string, string>;
  /** Called with all the output so far, each time there's more. */
  onOutput?: (child: ChildProcess, output: string) => void;
  /** The text on stdin, which then ends. Without it, there is no stdin. */
  input?: string;
  /**
   * Only with `input`: stdin stays open after the text, until the script ends,
   * as when a person doesn't answer a question.
   */
  keepInputOpen?: true;
}

export type ScriptRepo = ReturnType<typeof makeScriptRepo>;

/**
 * A temp folder that stands in for the repo, on branch `main` with no commit.
 * The real scripts run with it as their current folder, so they find its
 * `node_modules/.bin/`, `data/` and `.wrangler/`, never the repo's own.
 *
 * `node_modules/.bin/` holds only the fakes that a test adds with `fake()`.
 * `realNodeModules` links the real `node_modules` instead, for tests that run
 * the real Wrangler with `--local`. Never use it when a test can send
 * `--remote`.
 */
export function makeScriptRepo({ realNodeModules = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), "script-repo-"));
  const dir = join(root, "repo");
  const modules = join(dir, "node_modules");
  const pathBin = join(root, "bin");
  const log = join(root, "calls.jsonl");
  mkdirSync(dir);
  mkdirSync(pathBin);
  if (realNodeModules) symlinkSync(resolve("node_modules"), modules);
  else mkdirSync(join(modules, ".bin"), { recursive: true });

  /**
   * The environment every child process runs with. The temp HOME and the
   * made-up keys keep the owner's Cloudflare and AWS logins out of reach,
   * should a real program ever run. Git ignores the machine's own config.
   */
  function env(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
    const inherited = { ...process.env };
    for (const name of Object.keys(inherited)) {
      if (/^(AWS|CLOUDFLARE|CF|WRANGLER)_|^LOCAL_STATE_DIR$/.test(name)) {
        delete inherited[name];
      }
    }
    return {
      ...inherited,
      PATH: pathBin + delimiter + process.env.PATH,
      HOME: root,
      XDG_CONFIG_HOME: join(root, ".config"),
      CLOUDFLARE_API_TOKEN: "made-up-not-a-real-token",
      WRANGLER_SEND_METRICS: "false",
      AWS_ACCESS_KEY_ID: "made-up-not-a-real-key",
      AWS_SECRET_ACCESS_KEY: "made-up-not-a-real-secret",
      AWS_CONFIG_FILE: "/dev/null",
      AWS_SHARED_CREDENTIALS_FILE: "/dev/null",
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_NAME: "Test",
      GIT_AUTHOR_EMAIL: "test@example.com",
      GIT_COMMITTER_NAME: "Test",
      GIT_COMMITTER_EMAIL: "test@example.com",
      ...extra,
    };
  }

  function git(...args: string[]): string {
    return execFileSync("git", args, {
      cwd: dir,
      env: env(),
      encoding: "utf8",
      stdio: "pipe",
    });
  }

  function writeFake(folder: string, name: string, body: string) {
    writeFileSync(
      join(folder, name),
      `#!${process.execPath}
const args = process.argv.slice(2);
require("node:fs").appendFileSync(${JSON.stringify(log)}, JSON.stringify({
  name: ${JSON.stringify(name)},
  args,
  localStateDir: process.env.LOCAL_STATE_DIR ?? null,
}) + "\\n");
${body}
`,
      { mode: 0o755 },
    );
  }

  /** Adds a fake to `node_modules/.bin/`. `body` is CommonJS, with `args`. */
  function fake(name: string, body = "") {
    if (realNodeModules) throw new Error("This repo has the real programs");
    writeFake(join(modules, ".bin"), name, body);
  }

  /** The same, for a program that scripts look up on PATH. */
  function fakeOnPath(name: string, body = "") {
    writeFake(pathBin, name, body);
  }

  /** The calls to the fakes so far; only those to `name`, if given. */
  function calls(name?: string): FakeCall[] {
    if (!existsSync(log)) return [];
    return readFileSync(log, "utf8")
      .trimEnd()
      .split("\n")
      .map((line) => JSON.parse(line) as FakeCall)
      .filter((call) => name === undefined || call.name === name);
  }

  /** Copies a file or folder of the real repo, for example `migrations`. */
  function copy(path: string) {
    cpSync(resolve(path), join(dir, path), { recursive: true });
  }

  function node(args: string[], options: RunOptions = {}) {
    return new Promise<{ status: number | null; output: string }>(
      (done, failed) => {
        const child = spawn(process.execPath, args, {
          cwd: dir,
          env: env(options.env),
          stdio: [
            options.input === undefined ? "ignore" : "pipe",
            "pipe",
            "pipe",
          ],
        });
        child.stdin?.on("error", (error: NodeJS.ErrnoException) => {
          // The script can end before it reads all the text.
          if (error.code !== "EPIPE") failed(error);
        });
        if (options.keepInputOpen) child.stdin?.write(options.input ?? "");
        else child.stdin?.end(options.input);
        let output = "";
        const collect = (chunk: Buffer) => {
          output += chunk.toString();
          options.onOutput?.(child, output);
        };
        child.stdout!.on("data", collect);
        child.stderr!.on("data", collect);
        child.on("error", failed);
        child.on("close", (status) => done({ status, output }));
      },
    );
  }

  /** Runs one of the repo's scripts, for example `run("dev.mjs", ["real"])`. */
  function run(script: string, args: string[] = [], options?: RunOptions) {
    return node([resolve("scripts", script), ...args], options);
  }

  /** Runs a piece of ES module code, which can import from `scripts/`. */
  function evaluate(code: string, options?: RunOptions) {
    return node(["--input-type=module", "--eval", code], options);
  }

  git("init", "-q", "-b", "main");

  return {
    dir,
    git,
    fake,
    fakeOnPath,
    calls,
    copy,
    run,
    evaluate,
    remove: () => rmSync(root, { recursive: true, force: true }),
  };
}
