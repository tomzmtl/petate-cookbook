// What `cpu:check` measures, and what its figures mean. Pure: no Node import,
// so the unit tests can run it in workerd.
//
// Cloudflare's free plan gives each request 10 ms of CPU time. A figure that
// is missing must never look like a good one.

/**
 * @typedef {{ cpuTime: number | null, outcome: string }} Figure what the tail
 *   said of one request
 * @typedef {{ status: number | null, figure: Figure | null }} Measured
 *   `status` is null when there was no answer
 * @typedef {{ text: string, empty?: true }} Problem why a line can't be
 *   measured; `empty` when production has no such row
 * @typedef {{ id: string, name: string, count: number, least: number, status: number }} Line
 *   `least` is the number of figures it needs, `status` the expected answer
 * @typedef {{
 *   name: string,
 *   result: "failure" | "unmeasured" | "warning" | "ok",
 *   median: number | null,
 *   highest: number | null,
 *   figures: number,
 *   count: number,
 *   reasons: string[],
 *   empty: boolean,
 * }} Judgement
 */

const LIMIT_MS = 10;
const WARNING_MS = 7;

const PAGE = { count: 20, least: 15, status: 200 };

/**
 * The lines of the report, in order.
 *
 * @type {Line[]}
 */
export const LINES = [
  { id: "connexion", name: "/connexion", ...PAGE },
  { id: "sign-in", name: "Sign-in", count: 10, least: 8, status: 303 },
  { id: "accueil", name: "/", ...PAGE },
  { id: "recette", name: "A recipe", ...PAGE },
  { id: "liste", name: "/liste", ...PAGE },
  { id: "inventaire", name: "/inventaire", ...PAGE },
  { id: "produit", name: "A product", ...PAGE },
  { id: "editeur", name: "/editeur", ...PAGE },
  { id: "recette-editeur", name: "A saved recipe in the editor", ...PAGE },
];

/**
 * The mean of the two middle numbers when their count is even; null for none.
 *
 * @param {number[]} numbers
 * @returns {number | null}
 */
export function median(numbers) {
  if (numbers.length === 0) return null;
  const sorted = [...numbers].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
}

/**
 * The result of one line. The order of the rules matters: a request that
 * Cloudflare stopped is a failure whatever else is missing, and incomplete
 * figures never pass for a sure result.
 *
 * @param {Line} line
 * @param {Measured[]} measured
 * @param {Problem | null} problem
 * @returns {Judgement}
 */
export function judgeLine(line, measured, problem) {
  const figures = measured.flatMap(({ figure }) => figure ?? []);
  const times = figures.flatMap(({ cpuTime }) =>
    isCpuTime(cpuTime) ? cpuTime : [],
  );
  const middle = median(times);
  const highest = times.length > 0 ? Math.max(...times) : null;
  const stopped = figures.filter((f) => f.outcome === "exceededCpu").length;
  const incomplete = whyIncomplete(line, measured, problem, times.length);

  /** @type {Judgement["result"]} */
  let result = "ok";
  if (stopped > 0) result = "failure";
  else if (incomplete.length > 0) result = "unmeasured";
  else if (middle !== null && middle >= LIMIT_MS) result = "failure";
  else if (
    (middle !== null && middle >= WARNING_MS) ||
    (highest !== null && highest >= LIMIT_MS)
  ) {
    result = "warning";
  }

  return {
    name: line.name,
    result,
    median: middle,
    highest,
    figures: times.length,
    count: line.count,
    reasons: [
      ...(stopped > 0
        ? [
            `Cloudflare stopped ${counted(stopped, "request")} because of the CPU limit`,
          ]
        : []),
      ...incomplete,
    ],
    empty: problem?.empty === true,
  };
}

/**
 * 1 for each failure and each line that isn't measured, unless production has
 * nothing to measure there, and when the tail ended before the check did.
 *
 * @param {Judgement[]} judgements
 * @param {{ tailEnded: boolean }} run
 * @returns {0 | 1}
 */
export function exitCode(judgements, { tailEnded }) {
  const bad = judgements.some(
    ({ result, empty }) =>
      result === "failure" || (result === "unmeasured" && !empty),
  );
  return tailEnded || bad ? 1 : 0;
}

const RESULT_NAMES = {
  ok: "OK",
  warning: "Warning",
  failure: "Failure",
  unmeasured: "Not measured",
};

/**
 * @param {Judgement[]} judgements
 * @returns {string}
 */
export function formatReport(judgements) {
  const rows = judgements.map((j) => [
    j.name,
    RESULT_NAMES[j.result],
    j.median === null ? "-" : `median ${j.median} ms`,
    j.highest === null ? "-" : `highest ${j.highest} ms`,
    `${j.figures} of ${j.count} figures`,
  ]);
  /** @param {number} column */
  const width = (column) => Math.max(...rows.map((row) => row[column].length));
  const table = rows.flatMap((row, i) => [
    row
      .map((cell, column) => cell.padEnd(width(column)))
      .join("  ")
      .trimEnd(),
    ...judgements[i].reasons.map((reason) => `  ${reason}`),
  ]);

  /** @param {Judgement["result"]} result */
  const count = (result) =>
    judgements.filter((j) => j.result === result).length;
  const failed = count("failure");
  const notOk = [
    { number: failed, text: "failed" },
    { number: count("warning"), text: "with a warning" },
    { number: count("unmeasured"), text: "not measured" },
  ]
    .filter(({ number }) => number > 0)
    .map(({ number, text }) => `${number} ${text}`);

  return [
    ...table,
    "",
    ...(failed > 0
      ? [
          "Next step: record a finding of the kind `performance` for each line that failed.",
        ]
      : []),
    `${judgements.length} lines: ${notOk.join(", ") || "all OK"}.`,
  ].join("\n");
}

/**
 * Why the figures of a line aren't complete, or aren't those of the page.
 *
 * @param {Line} line
 * @param {Measured[]} measured
 * @param {Problem | null} problem
 * @param {number} arrived
 * @returns {string[]}
 */
function whyIncomplete(line, measured, problem, arrived) {
  const reasons = [];
  if (problem !== null) {
    reasons.push(problem.text);
  } else if (arrived < line.least) {
    reasons.push(
      `only ${arrived} of ${line.count} figures arrived, and ${line.least} are necessary`,
    );
  }

  /** @type {Map<number, number>} */
  const unexpected = new Map();
  for (const { status } of measured) {
    if (status === null || status === line.status) continue;
    unexpected.set(status, (unexpected.get(status) ?? 0) + 1);
  }
  const untimed = measured.filter(({ figure }) => figure?.cpuTime === null);
  // A few missing times alone don't matter while enough figures are left.
  if (untimed.length > 0 && (reasons.length > 0 || unexpected.size > 0)) {
    reasons.push(
      `the tail gave no CPU time for ${counted(untimed.length, "request")}`,
    );
  }
  if (unexpected.size > 0) {
    const list = [...unexpected].map(
      ([status, times]) => `${status} (${counted(times, "time")})`,
    );
    reasons.push(`unexpected answers: ${list.join(", ")}`);
  }
  return reasons;
}

/**
 * @param {number | null} value
 * @returns {value is number}
 */
function isCpuTime(value) {
  return value !== null && Number.isFinite(value) && value >= 0;
}

/**
 * @param {number} number
 * @param {string} noun
 */
function counted(number, noun) {
  return `${number} ${noun}${number === 1 ? "" : "s"}`;
}
