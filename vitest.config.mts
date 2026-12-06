import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "scripts/**/*.test.ts"],
    // PGlite-backed integration tests spin up an in-process database.
    testTimeout: 30_000,
    // Booting PGlite, migrating and seeding in beforeAll can pass the
    // default 10 s hook limit on slower machines.
    hookTimeout: 60_000,
    // Each integration file compiles its own PGlite; more than two at once
    // starves the CPU and setup times out. `--maxWorkers=N` overrides this.
    maxWorkers: 2,
    // `pnpm test:coverage` turns this on. `include` lists every source file,
    // so files no test imports still show up, at 0%.
    coverage: {
      provider: "v8",
      include: ["src/**/*.{ts,tsx}"],
      exclude: ["src/**/*.test.{ts,tsx}", "src/test/**", "src/**/*.d.ts"],
      reporter: ["text", "html", "json-summary", "json"],
      reportsDirectory: "coverage",
      // Floors just under the measured figures (5 Dec 2026). Raise them as
      // tests are added; never lower them to make a change pass. Pages in
      // src/app are mostly covered by Playwright, which isn't counted here.
      thresholds: {
        statements: 72,
        branches: 61,
        functions: 69,
        lines: 73,
        // Money, checkout, webhooks, identity, the rules engine and quotes.
        "src/lib/{commerce,stripe,buyers,auth,money,rules,quotes}/**": {
          statements: 95,
          branches: 90,
          functions: 95,
          lines: 96,
        },
      },
    },
  },
});
