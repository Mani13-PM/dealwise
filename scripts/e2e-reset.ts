/** Deletes the browser-test database so every Playwright run starts from a fresh seed. */
import { rmSync } from "node:fs";

rmSync("./.data/e2e", { recursive: true, force: true });
