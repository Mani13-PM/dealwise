/** Deletes the browser-test database so every Playwright run starts from a fresh seed. */
import { rmSync } from "node:fs";

const dir = process.env.PGLITE_DATA_DIR;
if (!dir || !dir.includes("dealwise-e2e")) throw new Error("e2e-reset only deletes the browser-test database (PGLITE_DATA_DIR must be the e2e folder)");
rmSync(dir, { recursive: true, force: true });
