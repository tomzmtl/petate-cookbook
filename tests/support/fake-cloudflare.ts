import { existsSync, readFileSync } from "node:fs";
import {
  createServer as createSite,
  request as sendRequest,
  type IncomingHttpHeaders,
  type Server,
  type ServerResponse,
} from "node:http";
import {
  createServer as createTail,
  type AddressInfo,
  type Server as TailServer,
  type Socket,
} from "node:net";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { ScriptRepo } from "./script-repo";

// A simulated site and a simulated `wrangler tail`, for the tests of
// cpu-check.mjs. Both listen on free ports of 127.0.0.1, in the process of the
// test. Every value is made up.

export const PASSPHRASE = "sel poivre thym laurier romarin";
export const SESSION = "made-up-session-cookie";
export const VERSION = "11111111-2222-3333-4444-555555555555";
const FAKE_WRANGLER = pathToFileURL(
  resolve("tests/support/fake-wrangler.mjs"),
).href;
const SIGNALS_FILE = "tail-signals";
const PID_FILE = "tail-pid";

/** One request that the site got. */
export interface SiteRequest {
  method: string;
  path: string;
  headers: IncomingHttpHeaders;
  body: string;
  /** The value of X-Cpu-Check-Item. */
  item: string;
  /** When it arrived, in ms. */
  at: number;
  /** Whether the other side closed it before it got an answer. */
  closed: boolean;
}

/** What replaces the usual answer; `never` keeps the request open. */
export type Answer = { status?: number; wait?: number } | "never";

/** What the tail says of a request, in place of 2 ms and "ok". */
export type Event = { cpuTime?: unknown; outcome?: string } | "hold" | "lost";

export interface CloudflareOptions {
  /** The active versions; a text is an error of `wrangler deployments`. */
  versions?: { version_id: string; percentage: number }[] | string;
  answer?: (request: SiteRequest) => Answer | undefined;
  /** "hold" keeps an event until `release()`, and "lost" never sends it. */
  event?: (request: SiteRequest) => Event | undefined;
  /**
   * The port of a real site on this computer. It then gives each answer, in
   * place of the simulated pages. `answer` has no effect.
   */
  sitePort?: number;
  /** The fake tail notes SIGINT, but doesn't end. */
  ignoreSigint?: true;
}

export type FakeCloudflare = Awaited<ReturnType<typeof fakeCloudflare>>;

/** Starts both servers, and adds the fake `wrangler` to the repo. */
export async function fakeCloudflare(
  repo: ScriptRepo,
  options: CloudflareOptions = {},
) {
  const requests: SiteRequest[] = [];
  const held: string[] = [];
  const sockets = new Set<Socket>();
  let tail: Socket | null = null;
  let isConnected = () => {};
  const tailConnected = new Promise<void>((done) => (isConnected = done));

  /** Tells the fake tail what to do: print a text, or end. */
  function tell(message: object) {
    tail?.write(JSON.stringify(message) + "\n");
  }

  /** An event as Wrangler prints it, with all the headers of the request. */
  function eventText(
    request: Pick<SiteRequest, "method" | "path" | "headers">,
    status: number,
    { cpuTime = 2 as unknown, outcome = "ok" } = {},
  ) {
    const { method, path, headers } = request;
    const url = `${site.url}${path}`;
    const event = { request: { url, method, headers }, response: { status } };
    return (
      JSON.stringify({ outcome, cpuTime, logs: [], event }, null, 4) + "\n"
    );
  }

  function sendEvent(request: SiteRequest, status: number) {
    const { headers } = request;
    if (!headers["x-cpu-check-run"] || !headers["x-cpu-check-item"]) return;
    const event = options.event?.(request);
    if (event === "lost") return;
    if (event === "hold") held.push(eventText(request, status));
    else tell({ out: eventText(request, status, event) });
  }

  function usualStatus({ method, path, headers, body }: SiteRequest) {
    if (path === "/connexion") {
      if (method !== "POST") return 200;
      if (headers.origin !== site.url) return 403;
      const typed = new URLSearchParams(body).get("password");
      return typed === PASSPHRASE ? 303 : 401;
    }
    return headers.cookie === `session=${SESSION}` ? 200 : 302;
  }

  const siteServer = createSite(async (incoming, response) => {
    const request: SiteRequest = {
      method: incoming.method ?? "",
      path: incoming.url ?? "",
      headers: incoming.headers,
      body: "",
      item: String(incoming.headers["x-cpu-check-item"] ?? ""),
      at: performance.now(),
      closed: false,
    };
    requests.push(request);
    response.on("close", () => {
      request.closed = !response.writableFinished;
    });
    incoming.on("error", () => {}); // the command closed the request
    incoming.on("data", (chunk) => (request.body += chunk));
    incoming.on("end", async () => {
      if (options.sitePort !== undefined) {
        const status = await forward(request, response, options.sitePort);
        sendEvent(request, status);
        return;
      }
      const answer = options.answer?.(request);
      if (answer === "never") return;
      if (answer?.wait) {
        await new Promise((done) => setTimeout(done, answer.wait));
      }
      if (request.closed) return;
      const status = answer?.status ?? usualStatus(request);
      if (status === 303) {
        response.setHeader(
          "Set-Cookie",
          `session=${SESSION}; Path=/; HttpOnly`,
        );
        response.setHeader("Location", "/");
      }
      response.writeHead(status).end("made-up page");
      sendEvent(request, status);
    });
  });

  const tailServer = createTail((socket) => {
    tail = socket;
    socket.on("error", () => {}); // the fake tail ended
    isConnected();
  });

  for (const server of [siteServer, tailServer]) {
    server.on("connection", (socket: Socket) => {
      sockets.add(socket);
      socket.on("close", () => sockets.delete(socket));
    });
  }
  const site = { url: `http://127.0.0.1:${await listen(siteServer)}` };
  const tailPort = await listen(tailServer);

  repo.fake("wrangler", wranglerCode(tailPort, options));

  const lines = (file: string) => {
    const path = join(repo.dir, file);
    if (!existsSync(path)) return [];
    return readFileSync(path, "utf8").trimEnd().split("\n");
  };

  return {
    url: site.url,
    /** The requests to the site so far, in order. */
    requests,
    /** Resolves when the fake tail is connected. */
    tailConnected,
    eventText,
    /** Prints a text on the stdout of the tail. */
    print: (text: string) => tell({ out: text }),
    /** Sends the events that were held. */
    release: () => held.splice(0).forEach((text) => tell({ out: text })),
    /** Ends the tail, after these last texts. */
    endTail: (end: { code: number; stdout?: string; stderr?: string }) =>
      tell({ out: end.stdout ?? "", err: end.stderr ?? "", exit: end.code }),
    /** Each signal that the tail got. */
    tailSignals: () => lines(SIGNALS_FILE),
    /** Whether the process of the tail still runs. */
    tailRuns: () => lines(PID_FILE).some((pid) => isRunning(Number(pid))),
    close: async () => {
      for (const socket of sockets) socket.destroy();
      await Promise.all([close(siteServer), close(tailServer)]);
    },
  };
}

