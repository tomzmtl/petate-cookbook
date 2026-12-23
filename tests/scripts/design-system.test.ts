import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Keeps the design system true (spec/SPEC-fiche-redesign.md, R21): only
// tokens.css has raw values, and docs/design-system.md names the same tokens.
// It reads files, so it runs in Node, not in workerd.
const TOKENS = "src/styles/tokens.css";
const DOCUMENT = "docs/design-system.md";

/** The files that still have raw values. This list only gets shorter. */
const NOT_YET = [
  "src/pages/index.astro",
  "src/pages/inventaire/index.astro",
  "src/pages/inventaire/[id].astro",
  "src/styles/recette.css",
  "src/styles/liste.css",
  "src/styles/editeur.css",
];

/** Old names for the pages that are not converted yet: not in the document. */
const TEMPORARY = ["--space", "--color-text", "--color-bg"];

// ---- The raw values ----

const COLOR_NAMES =
  "aliceblue|antiquewhite|aqua|aquamarine|azure|beige|bisque|black|blanchedalmond|blue|blueviolet|brown|burlywood|cadetblue|chartreuse|chocolate|coral|cornflowerblue|cornsilk|crimson|cyan|darkblue|darkcyan|darkgoldenrod|darkgr[ae]y|darkgreen|darkkhaki|darkmagenta|darkolivegreen|darkorange|darkorchid|darkred|darksalmon|darkseagreen|darkslateblue|darkslategr[ae]y|darkturquoise|darkviolet|deeppink|deepskyblue|dimgr[ae]y|dodgerblue|firebrick|floralwhite|forestgreen|fuchsia|gainsboro|ghostwhite|gold|goldenrod|gr[ae]y|green|greenyellow|honeydew|hotpink|indianred|indigo|ivory|khaki|lavender|lavenderblush|lawngreen|lemonchiffon|lightblue|lightcoral|lightcyan|lightgoldenrodyellow|lightgr[ae]y|lightgreen|lightpink|lightsalmon|lightseagreen|lightskyblue|lightslategr[ae]y|lightsteelblue|lightyellow|lime|limegreen|linen|magenta|maroon|mediumaquamarine|mediumblue|mediumorchid|mediumpurple|mediumseagreen|mediumslateblue|mediumspringgreen|mediumturquoise|mediumvioletred|midnightblue|mintcream|mistyrose|moccasin|navajowhite|navy|oldlace|olive|olivedrab|orange|orangered|orchid|palegoldenrod|palegreen|paleturquoise|palevioletred|papayawhip|peachpuff|peru|pink|plum|powderblue|purple|rebeccapurple|red|rosybrown|royalblue|saddlebrown|salmon|sandybrown|seagreen|seashell|sienna|silver|skyblue|slateblue|slategr[ae]y|snow|springgreen|steelblue|tan|teal|thistle|tomato|turquoise|violet|wheat|white|whitesmoke|yellow|yellowgreen";

// Three or more hex digits after `#`, but no HTML entity (`&#160;`).
const HEX = /(?<!&)#(?:[\da-f]{8}|[\da-f]{6}|[\da-f]{4}|[\da-f]{3})(?![\w-])/gi;
const COLOR_FUNCTION =
  /(?<![\w-])(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix)\([^)]*\)?/gi;
