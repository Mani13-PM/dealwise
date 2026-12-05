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
  },
});
