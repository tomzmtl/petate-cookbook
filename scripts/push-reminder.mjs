// Says when a push to production is due (spec/SPEC-catalog-import.md, part 5).
// A SessionStart hook of Claude Code runs it, and adds the output to Claude's
// context. It must never fail a session: on any error it prints nothing, and
// it always exits with 0. It reads one small file, no database, no network.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { hasDatabase, REAL } from "./lib/local-db.mjs";
import { reminder } from "./lib/push-reminder.mjs";

try {
  const root = process.env.CLAUDE_PROJECT_DIR || ".";
  const text = reminder({
    hasDatabase: hasDatabase(join(root, REAL)),
    lastPush: readLastPush(join(root, "data/last-push.json")),
    now: Date.now(),
  });
  if (text !== null) console.log(text);
} catch {
  // Nothing: a reminder isn't worth an error at the start of a session.
}

/** What `db:push` wrote, or null when it never did. */
function readLastPush(file) {
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
  // A file that holds `null` is broken. It doesn't mean "no push was made".
  return JSON.parse(text) ?? {};
}
