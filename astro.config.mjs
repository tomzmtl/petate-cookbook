// @ts-check
import { defineConfig } from "astro/config";

import cloudflare from "@astrojs/cloudflare";
import react from "@astrojs/react";

// https://astro.build/config
export default defineConfig({
  output: "server",
  // No Astro sessions: auth uses a signed cookie (spec), so no KV namespace.
  session: false,
  // No image transforms yet, so no Cloudflare Images binding.
  adapter: cloudflare({ imageService: "passthrough" }),
  integrations: [react()],
});
