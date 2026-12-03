import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { getSchemaVersion } from "../../src/lib/server/db/meta";

describe("getSchemaVersion", () => {
  it("returns 2 once the migrations are applied to an empty D1", async () => {
    await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);

    expect(await getSchemaVersion(env.DB)).toBe(2);
  });
});
