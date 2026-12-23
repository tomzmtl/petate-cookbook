import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// Runs the real script from a temp folder that stands in for the repo after
// `astro build`.
const SCRIPT = resolve("scripts/check-safari15.mjs");
const NEW_RULE = "@media (width>=1000px){main{display:grid}}";
const OLD_RULE = "@media (min-width:1000px){main>p{display:grid}}";

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "check-safari15-"));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function addFile(path: string, content: string) {
  const file = join(root, "dist", path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
}

/** A build with nothing that Safari 15 doesn't know. */
function addGoodBuild() {
  addFile(
    "client/_astro/liste.js",
    'import{a}from"./api.js";export const b=async()=>(await a?.())??1;',
  );
  addFile("client/_astro/recette.css", OLD_RULE);
  addFile("server/entry.mjs", `const css = ${JSON.stringify(OLD_RULE)};`);
}

function runCheck() {
  return spawnSync(process.execPath, [SCRIPT], { cwd: root, encoding: "utf8" });
}

function expectRefused(file: string) {
  const result = runCheck();
  expect(result.status).toBe(1);
  expect(result.stderr).toContain(file);
  return result;
}

describe("scripts/check-safari15.mjs", () => {
  it("passes a build that Safari 15 knows", () => {
    addGoodBuild();

    const result = runCheck();

    expect(result.status, result.stderr).toBe(0);
    expect(result.stderr).toBe("");
  });

  it.each([
    ["a CSS file", "client/_astro/new.css", NEW_RULE],
    [
      "a server file",
      "server/chunks/new.mjs",
      `const css = ${JSON.stringify(NEW_RULE)};`,
    ],
    [
      "a .js server file",
      "server/new.js",
      `const css = ${JSON.stringify(NEW_RULE)};`,
    ],
  ])("stops on a new media query in %s", (_, file, content) => {
    addGoodBuild();
    addFile(file, content);

    const result = expectRefused(`dist/${file}`);

    expect(result.stderr).toContain("(width>=1000px)");
    expect(result.stderr).not.toContain("liste.js");
  });

  it.each([
    ["a static block", "class A{static{globalThis.x=1}}new A;"],
    ["a lookbehind", "export const r=/(?<=a)b/;"],
    ["the regular expression flag v", "export const r=/[a--b]/v;"],
  ])("stops on %s in a script", (_, code) => {
    addGoodBuild();
    addFile("client/_astro/new.js", code);

    expectRefused("dist/client/_astro/new.js");
  });

  it("names each bad file", () => {
    addGoodBuild();
    addFile("client/_astro/new.css", NEW_RULE);
    addFile("client/_astro/new.js", "export const r=/(?<=a)b/;");

    expectRefused("dist/client/_astro/new.css");
    expectRefused("dist/client/_astro/new.js");
  });

  it.each([
    [
      "\\p{…} in a regular expression",
      "client/_astro/p.js",
      "export const r=/\\p{L}/u;",
    ],
    ["a source map", "server/entry.mjs.map", JSON.stringify([NEW_RULE])],
    ["new syntax on the server", "server/new.mjs", "export const r=/(?<=a)b/;"],
  ])("permits %s", (_, file, content) => {
    addGoodBuild();
    addFile(file, content);

    const result = runCheck();

    expect(result.status, result.stderr).toBe(0);
  });

  it("stops when there is no build to check", () => {
    expectRefused("dist/client/_astro");
  });

  it.each([
    ["dist/client/_astro", "server/entry.mjs", "client/_astro/a.css"],
    ["dist/server", "client/_astro/a.js", "server/wrangler.json"],
  ])("stops when %s has no script", (folder, script, other) => {
    addFile(script, "export{};");
    addFile(other, "{}");

    expectRefused(folder);
  });
});
