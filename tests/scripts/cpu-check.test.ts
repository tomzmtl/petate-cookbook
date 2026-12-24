import type { ChildProcess } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import {
  fakeCloudflare,
  PASSPHRASE,
  SESSION,
  VERSION,
  type CloudflareOptions,
  type FakeCloudflare,
} from "../support/fake-cloudflare";
import { PLAN_FILE, REMOTE_FILE } from "../support/fake-wrangler.mjs";
import {
  makeScriptRepo,
  type RunOptions,
  type ScriptRepo,
} from "../support/script-repo";

// Runs the real command with a fake Wrangler and a fake site on this computer.
// Nothing goes to Cloudflare: `fetch` refuses all other hosts, also when a test
// gives no --test-url.
const ONLY_LOCAL = pathToFileURL(
  resolve("tests/support/only-local-fetch.mjs"),
).href;

// Many short processes for each test: slow beside the other test files.
const OPTIONS = { concurrent: true, timeout: 30_000 };
const WAITS = {
  version: 10_000,
  trialEvery: 100,
  tailStart: 15_000,
  request: 10_000,
  pause: 1,
  late: 5_000,
  stop: 5_000,
};

const QUESTION = "Passphrase";
const NO_PASSPHRASE =
  "The CPU was not checked: there was no passphrase. To check it: npm run cpu:check";
const IN_PRODUCTION =
  "The new version is already in production. Only the CPU check failed or did not finish.";
// In a test with no `production()`, the reads of the recipe and of the product
// fail, and the other lines are OK.
const REPORT_END = "9 lines: 3 not measured.";
const STOPPED = "The CPU check was stopped.";
const HELP = "npx wrangler whoami";
const MODES: [string, string[]][] = [
  ["alone", []],
  ["after a deployment", ["--after-deploy"]],
];

/** Rows of production: a recipe for each number, with that many ingredients. */
function recipes(ingredients: Record<string, number>, draft = 1) {
  return Object.entries(ingredients)
    .map(
      ([id, count]) =>
        `INSERT INTO recipes (id, slug, name, name_key, draft, created_at, updated_at)
           VALUES ('${id}', 'slug-${id}', '${id}', '${id}', ${draft}, 1, 1);` +
        Array.from(
          { length: count },
          (_, i) =>
            `INSERT INTO recipe_ingredients (id, recipe_id, position, label)
               VALUES ('${id}-${i}', '${id}', ${i}, 'sel');`,
        ).join(""),
    )
    .join("");
}

/** The same for the products, with that many variants. */
function products(variants: Record<string, number>) {
  return Object.entries(variants)
    .map(
      ([id, count]) =>
        `INSERT INTO products (id, name, unique_key, name_key, position, created_at, updated_at)
           VALUES ('${id}', '${id}', '${id}', '${id}', '${id}', 1, 1);` +
        Array.from(
          { length: count },
          (_, i) =>
            `INSERT INTO product_variants (id, product_id, name, unique_key, name_key, position, created_at, updated_at)
               VALUES ('${id}-${i}', '${id}', '${i}', '${i}', '${i}', ${i}, 1, 1);`,
        ).join(""),
    )
    .join("");
}

const ROWS = recipes({ r1: 1 }) + products({ p1: 1 });

/** The pages with that recipe and product, in the order of the report. */
const PAGES: [id: string, name: string, path: string][] = [
  ["connexion", "/connexion", "/connexion"],
  ["accueil", "/", "/"],
  ["recette", "A recipe", "/recettes/slug-r1"],
  ["liste", "/liste", "/liste"],
  ["inventaire", "/inventaire", "/inventaire"],
  ["produit", "A product", "/inventaire/p1"],
  ["editeur", "/editeur", "/editeur"],
  ["recette-editeur", "A saved recipe in the editor", "/editeur/r1"],
];
/** Whether an item is a request of this line. */
const isOf = (id: string, item: string) => item.replace(/-\d+$/, "") === id;

const repos: ScriptRepo[] = [];
const clouds: FakeCloudflare[] = [];
afterAll(async () => {
  for (const cloud of clouds) await cloud.close();
  repos.forEach((repo) => repo.remove());
});

/** The row of one line of the report, with the reasons under it. */
function reportRow(output: string, name: string) {
  const lines = output.split("\n");
  const start = lines.findIndex((line) => line.startsWith(`${name} `));
  expect(start, output).toBeGreaterThan(-1);
  const next = lines.findIndex((l, i) => i > start && !l.startsWith("  "));
  return lines.slice(start, next).join("\n");
}

const lastLine = (output: string) => output.trimEnd().split("\n").at(-1);

// Makes the output of the command look like a terminal.
const TERMINAL = "data:text/javascript,process.stdout.isTTY=true";

interface RunCommandOptions extends Omit<RunOptions, "env"> {
  terminal?: true;
}

interface CheckOptions extends RunCommandOptions {
  waits?: Partial<typeof WAITS>;
}

/** A repo, a site and a tail of its own for each test. */
async function setUp(options?: CloudflareOptions) {
  const repo = makeScriptRepo();
  repos.push(repo);
  const cloud = await fakeCloudflare(repo, options);
  clouds.push(cloud);

  /** Runs the command with exactly these arguments. */
  async function run(args: string[], options: RunCommandOptions = {}) {
    const { terminal, ...rest } = options;
    const imports = [ONLY_LOCAL, ...(terminal ? [TERMINAL] : [])];
    const result = await repo.run("cpu-check.mjs", args, {
      ...rest,
      env: { NODE_OPTIONS: imports.map((i) => `--import=${i}`).join(" ") },
    });
    // In no output of any test.
    expect(result.output).not.toContain(PASSPHRASE);
    expect(result.output).not.toContain(SESSION);
    expect(result.output).not.toContain("only-local-fetch refused");
    return result;
  }

  /** Runs it against the fake site, with the correct passphrase. */
  function check(args: string[] = [], options: CheckOptions = {}) {
    const { waits, ...rest } = options;
    return run(
      [
        ...["--test-url", cloud.url],
        ...["--test-waits", JSON.stringify({ ...WAITS, ...waits })],
        ...args,
      ],
      { input: `${PASSPHRASE}\n`, ...rest },
    );
  }

  /** Makes the database of production, with the rows of this SQL. */
  function production(rows = ROWS) {
    const db = new DatabaseSync(join(repo.dir, REMOTE_FILE));
    const files = readdirSync("migrations").filter((f) => f.endsWith(".sql"));
    for (const file of files.sort()) {
      db.exec(readFileSync(join("migrations", file), "utf8"));
    }
    db.exec(rows);
    db.close();
  }

  /** What goes wrong in the calls to the database: see fake-wrangler.mjs. */
  function plan(content: object) {
    writeFileSync(join(repo.dir, PLAN_FILE), JSON.stringify(content));
  }

  /** The statement of each read of the database. */
  const reads = () =>
    repo
      .calls()
      .filter(({ args }) => args[0] === "d1")
      .map(({ args }) => args[args.indexOf("--command") + 1]);

  /** The calls to Wrangler that start a tail. */
  const tails = () => repo.calls().filter((call) => call.args[0] === "tail");

  /** The tail got exactly one SIGINT, and is gone. */
  function expectTailStopped() {
    expect(tails()).toHaveLength(1);
    expect(cloud.tailSignals()).toEqual(["SIGINT"]);
    expect(cloud.tailRuns()).toBe(false);
  }

  /** The sign-ins that the site got, in order. */
  const signIns = () => cloud.requests.filter((r) => r.method === "POST");

  return {
    ...{ repo, cloud, run, check, production, plan },
    ...{ reads, tails, signIns, expectTailStopped },
  };
}

