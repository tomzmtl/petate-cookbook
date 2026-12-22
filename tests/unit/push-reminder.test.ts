import { describe, expect, it } from "vitest";
import { reminder } from "../../scripts/lib/push-reminder.mjs";

const NOW = Date.parse("2026-12-22T12:00:00.000Z");
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

const FOR_CLAUDE =
  "Pass the line above on to the owner in your first answer. Do not push without the owner's go.";
const NEVER = `Aucun envoi en production pour l'instant (npm run db:push)\n${FOR_CLAUDE}`;
const daysAgo = (days: string) =>
  `Dernier envoi en production : il y a ${days} (npm run db:push)\n${FOR_CLAUDE}`;

const ago = (age: number) => new Date(NOW - age).toISOString();

function remind(
  lastPush: { pushedAt: string; checkedEqualAt?: string } | null,
  hasDatabase = true,
) {
  return reminder({ hasDatabase, lastPush, now: NOW });
}

describe("reminder", () => {
  it.each([
    ["just now", 0],
    ["23 h 59 min", 24 * HOUR - MINUTE],
    ["exactly 24 h", 24 * HOUR],
  ])("says nothing about a push of %s ago", (_, age) => {
    expect(remind({ pushedAt: ago(age) })).toBeNull();
  });

  it.each([
    ["just over 24 h", 24 * HOUR + 1, "1 jour"],
    ["47 h", 47 * HOUR, "1 jour"],
    ["just under 48 h", 48 * HOUR - 1, "1 jour"],
    ["48 h", 48 * HOUR, "2 jours"],
    ["10 days and a half", 252 * HOUR, "10 jours"],
  ])("gives the full days since a push of %s ago", (_, age, days) => {
    expect(remind({ pushedAt: ago(age) })).toBe(daysAgo(days));
  });

  it("says nothing when a recent check found nothing to push", () => {
    const lastPush = {
      pushedAt: ago(72 * HOUR),
      checkedEqualAt: ago(24 * HOUR),
    };

    expect(remind(lastPush)).toBeNull();
  });

  it("counts from the push, not from the check, when both are old", () => {
    const lastPush = {
      pushedAt: ago(72 * HOUR),
      checkedEqualAt: ago(25 * HOUR),
    };

    expect(remind(lastPush)).toBe(daysAgo("3 jours"));
  });

  it("says so when no push was made", () => {
    expect(remind(null)).toBe(NEVER);
  });

  it("says nothing without a local database, also after an old push", () => {
    expect(remind(null, false)).toBeNull();
    expect(remind({ pushedAt: ago(72 * HOUR) }, false)).toBeNull();
  });

  it("says nothing when a time doesn't parse", () => {
    expect(remind({ pushedAt: "hier" })).toBeNull();
    expect(
      remind({ pushedAt: ago(72 * HOUR), checkedEqualAt: "hier" }),
    ).toBeNull();
  });
});
