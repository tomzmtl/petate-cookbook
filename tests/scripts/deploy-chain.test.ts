import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// There is no CI: `npm run deploy` is the only gate before production. It must
// run the checks and every test first, then build for real (the e2e run
// builds with made-up secrets, so the real build has to come after it), then
// check the files of that real build, and only then publish. The check of the
// CPU time comes after the publication, because it measures production.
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

  it("publishes, then checks the CPU as the last step", () => {
    expect(steps.at(-2)).toBe("wrangler deploy");
    expect(steps.at(-1)).toBe("node scripts/cpu-check.mjs --after-deploy");
  });

  it("has the same check of the CPU as a command of its own", () => {
    expect(scripts["cpu:check"]).toBe("node scripts/cpu-check.mjs");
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
    expect(check).toBe(position("wrangler deploy") - 1);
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