it("lets no request of these tests leave this computer", async () => {
  const { repo } = await setUp();

  const { status, output } = await repo.evaluate(
    `await fetch("https://example.com/");`,
    { env: { NODE_OPTIONS: `--import=${ONLY_LOCAL}` } },
  );

  expect(status).toBe(1);
  expect(output).toContain("only-local-fetch refused example.com");
});

describe("with no passphrase", OPTIONS, () => {
  describe.each(MODES)("%s", OPTIONS, (_, flags) => {
    const status = flags.length > 0 ? 0 : 1;

    it("doesn't check when no person is at the keyboard", async () => {
      const { repo, cloud, run } = await setUp();

      // Also when a pipe gives one: production accepts only a terminal.
      for (const input of [undefined, `${PASSPHRASE}\n`]) {
        const result = await run(flags, { input });

        expect(result).toEqual({ status, output: `${NO_PASSPHRASE}\n` });
      }
      expect(repo.calls()).toEqual([]);
      expect(cloud.requests).toEqual([]);
    });

    it.each([
      ["an empty line", "\n"],
      ["only spaces", "  \n"],
      ["the end of the input", ""],
    ])("doesn't check after %s", async (_, input) => {
      const { repo, cloud, check } = await setUp();

      const result = await check(flags, { input });

      expect(result.status, result.output).toBe(status);
      expect(result.output).toContain(QUESTION);
      expect(result.output).toContain(NO_PASSPHRASE);
      expect(result.output).not.toContain(IN_PRODUCTION);
      expect(repo.calls()).toEqual([]);
      expect(cloud.requests).toEqual([]);
    });
  });
});

describe("the arguments", OPTIONS, () => {
  const LOCAL = ["--test-url", "http://localhost:1"];

  it.each([
    ["https", ["--test-url", "https://localhost"]],
    ["another host", ["--test-url", "http://example.com"]],
    ["a longer host", ["--test-url", "http://localhost.example.com"]],
    ["a user name", ["--test-url", "http://localhost@example.com"]],
    ["a local user name", ["--test-url", "http://me@localhost"]],
    ["a password", ["--test-url", "http://:made-up@localhost"]],
    ["no address", ["--test-url", "localhost"]],
    ["an empty address", ["--test-url", ""]],
    ["waits without --test-url", ["--test-waits", "{}"]],
    ["waits that aren't JSON", [...LOCAL, "--test-waits", "{"]],
    ["waits that aren't an object", [...LOCAL, "--test-waits", "null"]],
    ["an unknown wait", [...LOCAL, "--test-waits", '{"other":1}']],
    ["a wait of 0", [...LOCAL, "--test-waits", '{"late":0}']],
    ["a wait that is a text", [...LOCAL, "--test-waits", '{"late":"5"}']],
    ["an unknown flag", ["--made-up"]],
    ["a word", [PASSPHRASE]],
  ])("refuses %s before the question", async (_, args) => {
    const { repo, cloud, run } = await setUp();

    const result = await run(args, { input: `${PASSPHRASE}\n` });

    expect(result.status).toBe(1);
    expect(result.output).toContain("Usage:");
    expect(result.output).not.toContain(QUESTION);
    // The message doesn't repeat what was typed.
    expect(result.output).not.toMatch(/example\.com|made-up/);
    expect(repo.calls()).toEqual([]);
    expect(cloud.requests).toEqual([]);
  });
});

describe("up to the first figure", OPTIONS, () => {
  it("tails the active version, and finds its own trial request", async () => {
    const { repo, cloud, check, expectTailStopped } = await setUp();

    const result = await check();

    const [deployments, tail, ...others] = repo
      .calls("wrangler")
      .filter(({ args }) => args[0] !== "d1");
    expect(deployments.args).toEqual(["deployments", "status", "--json"]);
    expect(others).toEqual([]);
    const trials = cloud.requests.filter((r) => isOf("trial", r.item));
    const run = trials[0].headers["x-cpu-check-run"];
    expect(run).toMatch(/^[a-z0-9]{12}$/);
    expect(tail.args).toEqual([
      ...["tail", "--format", "json", "--version-id", VERSION],
      ...["--header", `X-Cpu-Check-Run:${run}`],
    ]);
    for (const request of cloud.requests) {
      expect(request.headers["x-cpu-check-run"]).toBe(run);
    }
    trials.forEach((request, i) => {
      expect(request.path).toBe("/connexion");
      expect(request.headers.cookie).toBeUndefined();
      expect(request.item).toBe(`trial-${String(i + 1).padStart(2, "0")}`);
    });

    expect(result.status, result.output).toBe(1);
    expect(result.output.trimEnd().split("\n").at(-1)).toBe(REPORT_END);
    expect(result.output).not.toContain(IN_PRODUCTION);
    expectTailStopped();
  });

  it("uses only the origin of the test address", async () => {
    const { cloud, check } = await setUp();

    await check(["--test-url", `${cloud.url}/other?a=1`]);

    expect(cloud.requests[0].path).toBe("/connexion");
  });

  it("continues when only a later trial request has a figure, also with no CPU time", async () => {
    const { check, cloud, expectTailStopped } = await setUp({
      event: ({ item }) =>
        !item.startsWith("trial-")
          ? undefined
          : item < "trial-04"
            ? "lost"
            : { cpuTime: null },
    });

    const result = await check();

    expect(result.output).toContain(REPORT_END);
    expect(cloud.requests.length).toBeGreaterThanOrEqual(4);
    expectTailStopped();
  });

  it("doesn't count the events of other visits", async () => {
    const { check, cloud, expectTailStopped } = await setUp({
      event: () => "lost",
    });
    const running = check([], { waits: { tailStart: 3000 } });
    await cloud.tailConnected;
    const other = { method: "GET", path: "/other-visit" };
    cloud.print(cloud.eventText({ ...other, headers: {} }, 200));
    const headers = {
      "x-cpu-check-run": "zzzzzzzzzzzz",
      "x-cpu-check-item": "trial-01",
    };
    cloud.print(cloud.eventText({ ...other, headers }, 200));

    const result = await running;

    expect(result.status).toBe(1);
    expect(result.output).toContain("The tail showed no request");
    expect(result.output).not.toContain("other-visit");
    expectTailStopped();
  });

  it("closes a trial request that never gets an answer, and continues", async () => {
    const { check, cloud, expectTailStopped } = await setUp({
      answer: ({ item }) => (item === "trial-01" ? "never" : undefined),
    });

    const result = await check();

    expect(result.output).toContain(REPORT_END);
    expect(cloud.requests[0]).toMatchObject({ item: "trial-01", closed: true });
    expectTailStopped();
  });

  it("continues after the time limit of a trial request", async () => {
    const { check, cloud, expectTailStopped } = await setUp({
      answer: ({ item }) => (item === "trial-01" ? "never" : undefined),
      event: ({ item }) =>
        item.startsWith("trial-") && item < "trial-16" ? "lost" : undefined,
    });

    // The first request ends by its limit, long before the first figure.
    const result = await check([], { waits: { request: 1000 } });

    expect(result.output).toContain(REPORT_END);
    expect(cloud.requests[0].closed).toBe(true);
    expectTailStopped();
  });

  it("warns when it had to end the tail by force", async () => {
    const { check, cloud } = await setUp({ ignoreSigint: true });

    const result = await check([], { waits: { stop: 300 } });

    expect(result.output).toContain("live session can stay open");
    expect(result.output).toContain(REPORT_END);
    expect(cloud.tailSignals()).toEqual(["SIGINT"]);
    await expect.poll(() => cloud.tailRuns()).toBe(false);
  });
});

