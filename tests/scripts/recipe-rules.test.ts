// The scripts of the repo are .mjs files that import .ts files directly in
// Node, with no build. This shows that the later import of recipes can use the
// rules in this way.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, expect, it } from "vitest";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "recipe-rules-"));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

it("lets a Node script check a recipe", () => {
  const rules = pathToFileURL(resolve("src/lib/recipes/rules.ts")).href;
  const script = join(dir, "check.mjs");
  writeFileSync(
    script,
    `import { checkRecipe, readRecipeInput } from ${JSON.stringify(rules)};
const good = {
  name: " Soupe ", slug: "soupe", draft: false, steps: ["Cuire."],
  lines: [{
    quantity: 2, unit: "cup", unitWord: null,
    productId: null, variantId: null, label: "Pois", note: "",
  }],
};
const bad = { ...good, slug: "Soupe", steps: [] };
const results = [good, bad].map((one) => checkRecipe(readRecipeInput(one)));
console.log(JSON.stringify(results));
`,
  );

  const output = execFileSync(process.execPath, [script], {
    encoding: "utf8",
    stdio: "pipe",
  });
  expect(JSON.parse(output)).toEqual([
    {
      ok: true,
      recipe: {
        name: "Soupe",
        slug: "soupe",
        draft: false,
        steps: ["Cuire."],
        lines: [
          {
            quantity: 2,
            unit: "cup",
            unitWord: null,
            productId: null,
            variantId: null,
            label: "Pois",
            note: null,
          },
        ],
      },
    },
    {
      ok: false,
      problems: [
        { field: "slug", index: null, reason: "bad" },
        { field: "steps", index: null, reason: "missing" },
      ],
    },
  ]);
});
