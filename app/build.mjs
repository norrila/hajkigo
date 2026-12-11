// build.mjs — bundle the viewer and the admin page into app/dist with esbuild.
// Output names carry a content hash, so the server can let browsers cache
// them for a year; the HTML pages are rewritten to point at the new names.
// Usage: npm run build

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const APP = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.join(APP, "dist");
// Browsers municipal staff use: Edge/Chrome/Firefox/Safari of the last ~3 years.
const TARGET = ["chrome115", "edge115", "firefox115", "safari16"];
const PAGES = [
  { name: "index", entry: "viewer/main.js", css: "viewer/viewer.entry.css", html: "viewer/index.html" },
  { name: "admin", entry: "admin/admin.js", css: "admin/admin.entry.css", html: "admin/admin.html" },
];

fs.rmSync(DIST, { recursive: true, force: true });
fs.mkdirSync(DIST);
const started = performance.now();
for (const page of PAGES) {
  const result = await esbuild.build({
    entryPoints: { [page.name]: path.join(APP, page.entry), [`${page.name}-style`]: path.join(APP, page.css) },
    bundle: true,
    minify: true,
    format: "esm",
    target: TARGET,
    outdir: DIST,
    entryNames: "[name]-[hash]",
    chunkNames: "chunk-[hash]",
    splitting: true, // lazy parts (COG support) become their own files
    metafile: true,
    legalComments: "linked",
    logLevel: "warning",
  });
  const outs = Object.keys(result.metafile.outputs).map((o) => path.basename(o));
  const js = outs.find((o) => o.startsWith(`${page.name}-`) && o.endsWith(".js") && !o.includes("-style"));
  const css = outs.find((o) => o.endsWith(".css"));
  if (!js || !css) throw new Error(`build of ${page.name} produced ${outs.join(", ")}`);
  const html = fs.readFileSync(path.join(APP, page.html), "utf8").replace("{{JS}}", js).replace("{{CSS}}", css);
  fs.writeFileSync(path.join(DIST, `${page.name}.html`), html);
  for (const o of outs) console.log(`  ${o.padEnd(36)} ${(fs.statSync(path.join(DIST, o)).size / 1024).toFixed(1)} kB`);
}
console.log(`built in ${(performance.now() - started).toFixed(0)} ms`);
