import { describe, expect, it } from "vitest";
import { unexpectedAssets } from "../../scripts/lib/public-assets.mjs";

// Cloudflare serves the build's static files before the Worker runs, so the
// access rules never see them: whatever is in that folder is public.
describe("unexpectedAssets", () => {
  it("accepts what the site is meant to publish", () => {
    expect(
      unexpectedAssets([
        "_astro/client.2n-DNJQV.js",
        "_astro/nested/chunk.css",
        "favicon.ico",
        "favicon.svg",
        "_headers",
        ".assetsignore",
      ]),
    ).toEqual([]);
  });

  it("accepts the home-screen app's manifest and icons", () => {
    expect(
      unexpectedAssets([
        "manifest.webmanifest",
        "icons/icon.svg",
        "icons/apple-touch-icon.png",
        "icons/icon-192.png",
        "icons/icon-512.png",
      ]),
    ).toEqual([]);
  });

  it("flags anything else dropped in the icons folder", () => {
    expect(unexpectedAssets(["icons/notes.txt"])).toEqual(["icons/notes.txt"]);
  });

  it.each([
    ["a prerendered private page", "liste/index.html"],
    ["a data export dropped in public/", "export-liste.json"],
    ["local secrets", ".dev.vars"],
    ["a file that only looks like the Astro folder", "_astro-backup/x.js"],
    ["a favicon look-alike in a folder", "prive/favicon.ico"],
  ])("flags %s", (_, path) => {
    expect(unexpectedAssets([path])).toEqual([path]);
  });

  it("lists every unexpected file, sorted", () => {
    expect(
      unexpectedAssets(["z.html", "favicon.ico", "a.html", "_astro/x.js"]),
    ).toEqual(["a.html", "z.html"]);
  });
});