describe("the sign-ins", OPTIONS, () => {
  const WRONG = "poivre sel";
  const WRONG_TRY = "Wrong passphrase.";

  const signInRow = (output: string) => reportRow(output, "Sign-in");
  const questions = (output: string) => output.split(QUESTION).length - 1;
  const items = (count: number) =>
    Array.from(
      { length: count },
      (_, i) => `sign-in-${String(i + 1).padStart(2, "0")}`,
    );

  it("signs in ten times, with one question", async () => {
    const { cloud, check, signIns, expectTailStopped } = await setUp();

    const { output } = await check();

    expect(signInRow(output)).toMatch(
      /^Sign-in +OK +median 2 ms +highest 2 ms +10 of 10 figures$/,
    );
    expect(questions(output)).toBe(1);
    expect(output).not.toContain(WRONG_TRY);
    expect(signIns().map((r) => r.item)).toEqual(items(10));
    for (const { path, headers, body } of signIns()) {
      expect(path).toBe("/connexion");
      expect(headers.origin).toBe(cloud.url);
      expect(headers["content-type"]).toMatch(
        /^application\/x-www-form-urlencoded/,
      );
      expect(headers.cookie).toBeUndefined();
      expect([...new URLSearchParams(body)]).toEqual([
        ["password", PASSPHRASE],
      ]);
    }
    // The trial phase is over before the first sign-in, and the pages come last.
    const start = cloud.requests.indexOf(signIns()[0]);
    expect(cloud.requests.slice(start, start + 10)).toEqual(signIns());
    expect(
      cloud.requests.slice(0, start).every((r) => isOf("trial", r.item)),
    ).toBe(true);
    expectTailStopped();
  });

  it("asks again after a wrong passphrase, which doesn't count", async () => {
    const { check, signIns } = await setUp();

    const { output } = await check([], { input: `${WRONG}\n${PASSPHRASE}\n` });

    expect(signInRow(output)).toMatch(/ OK .*10 of 10 figures$/);
    expect(questions(output)).toBe(2);
    expect(output.split(WRONG_TRY)).toHaveLength(2);
    expect(output).not.toContain(WRONG);
    expect(signIns().map((r) => r.item)).toEqual(items(11));
  });

  it("gives the site the text as it was typed, without the spaces around it", async () => {
    const { check, signIns } = await setUp();
    const typed = "thé & crème + 100% sel=ok";

    const { output } = await check([], {
      input: `  ${typed} \n${PASSPHRASE}\n`,
    });

    const sent = new URLSearchParams(signIns()[0].body);
    expect([...sent]).toEqual([["password", typed]]);
    expect(output).not.toContain(typed);
  });

  describe.each(MODES)("%s", OPTIONS, (_, flags) => {
    it("stops after three wrong tries", async () => {
      const { check, signIns, expectTailStopped } = await setUp();

      // The fourth line is correct, but there is no fourth try.
      const { status, output } = await check(flags, {
        input: `${WRONG}\n${WRONG}\n${WRONG}\n${PASSPHRASE}\n`,
      });

      expect(status).toBe(1);
      expect(output).toContain(
        "The passphrase was wrong three times. The CPU was not checked.",
      );
      expect(output.includes(IN_PRODUCTION)).toBe(flags.length > 0);
      expect(output).not.toContain("9 lines");
      expect(questions(output)).toBe(3);
      expect(signIns()).toHaveLength(3);
      expectTailStopped();
    });

    it.each([
      ["an empty line", 1, `${WRONG}\n\n${PASSPHRASE}\n`],
      ["the end of the input", 1, `${WRONG}\n`],
      ["two wrong tries and an empty line", 2, `${WRONG}\n${WRONG}\n\n`],
    ])("skips the check at a later try: %s", async (_, tries, input) => {
      const { check, signIns, expectTailStopped } = await setUp();

      const { status, output } = await check(flags, { input });

      expect(status, output).toBe(flags.length > 0 ? 0 : 1);
      expect(output).toContain(NO_PASSPHRASE);
      expect(output).not.toContain(IN_PRODUCTION);
      expect(output).not.toContain("9 lines");
      expect(signIns()).toHaveLength(tries);
      expectTailStopped();
    });

    it("stops at a SIGINT at the second question", async () => {
      const { check, signIns, expectTailStopped } = await setUp();
      let sent = false;

      const { status, output } = await check(flags, {
        input: `${WRONG}\n`,
        keepInputOpen: true,
        onOutput: (child, soFar) => {
          if (sent || questions(soFar) < 2) return;
          sent = true;
          child.kill("SIGINT");
        },
      });

      expect(status, output).toBe(130);
      expect(output.trimEnd().endsWith(STOPPED)).toBe(true);
      expect(output).not.toContain(NO_PASSPHRASE);
      expect(output).not.toContain("9 lines");
      expect(signIns()).toHaveLength(1);
      expectTailStopped();
    });
  });

  it("fails when Cloudflare stops the first sign-in, and doesn't ask again", async () => {
    const { check, signIns } = await setUp({
      answer: ({ item }) =>
        item === "sign-in-01" ? { status: 503 } : undefined,
      event: ({ item }) =>
        item === "sign-in-01"
          ? { outcome: "exceededCpu", cpuTime: 10 }
          : undefined,
    });

    const { status, output } = await check();

    expect(status).toBe(1);
    expect(signInRow(output)).toMatch(/^Sign-in +Failure .*10 of 10 figures\n/);
    expect(questions(output)).toBe(1);
    expect(signIns()).toHaveLength(10);
  });

  it("takes a 401 after a 500 for a wrong try", async () => {
    const { check, signIns } = await setUp({
      answer: ({ item }) =>
        item === "sign-in-01" ? { status: 500 } : undefined,
    });

    const { output } = await check([], { input: `${WRONG}\n${PASSPHRASE}\n` });

    expect(questions(output)).toBe(2);
    expect(signIns()).toHaveLength(11);
    const row = signInRow(output);
    expect(row).toMatch(/^Sign-in +Not measured .*10 of 10 figures\n/);
    expect(row).toContain("unexpected answers: 500 (1 time)");
    expect(row).not.toContain("401");
  });

  it("keeps the limit of three wrong tries when a 500 comes between them", async () => {
    const { check, signIns } = await setUp({
      answer: ({ item }) =>
        item === "sign-in-02" ? { status: 500 } : undefined,
    });

    const { status, output } = await check([], {
      input: `${WRONG}\n${WRONG}\n${WRONG}\n${PASSPHRASE}\n`,
    });

    expect(status).toBe(1);
    expect(output).toContain("The passphrase was wrong three times.");
    expect(signIns()).toHaveLength(4);
  });

  it.each([
    ["500", 500, "ok", "Not measured", "unexpected answers: 500 (10 times)"],
    ["a stop", 503, "exceededCpu", "Failure", "Cloudflare stopped 10 requests"],
  ])(
    "continues to the end when each one gives %s",
    async (_, status, outcome, result, reason) => {
      const isSignIn = (item: string) => item.startsWith("sign-in-");
      const { check, signIns } = await setUp({
        answer: ({ item }) => (isSignIn(item) ? { status } : undefined),
        event: ({ item }) => (isSignIn(item) ? { outcome } : undefined),
      });

      const { status: code, output } = await check();

      expect(code).toBe(1);
      expect(signInRow(output)).toMatch(new RegExp(`^Sign-in +${result} `));
      expect(signInRow(output)).toContain(reason);
      expect(questions(output)).toBe(1);
      expect(signIns()).toHaveLength(10);
    },
  );

  it("doesn't take a 401 after the first success for a wrong try", async () => {
    const { check, signIns } = await setUp({
      answer: ({ item }) =>
        item === "sign-in-05" ? { status: 401 } : undefined,
    });

    const { output } = await check();

    expect(signInRow(output)).toMatch(/^Sign-in +Not measured /);
    expect(signInRow(output)).toContain("unexpected answers: 401 (1 time)");
    expect(output).not.toContain(WRONG_TRY);
    expect(signIns()).toHaveLength(10);
  });

  it("doesn't count the late events of a wrong try and of a trial request", async () => {
    let cloud: FakeCloudflare | undefined;
    const late = ["trial-01", "sign-in-01"];
    const setup = await setUp({
      event: ({ item }) => {
        if (item === "sign-in-06") {
          for (const request of cloud!.requests) {
            if (!late.includes(request.item)) continue;
            const figure = { cpuTime: 50, outcome: "exceededCpu" };
            cloud!.print(cloud!.eventText(request, 200, figure));
          }
        }
        return late.includes(item) ? "lost" : undefined;
      },
    });
    cloud = setup.cloud;

    const { output } = await setup.check([], {
      input: `${WRONG}\n${PASSPHRASE}\n`,
    });

    expect(signInRow(output)).toMatch(
      / OK +median 2 ms +highest 2 ms +10 of 10 figures$/,
    );
  });

  it("waits for the figures that arrive late", async () => {
    let cloud: FakeCloudflare | undefined;
    const setup = await setUp({
      event: ({ item }) => {
        if (!item.startsWith("sign-in-")) return undefined;
        if (item === "sign-in-10") setTimeout(() => cloud!.release(), 500);
        return "hold";
      },
    });
    cloud = setup.cloud;

    const { output } = await setup.check();

    expect(signInRow(output)).toMatch(/ OK .*10 of 10 figures$/);
    setup.expectTailStopped();
  });

  it("reports what it has when the late figures don't arrive", async () => {
    const { check, expectTailStopped } = await setUp({
      event: ({ item }) =>
        item.startsWith("sign-in-") && item > "sign-in-07" ? "lost" : undefined,
    });

    const { output } = await check([], { waits: { late: 1000 } });

    expect(signInRow(output)).toMatch(/^Sign-in +Not measured /);
    expect(signInRow(output)).toContain(
      "only 7 of 10 figures arrived, and 8 are necessary",
    );
    expectTailStopped();
  });

  it("stops the wait for the late figures when the tail ends", async () => {
    let cloud: FakeCloudflare | undefined;
    const setup = await setUp({
      event: ({ item }) => {
        if (item !== "sign-in-10") return undefined;
        cloud!.endTail({ code: 0 });
        return "lost";
      },
    });
    cloud = setup.cloud;

    // The time limit of the test is shorter than this wait.
    const { status, output } = await setup.check([], {
      waits: { late: 120_000 },
    });

    expect(status).toBe(1);
    expect(signInRow(output)).toContain("9 of 10 figures");
  });

  it.each([
    ["before the first success", "sign-in-01", 1],
    ["after it", "sign-in-03", 3],
  ])(
    "sends no more sign-ins after the time limit of one, %s",
    async (_, late, sent) => {
      const { check, signIns, expectTailStopped } = await setUp({
        answer: ({ item }) => (item === late ? "never" : undefined),
      });

      const { status, output } = await check([], {
        waits: { request: 2000, late: 500 },
      });

      expect(status).toBe(1);
      expect(signInRow(output)).toMatch(/^Sign-in +Not measured /);
      expect(signInRow(output)).toContain("no answer in 2 s");
      expect(questions(output)).toBe(1);
      expect(signIns()).toHaveLength(sent);
      expectTailStopped();
    },
  );

  it("sends no more sign-ins after a failed connection", async () => {
    let cloud: FakeCloudflare | undefined;
    const setup = await setUp({
      answer: ({ item }) => {
        if (item === "sign-in-03") void cloud!.close();
        return undefined;
      },
    });
    cloud = setup.cloud;

    const { status, output } = await setup.check();

    expect(status).toBe(1);
    expect(signInRow(output)).toMatch(/the site did not answer \([A-Z_]+\)/);
    expect(setup.signIns()).toHaveLength(3);
  });
});

