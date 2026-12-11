// third-party.test.mjs — THIRD-PARTY.md lists every npm package hajkigo installs, at the installed
// version, so a new or upgraded dependency cannot go in without its licence row.
// Run: npm test

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const ROOT = new URL("../", import.meta.url);
const read = (name) => fs.readFileSync(new URL(name, ROOT), "utf8");
// esbuild has one optional binary package per platform; only one is installed, so they share a row.
const ESBUILD_PLATFORM = "@esbuild/";
const ESBUILD_ROW = "@esbuild/<platform>";

// The table rows of THIRD-PARTY.md as { package: version }; the first cell's name is the package
// name, any words after it ("ol (OpenLayers)") are a gloss.
function listed() {
  const rows = {};
  for (const line of read("THIRD-PARTY.md").split("\n")) {
    const cells = line.split("|").map((c) => c.trim());
    if (cells.length < 4 || !cells[1] || cells[1] === "Package" || /^-+$/.test(cells[1])) continue;
    rows[cells[1].split(" ")[0]] = cells[2];
  }
  return rows;
}

test("every installed npm package has a row, at its installed version", () => {
  const lock = JSON.parse(read("package-lock.json"));
  const rows = listed();
  const missing = [];
  for (const [key, entry] of Object.entries(lock.packages)) {
    if (!key) continue; // the root project itself
    const name = key.split("node_modules/").pop();
    const row = name.startsWith(ESBUILD_PLATFORM) ? ESBUILD_ROW : name;
    if (rows[row] !== entry.version) missing.push(`${name}@${entry.version} (listed: ${rows[row] ?? "no row"})`);
  }
  assert.deepEqual(missing, [], "add or correct these rows in THIRD-PARTY.md");
});