// A declaration of CSS (`font-size: 1rem;`), a key of a style object in React
// (`fontSize: "1rem"`), or an attribute (`fill="red"`).
const VALUE = String.raw`\s*[:=]\s*("[^"]*"|'[^']*'|[^;{}]*)`;
// The names of colours only count here: elsewhere, "olive" can be a word.
const COLORED = new RegExp(
  String.raw`(?<![\w-])(?:--[\w-]+|(?:[a-z]+-)*color|[a-z]+Color|background(?:-?image)?|border(?:-?(?:top|right|bottom|left|block|inline)(?:-?(?:start|end))?)?|outline|fill|stroke|column-?rule|text-?decoration|(?:box|text)-?shadow)${VALUE}`,
  "gi",
);
const COLOR_NAME = new RegExp(`(?<![\\w-])(?:${COLOR_NAMES})(?![\\w-])`, "gi");
const MEASURED = new RegExp(
  String.raw`(?<![\w-])(?:font-?size|font|border-?(?:[a-z]+-?){0,2}radius|box-?shadow)${VALUE}`,
  "gi",
);
const PERMITTED =
  /var\(--[\w-]+\)|(?<![\w.-])(?:inherit|none|0|transparent|currentcolor)(?![\w.%-])|!important|["',\s]/gi;

/** The raw values in a style sheet, an Astro file or a React file. */
function rawValues(source: string): string[] {
  const text = source
    .replace(/\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->|(?<!:)\/\/.*/g, " ")
    // An address in the page, such as href="#add".
    .replace(/href=(["'])#.*?\1|url\((["']?)#.*?\2\)/gi, " ");
  const found = [
    ...(text.match(HEX) ?? []),
    ...(text.match(COLOR_FUNCTION) ?? []),
  ];
  for (const [, value] of text.matchAll(COLORED)) {
    found.push(...(value.match(COLOR_NAME) ?? []));
  }
  for (const [declaration, value] of text.matchAll(MEASURED)) {
    if (value.replace(PERMITTED, "") !== "") found.push(declaration.trim());
  }
  return found;
}

describe("rawValues", () => {
  it.each([
    "a { color: #fff; }",
    "a { color: #FFFEFA }",
    "a { color: #fffa; }",
    "a { color: #a4161a80; }",
    "a { background: rgb(0 0 0 / 0.15); }",
    "a { background: rgba(0, 0, 0, 0.15); }",
    "a { color: hsl(20 10% 10%); }",
    "a { color: white; }",
    "a { border-bottom: 1px solid Red; }",
    "a { border-inline-start: 1px solid red; }",
    "main { --line: gray; }",
    "a { font-size: 1.25rem; }",
    "a { font-size: 0.5em; }",
    "a { font-size: 0px; }",
    "a { font-size: calc(var(--size-text) * 2); }",
    "a { font-size: var(--size-text, 1rem); }",
    "a { font: 700 1rem/1.5 sans-serif; }",
    "a { border-radius: 999px; }",
    "a { border-top-left-radius: 3px; }",
    "a { border-radius: 0 0 5px var(--radius-card); }",
    "a {\n  box-shadow:\n    0 1px 2px var(--color-ink),\n    var(--shadow-card);\n}",
    '<li style={{ fontSize: "1rem" }}>',
    "<li style={{ borderRadius: 3 }}>",
    '<li style={{ color: "white" }}>',
    '<li style="color: white">',
    '<path fill="red" />',
    '<path stroke="#1c2540" />',
  ])("finds the raw value in %s", (text) => {
    expect(rawValues(text)).not.toEqual([]);
  });

  it.each([
    "a { color: var(--color-ink); background: transparent; }",
    "a { border: 1px solid currentColor; }",
    "a { font: inherit; border-radius: 0; box-shadow: none; }",
    "a { font-size: var(--size-text); font-weight: 700 }",
    "a { font-size: var(--size-text) !important; }",
    "a { font-family: var(--font-hand); }",
    "a { border-radius: var(--radius-card) var(--radius-card) 0 0; }",
    "a {\n  box-shadow:\n    var(--shadow-card),\n    var(--shadow-drag);\n}",
    "a { white-space: nowrap; border: none; margin: 0 1rem; }",
    ".recipe-editor #add-row,\n.recipe-editor #add-step { margin: 0; }",
    '<a href="#x">x</a>',
    '<a href="#add">Ajouter</a>',
    '<use href="#bed" />',
    "<p>Olive, orange &#160;: 3</p>",
    "/* once #fff */ a { margin: 0; } /* and font-size: 2rem */",
    "// color: white\nconst color = pick();",
    "<!-- #fff --><p>x</p>",
    '<svg fill="none" stroke="currentColor"></svg>',
    '<li style={{ fontSize: "var(--size-text)", lineHeight: 1 }}>',
  ])("finds nothing in %s", (text) => {
    expect(rawValues(text)).toEqual([]);
  });
});

const files = readdirSync("src", { recursive: true, encoding: "utf8" })
  .map((path) => join("src", path))
  .filter((path) => /\.(css|astro|tsx)$/.test(path) && path !== TOKENS);

describe("raw colours, font sizes, radii and shadows", () => {
  it.each(files.filter((path) => !NOT_YET.includes(path)))(
    "%s has none",
    (path) => {
      expect(rawValues(readFileSync(path, "utf8"))).toEqual([]);
    },
  );

  // Then take it out of NOT_YET.
  it.each(NOT_YET)("%s still has some", (path) => {
    expect(rawValues(readFileSync(path, "utf8"))).not.toEqual([]);
  });
});

// ---- The tokens ----

function readTokens(): Map<string, string> {
  const text = readFileSync(TOKENS, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const tokens = new Map<string, string>();
  for (const [, name, value] of text.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
    // The first one is the value for the phone. A media query comes later.
    if (!tokens.has(name)) tokens.set(name, value.trim());
  }
  return tokens;
}

describe("docs/design-system.md", () => {
  const named = () =>
    new Set(readFileSync(DOCUMENT, "utf8").match(/--[a-z][\w-]*/g));

  it("names each token", () => {
    const missing = [...readTokens().keys()].filter(
      (name) => !TEMPORARY.includes(name) && !named().has(name),
    );
    expect(missing).toEqual([]);
  });

  it("names no token that does not exist, and no temporary name", () => {
    const tokens = readTokens();
    const unknown = [...named()].filter(
      (name) => !tokens.has(name) || TEMPORARY.includes(name),
    );
    expect(unknown).toEqual([]);
  });
});

/** The contrast of WCAG 2 between two tokens with a hex colour. */
function contrast(first: string, second: string): number {
  const tokens = readTokens();
  const luminance = (name: string) => {
    const hex = /^#([\da-f]{6})$/i.exec(tokens.get(name) ?? "")?.[1];
    if (!hex) throw new Error(`${name} is not a colour with six hex digits`);
    const [r, g, b] = [0, 2, 4].map((start) => {
      const part = parseInt(hex.slice(start, start + 2), 16) / 255;
      return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [light, dark] = [luminance(first), luminance(second)].sort(
    (a, b) => b - a,
  );
  return (light + 0.05) / (dark + 0.05);
}

describe("contrast", () => {
  const TEXTS = ["ink", "muted", "pen", "danger"];
  const BACKGROUNDS = ["card", "field", "hover", "pressed"];

  it.each([
    ...TEXTS.flatMap((text) => BACKGROUNDS.map((back) => [text, back])),
    ["on-pen", "pen"],
    ["on-pen", "pen-strong"],
    ["on-pen", "danger"],
    ["on-pen", "danger-strong"],
    ["card", "ink"], // ×2 when it is on
  ])("%s on %s is at least 4.5", (text, back) => {
    expect(
      contrast(`--color-${text}`, `--color-${back}`),
    ).toBeGreaterThanOrEqual(4.5);
  });

  // The border of a field, of a button, of a field with an error, and the
  // focus ring.
  it.each(
    ["muted", "pen", "danger"].flatMap((border) =>
      BACKGROUNDS.map((back) => [border, back]),
    ),
  )("the border %s on %s is at least 3", (border, back) => {
    expect(
      contrast(`--color-${border}`, `--color-${back}`),
    ).toBeGreaterThanOrEqual(3);
  });
});

it("the home-screen app starts with the colour of the card", () => {
  const manifest = JSON.parse(
    readFileSync("public/manifest.webmanifest", "utf8"),
  );
  const card = readTokens().get("--color-card");
  expect(card).toBeTruthy();
  expect(manifest.background_color).toBe(card);
  expect(manifest.theme_color).toBe(card);
});
