// build_site.mjs — the static demo site for GitHub Pages: the bundled viewer (app/dist, from
// `npm run build`) plus the files in site/ (configuration, cut tiles, search indexes: tools/static/export_site.mjs),
// written to _site/. No server, no database, no admin page.
// Usage: npm run build && node tools/static/build_site.mjs
//
// A Pages project site lives under a sub-path (https://<owner>.github.io/<repo>/), so every
// address the page uses is made relative, and the page is marked static for the viewer
// (app/viewer/main.js, STATIC).

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const DIST = path.join(ROOT, "app", "dist");
const SITE = path.join(ROOT, "site");
export const OUT = path.join(ROOT, "_site");
export const STATIC_META = '<meta name="hajkigo-static" content="1">';
const ADMIN = /^admin[-.]/; // the admin page and its bundle: never on a public site

export function staticHtml(html) {
  // Root-relative "/index-….js" → "index-….js"; the page must have exactly the two it is built with.
  const rooted = html.match(/(src|href)="\/(?!\/)/g) ?? [];
  if (rooted.length !== 2) throw new Error(`expected 2 root-relative addresses in index.html, found ${rooted.length}`);
  const out = html.replace(/(src|href)="\/(?!\/)/g, '$1="').replace("<head>", `<head>\n${STATIC_META}`);
  if (!out.includes(STATIC_META)) throw new Error("index.html has no <head>");
  return out;
}

function main() {
  if (!fs.existsSync(path.join(DIST, "index.html"))) throw new Error("app/dist/index.html missing: run npm run build first");
  if (!fs.existsSync(path.join(SITE, "api", "maps.json"))) throw new Error("site/api/maps.json missing: run tools/static/export_site.mjs");
  fs.rmSync(OUT, { recursive: true, force: true }); // only this tool's output
  fs.mkdirSync(OUT);
  for (const f of fs.readdirSync(DIST)) {
    if (ADMIN.test(f)) continue;
    if (f === "index.html") fs.writeFileSync(path.join(OUT, f), staticHtml(fs.readFileSync(path.join(DIST, f), "utf8")));
    else fs.copyFileSync(path.join(DIST, f), path.join(OUT, f));
  }
  fs.cpSync(SITE, OUT, { recursive: true }); // api/ and tiles/, beside the page
  fs.writeFileSync(path.join(OUT, ".nojekyll"), ""); // serve files as they are, no Jekyll pass
  console.log(`_site: ${fs.readdirSync(OUT).length} entries`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
