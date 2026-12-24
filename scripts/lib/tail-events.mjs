// Reads the output of `wrangler tail --format json`. Pure: no Node import, so
// the unit tests can run it in workerd.
//
// An event holds the headers of its request, also the session cookie. Never
// print one, or a part of one.

/**
 * @typedef {{ item: string, cpuTime: number | null, outcome: string }} ItemFigure
 */

/**
 * Gives a function that takes the stream piece by piece, cut at any place, and
 * calls `onObject` for each complete JSON object. Wrangler prints an event on
 * many lines, so a line is not an event.
 *
 * An object starts only at the first column of a line. All text outside an
 * object is ignored, and an object that isn't valid JSON is dropped.
 *
 * @param {(object: unknown) => void} onObject
 * @returns {(text: string) => void}
 */
export function createObjectReader(onObject) {
  let object = "";
  let depth = 0; // open braces; 0 outside an object
  let inText = false;
  let escaped = false;
  let lineStart = true;

  /** @param {string} char */
  function read(char) {
    // Wrangler indents all that is inside an event. So this is a new one, also
    // when the one before it was cut.
    if (lineStart && char === "{") {
      object = "";
      depth = 0;
      inText = false;
      escaped = false;
    }
    const opens = char === "{" && (depth > 0 || lineStart);
    lineStart = char === "\n";
    if (depth === 0 && !opens) return;

    object += char;
    if (inText) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inText = false;
    } else if (char === '"') inText = true;
    else if (opens) depth += 1;
    else if (char === "}") {
      depth -= 1;
      if (depth === 0) finish();
    }
  }

  function finish() {
    const text = object;
    object = "";
    let value;
    try {
      value = JSON.parse(text);
    } catch {
      return;
    }
    onObject(value);
  }

  return (text) => {
    for (const char of text) read(char);
  };
}

/**
 * The figure of one event, or null when it isn't a request of this run. Only
 * the two headers of the check say which request it was: Cloudflare can hide
 * parts of the address.
 *
 * @param {any} event
 * @param {string} run
 * @returns {ItemFigure | null}
 */
export function readFigure(event, run) {
  const headers = new Map(
    Object.entries(event?.event?.request?.headers ?? {}).map(
      ([name, value]) => [name.toLowerCase(), value],
    ),
  );
  const item = headers.get("x-cpu-check-item");
  if (headers.get("x-cpu-check-run") !== run || typeof item !== "string") {
    return null;
  }
  const { cpuTime, outcome } = event;
  return {
    item,
    // A missing time is null, and never 0.
    cpuTime: Number.isFinite(cpuTime) && cpuTime >= 0 ? cpuTime : null,
    outcome: String(outcome),
  };
}