// The tail of Cloudflare loses events when the requests come in a fast burst.
describe("the pause between the requests", OPTIONS, () => {
  /** The shortest time between two measured requests, in ms. */
  function shortestGap(cloud: FakeCloudflare) {
    const times = cloud.requests
      .filter((r) => !isOf("trial", r.item))
      .map((r) => r.at);
    expect(times.length).toBeGreaterThan(2);
    return Math.min(...times.slice(1).map((time, i) => time - times[i]));
  }

  it("comes before each sign-in and each page", async () => {
    const { cloud, check, signIns } = await setUp();

    const { output } = await check([], { waits: { pause: 50 } });

    expect(lastLine(output)).toBe(REPORT_END);
    expect(signIns()).toHaveLength(10);
    // A timer and the network can each be a little early or late.
    expect(shortestGap(cloud)).toBeGreaterThan(35);
  });

  it("is one second in a real run, and the end of the tail ends it", async () => {
    let cloud: FakeCloudflare | undefined;
    const setup = await setUp({
      event: ({ item }) => {
        if (item !== "sign-in-03") return undefined;
        cloud!.endTail({ code: 0 });
        return undefined;
      },
    });
    cloud = setup.cloud;

    // Without this wait, the command uses its own.
    await setup.check([], { waits: { pause: undefined } });

    expect(setup.signIns()).toHaveLength(3);
    expect(shortestGap(cloud)).toBeGreaterThan(900);
  });
});

describe("the progress in a terminal", OPTIONS, () => {
  /** What stays on the screen: the last text of each line. */
  const screen = (output: string) =>
    output.split("\n").map((line) => line.split("\r\x1b[K").at(-1));

  it("counts the requests and the steps", async () => {
    const { check, production } = await setUp();
    production();

    const { status, output } = await check([], { terminal: true });

    expect(status, output).toBe(0);
    expect(output).toContain("Measuring /liste… 7 of 20 (step 5 of 9)");
    expect(screen(output).filter((l) => l?.startsWith("Measuring"))).toEqual([
      "Measuring Sign-in… 10 of 10 (step 1 of 9)",
      ...PAGES.map(
        ([, name], i) => `Measuring ${name}… 20 of 20 (step ${i + 2} of 9)`,
      ),
    ]);
    expect(lastLine(output)).toBe("9 lines: all OK.");
  });

  it("leaves other messages on lines of their own", async () => {
    const { check, signIns } = await setUp();

    const { output } = await check([], {
      terminal: true,
      input: `poivre sel\n${PASSPHRASE}\n`,
      waits: { pause: 100 },
      onOutput: (child, soFar) => {
        if (soFar.includes("Sign-in… 3 of 10")) child.kill("SIGINT");
      },
    });

    expect(signIns().length).toBeGreaterThan(1);
    expect(screen(output)).toContain("Wrong passphrase.");
    expect(screen(output)).toContain(STOPPED);
  });
});

