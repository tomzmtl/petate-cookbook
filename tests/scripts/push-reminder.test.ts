import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { makeScriptRepo, type ScriptRepo } from "../support/script-repo";

const FOR_CLAUDE =
  "Pass the line above on to the owner in your first answer. Do not push without the owner's go.\n";
const TWO_DAYS = `Dernier envoi en production : il y a 2 jours (npm run db:push)\n${FOR_CLAUDE}`;
const NEVER = `Aucun envoi en production pour l'instant (npm run db:push)\n${FOR_CLAUDE}`;

let repo: ScriptRepo;

beforeEach(() => {
  repo = makeScriptRepo();
  const files = join(repo.dir, "data/d1/v3/d1/miniflare-D1DatabaseObject");
  mkdirSync(files, { recursive: true });
  // Not a real database: the script only looks if the file is there.
  writeFileSync(join(files, "abc.sqlite"), "");
});

afterEach(() => repo.remove());

function writeLastPush(text: string) {
  writeFileSync(join(repo.dir, "data/last-push.json"), text);
}

function hoursAgo(hours: number) {
  const pushedAt = new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
  return JSON.stringify({ pushedAt });
}

/** As the hook does. A Claude session that runs the tests sets it as well. */
function remind(projectDir = repo.dir) {
  return repo.run("push-reminder.mjs", [], {
    env: { CLAUDE_PROJECT_DIR: projectDir },
  });
}

describe("push-reminder.mjs", () => {
  it("prints the reminder, and the line for Claude", async () => {
    writeLastPush(hoursAgo(50));

    expect(await remind()).toEqual({ status: 0, output: TWO_DAYS });
  });

  it("uses the current folder without CLAUDE_PROJECT_DIR", async () => {
    writeLastPush(hoursAgo(50));

    expect(await remind("")).toEqual({ status: 0, output: TWO_DAYS });
  });

  it("looks in CLAUDE_PROJECT_DIR, not in the current folder", async () => {
    writeLastPush(hoursAgo(50));
    const elsewhere = join(repo.dir, "elsewhere");
    mkdirSync(elsewhere);

    expect(await remind(elsewhere)).toEqual({ status: 0, output: "" });
  });

  it("says so when no push was made", async () => {
    expect(await remind()).toEqual({ status: 0, output: NEVER });
  });

  it("prints nothing after a recent push", async () => {
    writeLastPush(hoursAgo(1));

    expect(await remind()).toEqual({ status: 0, output: "" });
  });

  it("prints nothing without data/", async () => {
    rmSync(join(repo.dir, "data"), { recursive: true });

    expect(await remind()).toEqual({ status: 0, output: "" });
  });

  it.each(["{ broken", "", "null", "[]"])(
    "prints nothing when last-push.json holds %j",
    async (text) => {
      writeLastPush(text);

      expect(await remind()).toEqual({ status: 0, output: "" });
    },
  );

  it("prints nothing when last-push.json can't be read", async () => {
    mkdirSync(join(repo.dir, "data/last-push.json"));

    expect(await remind()).toEqual({ status: 0, output: "" });
  });
});
