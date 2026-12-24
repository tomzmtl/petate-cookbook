import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { makeScriptRepo, type ScriptRepo } from "../support/script-repo";

// Runs activeVersions and openTail with a fake Wrangler. Nothing goes to
// Cloudflare. Each fake that stays alive ends by itself after some seconds, so
// that a failed test leaves no process behind.
const LIB = pathToFileURL(resolve("scripts/lib/wrangler.mjs")).href;
const OPTIONS = { concurrent: true, timeout: 30_000 };
const STAY = `setTimeout(() => process.exit(9), 15_000);`;

const repos: ScriptRepo[] = [];
afterAll(() => repos.forEach((repo) => repo.remove()));

function setUp(wrangler?: string) {
  const repo = makeScriptRepo();
  repos.push(repo);
  if (wrangler !== undefined) repo.fake("wrangler", wrangler);

  /** The lines that a fake wrote with `note`. */
  function notes(name: string): string[] {
    const file = join(repo.dir, name);
    if (!existsSync(file)) return [];
    return readFileSync(file, "utf8").trimEnd().split("\n");
  }

  /**
   * Opens a tail and runs `body`, which can use `tail`, `text()` (the output so
   * far), `ready` (the fake is running) and `show(value)`, whose value this
   * gives back.
   */
  async function withTail(body: string) {
    const { status, output } = await repo.evaluate(
      `import { openTail } from "${LIB}";
       let all = "", isReady;
       const text = () => all;
       const ready = new Promise((done) => { isReady = done; });
       const show = (value) => console.log("RESULT " + JSON.stringify(value));
       const tail = openTail({
         versionId: "version-1",
         header: "X-Cpu-Check-Run:abc",
         onOutput: (more) => { all += more; if (all.includes("ready")) isReady(); },
       });
       ${body}`,
    );
    expect(status, output).toBe(0);
    const result = output.match(/^RESULT (.*)$/m);
    expect(result, output).not.toBeNull();
    return JSON.parse(result![1]);
  }

  return { repo, notes, withTail };
}

/** Code for a fake: adds a line to a file in the current folder. */
const note = (file: string, text: string) =>
  `require("node:fs").appendFileSync("${file}", ${text} + "\\n");`;

/** Code for a fake that notes each SIGINT, and ends 100 ms after the first. */
const STOPS_ON_SIGINT = `
  process.on("SIGINT", () => {
    ${note("sigint", '"SIGINT"')}
    setTimeout(() => { ${note("ended", '"ended"')} process.exit(0); }, 100);
  });
  ${note("pid", "process.pid")}
  ${STAY}
  console.log("ready");`;

/** Code for a wrapper that starts `code` as a second process. */
const starts = (code: string) =>
  `const second = require("node:child_process").spawn(
     process.execPath, ["-e", ${JSON.stringify(code)}], { stdio: "inherit" });`;

function isRunning(pid: string) {
  try {
    process.kill(Number(pid), 0);
    return true;
  } catch {
    return false;
  }
}

/** Waits until the process is gone; false when it stays for 2 s. */
async function isGone(pid: string) {
  for (let i = 0; i < 100 && isRunning(pid); i++) {
    await new Promise((done) => setTimeout(done, 20));
  }
  return !isRunning(pid);
}

