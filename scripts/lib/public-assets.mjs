// What the site is meant to publish as static files. Cloudflare serves these
// before the Worker runs, so the access rules never apply to them: add a file
// here only if it's fine for anyone to read it.
const PUBLIC_FILES = new Set([
  "favicon.ico",
  "favicon.svg",
  // The home-screen app "Apisserie" (spec/SPEC-shopping-list.md): nothing
  // private, only the app's name, start page and icons.
  "manifest.webmanifest",
  "icons/icon.svg",
  "icons/apple-touch-icon.png",
  "icons/icon-192.png",
  "icons/icon-512.png",
  "_headers", // Cloudflare config, not served
  ".assetsignore", // Cloudflare config, not served
]);
const PUBLIC_FOLDERS = ["_astro/"]; // Astro's built CSS and JS

/**
 * The paths (relative to the static folder) that aren't on the list above.
 *
 * @param {string[]} paths
 * @returns {string[]}
 */
export function unexpectedAssets(paths) {
  return paths
    .filter(
      (path) =>
        !PUBLIC_FILES.has(path) &&
        !PUBLIC_FOLDERS.some((folder) => path.startsWith(folder)),
    )
    .sort();
}
