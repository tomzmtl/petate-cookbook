import { describe, expect, it } from "vitest";
import {
  exitCode,
  formatReport,
  judgeLine,
  LINES,
  median,
} from "../../scripts/lib/cpu-rules.mjs";

type Measured = Parameters<typeof judgeLine>[1][number];
type Judgement = ReturnType<typeof judgeLine>;

function line(id: string) {
  const found = LINES.find((l) => l.id === id);
  if (!found) throw new Error(`No line ${id}`);
  return found;
}

const PAGE = line("liste");
const SIGN_IN = line("sign-in");

/** One good answer of a page for each CPU time. */
function answers(times: (number | null)[], status = 200): Measured[] {
  return times.map((cpuTime) => ({
    status,
    figure: { cpuTime, outcome: "ok" },
  }));
}

/** `count` requests, of which only `arrived` have a figure (2 ms). */
function arrived(arrivedCount: number, count: number, status: number) {
  return Array.from({ length: count }, (_, i): Measured => ({
    status,
    figure: i < arrivedCount ? { cpuTime: 2, outcome: "ok" } : null,
  }));
}

const times = (count: number, ms: number) => Array<number>(count).fill(ms);

function judgement(over: Partial<Judgement> = {}): Judgement {
  return {
    name: "/liste",
    result: "ok",
    median: 2,
    highest: 4,
    figures: 20,
    count: 20,
    reasons: [],
    empty: false,
    ...over,
  };
}

describe("LINES", () => {
  it("has the lines of the report, in order", () => {
    const page = { count: 20, least: 15, status: 200 };
    expect(LINES).toEqual([
      { id: "connexion", name: "/connexion", ...page },
      { id: "sign-in", name: "Sign-in", count: 10, least: 8, status: 303 },
      { id: "accueil", name: "/", ...page },
      { id: "recette", name: "A recipe", ...page },
      { id: "liste", name: "/liste", ...page },
      { id: "inventaire", name: "/inventaire", ...page },
      { id: "produit", name: "A product", ...page },
      { id: "editeur", name: "/editeur", ...page },
      { id: "recette-editeur", name: "A saved recipe in the editor", ...page },
    ]);
  });
});

describe("median", () => {
  it.each([
    [[], null],
    [[0], 0],
    [[5, 1, 3], 3],
    [[4, 1, 3, 2], 2.5],
    // As texts, 10 comes before 9.
    [[10, 9, 8], 9],
    [[100, 9, 10], 10],
  ])("of %j is %j", (numbers, expected) => {
    expect(median(numbers)).toBe(expected);
  });

  it("leaves the numbers in their order", () => {
    const numbers = [3, 1, 2];
    median(numbers);
    expect(numbers).toEqual([3, 1, 2]);
  });
});

describe("judgeLine", () => {
  it.each([
    [6.5, [6, 7], "ok"],
    [7, [7, 7], "warning"],
    [9.5, [9, 9.5], "warning"],
    [10, [10, 10], "failure"],
  ])("with a median near %d ms", (_, [low, high], result) => {
    const measured = answers([...times(10, low), ...times(10, high)]);
    expect(judgeLine(PAGE, measured, null)).toMatchObject({
      result,
      median: (low + high) / 2,
      highest: high,
      figures: 20,
      count: 20,
      reasons: [],
    });
  });

  it("warns when one request reached 10 ms", () => {
    const nearly = answers([...times(19, 2), 9]);
    expect(judgeLine(PAGE, nearly, null).result).toBe("ok");

    const reached = answers([...times(19, 2), 10]);
    expect(judgeLine(PAGE, reached, null)).toMatchObject({
      result: "warning",
      median: 2,
      highest: 10,
    });
  });

  describe("when Cloudflare stopped a request", () => {
    const stopped = (status: number): Measured => ({
      status,
      figure: { cpuTime: 10, outcome: "exceededCpu" },
    });

    it.each([
      ["with a low median", [...answers(times(19, 2)), stopped(200)], null],
      ["with a status 503", [...answers(times(19, 2)), stopped(503)], null],
      ["with too few figures", [...arrived(3, 19, 200), stopped(503)], null],
      ["with a problem", [stopped(503)], { text: "the tail ended" }],
    ])("fails %s", (_, measured, problem) => {
      const judged = judgeLine(PAGE, measured, problem);
      expect(judged.result).toBe("failure");
      expect(judged.reasons).toContain(
        "Cloudflare stopped 1 request because of the CPU limit",
      );
    });

    it("fails with no CPU time", () => {
      const measured: Measured[] = [
        ...answers(times(19, 2)),
        { status: 503, figure: { cpuTime: null, outcome: "exceededCpu" } },
      ];
      expect(judgeLine(PAGE, measured, null).result).toBe("failure");
    });
  });

  it.each([
    [PAGE, 14, "unmeasured"],
    [PAGE, 15, "ok"],
    [SIGN_IN, 7, "unmeasured"],
    [SIGN_IN, 8, "ok"],
  ])("needs enough figures: $name, %d", (l, figures, result) => {
    const judged = judgeLine(l, arrived(figures, l.count, l.status), null);
    expect(judged).toMatchObject({ result, figures });
    expect(judged.reasons).toEqual(
      result === "ok"
        ? []
        : [
            `only ${figures} of ${l.count} figures arrived, and ${l.least} are necessary`,
          ],
    );
  });

  it("never takes a missing CPU time for 0 ms", () => {
    const judged = judgeLine(PAGE, answers(Array(20).fill(null)), null);
    expect(judged).toMatchObject({
      result: "unmeasured",
      median: null,
      highest: null,
      figures: 0,
    });
    expect(judged.reasons).toContain(
      "the tail gave no CPU time for 20 requests",
    );
    const report = formatReport([judged]);
    expect(report).not.toContain("0 ms");
    expect(report).not.toContain("OK");
  });

  it("counts a real 0 ms, and no impossible number", () => {
    expect(judgeLine(PAGE, answers(times(20, 0)), null)).toMatchObject({
      result: "ok",
      median: 0,
    });
    const odd = answers([...times(14, 2), NaN, Infinity, -1, 2]);
    expect(judgeLine(PAGE, odd, null)).toMatchObject({
      result: "ok",
      figures: 15,
      highest: 2,
    });
  });

  it("doesn't measure a line with one unexpected answer, but shows its figures", () => {
    const measured = [...answers(times(19, 12)), ...answers([12], 404)];
    const judged = judgeLine(PAGE, measured, null);
    expect(judged).toMatchObject({
      result: "unmeasured",
      median: 12,
      reasons: ["unexpected answers: 404 (1 time)"],
    });
    expect(formatReport([judged])).toContain("median 12 ms");
  });

  it("counts the unexpected answers of each status", () => {
    const measured = [
      ...answers(times(17, 2)),
      ...answers([2, 2], 500),
      ...answers([2], 303),
    ];
    expect(judgeLine(PAGE, measured, null).reasons).toEqual([
      "unexpected answers: 500 (2 times), 303 (1 time)",
    ]);
    // 303 is the good answer of the sign-in.
    expect(judgeLine(SIGN_IN, answers(times(10, 2), 303), null).result).toBe(
      "ok",
    );
  });

  it("gives the problem in place of the number of figures", () => {
    const problem = { text: "production has no recipe", empty: true as const };
    expect(judgeLine(PAGE, [], problem)).toMatchObject({
      result: "unmeasured",
      reasons: ["production has no recipe"],
      empty: true,
    });
    const noAnswer = [...answers([2]), { status: null, figure: null }];
    expect(judgeLine(PAGE, noAnswer, { text: "no answer" })).toMatchObject({
      result: "unmeasured",
      reasons: ["no answer"],
      empty: false,
    });
  });
});

