import { describe, expect, it } from "vitest";
import { readDataBlock, writeDataBlock } from "../../src/lib/list/data-block";

describe("writeDataBlock", () => {
  it("can't end the <script> block, whatever a name contains", () => {
    const name = "</script><script>alert(1)</script>";

    const text = writeDataBlock({ name });

    expect(text).not.toMatch(/[<>&]/);
    expect(readDataBlock(text)).toEqual({ name });
  });

  it("escapes an HTML comment opener and an ampersand", () => {
    const name = "<!-- Sel & poivre";

    const text = writeDataBlock({ name });

    expect(text).not.toMatch(/[<>&]/);
    expect(readDataBlock(text)).toEqual({ name });
  });

  it("escapes the two line separators JavaScript once treated as newlines", () => {
    const name = "avant\u2028pendant\u2029après";

    const text = writeDataBlock({ name });

    expect(text).not.toMatch(/[\u2028\u2029]/);
    expect(readDataBlock(text)).toEqual({ name });
  });

  it("keeps accents, ligatures and emoji as they are", () => {
    const value = { names: ["Crème", "Œufs", "Pâté 🥫"], count: 3 };

    expect(readDataBlock(writeDataBlock(value))).toEqual(value);
  });
});