/**
 * Gives a request to the real site, unchanged, and its answer back. Resolves to
 * the status; 502 when the site doesn't answer.
 */
function forward(
  { method, path, headers, body }: SiteRequest,
  response: ServerResponse,
  port: number,
) {
  return new Promise<number>((done) => {
    const outgoing = sendRequest(
      { host: "localhost", port, method, path, headers },
      (answer) => {
        const status = answer.statusCode ?? 502;
        response.writeHead(status, answer.headers);
        answer.pipe(response);
        answer.on("end", () => done(status));
      },
    );
    outgoing.on("error", () => {
      response.writeHead(502).end();
      done(502);
    });
    outgoing.end(body);
  });
}

/**
 * The code of the fake `wrangler`. It accepts only the three commands that the
 * check may use. The tail ends when its server closes, so that no test leaves
 * a process behind.
 */
function wranglerCode(
  tailPort: number,
  { versions, ignoreSigint = undefined }: CloudflareOptions,
) {
  const active = versions ?? [{ version_id: VERSION, percentage: 100 }];
  const deployments =
    typeof active === "string"
      ? `console.error(${JSON.stringify(active)}); process.exitCode = 1;`
      : `console.log(${JSON.stringify(JSON.stringify({ id: "made-up", versions: active }, null, 2))});`;
  return `
const fs = require("node:fs");
const command = args.join(" ");
if (command === "deployments status --json") {
  ${deployments}
} else if (/^tail --format json --version-id [0-9a-f-]{36} --header X-Cpu-Check-Run:[a-z0-9]{12}$/.test(command)) {
  process.on("SIGINT", () => {
    fs.appendFileSync("${SIGNALS_FILE}", "SIGINT\\n");
    ${ignoreSigint ? "" : "process.exit(0);"}
  });
  fs.appendFileSync("${PID_FILE}", process.pid + "\\n");
  const socket = require("node:net").connect(${tailPort}, "127.0.0.1");
  socket.on("error", () => process.exit(9)).on("close", () => process.exit(9));
  require("node:readline").createInterface({ input: socket }).on("line", (line) => {
    const { out = "", err = "", exit } = JSON.parse(line);
    process.stderr.write(err);
    process.stdout.write(out, () => { if (exit !== undefined) process.exit(exit); });
  });
} else if (command.startsWith("d1 execute DB --remote ")) {
  import(${JSON.stringify(FAKE_WRANGLER)}).then((fake) => fake.main(args));
} else {
  console.error("The fake wrangler doesn't know this command");
  process.exitCode = 1;
}`;
}

function listen(server: Server | TailServer): Promise<number> {
  return new Promise((done, failed) => {
    server.on("error", failed);
    server.listen(0, "127.0.0.1", () =>
      done((server.address() as AddressInfo).port),
    );
  });
}

function close(server: Server | TailServer) {
  return new Promise((done) => server.close(done));
}

function isRunning(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
