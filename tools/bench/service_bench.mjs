// service_bench.mjs — time the server side of a web map, phase by phase, for
// GeoServer (what Hajk and Origo installations call) and for hajkigo's own
// endpoints, on the same PostGIS tables. Finds where the time goes before
// anything is changed (docs/geoserver.md).
//
// Phases, each against both servers where both have it:
//   tile_render   GeoServer WMS GetMap, one 512 px tile per layer: drawn on every request (no cache)
//   tile_cold     GeoWebCache WMTS after truncating its cache / hajkigo vector tiles after emptying its cache
//   tile_warm     the same tiles again, now cached
//   click         GeoServer WMS GetFeatureInfo (all layers in one request) / hajkigo /api/info
//   search        GeoServer WFS GetFeature, one per searchable layer in parallel (as Hajk's search does)
//                 with a case-insensitive prefix filter / hajkigo /api/search
//   admin_save    GeoServer REST: change one layer's title / hajkigo admin PUT of one layer
//                 (both changed back afterwards)
// Tiles: every tile of hajkigo's grid (app/shared/grid.mjs) over the data's extent at
// TILE_LEVELS, each layer requested separately, CONCURRENCY at a time (a browser's
// per-host connection limit). Latencies are per request; tiles/s is the phase's
// requests over its wall time.
//
// Usage (both servers running, GeoServer published with tools/geoserver/publish.mjs):
//   node tools/bench/service_bench.mjs [--note "..."] [--hajkigo http://127.0.0.1:8080] [--map demo]
// Appends rows to tools/bench/results/service_bench.csv and prints a table.

import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import pg from "pg";
import { PROJECTION, TILE_SIZE, TILE_EXTENT, tileResolution } from "../../app/shared/grid.mjs";
import { CLICK_TOLERANCE_PX } from "../../app/shared/featureinfo.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");
const RESULTS_CSV = path.join(HERE, "results", "service_bench.csv");
process.loadEnvFile(path.join(ROOT, ".env"));
for (const k of ["GEOSERVER_URL", "GEOSERVER_ADMIN_PASSWORD", "HAJKIGO_DATABASE_URL"]) {
  if (!process.env[k]) throw new Error(`${k} is not set in .env`);
}

const { values: opt } = parseArgs({ options: {
  note: { type: "string", default: "" },
  hajkigo: { type: "string", default: "http://127.0.0.1:8080" },
  map: { type: "string", default: "demo" },
} });
const GS = process.env.GEOSERVER_URL;
const GS_AUTH = "Basic " + Buffer.from(`admin:${process.env.GEOSERVER_ADMIN_PASSWORD}`).toString("base64");
// Names made by tools/geoserver/publish.mjs.
const WORKSPACE = "hajkigo";
const GRIDSET = "hajkigo_3006";
const SCHEMA = "demo";
// Tile levels around a municipal map's working scales: 2, 1 and 0.5 m/px (app/shared/grid.mjs).
const TILE_LEVELS = [12, 13, 14];
// Chrome's limit on simultaneous HTTP/1.1 connections to one host.
const CONCURRENCY = 6;
// Clicks and searches per phase: enough for a stable median, few enough to keep a run short.
const CLICKS = 200;
const SEARCHES = 200;
// CLICK_TOLERANCE_PX: hajkigo's own click tolerance (app/shared/featureinfo.mjs); GeoServer's
// GetFeatureInfo buffer is set to it so both look as far from the click.
const ADMIN_SAVES = 20;