describe("the pages", OPTIONS, () => {
  /** Every file of the test, also the calls to Wrangler and the database. */
  function filesWith(repo: ScriptRepo, texts: string[]) {
    const root = dirname(repo.dir);
    return readdirSync(root, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name))
      .filter((file) => {
        const content = readFileSync(file, "utf8");
        return texts.some((text) => content.includes(text));
      });
  }

  /** The passphrase and the cookie went only where they must go. */
  function expectSecretsKept(repo: ScriptRepo, cloud: FakeCloudflare) {
    const encoded = new URLSearchParams({ password: PASSPHRASE }).toString();
    const secrets = [PASSPHRASE, encoded.split("=")[1], SESSION];
    expect(filesWith(repo, secrets)).toEqual([]);
    for (const { method, path, headers, body, item } of cloud.requests) {
      const text = JSON.stringify({ path, headers });
      expect(text).not.toContain(secrets[0]);
      expect(text).not.toContain(secrets[1]);
      if (method === "POST") expect(path).toBe("/connexion");
      else expect(body).toBe("");
      if (method === "POST" || path === "/connexion") {
        expect(headers.cookie, item).toBeUndefined();
      } else expect(headers.cookie, item).toBe(`session=${SESSION}`);
    }
  }

  it("measures each line, and changes nothing", async () => {
    const setup = await setUp();
    const { repo, cloud, check, production, reads } = setup;
    production();

    const { status, output } = await check();

    expect(status, output).toBe(0);
    expect(lastLine(output)).toBe("9 lines: all OK.");
    expect(output).not.toContain("Next step");

    const measured = cloud.requests.filter((r) => !isOf("trial", r.item));
    expect(measured.map(({ method, path }) => `${method} ${path}`)).toEqual([
      ...Array<string>(10).fill("POST /connexion"),
      ...PAGES.flatMap(([, , path]) => Array<string>(20).fill(`GET ${path}`)),
    ]);
    expect(measured.slice(10).map(({ item }) => item)).toEqual(
      PAGES.flatMap(([id]) =>
        Array.from(
          { length: 20 },
          (_, i) => `${id}-${String(i + 1).padStart(2, "0")}`,
        ),
      ),
    );
    expect(cloud.requests.some((r) => r.path.startsWith("/api"))).toBe(false);

    const progress = output
      .split("\n")
      .filter((l) => l.startsWith("Measuring"));
    expect(progress).toEqual(
      ["Sign-in", ...PAGES.map(([, name]) => name)].map(
        (name) => `Measuring ${name}…`,
      ),
    );

    expect(reads()).toHaveLength(2);
    for (const statement of reads()) {
      expect(statement).toMatch(/^SELECT [^;]+$/);
    }
    expectSecretsKept(repo, cloud);
    setup.expectTailStopped();
  });

  it("keeps the passphrase and the cookie to itself after an error", async () => {
    const { repo, cloud, check, production, plan } = await setUp({
      answer: ({ item }) => (isOf("liste", item) ? { status: 500 } : undefined),
    });
    production();
    plan({ fail: { 1: "before", 2: "before" } });

    const { status } = await check(["--after-deploy"], {
      input: `poivre sel\n${PASSPHRASE}\n`,
    });

    expect(status).toBe(1);
    expectSecretsKept(repo, cloud);
  });

  it("takes the longest recipe, also a draft, and the product with the most variants", async () => {
    const { cloud, check, production } = await setUp();
    production(
      // More rows for ids that come first or last, and equal numbers.
      recipes({ r1: 1, r5: 2 }, 0) +
        recipes({ r4: 3, r3: 3 }, 1) +
        products({ p1: 0, p4: 2, "p/3 é": 2, p5: 1 }),
    );

    const { status, output } = await check();

    expect(status, output).toBe(0);
    const paths = new Set(cloud.requests.map(({ path }) => path));
    expect([...paths].filter((path) => /\w\/./.test(path))).toEqual([
      "/recettes/slug-r3",
      "/inventaire/p%2F3%20%C3%A9",
      "/editeur/r3",
    ]);
  });

  it.each([
    ["a median of 7 ms", "liste", "/liste", 7, 1, "Warning", 0],
    ["one request at 10 ms", "produit", "A product", 10, 20, "Warning", 0],
    ["a median of 10 ms", "accueil", "/", 10, 1, "Failure", 1],
  ])(
    "gives its result to %s",
    async (_, id, name, cpuTime, from, result, code) => {
      const { check, production } = await setUp({
        event: ({ item }) =>
          isOf(id, item) && Number(item.slice(-2)) >= from
            ? { cpuTime }
            : undefined,
      });
      production();

      const { status, output } = await check();

      expect(status, output).toBe(code);
      expect(reportRow(output, name)).toContain(` ${result} `);
      expect(reportRow(output, name)).toContain(`highest ${cpuTime} ms`);
      expect(lastLine(output)).toBe(
        `9 lines: 1 ${code === 1 ? "failed" : "with a warning"}.`,
      );
      expect(
        output.includes("record a finding of the kind `performance`"),
      ).toBe(code === 1);
    },
  );

  it("fails when Cloudflare stops one request of a page", async () => {
    const { cloud, check, production } = await setUp({
      answer: ({ item }) =>
        item === "inventaire-02" ? { status: 503 } : undefined,
      event: ({ item }) =>
        item === "inventaire-02" ? { outcome: "exceededCpu" } : undefined,
    });
    production();

    const { status, output } = await check();

    expect(status).toBe(1);
    expect(reportRow(output, "/inventaire")).toMatch(/^\/inventaire +Failure /);
    expect(lastLine(output)).toBe("9 lines: 1 failed.");
    // The other requests of the line are still sent.
    expect(
      cloud.requests.filter((r) => isOf("inventaire", r.item)),
    ).toHaveLength(20);
  });

  it("isn't misled by other visits, or by hidden addresses", async () => {
    let cloud: FakeCloudflare | undefined;
    const setup = await setUp({
      event: (request) => {
        if (isOf("trial", request.item)) return undefined;
        const bad = { cpuTime: 50, outcome: "exceededCpu" };
        const other = { ...request, path: "/other-visit" };
        const headers = {
          ...request.headers,
          "x-cpu-check-run": "zzzzzzzzzzzz",
        };
        for (const text of [
          cloud!.eventText({ ...other, headers }, 503, bad),
          cloud!.eventText({ ...other, headers: {} }, 503, bad),
          cloud!.eventText({ ...request, path: "/inventaire/REDACTED" }, 200),
        ]) {
          cloud!.print(text);
        }
        return "lost";
      },
    });
    cloud = setup.cloud;
    setup.production();

    const { status, output } = await setup.check();

    expect(status, output).toBe(0);
    expect(lastLine(output)).toBe("9 lines: all OK.");
    expect(output).not.toMatch(/REDACTED|other-visit|50 ms/);
  });

  it("never shows a missing CPU time as 0 ms or OK", async () => {
    let cloud: FakeCloudflare | undefined;
    const setup = await setUp({
      event: (request) => {
        const text = cloud!.eventText(request, 200);
        cloud!.print(text.replace(/^ {4}"cpuTime": .*\n/m, ""));
        return "lost";
      },
    });
    cloud = setup.cloud;
    setup.production();

    const { status, output } = await setup.check();

    expect(status).toBe(1);
    expect(lastLine(output)).toBe("9 lines: 9 not measured.");
    expect(output).not.toMatch(/\d ms|OK/);
    expect(reportRow(output, "/liste")).toContain(
      "the tail gave no CPU time for 20 requests",
    );
  });

  it("doesn't measure a page with too few figures", async () => {
    const { check, production } = await setUp({
      event: ({ item }) =>
        isOf("liste", item) && item <= "liste-06" ? "lost" : undefined,
    });
    production();

    const { status, output } = await check([], { waits: { late: 1000 } });

    expect(status).toBe(1);
    expect(reportRow(output, "/liste")).toMatch(/^\/liste +Not measured /);
    expect(reportRow(output, "/liste")).toContain(
      "only 14 of 20 figures arrived, and 15 are necessary",
    );
    expect(lastLine(output)).toBe("9 lines: 1 not measured.");
  });

  it("ends normally when production has no recipe and no product", async () => {
    const { check, production } = await setUp();
    production("");

    const { status, output } = await check();

    expect(status, output).toBe(0);
    for (const name of ["A recipe", "A saved recipe in the editor"]) {
      expect(reportRow(output, name)).toMatch(
        /Not measured .*\n {2}production has no recipe$/,
      );
      expect(output).not.toContain(`Measuring ${name}…`);
    }
    expect(reportRow(output, "A product")).toMatch(
      /Not measured .*\n {2}production has no product$/,
    );
    expect(lastLine(output)).toBe("9 lines: 3 not measured.");
  });

  it.each([
    ["recipe", 1, ["A recipe", "A saved recipe in the editor"]],
    ["product", 2, ["A product"]],
  ])(
    "measures the other lines when the read of the %s fails",
    async (_, call, names) => {
      const { check, production, plan, reads } = await setUp();
      production();
      plan({ fail: { [call]: "before" } });

      const { status, output } = await check();

      expect(status).toBe(1);
      for (const name of names) {
        expect(reportRow(output, name)).toMatch(
          /Not measured .*\n {2}the read of the database failed$/,
        );
      }
      expect(lastLine(output)).toBe(`9 lines: ${names.length} not measured.`);
      expect(output.split("made-up failure")).toHaveLength(2);
      expect(reads()).toHaveLength(2);
    },
  );

  it("doesn't measure a page that answers 404, but sends all its requests", async () => {
    const { cloud, check, production } = await setUp({
      answer: ({ path }) => (path === "/editeur" ? { status: 404 } : undefined),
    });
    production();

    const { status, output } = await check();

    expect(status).toBe(1);
    expect(reportRow(output, "/editeur")).toMatch(
      /Not measured .*20 of 20 figures\n {2}unexpected answers: 404 \(20 times\)$/,
    );
    expect(lastLine(output)).toBe("9 lines: 1 not measured.");
    expect(cloud.requests.filter((r) => r.path === "/editeur")).toHaveLength(
      20,
    );
  });

  it("measures only /connexion with no session", async () => {
    const { cloud, check, production, reads } = await setUp({
      answer: ({ method }) => (method === "POST" ? { status: 500 } : undefined),
    });
    production();

    const { status, output } = await check();

    expect(status).toBe(1);
    expect(reportRow(output, "/connexion")).toMatch(/ OK .*20 of 20 figures$/);
    for (const [, name] of PAGES.slice(1)) {
      expect(reportRow(output, name)).toMatch(
        /Not measured .*\n {2}no session$/,
      );
    }
    expect(cloud.requests.every((r) => r.path === "/connexion")).toBe(true);
    expect(reads()).toEqual([]);
  });

  it("goes to the next line after the time limit of a page", async () => {
    const { cloud, check, production } = await setUp({
      answer: ({ item }) => (item === "liste-03" ? "never" : undefined),
    });
    production();

    const { status, output } = await check([], {
      waits: { request: 2000, late: 500 },
    });

    expect(status).toBe(1);
    expect(reportRow(output, "/liste")).toMatch(
      /Not measured .*\n {2}no answer in 2 s$/,
    );
    expect(lastLine(output)).toBe("9 lines: 1 not measured.");
    expect(cloud.requests.filter((r) => isOf("liste", r.item))).toHaveLength(3);
  });

  it("measures only /connexion after a first sign-in above its time limit", async () => {
    const { check, production, signIns, reads } = await setUp({
      answer: ({ item }) => (item === "sign-in-01" ? "never" : undefined),
    });
    production();

    const { status, output } = await check([], {
      waits: { request: 2000, late: 500 },
    });

    expect(status).toBe(1);
    expect(signIns()).toHaveLength(1);
    expect(reportRow(output, "Sign-in")).toContain("no answer in 2 s");
    expect(reportRow(output, "/connexion")).toMatch(/ OK .*20 of 20 figures$/);
    for (const [, name] of PAGES.slice(1)) {
      expect(reportRow(output, name)).toMatch(
        /Not measured .*\n {2}no session$/,
      );
    }
    expect(reads()).toEqual([]);
  });

  it("stops at a SIGINT during a read of the database, also when the read fails", async () => {
    const setup = await setUp();
    setup.production();
    setup.plan({ signal: { 1: "SIGINT" }, fail: { 1: "before" } });

    const { status, output } = await setup.check();

    expect(status, output).toBe(130);
    expect(lastLine(output)).toBe(STOPPED);
    expect(output).not.toContain("made-up failure");
    expect(setup.reads()).toHaveLength(1);
    expect(setup.cloud.requests.at(-1)!.method).toBe("POST");
    setup.expectTailStopped();
  });
});

