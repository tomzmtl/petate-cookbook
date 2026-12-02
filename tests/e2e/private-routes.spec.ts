import { expect, test } from "@playwright/test";

// The access rules themselves are covered in tests/integration/middleware.test.ts.
// These check that Astro actually runs them in the built Worker.
test.describe("routes privées (déconnecté)", () => {
  test("/liste redirects to the sign-in page", async ({ request }) => {
    const response = await request.get("/liste", { maxRedirects: 0 });

    expect(response.status()).toBe(302);
    expect(response.headers()["location"]).toBe("/connexion?next=/liste");
  });

  test("an unclassified page is private too", async ({ request }) => {
    const response = await request.get("/une-page-oubliee", {
      maxRedirects: 0,
    });

    expect(response.status()).toBe(302);
  });

  test("a private API route answers 401", async ({ request }) => {
    const response = await request.get("/api/test", { maxRedirects: 0 });

    expect(response.status()).toBe(401);
  });

  // Astro's own origin check only covers form content types, so these use a
  // JSON body and a PUT: only our check in guard.ts refuses them.
  test("a cross-site JSON POST is refused with 403", async ({ request }) => {
    const response = await request.post("/", {
      headers: { Origin: "https://evil.example" },
      data: { item: "test" },
      maxRedirects: 0,
    });

    expect(response.status()).toBe(403);
  });

  test("a cross-site PUT is refused with 403", async ({ request }) => {
    const response = await request.put("/", {
      headers: { Origin: "https://evil.example" },
      data: { item: "test" },
      maxRedirects: 0,
    });

    expect(response.status()).toBe(403);
  });

  test("the public home page is still served", async ({ request }) => {
    const response = await request.get("/", { maxRedirects: 0 });

    expect(response.status()).toBe(200);
  });
});
