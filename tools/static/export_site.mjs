// export_site.mjs — write what the server would answer an anonymous visitor for the named maps as
// files under site/, for the static demo site (tools/static/build_site.mjs, GitHub Pages):
//   site/api/grid.json, maps.json, maps/<id>.json   — /api/grid, /api/maps, /api/maps/<id>
//   site/tiles/<layer>/<z>/<x>/<y>.pbf                — an own PostGIS layer's vector tiles, cut once,
//                                                       carrying the click columns (a click is answered
//                                                       from the tile; there is no /api/info). Every tile
//                                                       inside the layer's extent is a file, a blank one
//                                                       empty, and the viewer asks for none outside it
//                                                       (tiles.extent), so no request is answered 404.
//   site/api/search/<layer>.json                       — its search index (there is no /api/search)
// site/cog/ (tools/static/make_cog.mjs) is left as it is. Run this after changing those maps or their
// data, and commit site/: the site is built from these
// files, with no database.
// Usage: node tools/static/export_site.mjs <map id> [<map id> ...]
//
// Refuses a map the static site cannot show: one closed to anonymous visitors, or one whose
// services are on this machine or a private network (a visitor's browser could not reach them).

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { loadConfig, publicMap, buildTileSql, belowMinZoom, quoteIdent } from "../../app/server/layers.mjs";
import { ANONYMOUS, visibleMaps } from "../../app/server/access.mjs";
import { gridInfo, TILE_EXTENT, TILE_SIZE, tileResolution } from "../../app/shared/grid.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
export const SITE = path.join(ROOT, "site");
export const SITE_API = path.join(SITE, "api");
const SITE_TILES = path.join(SITE, "tiles");
const ENV_FILE = path.join(ROOT, ".env");
const AS_IS = (url) => url; // the stored addresses are the public ones; no IIS in front of a static site

// The deepest tile level cut: 1 m per pixel, 512 m tiles; a tile's 4096 MVT steps are then 12.5 cm,
// finer than the view's last level (0.125 m/px) needs to look right. The viewer over-zooms past it.
// Each level deeper would quadruple the file count.
export const STATIC_TILE_MAX_ZOOM = 13;
if (tileResolution(STATIC_TILE_MAX_ZOOM) !== 1) throw new Error("STATIC_TILE_MAX_ZOOM no longer means 1 m/px: check grid.mjs");

// Addresses a visitor's browser cannot reach: this machine, private and Tailscale ranges, bare host names.
const PRIVATE_HOST = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|\[?::1\]?$|[^.]+$)/;
// Where Pages serves the demo site (.github/workflows/pages.yml); db/demo_goteborg.sql points its COG here.
export const PAGES_URL = "https://norrila.github.io/hajkigo/";
// An own layer's files, relative to the page.
export const staticTileUrl = (id) => `tiles/${id}/{z}/{x}/{y}.pbf`;
export const staticIndexUrl = (id) => `api/search/${id}.json`;

// Every service address the viewer is handed for a layer.
const layerUrls = (l) => [l.url, l.searchUrl, l.infoUrl, l.tileMatrix?.legend].filter((u) => u != null);

