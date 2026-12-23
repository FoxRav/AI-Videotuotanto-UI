// Syntax check for every JavaScript file of the app (node --check). Run: npm run check
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const files = [];
const walk = (dir) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith(".js")) files.push(p);
  }
};
for (const d of ["server", "web", "scripts", "tests"]) walk(path.join(ROOT, d));

let failed = 0;
for (const f of files) {
  const r = spawnSync(process.execPath, ["--check", f], { encoding: "utf8" });
  if (r.status !== 0) {
    failed++;
    console.error(`FAIL ${path.relative(ROOT, f)}\n${r.stderr}`);
  }
}
console.log(`${files.length - failed}/${files.length} tiedostoa OK`);
process.exit(failed ? 1 : 0);
