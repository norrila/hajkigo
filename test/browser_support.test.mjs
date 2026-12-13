// browser_support.test.mjs — the viewer's own code uses nothing newer than the browsers app/build.mjs
// targets (Safari 16, Chrome/Edge/Firefox 115). esbuild lowers syntax to the target but adds no
// polyfills, so a newer built-in fails at run time, and a regex lookbehind in a module-level
// literal stops the whole page from loading on Safari before 16.4.

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIRS = ["app/viewer", "app/shared"];
// Each with the first Safari that has it.
const TOO_NEW = [
  [/\(\?<[=!]/, "regex lookbehind (Safari 16.4)"],
  [/\b(Map|Object)\.groupBy\b/, "Map/Object.groupBy (Safari 17.4)"],
  [/\bPromise\.withResolvers\b/, "Promise.withResolvers (Safari 17.4)"],
  [/\.(toSorted|toReversed|toSpliced)\(/, "change-array-by-copy (Safari 16.0 has it, Firefox 115 does not)"],
  [/\.(union|intersection|difference|symmetricDifference|isSubsetOf|isSupersetOf|isDisjointFrom)\(/, "Set methods (Safari 17)"],
  [/\bIterator\.from\b|\.values\(\)\.(map|filter|take|drop|toArray)\(/, "iterator helpers (Safari 18.4)"],
];

test("viewer code uses no built-ins newer than the build target", () => {
  const found = [];
  for (const dir of DIRS) {
    for (const f of fs.readdirSync(path.join(ROOT, dir)).filter((n) => /\.(m?js)$/.test(n))) {
      fs.readFileSync(path.join(ROOT, dir, f), "utf8").split("\n").forEach((line, i) => {
        for (const [re, what] of TOO_NEW) if (re.test(line) && !/^\s*\/\//.test(line)) found.push(`${dir}/${f}:${i + 1} ${what}`);
      });
    }
  }
  assert.deepEqual(found, []);
});