export function checkStaticMap(map) {
  const problems = [];
  for (const l of map.layers) {
    if (l.kind === "postgis" && l.tiles?.url !== staticTileUrl(l.id)) problems.push(`${l.id}: own PostGIS layer without cut tiles`);
    else if (l.kind === "postgis" && !(l.tiles.extent?.length === 4 && l.tiles.extent.every(Number.isFinite)))
      problems.push(`${l.id}: cut tiles without their extent (the viewer would ask for tiles that are not there)`);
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

// Tiles of level z that touch extent [minE, minN, maxE, maxN], as x and y ranges (y counted down from
// the grid's top edge, as ST_TileEnvelope and OpenLayers count them).
export function tileRange(extent, z) {
  const size = (TILE_EXTENT[2] - TILE_EXTENT[0]) / 2 ** z; // metres per tile
  const [minE, minN, maxE, maxN] = extent;
  const col = (e) => Math.floor((e - TILE_EXTENT[0]) / size);
  const row = (n) => Math.floor((TILE_EXTENT[3] - n) / size);
  return { x: [col(minE), col(maxE)], y: [row(maxN), row(minN)] };
}

const sqlString = (s) => `'${String(s).replaceAll("'", "''")}'`;

// The layer's data extent in EPSG:3006, [minE, minN, maxE, maxN].
async function layerExtent(pool, layer) {
  const { rows: [e] } = await pool.query(
    `SELECT ST_XMin(x) AS e0, ST_YMin(x) AS n0, ST_XMax(x) AS e1, ST_YMax(x) AS n1
       FROM (SELECT ST_Extent(${layer.geom3006}) AS x FROM ${layer.table} t) s`);
  if (e.e0 == null) throw new Error(`layer ${layer.id}: no features to cut`);
  return [e.e0, e.n0, e.e1, e.n1];
}

async function cutTiles(pool, layer, extent) {
  const sql = buildTileSql(layer, layer.infoColumns);
  let files = 0, empty = 0, bytes = 0;
  for (let z = 0; z <= STATIC_TILE_MAX_ZOOM; z++) {
    if (belowMinZoom(layer, z)) continue;
    const { x, y } = tileRange(extent, z);
    for (let tx = x[0]; tx <= x[1]; tx++) {
      for (let ty = y[0]; ty <= y[1]; ty++) {
        const { rows } = await pool.query(sql, [z, tx, ty]);
        // A blank tile is an empty file (MVT with no layers, which OpenLayers reads as no features):
        // left out, it would be a 404 in the visitor's console.
        const mvt = rows[0]?.mvt ?? Buffer.alloc(0);
        if (!mvt.length) empty++;
        const file = path.join(SITE_TILES, layer.id, String(z), String(tx), `${ty}.pbf`);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, mvt);
        files++;
        bytes += mvt.length;
      }
    }
  }
  return { files, empty, bytes };
}

async function writeIndex(pool, layer) {
  const col = quoteIdent(layer.search_column);
  const props = layer.infoColumns.map((c) => `${sqlString(c)}, t.${quoteIdent(c)}`).join(", ");
  const { rows } = await pool.query(
    `SELECT t.${quoteIdent(layer.id_column)} AS id, t.${col}::text AS label,
            ARRAY[ST_XMin(b), ST_YMin(b), ST_XMax(b), ST_YMax(b)] AS extent, json_build_object(${props}) AS properties
       FROM ${layer.table} t, LATERAL (SELECT ST_Envelope(${layer.geom3006}) AS b) e
      WHERE t.${col} IS NOT NULL ORDER BY t.${col}`);
  const file = path.join(SITE_API, "search", `${layer.id}.json`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(rows));
  return rows.length;
}

async function main(ids) {
  if (!ids.length) throw new Error("usage: node tools/static/export_site.mjs <map id> [<map id> ...]");
  if (fs.existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);
  if (!process.env.HAJKIGO_DATABASE_URL) throw new Error("HAJKIGO_DATABASE_URL is not set");
  const pool = new pg.Pool({ connectionString: process.env.HAJKIGO_DATABASE_URL });
  try {
    const config = await loadConfig(pool);
    const extents = new Map();
    for (const id of ids) for (const l of publicMap(config, id, ANONYMOUS, AS_IS)?.layers ?? [])
      if (l.kind === "postgis" && !extents.has(l.id)) extents.set(l.id, await layerExtent(pool, config.layers.get(l.id)));
    const maps = ids.map((id) => {
      const map = publicMap(config, id, ANONYMOUS, AS_IS);
      if (!map) throw new Error(`map ${id}: not found, or not open to anonymous visitors`);
      // An own layer gets its cut tiles, its click columns and its search index in place of the server.
      for (const l of map.layers.filter((x) => x.kind === "postgis")) {
        const raw = config.layers.get(l.id);
        l.tiles = { url: staticTileUrl(l.id), maxZoom: STATIC_TILE_MAX_ZOOM, extent: extents.get(l.id) };
        l.infoColumns = raw.infoColumns;
        l.searchIndex = l.searchable ? staticIndexUrl(l.id) : null;
      }
      const problems = checkStaticMap(map);
      if (problems.length) throw new Error(`map ${id} cannot go on the static site:\n  ${problems.join("\n  ")}`);
      return map;
    });
    // The list in the order the server gives it, limited to the exported maps.
    const list = visibleMaps(config, ANONYMOUS).filter((m) => ids.includes(m.id)).map((m) => ({ id: m.id, title: m.title }));

    fs.rmSync(SITE_API, { recursive: true, force: true }); // only files this tool wrote
    fs.rmSync(SITE_TILES, { recursive: true, force: true });
    fs.mkdirSync(path.join(SITE_API, "maps"), { recursive: true });
    const write = (rel, body) => fs.writeFileSync(path.join(SITE_API, rel), JSON.stringify(body, null, 2) + "\n");
    write("grid.json", gridInfo());
    write("maps.json", { maps: list, user: null });
    for (const m of maps) write(path.join("maps", `${m.id}.json`), { ...m, user: null });

    for (const [id, extent] of extents) {
      const layer = config.layers.get(id);
      const t0 = performance.now();
      const { files, empty, bytes } = await cutTiles(pool, layer, extent);
      const indexed = layer.search_column ? await writeIndex(pool, layer) : 0;
      console.log(`${id}: ${files} tiles (${empty} empty), ${(bytes / 1048576).toFixed(1)} MB${indexed ? `, ${indexed} in the search index` : ""}, ` +
        `${((performance.now() - t0) / 1000).toFixed(1)} s`);
    }
    console.log(`site/: ${maps.map((m) => `${m.id} (${m.layers.length} layers)`).join(", ")}; tile size ${TILE_SIZE} px`);
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main(process.argv.slice(2));
