// Stand-in for the Worker entry in Vitest. The real entry
// (@astrojs/cloudflare/entrypoints/server) only exists after an Astro build,
// so tests import the modules they cover directly instead of going through it.
export default {
  fetch: () => new Response("Not found", { status: 404 }),
};
