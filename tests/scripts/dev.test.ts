import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo, type Server } from "node:net";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { makeScriptRepo, type ScriptRepo } from "../support/script-repo";

// Runs the real script with a fake `astro`, which records its arguments and
// LOCAL_STATE_DIR. No dev server ever starts.
const FOLDERS = {
  real: "data/d1",
  sandbox: ".wrangler/state",
  rehearsal: "data/rehearsal-d1",
};
const MODES = Object.keys(FOLDERS) as (keyof typeof FOLDERS)[];
const NONE = '{"message":"No dev server is running.","level":"info"}';
const RUNNING =
  '{"message":"Dev server running at http://localhost:4399/ (pid 1, uptime 5s)\\n  Network:","level":"info"}';

let repo: ScriptRepo;
let servers: Server[];

beforeEach(() => {
  repo = makeScriptRepo();
  servers = [];
  fakeAstro(NONE);
});

afterEach(async () => {
  for (const server of servers) await close(server);
  repo.remove();
});

/** `status` is what `astro dev status` prints; `body` runs for `astro dev`. */
function fakeAstro(status: string, body = "") {
  repo.fake(
    "astro",
    `if (args[1] === "status") { console.log(${JSON.stringify(status)}); }
     else { console.log("ASTRO STARTED"); ${body} }`,
  );
}

/** The calls that start a server, so without `astro dev status`. */
function starts() {
  return repo.calls("astro").filter((call) => call.args[1] !== "status");
}

function listen(host: string): Promise<number> {
  return new Promise((done, failed) => {
    const server = createServer();
    server.on("error", failed);
    server.listen(0, host, () => {
      servers.push(server);
      done((server.address() as AddressInfo).port);
    });
  });
}

function close(server: Server) {
  return new Promise((done) => server.close(done));
}

async function freePort(): Promise<number> {
  const port = await listen("127.0.0.1");
  await close(servers.pop()!);
  return port;
}

describe("the npm scripts", () => {
  it.each([
    ["dev", "real"],
    ["dev:sandbox", "sandbox"],
    ["dev:rehearsal", "rehearsal"],
  ])("npm run %s starts the %s mode", (name, mode) => {
    const { scripts } = JSON.parse(readFileSync("package.json", "utf8"));

    expect(scripts[name]).toBe(`node scripts/dev.mjs ${mode}`);
  });
});

describe.each(MODES)("dev.mjs %s", (mode) => {
  it("uses its own database folder and says so first, whatever the shell holds", async () => {
    const port = await freePort();

    const result = await repo.run("dev.mjs", [mode, "--port", String(port)], {
      env: { LOCAL_STATE_DIR: "somewhere/else" },
    });

    expect(result.status, result.output).toBe(0);
    expect(starts()).toHaveLength(1);
    expect(starts()[0].localStateDir).toBe(FOLDERS[mode]);
    const folder = result.output.indexOf(`Local database: ${FOLDERS[mode]}\n`);
    expect(folder).toBeGreaterThan(-1);
    expect(folder).toBeLessThan(result.output.indexOf("ASTRO STARTED"));
  });

  it("ignores Astro's lock only when it isn't the real mode", async () => {
    const port = await freePort();

    await repo.run("dev.mjs", [mode, "--port", String(port)]);

    expect(starts()[0].args).toEqual([
      "dev",
      "--port",
      String(port),
      ...(mode === "real" ? [] : ["--ignore-lock"]),
    ]);
  });

  it("stops when its port is taken", async () => {
    for (const host of ["127.0.0.1", "::1"]) {
      const port = await listen(host);

      const result = await repo.run("dev.mjs", [mode, `--port=${port}`]);

      expect(result.status).toBe(1);
      expect(result.output).toContain(`${port}`);
      expect(starts()).toEqual([]);
    }
  });

  it("names the command that makes a missing database, and goes on", async () => {
    const command = {
      real: "npm run db:migrate:local",
      sandbox: "npm run db:migrate:sandbox",
      rehearsal: "npm run import:catalog -- --rehearse",
    }[mode];
    const args = [mode, "--port", String(await freePort())];
    const files = join(
      repo.dir,
      FOLDERS[mode],
      "v3/d1/miniflare-D1DatabaseObject",
    );

    // Wrangler's own file beside the databases doesn't count as one.
    mkdirSync(files, { recursive: true });
    writeFileSync(join(files, "metadata.sqlite"), "");
    const without = await repo.run("dev.mjs", args);
    writeFileSync(join(files, "abc123.sqlite"), "");
    const withOne = await repo.run("dev.mjs", args);

    expect(without.output).toContain(command);
    expect(withOne.output).not.toContain(command);
    expect(starts()).toHaveLength(2);
  });
});