describe("a tail that ends in the middle", OPTIONS, () => {
  // Long enough for the command to see the end of the tail before the answer.
  const SEEN = { wait: 1500 };
  const CLOSED = "the tail ended: Cloudflare closed the connection";

  /** A run whose tail ends while the site works on the request `item`. */
  async function endAt(
    item: string,
    end: Parameters<FakeCloudflare["endTail"]>[0] = { code: 0 },
    options: CloudflareOptions = {},
  ) {
    let cloud: FakeCloudflare | undefined;
    const setup = await setUp({
      ...options,
      answer: (request) => {
        if (request.item !== item) return options.answer?.(request);
        cloud!.endTail(end);
        return options.answer?.(request) ?? SEEN;
      },
    });
    cloud = setup.cloud;
    setup.production();
    return setup;
  }

  describe.each([
    ["with 0 and no text", { code: 0 }, CLOSED],
    [
      "with 1, after its last message",
      {
        code: 1,
        stdout: '"Unable to reconnect to the tail"\n',
        stderr: "an old warning\n",
      },
      "the tail ended: Unable to reconnect to the tail",
    ],
  ])("%s", OPTIONS, (_, end, reason) => {
    it.each([
      ["OK", 2, "9 lines: 5 not measured."],
      ["Warning", 7, "9 lines: 1 with a warning, 5 not measured."],
      ["Failure", 10, "9 lines: 1 failed, 5 not measured."],
    ])(
      "keeps the complete lines, one of them %s",
      async (result, cpuTime, last) => {
        const { cloud, check } = await endAt("liste-06", end, {
          event: ({ item }) =>
            isOf("accueil", item) ? { cpuTime } : undefined,
        });

        const { status, output } = await check(["--after-deploy"]);

        expect(status, output).toBe(1);
        expect(lastLine(output)).toBe(last);
        expect(reportRow(output, "/")).toContain(` ${result} `);
        for (const name of ["/connexion", "Sign-in", "A recipe"]) {
          expect(reportRow(output, name)).toMatch(/ OK [^\n]+$/);
        }
        for (const [, name] of PAGES.slice(3)) {
          expect(reportRow(output, name)).toMatch(/ Not measured /);
          expect(reportRow(output, name).split("\n").slice(1)).toEqual([
            `  ${reason}`,
          ]);
        }
        expect(reportRow(output, "/liste")).toContain("5 of 20 figures");
        expect(cloud.requests.at(-1)!.item).toBe("liste-06");

        // Production first, then the end of the tail, then the report.
        const places = [IN_PRODUCTION, "The tail ended: ", "\n/connexion "];
        const found = places.map((text) => output.indexOf(text));
        expect(found).not.toContain(-1);
        expect(found).toEqual([...found].sort((a, b) => a - b));
        expect(output.includes("an old warning")).toBe(end.code === 1);
        expect(cloud.tailRuns()).toBe(false);
      },
    );
  });

  it("is an error, also when each line is complete", async () => {
    let cloud: FakeCloudflare | undefined;
    const setup = await setUp({
      answer: (request) => {
        if (request.item !== "recette-editeur-20") return undefined;
        cloud!.endTail({ code: 0, stdout: cloud!.eventText(request, 200) });
        return SEEN;
      },
    });
    cloud = setup.cloud;
    setup.production();

    const { status, output } = await setup.check();

    expect(status).toBe(1);
    expect(output).toContain(
      "The tail ended: Cloudflare closed the connection",
    );
    expect(lastLine(output)).toBe("9 lines: all OK.");
  });

  it("keeps the failure of a line that isn't complete", async () => {
    const { check } = await endAt("liste-06", undefined, {
      event: ({ item }) =>
        item === "liste-02" ? { outcome: "exceededCpu" } : undefined,
    });

    const { status, output } = await check();

    expect(status).toBe(1);
    expect(reportRow(output, "/liste")).toMatch(/^\/liste +Failure /);
    expect(reportRow(output, "/liste")).toContain(CLOSED);
    expect(lastLine(output)).toBe("9 lines: 1 failed, 4 not measured.");
  });

  it("asks and reads nothing more when it ends in a wrong try", async () => {
    const { cloud, check, reads } = await endAt("sign-in-01");

    const { status, output } = await check([], {
      input: `poivre sel\n${PASSPHRASE}\n`,
    });

    expect(status).toBe(1);
    expect(output.split(QUESTION)).toHaveLength(2);
    expect(output).not.toContain(NO_PASSPHRASE);
    expect(lastLine(output)).toBe("9 lines: 9 not measured.");
    expect(reportRow(output, "Sign-in")).toContain(CLOSED);
    expect(cloud.requests.at(-1)!.item).toBe("sign-in-01");
    expect(reads()).toEqual([]);
  });

  it("sends nothing more when it ends in the sign-ins", async () => {
    const { cloud, check, reads } = await endAt("sign-in-10");

    const { status, output } = await check();

    expect(status).toBe(1);
    expect(lastLine(output)).toBe("9 lines: 9 not measured.");
    expect(cloud.requests.at(-1)!.item).toBe("sign-in-10");
    expect(reads()).toEqual([]);
  });

  it("gives both reasons when a page is also above its time limit", async () => {
    const { cloud, check } = await endAt("liste-03", undefined, {
      answer: ({ item }) => (item === "liste-03" ? "never" : undefined),
    });

    const { status, output } = await check([], { waits: { request: 2000 } });

    expect(status).toBe(1);
    expect(reportRow(output, "/liste")).toContain(
      `  no answer in 2 s; ${CLOSED}`,
    );
    expect(cloud.requests.at(-1)!.item).toBe("liste-03");
  });

  it("ends the wait for the late figures", async () => {
    let cloud: FakeCloudflare | undefined;
    const setup = await setUp({
      event: ({ item }) => {
        if (item !== "recette-editeur-20") return undefined;
        setTimeout(() => cloud!.endTail({ code: 0 }), 500);
        return "lost";
      },
    });
    cloud = setup.cloud;
    setup.production();

    // The time limit of the test is shorter than this wait.
    const { status, output } = await setup.check([], {
      waits: { late: 120_000 },
    });

    expect(status).toBe(1);
    expect(lastLine(output)).toBe("9 lines: 1 not measured.");
    const row = reportRow(output, "A saved recipe in the editor");
    expect(row).toContain("19 of 20 figures");
    expect(row).toContain(CLOSED);
  });
});

