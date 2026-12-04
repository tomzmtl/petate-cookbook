// @ts-check
import { defineConfig } from "astro/config";

import cloudflare from "@astrojs/cloudflare";
import react from "@astrojs/react";

// https://astro.build/config
export default defineConfig({
  output: "server",
  // No Astro sessions: auth uses a signed cookie (spec), so no KV namespace.
  session: false,
  adapter: cloudflare({
    // No image transforms yet, so no Cloudflare Images binding.
    imageService: "passthrough",
    // The e2e server keeps its local D1 apart from the dev one
    // (see tests/e2e/prepare-db.mjs). Unset, the default .wrangler/state.
    ...(process.env.E2E_PERSIST_DIR && {
      persistState: { path: process.env.E2E_PERSIST_DIR },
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
      // Never inline a script: the CSP in src/lib/server/auth/guard.ts
      // forbids inline script, and Astro inlines small ones (under 4 KB)
      // by default, which the browser then silently refuses to run.
      // Anything else keeps Vite's default limit.
      assetsInlineLimit: (filePath) =>
        filePath.endsWith(".js") ? false : undefined,
    },
  },
});
