import type { ChildProcess } from "node:child_process";
import { resolve } from "node:path";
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
  trialEvery: 100,
  tailStart: 15_000,
  request: 10_000,
  late: 5_000,
  stop: 5_000,
};

const QUESTION = "Passphrase";
const NO_PASSPHRASE =
  "The CPU was not checked: there was no passphrase. To check it: npm run cpu:check";
const IN_PRODUCTION =
  "The new version is already in production. Only the CPU check failed or did not finish.";
// The pages have no request yet; the sign-ins are OK.
const REPORT_END = "9 lines: 8 not measured.";
const STOPPED = "The CPU check was stopped.";
const HELP = "npx wrangler whoami";
const MODES: [string, string[]][] = [
  ["alone", []],
  ["after a deployment", ["--after-deploy"]],
];

const repos: ScriptRepo[] = [];
const clouds: FakeCloudflare[] = [];
afterAll(async () => {
  for (const cloud of clouds) await cloud.close();
  repos.forEach((repo) => repo.remove());
});

interface CheckOptions extends Omit<RunOptions, "env"> {
  waits?: Partial<typeof WAITS>;
}

/** A repo, a site and a tail of its own for each test. */
async function setUp(options?: CloudflareOptions) {
  const repo = makeScriptRepo();
  repos.push(repo);
  const cloud = await fakeCloudflare(repo, options);
  clouds.push(cloud);

  /** Runs the command with exactly these arguments. */
  async function run(args: string[], options: Omit<RunOptions, "env"> = {}) {
    const result = await repo.run("cpu-check.mjs", args, {
      ...options,
      env: { NODE_OPTIONS: `--import=${ONLY_LOCAL}` },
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

  return { repo, cloud, run, check, tails, signIns, expectTailStopped };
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

    const [deployments, tail, ...others] = repo.calls("wrangler");
    expect(deployments.args).toEqual(["deployments", "status", "--json"]);
    expect(others).toEqual([]);
    const trials = cloud.requests.filter((r) => r.method === "GET");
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

    // Only the sign-ins have requests yet.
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

  /** The row "Sign-in" of the report, with the reasons under it. */
  function signInRow(output: string) {
    const lines = output.split("\n");
    const start = lines.findIndex((line) => line.startsWith("Sign-in "));
    expect(start, output).toBeGreaterThan(-1);
    const next = lines.findIndex((l, i) => i > start && !l.startsWith("  "));
    return lines.slice(start, next).join("\n");
  }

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
    // The trial phase is over before the first sign-in.
    expect(cloud.requests.slice(-10)).toEqual(signIns());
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
      expectMessage(output, flags, "/connexion", REPORT_END);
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