describe("an error before the first figure", OPTIONS, () => {
  /** After a deployment, the first message names production. */
  function expectMessage(output: string, flags: string[], ...texts: string[]) {
    const lines = output.slice(output.indexOf(QUESTION));
    for (const text of texts) expect(lines).toContain(text);
    if (flags.length === 0) expect(lines).not.toContain(IN_PRODUCTION);
    else {
      expect(lines).toContain(IN_PRODUCTION);
      for (const text of texts) {
        expect(lines.indexOf(IN_PRODUCTION)).toBeLessThan(lines.indexOf(text));
      }
    }
  }

  describe.each(MODES)("%s", OPTIONS, (_, flags) => {
    it.each([
      [
        "two versions are active",
        [
          { version_id: VERSION, percentage: 50 },
          { version_id: VERSION.replace("1", "2"), percentage: 50 },
        ],
        ["2 versions of the Worker are active"],
      ],
      ["no version is active", [], ["No version of the Worker is active"]],
      ["Wrangler isn't signed in", "not signed in", ["not signed in", HELP]],
    ])("stops when %s", async (_, versions, texts) => {
      const { cloud, check, tails } = await setUp({ versions });

      const result = await check(flags);

      expect(result.status).toBe(1);
      expectMessage(result.output, flags, ...texts);
      expect(tails()).toEqual([]);
      expect(cloud.requests).toEqual([]);
    });

    it("stops when Wrangler doesn't give the version in time", async () => {
      const { repo, cloud, check, tails } = await setUp();
      // It ends by itself, so that a failed test leaves no process behind.
      repo.fake("wrangler", "setTimeout(() => process.exit(9), 15_000);");

      const result = await check(flags, { waits: { version: 1000 } });

      expect(result.status, result.output).toBe(1);
      expect(result.output).toContain(
        "Wrangler did not give the active version in 1 s.",
      );
      expect(result.output.includes(IN_PRODUCTION)).toBe(flags.length > 0);
      expect(tails()).toEqual([]);
      expect(cloud.requests).toEqual([]);
    });

    it("stops when the tail shows no request", async () => {
      const { check, expectTailStopped } = await setUp({ event: () => "lost" });

      const result = await check(flags, { waits: { tailStart: 3000 } });

      expect(result.status).toBe(1);
      expectMessage(result.output, flags, "The tail showed no request");
      expectTailStopped();
    });

    it("stops when the site doesn't answer", async () => {
      const { check, expectTailStopped } = await setUp({
        answer: () => "never",
      });

      const result = await check(flags, { waits: { tailStart: 3000 } });

      expect(result.status).toBe(1);
      expectMessage(result.output, flags, "The site does not answer");
      expect(result.output).not.toContain("The tail showed no request");
      expectTailStopped();
    });

    it.each([
      [
        "with an error",
        { code: 1, stderr: "no permission" },
        ["Wrangler ended with the code 1", "no permission", HELP],
      ],
      [
        "with 0 and no text",
        { code: 0 },
        ["Cloudflare closed the connection", HELP],
      ],
    ])("stops when the tail ends %s", async (_, end, texts) => {
      const { cloud, check, tails } = await setUp({ event: () => "lost" });
      const running = check(flags);
      await cloud.tailConnected;
      cloud.endTail(end);

      const result = await running;

      expect(result.status).toBe(1);
      expectMessage(result.output, flags, ...texts);
      expect(tails()).toHaveLength(1);
      expect(cloud.tailRuns()).toBe(false);
    });

    it("names production above the report", async () => {
      const { check } = await setUp();

      const { status, output } = await check(flags);

      expect(status).toBe(1);
      expectMessage(output, flags, "\n/connexion ", REPORT_END);
      expect(output.trimEnd().endsWith(REPORT_END)).toBe(true);
    });
  });

  it("prints nothing of an event when the tail ends in the middle of it", async () => {
    const { cloud, check } = await setUp({ event: () => "lost" });
    const running = check();
    await cloud.tailConnected;
    const headers = { cookie: `session=${SESSION}` };
    const event = cloud.eventText(
      { method: "GET", path: "/hidden-page", headers },
      200,
    );
    cloud.endTail({ code: 1, stdout: event.slice(0, -40) });

    const result = await running; // `run` looks for the cookie

    expect(result.status).toBe(1);
    expect(result.output).not.toContain("hidden-page");
  });
});

