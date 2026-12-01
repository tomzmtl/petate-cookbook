/// <reference types="@cloudflare/vitest-plugin/types" />

// Bindings that exist only in Vitest (see vitest.config.ts).
declare namespace Cloudflare {
  interface Env {
    TEST_MIGRATIONS: import("cloudflare:test").D1Migration[];
  }
}
