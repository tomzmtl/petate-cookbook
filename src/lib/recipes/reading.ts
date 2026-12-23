// What the page of a recipe remembers for this visit: ×2, the read mode and its
// taps (spec/SPEC-fiche-redesign.md, "Read mode"). The browser keeps it in
// history.state, through a reload and Back, but not when the recipe is opened
// again. Without the DOM. Public code, and small: it is on each recipe.

/** What the page of a recipe remembers for this visit, in history.state. */
export interface Visit {
  doubled: boolean;
  reading: boolean;
  /** The places of the crossed-out ingredients, from 0. */
  used: number[];
  /** The highlighted step, from 0. */
  step: number | null;
}

/** The number of ingredients and of steps of the recipe. */
export interface Size {
  lines: number;
  steps: number;
}

/** Any value, as an object with fields of any type. */
function fields(state: unknown): Record<string, unknown> {
  return Object(state);
}

function isPlace(value: unknown, count: number): value is number {
  return Number.isInteger(value) && 0 <= Number(value) && Number(value) < count;
}

/**
 * Reads history.state, which can be anything. The taps name an ingredient or a
 * step by its place, so they go away when the recipe has other numbers now: a
 * wrong ingredient crossed out is worse than none.
 */
export function readVisit(state: unknown, size: Size): Visit {
  const { doubled, reading, used, step, lines, steps } = fields(state);
  const fits = lines === size.lines && steps === size.steps;
  return {
    doubled: doubled === true,
    reading: reading === true,
    used:
      fits && Array.isArray(used)
        ? used.filter((place) => isPlace(place, size.lines))
        : [],
    step: fits && isPlace(step, size.steps) ? step : null,
  };
}

/** What goes in history.state. `scroll` is for the entry of the normal view. */
export function stateOf(visit: Visit, size: Size, scroll?: number): object {
  return { ...visit, ...size, scroll };
}

export function tapLine(visit: Visit, index: number): Visit {
  const { used } = visit;
  return {
    ...visit,
    used: used.includes(index)
      ? used.filter((place) => place !== index)
      : [...used, index],
  };
}

export function tapStep(visit: Visit, index: number): Visit {
  return { ...visit, step: visit.step === index ? null : index };
}

/** After Back, Forward or "Quitter": only `reading` comes from the entry. */
export function arrive(visit: Visit, state: unknown): Visit {
  return { ...visit, reading: fields(state).reading === true };
}

/** The place on the page to go back to. */
export function scrollOf(state: unknown): number {
  const { scroll } = fields(state);
  return Number.isFinite(scroll) ? Number(scroll) : 0;
}
