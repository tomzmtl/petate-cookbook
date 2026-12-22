// When a push to production is due (spec/SPEC-catalog-import.md, part 5).
// Pure: no Node import, so the unit tests can run it in workerd.

const DAY = 24 * 60 * 60 * 1000;
const FOR_CLAUDE =
  "Pass the line above on to the owner in your first answer. Do not push without the owner's go.";

/**
 * The French line for the owner and a line for Claude, or null when there's
 * nothing to say.
 *
 * @param {object} input
 * @param {boolean} input.hasDatabase whether the real local database exists
 * @param {{ pushedAt: string, checkedEqualAt?: string } | null} input.lastPush
 *   what `data/last-push.json` holds, or null when there's no such file
 * @param {number} input.now in milliseconds
 * @returns {string | null}
 */
export function reminder({ hasDatabase, lastPush, now }) {
  if (!hasDatabase) return null;
  if (lastPush === null) {
    return `Aucun envoi en production pour l'instant (npm run db:push)\n${FOR_CLAUDE}`;
  }
  const { pushedAt, checkedEqualAt = pushedAt } = lastPush;
  const age = now - Date.parse(pushedAt);
  const checkAge = now - Date.parse(checkedEqualAt);
  // Also false for a time that doesn't parse, which gives NaN.
  if (!(age > DAY && checkAge > DAY)) return null;
  const days = Math.floor(age / DAY);
  return `Dernier envoi en production : il y a ${days} ${days === 1 ? "jour" : "jours"} (npm run db:push)\n${FOR_CLAUDE}`;
}