describe("activeVersions", OPTIONS, () => {
  async function versions(wrangler: string, limit = "") {
    const { repo } = setUp(wrangler);
    const { status, output } = await repo.evaluate(
      `import { activeVersions } from "${LIB}";
       console.log(JSON.stringify(activeVersions(${limit})));`,
    );
    return { status, output, calls: repo.calls() };
  }
  const prints = (value: unknown) =>
    `console.log(${JSON.stringify(JSON.stringify(value, null, 2))});`;

  it("asks Wrangler for the deployment of now", async () => {
    const { status, output, calls } = await versions(
      prints({ id: "d1", versions: [{ version_id: "v1", percentage: 100 }] }),
    );

    expect(status, output).toBe(0);
    expect(JSON.parse(output)).toEqual(["v1"]);
    expect(calls.map((call) => call.args)).toEqual([
      ["deployments", "status", "--json"],
    ]);
  });

  it("gives each version that gets requests", async () => {
    const { output } = await versions(
      prints({
        versions: [
          { version_id: "v1", percentage: 90 },
          { version_id: "v2", percentage: 0 },
          { version_id: "v3", percentage: 10 },
        ],
      }),
    );

    expect(JSON.parse(output)).toEqual(["v1", "v3"]);
  });

  it.each([
    ["Wrangler fails", `console.error("raison"); process.exit(1);`],
    ["the output isn't JSON", `console.log("raison");`],
    ["there is no list of versions", `console.log('{"raison": 1}');`],
    ["a version has no id", prints({ versions: [{ raison: 1 }] })],
  ])("throws with Wrangler's output when %s", async (_, wrangler) => {
    const { status, output } = await versions(wrangler);

    expect(status).toBe(1);
    expect(output).toContain("Wrangler gave no active version");
    expect(output).toContain("raison");
  });

  it("ends a Wrangler that doesn't answer in time", async () => {
    const { status, output } = await versions(STAY, "1500");

    expect(status).toBe(1);
    expect(output).toContain(
      "Wrangler did not give the active version in 1.5 s",
    );
  });
});

