// export_config.mjs — write what the server would answer an anonymous visitor for the named maps
// (/api/grid, /api/maps, /api/maps/<id>) as files under site/api/, for the static demo site
// (tools/static/build_site.mjs, GitHub Pages). Run it after changing those maps in the database,
// and commit site/api/: the site is built from these files, with no database.
// Usage: node tools/static/export_config.mjs <map id> [<map id> ...]
//
// Refuses a map the static site cannot show: one with own PostGIS layers (they need the server's
// tiles and click answers), one closed to anonymous visitors, or one whose services are on this
// machine or a private network (a visitor's browser could not reach them).

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { loadConfig, publicMap } from "../../app/server/layers.mjs";
import { ANONYMOUS, visibleMaps } from "../../app/server/access.mjs";
import { gridInfo } from "../../app/shared/grid.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
export const SITE_API = path.join(ROOT, "site", "api");
const ENV_FILE = path.join(ROOT, ".env");
const AS_IS = (url) => url; // the stored addresses are the public ones; no IIS in front of a static site

// Addresses a visitor's browser cannot reach: this machine, private and Tailscale ranges, bare host names.
const PRIVATE_HOST = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|\[?::1\]?$|[^.]+$)/;

// Every service address the viewer is handed for a layer.
const layerUrls = (l) => [l.url, l.searchUrl, l.infoUrl, l.tileMatrix?.legend].filter((u) => u != null);

export function checkStaticMap(map) {
  const problems = [];
  for (const l of map.layers) {
    if (l.kind === "postgis") problems.push(`${l.id}: own PostGIS layer, needs the server`);
    for (const u of layerUrls(l)) {
      let url;
      try {
        url = new URL(u);
      } catch {
        problems.push(`${l.id}: ${u} is not an absolute address`);
        continue;
      }
      if (url.protocol !== "https:") problems.push(`${l.id}: ${u} is not https (a Pages site is https; browsers block http content)`);
      if (PRIVATE_HOST.test(url.hostname)) problems.push(`${l.id}: ${u} is on a private address`);
    }
  }
  return problems;
}

async function main(ids) {
  if (!ids.length) throw new Error("usage: node tools/static/export_config.mjs <map id> [<map id> ...]");
  if (fs.existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);
  if (!process.env.HAJKIGO_DATABASE_URL) throw new Error("HAJKIGO_DATABASE_URL is not set");
  const pool = new pg.Pool({ connectionString: process.env.HAJKIGO_DATABASE_URL });
  let config;
  try {
    config = await loadConfig(pool);
  } finally {
    await pool.end();
  }
  const maps = ids.map((id) => {
    const map = publicMap(config, id, ANONYMOUS, AS_IS);
    if (!map) throw new Error(`map ${id}: not found, or not open to anonymous visitors`);
    const problems = checkStaticMap(map);
    if (problems.length) throw new Error(`map ${id} cannot go on the static site:\n  ${problems.join("\n  ")}`);
    return map;
  });
  // The list in the order the server gives it, limited to the exported maps.
  const list = visibleMaps(config, ANONYMOUS).filter((m) => ids.includes(m.id)).map((m) => ({ id: m.id, title: m.title }));

  fs.rmSync(SITE_API, { recursive: true, force: true }); // only files this tool wrote
  fs.mkdirSync(path.join(SITE_API, "maps"), { recursive: true });
  const write = (rel, body) => fs.writeFileSync(path.join(SITE_API, rel), JSON.stringify(body, null, 2) + "\n");
  write("grid.json", gridInfo());
  write("maps.json", { maps: list, user: null });
  for (const m of maps) write(path.join("maps", `${m.id}.json`), { ...m, user: null });
  console.log(`site/api: ${maps.map((m) => `${m.id} (${m.layers.length} layers)`).join(", ")}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main(process.argv.slice(2));
