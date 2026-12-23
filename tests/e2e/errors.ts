import type { Page } from "@playwright/test";

/**
 * Collects each error of the page. A CSP violation is a console error too.
 *
 * Playwright's own check of a click can throw in the page when an event has no
 * place ("The provided value is non-finite"). Only an error whose stack names
 * that check stays out.
 */
export function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (
      message.type() === "error" ||
      /content security policy/i.test(message.text())
    ) {
      errors.push(message.text());
    }
  });
  page.on("pageerror", (error) => {
    if (!error.stack?.includes("expectHitTarget")) errors.push(error.message);
  });
  return errors;
}
