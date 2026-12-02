import { expect, test } from "@playwright/test";
import { E2E_PASSPHRASE } from "./test-secrets";

test.describe("connexion", () => {
  test("a wrong passphrase shows the error", async ({ page }) => {
    await page.goto("/liste");
    await expect(page).toHaveURL("/connexion?next=/liste");

    await page.getByLabel("Mot de passe").fill("pas le bon mot de passe");
    await page.getByRole("button", { name: "Se connecter" }).click();

    await expect(page.getByText("Mot de passe incorrect")).toBeVisible();
    await expect(page).toHaveURL(/\/connexion/);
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

    await page.getByRole("button", { name: "Se déconnecter" }).click();
    await expect(page).toHaveURL("/");

    await page.goto("/liste");
    await expect(page).toHaveURL("/connexion?next=/liste");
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
