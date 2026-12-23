import { expect, test } from "@playwright/test";
import {
  createSessionCookie,
  sessionSigningSecret,
} from "../../src/lib/server/auth/session";
import {
  E2E_PASSPHRASE,
  E2E_PASSWORD_HASH,
  E2E_SESSION_SECRET,
} from "./test-secrets";

const ONE_DAY_MS = 24 * 60 * 60 * 1000;
const ONE_YEAR_MS = 365 * ONE_DAY_MS;

test.describe("connexion", () => {
  test("a wrong passphrase shows the error", async ({ page }) => {
    await page.goto("/liste");
    await expect(page).toHaveURL("/connexion?next=/liste");

    await page.getByLabel("Mot de passe").fill("pas le bon mot de passe");
    await page.getByRole("button", { name: "Se connecter" }).click();

    await expect(page.getByText("Mot de passe incorrect")).toBeVisible();
    await expect(page).toHaveURL(/\/connexion/);
  });

  test("the error is tied to the passphrase field, for screen readers", async ({
    page,
  }) => {
    await page.goto("/connexion");
    const field = page.getByLabel("Mot de passe");
    await expect(field).not.toHaveAttribute("aria-invalid");
    await expect(field).not.toHaveAttribute("aria-describedby");

    await field.fill("pas le bon mot de passe");
    await page.getByRole("button", { name: "Se connecter" }).click();

    await expect(field).toHaveAccessibleDescription("Mot de passe incorrect");
    await expect(field).toHaveAttribute("aria-invalid", "true");
  });

  test("the right passphrase leads to /liste, and signing out locks it again", async ({
    page,
  }) => {
    await page.goto("/liste");
    await page.getByLabel("Mot de passe").fill(E2E_PASSPHRASE);
    await page.getByRole("button", { name: "Se connecter" }).click();

    await expect(page).toHaveURL("/liste");
    await expect(
      page.getByRole("heading", { name: "Liste de courses" }),
    ).toBeVisible();
    // Kept out of caches and history, so it can't reappear after sign-out.
    const liste = await page.request.get("/liste", { maxRedirects: 0 });
    expect(liste.headers()["cache-control"]).toBe("private, no-store");

    await page.goto("/inventaire");
    await page.getByRole("button", { name: "Se déconnecter" }).click();
    await expect(page).toHaveURL("/");

    await page.goto("/liste");
    await expect(page).toHaveURL("/connexion?next=/liste");
  });

  test("after signing in, goes back to the page asked for, query included", async ({
    page,
  }) => {
    await page.goto("/liste?vue=test");
    await expect(page).toHaveURL(/\/connexion\?next=/);

    await page.getByLabel("Mot de passe").fill(E2E_PASSPHRASE);
    await page.getByRole("button", { name: "Se connecter" }).click();

    await expect(page).toHaveURL("/liste?vue=test");
  });

  test("an expired session cookie is refused", async ({ request, baseURL }) => {
    // Signed with the e2e server's made-up secrets, so only the date differs.
    const secret = sessionSigningSecret(E2E_SESSION_SECRET, E2E_PASSWORD_HASH);
    const cookieFor = async (now: number) =>
      (await createSessionCookie(secret, new URL(baseURL!), now)).split(";")[0];
    const fresh = await cookieFor(Date.now());
    const expired = await cookieFor(Date.now() - ONE_YEAR_MS - ONE_DAY_MS);

    const accepted = await request.get("/liste", {
      headers: { Cookie: fresh },
      maxRedirects: 0,
    });
    const refused = await request.get("/liste", {
      headers: { Cookie: expired },
      maxRedirects: 0,
    });

    expect(accepted.status()).toBe(200);
    expect(refused.status()).toBe(302);
    expect(refused.headers()["location"]).toBe("/connexion?next=/liste");
  });

  test("a malformed sign-in request is refused, not crashed on", async ({
    request,
    baseURL,
  }) => {
    const response = await request.post("/connexion", {
      headers: { Origin: baseURL!, "Content-Type": "application/json" },
      data: '{"password":"x"}',
    });

    expect(response.status()).toBe(400);
  });

  test("the sign-in page ships no JavaScript", async ({ page }) => {
    const scriptRequests: string[] = [];
    page.on("request", (request) => {
      if (request.resourceType() === "script") {
        scriptRequests.push(request.url());
      }
    });

    await page.goto("/connexion", { waitUntil: "load" });

    expect(scriptRequests).toEqual([]);
    await expect(page.locator("script")).toHaveCount(0);
  });
});
