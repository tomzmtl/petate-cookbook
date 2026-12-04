import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./session";

// The shopping list on the phone (spec/SPEC-shopping-list.md). React is
// mounted by a script served from /_astro/, not by an Astro island, so the
// CSP header stays as it is: no inline script anywhere.

/** Every console error and page error, CSP violations and React's included. */
function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (
      message.type() === "error" ||
      /content security policy/i.test(message.text())
    ) {
      errors.push(message.text());
    }
  });
  page.on("pageerror", (error) => errors.push(error.message));
  return errors;
}

test.beforeEach(async ({ context, baseURL }) => {
  await signIn(context, baseURL!);
});

test.describe("liste", () => {
  test("ships no executable inline script, only the JSON data block", async ({
    page,
  }) => {
    const response = await page.request.get("/liste");
    const html = await response.text();

    const inline = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>/g)].map(
      ([tag]) => tag,
    );
    expect(inline).toEqual([
      '<script type="application/json" id="liste-data">',
    ]);
    expect(html).toMatch(/<script[^>]*\bsrc="\/_astro\/[^"]+\.js"/);
  });

  test("React takes over the page cleanly, under the real CSP", async ({
    page,
  }) => {
    const errors = collectErrors(page);

    await page.goto("/liste");

    await expect(page.locator("#liste-root > [data-ready]")).toBeAttached();
    // A hydration mismatch is reported by now (React reports it before it
    // runs effects), as a console error or a page error.
    expect(errors).toEqual([]);
    await expect(page.getByLabel("Ajouter un article")).toBeVisible();
    await expect(page.getByText("La liste est vide.")).toBeVisible();
    await expect(page.getByRole("link", { name: "Inventaire" })).toBeVisible();
  });
});
