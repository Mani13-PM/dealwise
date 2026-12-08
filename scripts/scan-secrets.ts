/**
 * Secrets scan (DW-16 step 5). Exits 1 when anything is found.
 *   pnpm check:secrets
 * Scans: every added line in the git history (all branches), every tracked
 * file as it is now, the built browser files in .next/static if present, and
 * checks that no .env file is tracked. Fictional values the tests use are in
 * scripts/secret-scan-allowlist.json, each with a reason. Findings show only
 * a prefix and a length.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { findSecrets, type SecretFinding } from "../src/lib/security/secret-scan";

const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 1024 * 1024 * 1024 });
const allowlist = JSON.parse(readFileSync(path.join(__dirname, "secret-scan-allowlist.json"), "utf8")) as { value: string; reason: string }[];
const allowed = new Set(allowlist.map((a) => a.value));
const problems: string[] = [];
const report = (where: string, findings: SecretFinding[]) => {
  for (const f of findings) problems.push(`${where}: ${f.pattern} ${f.preview}`);
};

// 1. History: added lines of every commit on every branch.
let commit = "";
let file = "";
let added: string[] = [];
const flush = () => {
  if (added.length) report(`commit ${commit.slice(0, 8)} ${file}`, findSecrets(added.join("\n"), allowed));
  added = [];
};
for (const line of git("log", "-p", "--all", "--no-color", "--no-ext-diff", "--format=commit %H").split("\n")) {
  if (line.startsWith("commit ")) {
    flush();
    commit = line.slice(7);
  } else if (line.startsWith("diff --git ")) {
    flush();
    file = line.split(" b/").at(-1) ?? "";
  } else if (line.startsWith("+") && !line.startsWith("+++")) {
    added.push(line.slice(1));
  }
}
flush();

// 2. Tracked files as they are now.
for (const tracked of git("ls-files", "-z").split("\0").filter(Boolean)) {
  if (!existsSync(tracked) || statSync(tracked).size > 5 * 1024 * 1024) continue;
  const buffer = readFileSync(tracked);
  if (buffer.includes(0)) continue; // binary
  report(tracked, findSecrets(buffer.toString("utf8"), allowed));
}

// 3. The built browser files, if the app has been built.
const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
if (existsSync(".next/static")) {
  for (const built of walk(".next/static").filter((f) => /\.(js|css|html|json|txt)$/.test(f))) report(built, findSecrets(readFileSync(built, "utf8"), allowed));
} else {
  console.log("No .next/static yet: run pnpm build to include the built browser files.");
}

// 4. No .env file is tracked.
for (const tracked of git("ls-files", "-z").split("\0").filter(Boolean)) {
  if (/(^|\/)\.env(\..+)?$/.test(tracked) && !tracked.endsWith(".env.example")) problems.push(`${tracked}: a .env file is tracked`);
}

const unique = [...new Set(problems)];
if (unique.length) {
  console.error(`Secrets scan: ${unique.length} finding(s).`);
  for (const p of unique) console.error(`  ${p}`);
  process.exit(1);
}
console.log(`Secrets scan: nothing found (history, ${git("ls-files").split("\n").filter(Boolean).length} tracked files${existsSync(".next/static") ? ", .next/static" : ""}; ${allowlist.length} fictional test values allowed).`);
