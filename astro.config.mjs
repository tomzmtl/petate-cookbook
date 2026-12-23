// @ts-check
import { defineConfig } from "astro/config";

import cloudflare from "@astrojs/cloudflare";
import react from "@astrojs/react";

// https://astro.build/config
export default defineConfig({
  output: "server",
  // No Astro sessions: auth uses a signed cookie (spec), so no KV namespace.
  session: false,
  // The toolbar adds an inline script to each page in `astro dev`. The CSP
  // refuses it, and the error in the console could hide a real one.
  devToolbar: { enabled: false },
  adapter: cloudflare({
    // No image transforms yet, so no Cloudflare Images binding.
    imageService: "passthrough",
    // Which local D1 to use. scripts/dev.mjs sets it for each dev command
    // (the real data is in data/d1), playwright.config.ts for the e2e server.
    // Unset, the default: the sandbox in .wrangler/state, so a bare
    // `astro dev` never touches the real data.
    ...(process.env.LOCAL_STATE_DIR && {
      persistState: { path: process.env.LOCAL_STATE_DIR },
    }),
  }),
  integrations: [
    react({
      // No React Fast Refresh in `astro dev`. It rewrites every component
      // to need a setup script that Astro only adds, inline, for `client:`
      // islands, and this site has neither (the CSP forbids inline script;
      // React is mounted by a script file, see src/pages/liste.astro).
      // Without the setup the component throws as it loads, so in dev the
      // list never comes alive. JSX is still compiled, by Vite itself, and
      // saving a file reloads the page instead of patching it.
      exclude: [/\.[jt]sx$/],
    }),
  ],
  vite: {
    build: {
      // The kitchen iPad has Safari 15. With the default target, the build
      // writes `min-width: 1000px` as `width>=1000px`, and Safari 15 then
      // ignores the whole rule (spec/SPEC-recipes.md, R15). This is for CSS
      // only: Astro sets the target of the browser scripts itself, so nothing
      // converts them. scripts/check-safari15.mjs checks both.
      cssTarget: "safari15",
      // Never inline a script: the CSP in src/lib/server/auth/guard.ts
      // forbids inline script, and Astro inlines small ones (under 4 KB)
      // by default, which the browser then silently refuses to run.
      // Anything else keeps Vite's default limit.
      assetsInlineLimit: (filePath) =>
        filePath.endsWith(".js") ? false : undefined,
    },
  },
});