describe("openTail", OPTIONS, () => {
  it("tails one version, with the filter on the header", async () => {
    const { repo, withTail } = setUp("");

    await withTail(`await tail.ended; show(null);`);

    expect(repo.calls().map((call) => call.args)).toEqual([
      [
        ...["tail", "--format", "json", "--version-id", "version-1"],
        ...["--header", "X-Cpu-Check-Run:abc"],
      ],
    ]);
  });

  describe("stop", OPTIONS, () => {
    it("sends one SIGINT, also when it is called two times", async () => {
      const { notes, withTail } = setUp(STOPS_ON_SIGINT);

      const result = await withTail(`
        await ready;
        const before = tail.hasEnded();
        const first = tail.stop(5000), second = tail.stop(5000);
        const stopped = [await first, await second, await tail.stop(5000)];
        await tail.ended;
        show({ before, same: first === second, stopped, after: tail.hasEnded() });`);

      expect(result).toEqual({
        before: false,
        same: true,
        stopped: [true, true, true],
        after: true,
      });
      expect(notes("sigint")).toEqual(["SIGINT"]);
      expect(notes("ended")).toEqual(["ended"]);
    });

    it("ends a tail that ignores SIGINT by force", async () => {
      const { notes, withTail } = setUp(`
        process.on("SIGINT", () => {});
        ${note("pid", "process.pid")}
        ${STAY}
        console.log("ready");`);

      const result = await withTail(`
        await ready;
        const stopped = await tail.stop(200);
        show({ stopped, reason: (await tail.ended).reason });`);

      expect(result).toEqual({
        stopped: false,
        reason: "Wrangler ended by SIGKILL",
      });
      expect(await isGone(notes("pid")[0])).toBe(true);
    });

    it("leaves the signal to a wrapper that sends it on, and waits for the real process", async () => {
      const { notes, withTail } = setUp(`
        ${starts(STOPS_ON_SIGINT)}
        second.on("exit", (code) => process.exit(code));
        process.on("SIGINT", () => second.kill("SIGINT"));`);

      const stopped = await withTail(
        `await ready; show(await tail.stop(5000));`,
      );

      expect(stopped).toBe(true);
      expect(notes("sigint")).toEqual(["SIGINT"]);
      expect(notes("ended")).toEqual(["ended"]);
    });

    it("signals the group when the wrapper had no handler yet", async () => {
      const { notes, withTail } = setUp(starts(STOPS_ON_SIGINT));

      const stopped = await withTail(
        `await ready; show(await tail.stop(5000));`,
      );

      expect(stopped).toBe(true);
      // `stop` waited for the end of the second process.
      expect(notes("ended")).toEqual(["ended"]);
      expect(notes("sigint")).toEqual(["SIGINT"]);
      expect(await isGone(notes("pid")[0])).toBe(true);
    });

    it("ends the second process by force when it ignores SIGINT", async () => {
      const { notes, withTail } = setUp(
        starts(`
          process.on("SIGINT", () => { ${note("sigint", '"SIGINT"')} });
          ${note("pid", "process.pid")}
          ${STAY}
          console.log("ready");`),
      );

      const stopped = await withTail(
        `await ready; show(await tail.stop(300));`,
      );

      expect(stopped).toBe(false);
      expect(notes("sigint")).toEqual(["SIGINT"]);
      expect(await isGone(notes("pid")[0])).toBe(true);
    });

    it("sends no signal to a tail that already ended", async () => {
      const { withTail } = setUp("");

      const stopped = await withTail(
        `await tail.ended; show(await tail.stop(5000));`,
      );

      expect(stopped).toBe(true);
    });
  });

  describe("ended", OPTIONS, () => {
    it("gives the exit code and the text of stderr", async () => {
      const { withTail } = setUp(
        `console.error("no permission"); process.exitCode = 1;`,
      );

      expect(await withTail(`show(await tail.ended);`)).toEqual({
        reason: "Wrangler ended with the code 1",
        output: "no permission\n",
      });
    });

    it("keeps only the end of a long stderr", async () => {
      const { withTail } = setUp(
        `console.error("a".repeat(9000) + "end"); process.exitCode = 1;`,
      );

      const { output } = await withTail(`show(await tail.ended);`);

      expect(output).toHaveLength(4000);
      expect(output.endsWith("aend\n")).toBe(true);
    });

    it("says that Cloudflare closed the connection after an end with 0", async () => {
      const { withTail } = setUp("");

      expect(await withTail(`show(await tail.ended);`)).toEqual({
        reason: "Cloudflare closed the connection",
        output: "",
      });
    });

    it("gives the last message of Wrangler on stdout", async () => {
      const { withTail } = setUp(`
        console.error("a warning");
        console.log(JSON.stringify({ outcome: "ok" }, null, 4));
        console.log(JSON.stringify("Unable to reconnect to the tail"));
        console.log("");
        process.exitCode = 1;`);

      expect(await withTail(`show(await tail.ended);`)).toEqual({
        reason: "Unable to reconnect to the tail",
        output: "a warning\n",
      });
    });

    it("never gives a part of an event", async () => {
      const event = JSON.stringify(
        { event: { request: { headers: ["session=made-up-cookie"] } } },
        null,
        4,
      );
      const cut = event.slice(0, event.indexOf("cookie") + 7);
      const { withTail } = setUp(
        `process.stdout.write(${JSON.stringify(cut)}); process.exitCode = 1;`,
      );

      const result = await withTail(
        `const end = await tail.ended; show({ ...end, seen: text() });`,
      );

      expect(result).toEqual({
        reason: "Wrangler ended with the code 1",
        output: "",
        seen: cut,
      });
    });

    it("comes after all the output", async () => {
      const { withTail } = setUp(`
        const event = JSON.stringify({ text: "é".repeat(300_000) }, null, 4);
        process.stdout.write(event + "\\n");`);

      const seen = await withTail(
        `await tail.ended; show(JSON.parse(text()).text.length);`,
      );

      expect(seen).toBe(300_000);
    });

    it("doesn't wait for a process that keeps the pipes open", async () => {
      const { notes, withTail } = setUp(`
        ${starts(`${note("pid", "process.pid")} ${STAY} console.log("ready");`)}
        second.unref();
        const wait = setInterval(() => {
          if (require("node:fs").existsSync("pid")) process.exit(1);
        }, 20);`);

      const result = await withTail(`
        const { reason } = await tail.ended;
        show({ reason, hasEnded: tail.hasEnded(), stopped: await tail.stop(200) });`);

      // The second process got no signal, so it had to be ended by force.
      expect(result).toEqual({
        reason: "Wrangler ended with the code 1",
        hasEnded: true,
        stopped: false,
      });
      expect(await isGone(notes("pid")[0])).toBe(true);
    });

    it("gives the error when there is no Wrangler", async () => {
      const { withTail } = setUp();

      const result = await withTail(`
        const early = await tail.stop(200);
        const { reason, output } = await tail.ended;
        show({ early, reason, output, hasEnded: tail.hasEnded(), late: await tail.stop(200) });`);

      expect(result).toEqual({
        early: true,
        reason: expect.stringContaining("ENOENT"),
        output: "",
        hasEnded: true,
        late: true,
      });
    });
  });
});
