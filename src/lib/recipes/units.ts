// The fixed measures of an ingredient line (spec/SPEC-recipes.md, "Units").
// This is the only list of them: the database does not check the code, so a
// new measure needs a line here and no migration.

export interface Measure {
  /** What recipe_ingredients.unit holds. */
  code: string;
  singular: string;
  plural: string;
  /** Another name, read when typed and never shown. */
  alias?: string;
  /** Shown as "1,5", as a scale reads. The others are shown as "1 ½". */
  decimals: boolean;
}

export const MEASURES: readonly Measure[] = [
  { code: "g", singular: "g", plural: "g", decimals: true },
  { code: "kg", singular: "kg", plural: "kg", decimals: true },
  { code: "ml", singular: "ml", plural: "ml", decimals: true },
  { code: "l", singular: "l", plural: "l", decimals: true },
  { code: "lb", singular: "lb", plural: "lb", decimals: false },
  { code: "oz", singular: "oz", plural: "oz", decimals: false },
  {
    code: "tsp",
    singular: "c. à thé",
    plural: "c. à thé",
    decimals: false,
  },
  {
    code: "tbsp",
    singular: "c. à table",
    plural: "c. à table",
    alias: "c. à soupe",
    decimals: false,
  },
  { code: "cup", singular: "tasse", plural: "tasses", decimals: false },
];
