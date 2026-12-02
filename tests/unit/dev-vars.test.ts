import { describe, expect, it } from "vitest";
import { setDevVar } from "../../scripts/lib/dev-vars.mjs";

describe("setDevVar", () => {
  it("creates the file content when there is none", () => {
    expect(setDevVar("", "OWNER_PASSWORD_HASH", "pbkdf2$1$a$b")).toBe(
      "OWNER_PASSWORD_HASH='pbkdf2$1$a$b'\n",
    );
  });

  it("replaces an existing value and keeps the other variables", () => {
    const before =
      "SESSION_SECRET='keep-me'\nOWNER_PASSWORD_HASH='old'\nOTHER=1\n";

    expect(setDevVar(before, "OWNER_PASSWORD_HASH", "new")).toBe(
      "SESSION_SECRET='keep-me'\nOWNER_PASSWORD_HASH='new'\nOTHER=1\n",
    );
  });

  it("appends to a file that has no trailing newline", () => {
    expect(
      setDevVar("SESSION_SECRET='keep-me'", "OWNER_PASSWORD_HASH", "new"),
    ).toBe("SESSION_SECRET='keep-me'\nOWNER_PASSWORD_HASH='new'\n");
  });

  it("doesn't touch a variable whose name only starts the same way", () => {
    expect(
      setDevVar("OWNER_PASSWORD_HASH_OLD='x'\n", "OWNER_PASSWORD_HASH", "new"),
    ).toBe("OWNER_PASSWORD_HASH_OLD='x'\nOWNER_PASSWORD_HASH='new'\n");
  });

  it("refuses a value it can't quote safely", () => {
    expect(() => setDevVar("", "KEY", "it's")).toThrow();
    expect(() => setDevVar("", "KEY", "two\nlines")).toThrow();
  });
});
