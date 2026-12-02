import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// Runs the real script, as `npm run deploy` does, from a temp folder that
// stands in for the repo after `astro build`.
const SCRIPT = resolve("scripts/check-public-assets.mjs");

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "check-public-assets-"));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function addStaticFile(path: string) {
  const file = join(root, "dist/client", path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, "");
}

/** The deploy config the adapter writes next to the server build. */
function writeServerConfig(assetsDirectory: string) {
  mkdirSync(join(root, "dist/server"), { recursive: true });
  writeFileSync(
    join(root, "dist/server/wrangler.json"),
    JSON.stringify({
      assets: { directory: assetsDirectory, binding: "ASSETS" },
    }),
  );
}

function runCheck() {
  return spawnSync(process.execPath, [SCRIPT], { cwd: root, encoding: "utf8" });
}

describe("scripts/check-public-assets.mjs", () => {
  it("passes a build that holds only the expected files", () => {
    writeServerConfig("../client");
    addStaticFile("favicon.ico");
    addStaticFile("favicon.svg");
    addStaticFile("_astro/client.2n-DNJQV.js");
    addStaticFile("_astro/nested/chunk.css");

    const result = runCheck();

    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Static files OK (4 checked)");
  });

  it("stops on a private page two folders deep and names it", () => {
    writeServerConfig("../client");
    addStaticFile("favicon.ico");
    addStaticFile("liste/vue/index.html");

    const result = runCheck();

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("liste/vue/index.html");
    expect(result.stderr).not.toContain("favicon.ico");
  });

  // dist/server holds the build's copy of the local secrets: publishing any
  // folder but dist/client could serve them.
  it("stops when the deploy config publishes more than dist/client", () => {
    writeServerConfig("..");
    addStaticFile("favicon.ico");

    const result = runCheck();

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("publishes dist, not dist/client");
  });

  it("stops when the deploy config is missing", () => {
    addStaticFile("favicon.ico");

    const result = runCheck();

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("dist/server/wrangler.json not found");
  });

  it("stops when there is no build to check", () => {
    const result = runCheck();

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("dist/client not found");
  });
});
