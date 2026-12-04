import { expect, type APIRequestContext } from "@playwright/test";

// Sets up made-up catalog products for the list's tests, through the
// inventaire's own forms (signed-in request context).

/** Creates a product and returns its id. */
export async function addProduct(
  request: APIRequestContext,
  baseURL: string,
  name: string,
  variants: string[] = [],
): Promise<string> {
  const response = await request.post("/inventaire", {
    headers: { Origin: baseURL },
    form: { intent: "create", q: name },
    maxRedirects: 0,
  });
  expect(response.status(), `create ${name}`).toBe(303);
  const id = response.headers()["location"].split("/").pop()!;
  for (const variant of variants) {
    const added = await request.post(`/inventaire/${id}`, {
      headers: { Origin: baseURL },
      form: { intent: "add-variant", variant },
      maxRedirects: 0,
    });
    expect(added.status(), `add ${variant} to ${name}`).toBe(303);
  }
  return id;
}