// ---------- what to ask for, read from hajkigo's configuration and the data ----------
const getJson = async (url, init) => {
  const r = await fetch(url, init);
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status} ${(await r.text()).slice(0, 300)}`);
  return r.json();
};
const map = await getJson(`${opt.hajkigo}/api/maps/${opt.map}`);
const admin = await getJson(`${opt.hajkigo}/api/admin/config`);
const layerCfg = new Map(admin.layers.map((l) => [l.id, l]));
const layers = map.layers.filter((l) => l.kind === "postgis" && l.visible).map((l) => layerCfg.get(l.id));
const searchable = map.layers.filter((l) => l.searchable).map((l) => layerCfg.get(l.id));
if (layers.length === 0) throw new Error(`map ${opt.map} has no visible PostGIS layers`);
for (const l of layers) if (l.source_schema !== SCHEMA) throw new Error(`layer ${l.id} is in ${l.source_schema}, GeoServer publishes ${SCHEMA}`);

const db = new pg.Client({ connectionString: process.env.HAJKIGO_DATABASE_URL });
await db.connect();
const ext = (await db.query(
  `SELECT ST_XMin(e) x0, ST_YMin(e) y0, ST_XMax(e) x1, ST_YMax(e) y1
     FROM (SELECT ST_Extent(geom) e FROM (${layers.map((l) => `SELECT geom FROM ${SCHEMA}.${l.source_table}`).join(" UNION ALL ")}) u) s`)).rows[0];
// Search terms: prefixes (3 characters up to the whole value) of random values of each searchable column,
// the way a user types. Click points: random points inside the data's extent.
const terms = [];
for (const l of searchable) {
  const { rows } = await db.query(
    `SELECT ${l.search_column}::text v FROM ${SCHEMA}.${l.source_table} WHERE ${l.search_column} IS NOT NULL ORDER BY random() LIMIT $1`, [SEARCHES]);
  for (const r of rows) terms.push(r.v.slice(0, 3 + Math.floor(Math.random() * Math.max(1, r.v.length - 2))));
}
await db.end();
terms.sort(() => Math.random() - 0.5).splice(SEARCHES);
const clicks = Array.from({ length: CLICKS }, () => ({
  e: ext.x0 + Math.random() * (ext.x1 - ext.x0), n: ext.y0 + Math.random() * (ext.y1 - ext.y0),
  z: TILE_LEVELS[Math.floor(Math.random() * TILE_LEVELS.length)],
}));

// Every tile at TILE_LEVELS touching the data's extent; x from the left, y from the top (both servers' order).
const [gx0, , , gy1] = TILE_EXTENT;
const tiles = [];
for (const z of TILE_LEVELS) {
  const size = tileResolution(z) * TILE_SIZE;
  for (let x = Math.floor((ext.x0 - gx0) / size); x <= Math.floor((ext.x1 - gx0) / size); x++)
    for (let y = Math.floor((gy1 - ext.y1) / size); y <= Math.floor((gy1 - ext.y0) / size); y++) tiles.push({ z, x, y, size });
}
const tileBbox = (t) => [gx0 + t.x * t.size, gy1 - (t.y + 1) * t.size, gx0 + (t.x + 1) * t.size, gy1 - t.y * t.size];

// ---------- timing ----------
// node:http with a keep-alive pool, not fetch(): on Windows (the test machine, Node 24.19) fetch reusing a
// connection waited ~15.6 ms per request (one timer tick) against both servers, where node:http
// took 0.2-0.7 ms for the same tiles — the instrument, not the servers.
const agent = new http.Agent({ keepAlive: true, maxSockets: CONCURRENCY * 2 });
function timed(url, init = {}) {
  return new Promise((resolve, reject) => {
    const t0 = performance.now();
    const req = http.request(url, { agent, method: init.method ?? "GET", headers: init.headers ?? {} }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        const ms = performance.now() - t0;
        const body = Buffer.concat(chunks);
        if (res.statusCode >= 400) return reject(new Error(`${url}: HTTP ${res.statusCode} ${body.toString().slice(0, 300)}`));
        resolve({ ms, bytes: body.length, body });
      });
      res.on("error", reject);
    });
    req.on("error", reject);
    req.end(init.body);
  });
}
// Run jobs CONCURRENCY at a time; each job returns {ms, bytes}. Errors are counted, the first kept.
async function phase(jobs, concurrency = CONCURRENCY) {
  const ms = [], bytes = [];
  let errors = 0, firstError = "", next = 0;
  const t0 = performance.now();
  await Promise.all(Array.from({ length: concurrency }, async () => {
    while (next < jobs.length) {
      const job = jobs[next++];
      try { const r = await job(); ms.push(r.ms); bytes.push(r.bytes); }
      catch (e) { errors++; firstError ||= String(e.message ?? e).slice(0, 200); }
    }
  }));
  return { ms, bytes, errors, firstError, seconds: (performance.now() - t0) / 1000 };
}
// Several requests that one user action makes at once: the action takes as long as the slowest.
async function together(requests) {
  const t0 = performance.now();
  const rs = await Promise.all(requests.map((f) => f()));
  return { ms: performance.now() - t0, bytes: rs.reduce((a, r) => a + r.bytes, 0) };
}
const pct = (xs, p) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : NaN; };

// ---------- the phases ----------
const gsAuth = { headers: { Authorization: GS_AUTH } };
const tileJobs = (urlOf, init) => tiles.flatMap((t) => layers.map((l) => () => timed(urlOf(t, l), init)));
const wmsTile = (t, l) => `${GS}/${WORKSPACE}/wms?SERVICE=WMS&VERSION=1.1.1&REQUEST=GetMap&LAYERS=${WORKSPACE}:${l.source_table}` +
  `&STYLES=&SRS=${PROJECTION}&BBOX=${tileBbox(t).join(",")}&WIDTH=${TILE_SIZE}&HEIGHT=${TILE_SIZE}&FORMAT=image/png&TRANSPARENT=true`;
const wmtsTile = (t, l) => `${GS}/gwc/service/wmts?SERVICE=WMTS&VERSION=1.0.0&REQUEST=GetTile&LAYER=${WORKSPACE}:${l.source_table}` +
  `&STYLE=&TILEMATRIXSET=${GRIDSET}&TILEMATRIX=${GRIDSET}:${t.z}&TILEROW=${t.y}&TILECOL=${t.x}&FORMAT=image/png`;
const mvtTile = (t, l) => `${opt.hajkigo}/tiles/${l.id}/${t.z}/${t.x}/${t.y}.pbf`;
const hajkigoHeaders = { headers: { "Accept-Encoding": "gzip" } };

async function truncateGwc() {
  for (const l of layers) {
    const r = await fetch(`${GS}/gwc/rest/masstruncate`, { method: "POST", headers: { Authorization: GS_AUTH, "Content-Type": "text/xml" },
      body: `<truncateLayer><layerName>${WORKSPACE}:${l.source_table}</layerName></truncateLayer>` });
    if (!r.ok) throw new Error(`truncate ${l.source_table}: HTTP ${r.status}`);
  }
}
// An admin save empties hajkigo's tile cache (every worker); saving a layer unchanged does exactly that.
async function hajkigoSave(l, title = l.title) {
  return timed(`${opt.hajkigo}/api/admin/layers/${l.id}`, { method: "PUT", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...l, title }) }); // the admin writes whole rows
}
// GeoServer's REST PUT replaces the record: a body with only a title leaves "enabled" false and the
// layer drops out of WMS/WFS/WMTS (seen 2026-11-13: every parcel tile and search failed). So, like
// GeoServer's own admin page, it sends the whole featureType with the title changed.
const featureTypeUrl = (l) => `${GS}/rest/workspaces/${WORKSPACE}/featuretypes/${l.source_table}`;
async function geoserverSave(featureType, title) {
  return timed(featureTypeUrl({ source_table: featureType.name }), { method: "PUT",
    headers: { Authorization: GS_AUTH, "Content-Type": "application/json" }, body: JSON.stringify({ featureType: { ...featureType, title } }) });
}

const gfi = (c) => {
  const res = tileResolution(c.z);
  const half = res * 50; // a 101 × 101 px map around the click; the click is the centre pixel
  const names = layers.map((l) => `${WORKSPACE}:${l.source_table}`).join(",");
  return `${GS}/${WORKSPACE}/wms?SERVICE=WMS&VERSION=1.1.1&REQUEST=GetFeatureInfo&LAYERS=${names}&QUERY_LAYERS=${names}` +
    `&STYLES=&SRS=${PROJECTION}&BBOX=${c.e - half},${c.n - half},${c.e + half},${c.n + half}&WIDTH=101&HEIGHT=101&X=50&Y=50` +
    `&INFO_FORMAT=application/json&FEATURE_COUNT=10&BUFFER=${CLICK_TOLERANCE_PX}`;
};
const hajkigoInfo = (c) => `${opt.hajkigo}/api/info?e=${c.e}&n=${c.n}&res=${tileResolution(c.z)}&layers=${layers.map((l) => l.id).join(",")}`;
// GeoServer's ECQL ILIKE: case-insensitive like hajkigo's lower(...) LIKE; % is the wildcard.
const wfsSearch = (l, term) => `${GS}/${WORKSPACE}/wfs?SERVICE=WFS&VERSION=2.0.0&REQUEST=GetFeature&TYPENAMES=${WORKSPACE}:${l.source_table}` +
  `&COUNT=10&OUTPUTFORMAT=application/json&CQL_FILTER=${encodeURIComponent(`${l.search_column} ILIKE '${term.replaceAll("'", "''")}%'`)}`;
const hajkigoSearch = (term) => `${opt.hajkigo}/api/search?map=${opt.map}&q=${encodeURIComponent(term)}`;

const results = [];
const record = (phaseName, server, r, unit = "request") => {
  results.push({ phaseName, server, unit, n: r.ms.length, median: pct(r.ms, 0.5), p95: pct(r.ms, 0.95),
    perSecond: r.ms.length / r.seconds, kB: pct(r.bytes, 0.5) / 1024, errors: r.errors, firstError: r.firstError });
  console.log(`${phaseName.padEnd(11)} ${server.padEnd(9)} n=${r.ms.length} median ${pct(r.ms, 0.5).toFixed(1)} ms p95 ${pct(r.ms, 0.95).toFixed(1)} ms ` +
    `${(r.ms.length / r.seconds).toFixed(0)}/s${r.errors ? ` ERRORS ${r.errors}: ${r.firstError}` : ""}`);
};

console.log(`${tiles.length} tile positions × ${layers.length} layers (${layers.map((l) => l.id).join(", ")}), levels ${TILE_LEVELS.join(",")}; ` +
  `${CLICKS} clicks, ${terms.length} searches over ${searchable.map((l) => l.id).join(", ")}`);

for (const l of layers) {
  const ft = (await getJson(`${featureTypeUrl(l)}.json`, gsAuth)).featureType;
  if (!ft.enabled) throw new Error(`GeoServer layer ${WORKSPACE}:${l.source_table} is disabled — enable it before measuring`);
}
record("tile_render", "geoserver", await phase(tileJobs(wmsTile)));
await truncateGwc();
record("tile_cold", "geoserver", await phase(tileJobs(wmtsTile)));
record("tile_warm", "geoserver", await phase(tileJobs(wmtsTile)));
await hajkigoSave(layers[0]);
record("tile_cold", "hajkigo", await phase(tileJobs(mvtTile, hajkigoHeaders)));
record("tile_warm", "hajkigo", await phase(tileJobs(mvtTile, hajkigoHeaders)));
record("click", "geoserver", await phase(clicks.map((c) => () => timed(gfi(c))), 1), "click");
record("click", "hajkigo", await phase(clicks.map((c) => () => timed(hajkigoInfo(c), hajkigoHeaders)), 1), "click");
record("search", "geoserver", await phase(terms.map((t) => () => together(searchable.map((l) => () => timed(wfsSearch(l, t))))), 1), "search");
record("search", "hajkigo", await phase(terms.map((t) => () => timed(hajkigoSearch(t), hajkigoHeaders)), 1), "search");
{
  const l = layers[0];
  const ft = (await getJson(`${featureTypeUrl(l)}.json`, gsAuth)).featureType;
  const gsTitle = ft.title;
  const saves = Array.from({ length: ADMIN_SAVES }, (_, i) => i);
  try {
    record("admin_save", "geoserver", await phase(saves.map((i) => () => geoserverSave(ft, `${gsTitle} ${i}`)), 1), "save");
    record("admin_save", "hajkigo", await phase(saves.map((i) => () => hajkigoSave(l, `${l.title} ${i}`)), 1), "save");
  } finally {
    await geoserverSave(ft, gsTitle);
    await hajkigoSave(l);
  }
}

// ---------- results ----------
const HEADER = "date,machine,cpus,phase,server,unit,n,median_ms,p95_ms,per_second,median_kB,errors,first_error,note";
if (!fs.existsSync(RESULTS_CSV)) fs.writeFileSync(RESULTS_CSV, HEADER + "\n");
const csv = (v) => (/[",\n]/.test(String(v)) ? `"${String(v).replaceAll('"', '""')}"` : String(v));
const date = new Date().toISOString();
fs.appendFileSync(RESULTS_CSV, results.map((r) => [date, os.hostname(), os.availableParallelism(), r.phaseName, r.server, r.unit, r.n,
  r.median.toFixed(2), r.p95.toFixed(2), r.perSecond.toFixed(1), r.kB.toFixed(1), r.errors, r.firstError, opt.note].map(csv).join(",")).join("\n") + "\n");
agent.destroy();
console.log(`appended ${results.length} rows to ${path.relative(ROOT, RESULTS_CSV)}`);
