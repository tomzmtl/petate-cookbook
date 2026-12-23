import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// There is no CI: `npm run deploy` is the only gate before production. It must
// run the checks and every test first, then build for real (the e2e run
// builds with made-up secrets, so the real build has to come after it), then
// check the files of that real build, and only then publish.
const scripts: Record<string, string> = JSON.parse(
  readFileSync("package.json", "utf8"),
).scripts;
const deploy = scripts.deploy;
const steps = deploy.split("&&").map((step) => step.trim());

function position(step: string) {
  const index = steps.indexOf(step);
  expect(index, `"${step}" is missing from npm run deploy`).toBeGreaterThan(-1);
  return index;
}

describe("npm run deploy", () => {
  it("is a plain chain of steps that stops at the first failure", () => {
    expect(deploy).not.toMatch(/\|\||;|(?<!&)&(?!&)/);
  });

  it("publishes last", () => {
    expect(steps.at(-1)).toBe("wrangler deploy");
  });

  it("runs the checks and every test before the real build", () => {
    const build = position("astro build");
    expect(position("npm run check")).toBeLessThan(build);
    expect(position("npm test")).toBeLessThan(build);
    expect(position("npm run test:e2e")).toBeLessThan(build);
  });

  it("checks the static files of the real build, right before publishing", () => {
    const check = position("node scripts/check-public-assets.mjs");
    expect(check).toBeGreaterThan(position("astro build"));
    expect(check).toBe(steps.length - 2);
  });

  it("checks the real build for Safari 15 before publishing", () => {
    const check = position("node scripts/check-safari15.mjs");
    expect(check).toBeGreaterThan(position("astro build"));
    expect(check).toBeLessThan(
      position("node scripts/check-public-assets.mjs"),
    );
  });

  // The chain runs `npm test`, so narrowing that script (a --project or a
  // file filter) would quietly drop tests from the gate.
  it("runs every Vitest project through npm test", () => {
    expect(scripts.test).toBe("vitest run");
  });
});