describe("exitCode", () => {
  const ok = judgement();
  const warning = judgement({ result: "warning" });
  const empty = judgement({ result: "unmeasured", empty: true });
  const unmeasured = judgement({ result: "unmeasured" });
  const failure = judgement({ result: "failure" });

  it.each([
    ["OK and warnings", [ok, warning], false, 0],
    ["a line that production has no row for", [ok, empty], false, 0],
    ["a failure", [ok, failure], false, 1],
    ["another line that isn't measured", [empty, unmeasured], false, 1],
    ["a tail that ended, with all lines OK", [ok, ok], true, 1],
  ])("with %s", (_, judgements, tailEnded, expected) => {
    expect(exitCode(judgements, { tailEnded })).toBe(expected);
  });
});

describe("formatReport", () => {
  const lastLine = (report: string) => report.split("\n").at(-1);

  it("gives a row for each line, in columns, with the reasons under it", () => {
    const report = formatReport([
      judgement(),
      judgement({ name: "/", result: "warning", median: 7.5, highest: 11 }),
      judgement({
        name: "A recipe",
        result: "unmeasured",
        median: null,
        highest: null,
        figures: 0,
        reasons: ["first reason", "second reason"],
      }),
      judgement({ name: "Sign-in", result: "failure", median: 12 }),
    ]);
    expect(report.split("\n").slice(0, 6)).toEqual([
      "/liste    OK            median 2 ms    highest 4 ms   20 of 20 figures",
      "/         Warning       median 7.5 ms  highest 11 ms  20 of 20 figures",
      "A recipe  Not measured  -              -              0 of 20 figures",
      "  first reason",
      "  second reason",
      "Sign-in   Failure       median 12 ms   highest 4 ms   20 of 20 figures",
    ]);
  });

  it("ends with the number of lines that aren't OK", () => {
    const failure = judgement({ result: "failure" });
    const warning = judgement({ result: "warning" });
    const unmeasured = judgement({ result: "unmeasured" });
    const all = [
      ...[failure, warning, warning, unmeasured, unmeasured, unmeasured],
      ...[judgement(), judgement(), judgement()],
    ];
    expect(lastLine(formatReport(all))).toBe(
      "9 lines: 1 failed, 2 with a warning, 3 not measured.",
    );
    expect(lastLine(formatReport([judgement(), warning]))).toBe(
      "2 lines: 1 with a warning.",
    );
    expect(lastLine(formatReport(Array(9).fill(judgement())))).toBe(
      "9 lines: all OK.",
    );
  });

  it("names the next step only after a failure", () => {
    const step =
      "Next step: record a finding of the kind `performance` for each line that failed.";
    expect(formatReport([judgement({ result: "failure" })])).toContain(step);
    expect(
      formatReport([
        judgement({ result: "warning" }),
        judgement({ result: "unmeasured" }),
      ]),
    ).not.toContain("Next step");
  });
});
