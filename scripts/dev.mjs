// Starts `astro dev` on one of the local databases.
//   npm run dev             the real data (data/d1), port 4321
//   npm run dev:sandbox     the test data (.wrangler/state), port 4331
//   npm run dev:rehearsal   the rehearsal (data/rehearsal-d1), port 4332
// Flags after `--` go to Astro; `--port` replaces the port above.
//
// A command must never answer with a server that uses another database. Astro
// has one lock file per project folder, and when an agent starts a second
// server it only prints the address of the first and exits normally. So the
// real mode keeps the lock but refuses when a server runs, and the two others
// ignore the lock and have a port of their own.

import { spawn, spawnSync } from "node:child_process";
import { connect } from "node:net";
import { hasDatabase, REAL, REHEARSAL, SANDBOX } from "./lib/local-db.mjs";

const ASTRO = "node_modules/.bin/astro";
const MODES = {
  real: { dir: REAL, port: 4321, make: "npm run db:migrate:local" },
  sandbox: { dir: SANDBOX, port: 4331, make: "npm run db:migrate:sandbox" },
  rehearsal: {
    dir: REHEARSAL,
    port: 4332,
    make: "npm run import:catalog -- --rehearse",
  },
};

const [name, ...args] = process.argv.slice(2);
if (!Object.hasOwn(MODES, name ?? "")) usage();
const mode = MODES[name];
const { port, flags } = readPort(args, mode.port);

// `astro dev stop` acts on the server in the lock file, whatever its mode.
const command = flags.find((flag) => /^(stop|status|logs)$/.test(flag));
if (command) fail(`Use: npx astro dev ${command}`);

if (name === "real") refuseSecondServer();
// When its port is taken, Astro silently takes the next one, and whoever
// opens the usual address then reads another server.
for (const host of ["127.0.0.1", "::1"]) {
  if (await accepts(host, port)) {
    fail(
      `Port ${port} is already in use. Stop what uses it, or add: -- --port <another>`,
    );
  }
}

console.log(`Local database: ${mode.dir}`);
if (!hasDatabase(mode.dir)) {
  console.log(`It doesn't exist yet. To make it: ${mode.make}`);
}

const child = spawn(
  ASTRO,
  [
    ...["dev", "--port", String(port)],
    ...(name === "real" ? [] : ["--ignore-lock"]),
    ...flags,
  ],
  { stdio: "inherit", env: { ...process.env, LOCAL_STATE_DIR: mode.dir } },
);
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => child.kill(signal));
}
child.on("error", (error) => fail(`Astro didn't start: ${error.message}`));
child.on("exit", (code) => process.exit(code ?? 1)); // null: ended by a signal

/** Takes `--port N` and `--port=N` out of `args`; the last one wins. */
function readPort(args, fallback) {
  let port = String(fallback);
  const flags = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--port") port = args[++i] ?? "";
    else if (args[i].startsWith("--port=")) port = args[i].slice(7);
    else flags.push(args[i]);
  }
  if (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535) usage();
  return { port: Number(port), flags };
}

/** Also clears a lock file whose process is gone: `astro dev status` does. */
function refuseSecondServer() {
  const { status, stdout, stderr, error } = spawnSync(
    ASTRO,
    ["dev", "status"],
    {
      encoding: "utf8",
    },
  );
  if (error) fail(`Astro didn't start: ${error.message}`);
  // Either text can be inside a line of JSON, when an agent runs this.
  const output = stdout + stderr;
  const running = output.match(/running at (https?:\/\/[^\s"\\]+)/);
  if (running) {
    fail(
      `A dev server already runs at ${running[1]}, maybe on another database.\n` +
        "To stop it: npx astro dev stop",
    );
  }
  if (status !== 0 || !output.includes("No dev server is running")) {
    fail(`Can't tell if a dev server already runs. Astro said:\n${output}`);
  }
}

/** Whether something accepts connections there. */
function accepts(host, port) {
  return new Promise((done) => {
    const socket = connect({ host, port });
    socket.on("connect", () => {
      socket.destroy();
      done(true);
    });
    socket.on("error", () => done(false));
  });
}

function usage() {
  fail(
    "Usage: node scripts/dev.mjs <real|sandbox|rehearsal> [--port <number>] [astro flags]",
  );
}

function fail(message) {
  console.error(message);
  process.exit(1);
}
