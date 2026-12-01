import { describe, expect, it } from "vitest";

describe("test harness", () => {
  it("runs inside the Workers runtime", () => {
    expect(navigator.userAgent).toBe("Cloudflare-Workers");
  });

  it("exposes WebCrypto, which the auth code will rely on", () => {
    expect(typeof crypto.subtle.importKey).toBe("function");
  });
});
