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

function runCheck() {
  return spawnSync(process.execPath, [SCRIPT], { cwd: root, encoding: "utf8" });
}

describe("scripts/check-public-assets.mjs", () => {
  it("passes a build that holds only the expected files", () => {
    addStaticFile("favicon.ico");
    addStaticFile("favicon.svg");
    addStaticFile("_astro/client.2n-DNJQV.js");
    addStaticFile("_astro/nested/chunk.css");

    const result = runCheck();

    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Static files OK (4 checked)");
  });

  it("stops on a private page two folders deep and names it", () => {
    addStaticFile("favicon.ico");
    addStaticFile("liste/vue/index.html");

    const result = runCheck();

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("liste/vue/index.html");
    expect(result.stderr).not.toContain("favicon.ico");
  });

  it("stops when there is no build to check", () => {
    const result = runCheck();

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("dist/client not found");
  });
});
