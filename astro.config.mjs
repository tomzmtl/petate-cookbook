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
  integrations: [react()],
});
