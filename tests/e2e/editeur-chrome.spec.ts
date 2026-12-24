import { expect, test } from "@playwright/test";
import { signIn } from "./session";

// The layout of the recipe editor in Chrome, which the owner uses on the PC.
// All other tests run in Safari's engine. This file saves nothing.

test.beforeEach(async ({ context, baseURL }) => {
  await signIn(context, baseURL!);
});

// The new recipe is short, and the other one (prepare-db.mjs) is long.
for (const [name, path] of [
  ["a new recipe", "/editeur"],
  ["a long recipe", "/editeur/b0d6e700-0000-4000-8000-000000003001"],
]) {
  test(`the bar with the actions is at the bottom of the window: ${name}`, async ({
    page,
  }) => {
    for (const height of [700, 1100, 1500]) {
      await page.setViewportSize({ width: 1440, height });
      await page.goto(path);
      const bar = page.locator(".recipe-editor .actions");
      await expect(bar).toBeVisible();

      const { y, height: barHeight } = (await bar.boundingBox())!;

      expect(y + barHeight).toBeCloseTo(height, 0);
    }
  });
}