describe("dev.mjs", () => {
  // The port can be in use on this machine. The script then names it, so the
  // test reads it from the refusal instead.
  it.each([
    ["real", "4321"],
    ["sandbox", "4331"],
    ["rehearsal", "4332"],
  ])("%s has port %s by default", async (mode, port) => {
    const result = await repo.run("dev.mjs", [mode]);

    const used =
      starts()[0]?.args[2] ?? result.output.match(/[Pp]ort (\d+)/)?.[1];
    expect(used, result.output).toBe(port);
  });

  it("passes other flags on to Astro", async () => {
    const port = await freePort();

    await repo.run("dev.mjs", ["real", "--host", `--port=${port}`, "--open"]);

    expect(starts()[0].args).toEqual([
      "dev",
      "--port",
      String(port),
      "--host",
      "--open",
    ]);
  });

  it("real refuses when a server already runs, and says how to stop it", async () => {
    fakeAstro(RUNNING);

    const result = await repo.run("dev.mjs", [
      "real",
      "--port",
      String(await freePort()),
    ]);

    expect(result.status).toBe(1);
    expect(result.output).toContain("http://localhost:4399/");
    expect(result.output).toContain("npx astro dev stop");
    expect(starts()).toEqual([]);
  });

  it("real refuses when it can't tell if a server runs", async () => {
    fakeAstro("something new");

    const result = await repo.run("dev.mjs", [
      "real",
      "--port",
      String(await freePort()),
    ]);

    expect(result.status).toBe(1);
    expect(result.output).toContain("something new");
    expect(starts()).toEqual([]);
  });

  it.each(["sandbox", "rehearsal"])(
    "%s starts although a server runs",
    async (mode) => {
      fakeAstro(RUNNING);

      const result = await repo.run("dev.mjs", [
        mode,
        "--port",
        String(await freePort()),
      ]);

      expect(result.status, result.output).toBe(0);
      expect(starts()).toHaveLength(1);
    },
  );

  // `astro dev --ignore-lock stop` would stop the server on the real data.
  it.each(["stop", "status", "logs"])(
    "doesn't pass Astro's command %s on",
    async (command) => {
      const result = await repo.run("dev.mjs", ["sandbox", command]);

      expect(result.status).toBe(1);
      expect(result.output).toContain(`npx astro dev ${command}`);
      expect(repo.calls()).toEqual([]);
    },
  );

  it.each([
    ["an unknown mode", ["prod"]],
    ["no mode", []],
    ["a port that isn't a number", ["sandbox", "--port", "abc"]],
    ["a port without a value", ["sandbox", "--port"]],
  ])("refuses %s", async (_, args) => {
    const result = await repo.run("dev.mjs", args);

    expect(result.status).toBe(1);
    expect(result.output).toContain("Usage");
    expect(repo.calls()).toEqual([]);
  });

  it.each(["SIGINT", "SIGTERM"] as const)(
    "passes %s on to Astro and exits with its code",
    async (signal) => {
      fakeAstro(
        NONE,
        `process.on("${signal}", () => process.exit(7));
         setTimeout(() => process.exit(8), 4000);
         console.log("ASTRO READY");`,
      );
      let sent = false;

      const result = await repo.run(
        "dev.mjs",
        ["sandbox", "--port", String(await freePort())],
        {
          onOutput(child, output) {
            if (sent || !output.includes("ASTRO READY")) return;
            sent = true;
            child.kill(signal);
          },
        },
      );

      expect(result.status, result.output).toBe(7);
    },
  );
});