describe("a stop by a signal", OPTIONS, () => {
  describe.each(MODES)("%s", OPTIONS, (_, flags) => {
    const message =
      flags.length > 0
        ? `The new version is already in production. ${STOPPED}`
        : STOPPED;

    /** Stopped, with this message as the last line, and nothing else. */
    function expectStopped(output: string) {
      expect(output.trimEnd().split("\n").at(-1)).toBe(message);
      expect(output).not.toContain("not measured");
      expect(output).not.toContain(IN_PRODUCTION);
      expect(output).not.toContain(NO_PASSPHRASE);
    }

    it.each([
      ["SIGINT", 130],
      ["SIGTERM", 143],
      ["SIGHUP", 129],
    ] as const)("%s at the question", async (signal, status) => {
      const { repo, cloud, check } = await setUp();
      let sent = false;

      const result = await check(flags, {
        input: "",
        keepInputOpen: true,
        onOutput: (child, output) => {
          if (sent || !output.includes(QUESTION)) return;
          sent = true;
          child.kill(signal);
        },
      });

      expect(result.status, result.output).toBe(status);
      expectStopped(result.output);
      expect(repo.calls()).toEqual([]);
      expect(cloud.requests).toEqual([]);
    });

    it.each([
      ["SIGINT", 130, 1],
      ["SIGTERM", 143, 1],
      ["SIGHUP", 129, 1],
      ["SIGINT", 130, 2],
    ] as const)(
      "%s before the first figure (%d), sent %d times",
      async (signal, status, times) => {
        const { cloud, check, expectTailStopped } = await setUp({
          event: () => "lost",
        });
        let child: ChildProcess | undefined;
        const running = check(flags, { onOutput: (one) => (child = one) });
        await cloud.tailConnected;
        for (let i = 0; i < times; i++) {
          child!.kill(signal);
          await new Promise((done) => setTimeout(done, 20));
        }

        const result = await running;

        expect(result.status, result.output).toBe(status);
        expectStopped(result.output);
        expectTailStopped();
      },
    );

    it.each([
      ["in the sign-ins", "sign-in-04", "SIGINT", 130, 1],
      ["in the sign-ins", "sign-in-04", "SIGINT", 130, 2],
      ["in the pages", "liste-04", "SIGINT", 130, 1],
      ["in the pages", "liste-04", "SIGINT", 130, 2],
      ["in the pages", "liste-04", "SIGTERM", 143, 1],
      ["in the late wait", "recette-editeur-20", "SIGINT", 130, 1],
      ["in the late wait", "recette-editeur-20", "SIGINT", 130, 2],
    ] as const)(
      "%s (%s): %s gives %d, sent %d times",
      async (place, last, signal, status, times) => {
        const isLate = place === "in the late wait";
        let child: ChildProcess | undefined;
        const send = async () => {
          // For the late wait: the last answer has arrived then.
          if (isLate) await new Promise((done) => setTimeout(done, 500));
          for (let i = 0; i < times; i++) {
            child!.kill(signal);
            await new Promise((done) => setTimeout(done, 20));
          }
        };
        const setup = await setUp({
          answer: ({ item }) => {
            if (item !== last) return undefined;
            void send();
            return isLate ? undefined : "never";
          },
          event: ({ item }) => (item === last ? "lost" : undefined),
        });
        setup.production();

        const result = await setup.check(flags, {
          waits: { late: 120_000 },
          onOutput: (one) => (child = one),
        });

        expect(result.status, result.output).toBe(status);
        expectStopped(result.output);
        expect(setup.cloud.requests.at(-1)!.item).toBe(last);
        setup.expectTailStopped();
      },
    );
  });

  it("stops the tail one time when a SIGINT comes while it stops", async () => {
    const { cloud, check, production } = await setUp({ ignoreSigint: true });
    production();
    let child: ChildProcess | undefined;
    const running = check([], {
      waits: { stop: 3000 },
      onOutput: (one) => (child = one),
    });
    await expect
      .poll(() => cloud.tailSignals(), { timeout: 20_000 })
      .toEqual(["SIGINT"]);
    child!.kill("SIGINT");

    const { status, output } = await running;

    // The report wasn't printed yet.
    expect(status, output).toBe(130);
    expect(lastLine(output)).toBe(STOPPED);
    expect(output).toContain("live session can stay open");
    expect(output).not.toContain("9 lines");
    expect(cloud.tailSignals()).toEqual(["SIGINT"]);
    await expect.poll(() => cloud.tailRuns()).toBe(false);
  });

  it("is a stop, and no report, when the tail has also ended", async () => {
    let child: ChildProcess | undefined;
    let cloud: FakeCloudflare | undefined;
    const setup = await setUp({
      answer: ({ item }) => {
        if (item !== "liste-04") return undefined;
        cloud!.endTail({ code: 0 });
        setTimeout(() => child!.kill("SIGINT"), 1000);
        return "never";
      },
    });
    cloud = setup.cloud;
    setup.production();

    const { status, output } = await setup.check([], {
      onOutput: (one) => (child = one),
    });

    expect(status, output).toBe(130);
    expect(lastLine(output)).toBe(STOPPED);
    expect(output).not.toContain("9 lines");
    expect(cloud.requests.at(-1)!.item).toBe("liste-04");
    expect(cloud.tailRuns()).toBe(false);
  });

  it("starts no tail after a SIGINT while Wrangler looks for the version", async () => {
    const { repo, cloud, check, tails } = await setUp();
    repo.fake(
      "wrangler",
      `process.kill(process.ppid, "SIGINT");
       console.log('{"versions":[{"version_id":"${VERSION}","percentage":100}]}');`,
    );

    const result = await check();

    expect(result.status, result.output).toBe(130);
    expect(tails()).toEqual([]);
    expect(cloud.requests).toEqual([]);
  });
});
