// publish.mjs — publish hajkigo's PostGIS tables through GeoServer as WMS, WFS
// and cached WMTS (GeoWebCache), the way a Hajk or Origo installation serves
// them, so the three viewers can be measured against the same server
// (docs/geoserver.md). Safe to run again: existing items are left as they are.
//
// What it makes, through GeoServer's REST API (GeoServer 2.28 user manual, REST:
// https://docs.geoserver.org/2.28.x/en/user/rest/index.html; GeoWebCache REST:
// https://docs.geoserver.org/2.28.x/en/user/geowebcache/rest/index.html):
//   - workspace WORKSPACE, PostGIS store reading HAJKIGO_DATABASE_URL's database
//   - one layer per table in the SCHEMA schema, in its own CRS (EPSG:3006)
//   - GeoWebCache gridsets on hajkigo's corner and resolutions (app/shared/grid.mjs), so
//     cached tiles line up with every viewer's: GRIDSETS lists them
//   - each layer's tile layer gets those gridsets as well as GeoServer's defaults
// Reads GEOSERVER_URL, GEOSERVER_ADMIN_PASSWORD and HAJKIGO_DATABASE_URL from .env.
// Usage: node tools/geoserver/publish.mjs

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { PROJECTION, TILE_SIZE, TILE_EXTENT, tileResolutions, viewResolutions } from "../../app/shared/grid.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
process.loadEnvFile(path.join(ROOT, ".env"));
for (const k of ["GEOSERVER_URL", "GEOSERVER_ADMIN_PASSWORD", "HAJKIGO_DATABASE_URL"]) {
  if (!process.env[k]) throw new Error(`${k} is not set in .env (see tools/geoserver/configure.mjs)`);
}
const GS = process.env.GEOSERVER_URL;
const AUTH = "Basic " + Buffer.from(`admin:${process.env.GEOSERVER_ADMIN_PASSWORD}`).toString("base64");
const WORKSPACE = "hajkigo";
const STORE = "hajkigo_db";
const SCHEMA = "demo";
// One gridset per tile shape a viewer asks for; a WMS request off every gridset is refused
// by GeoWebCache's WMS endpoint, or drawn uncached by GeoServer's own.
//  - hajkigo: its vector-tile grid, TILE_SIZE px (app/viewer/main.js gives TileWMS that grid)
//  - Hajk and Origo: OpenLayers' default 256 px tiles on the map's view resolutions
//    (Hajk: models/layers/WMSLayer.jsx builds TileGrid({resolutions, origin}); Origo: viewer.js
//    defaultTileGridOptions tileSize [256, 256]), placed at the same top-left corner
const OPENLAYERS_TILE_SIZE = 256;
const GRIDSETS = [
  { name: "hajkigo_3006", resolutions: tileResolutions(), tileSize: TILE_SIZE, use: "hajkigo" },
  { name: "hajkigo_3006_256", resolutions: viewResolutions(), tileSize: OPENLAYERS_TILE_SIZE, use: "Hajk and Origo" },
];
const EPSG = Number(PROJECTION.split(":")[1]);

async function rest(method, url, body, type = "application/json") {
  const res = await fetch(url.startsWith("http") ? url : `${GS}/rest/${url}`, {
    method,
    headers: { Authorization: AUTH, Accept: "application/json", ...(body ? { "Content-Type": type } : {}) },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${url}: HTTP ${res.status} ${text.slice(0, 400)}`);
  return text;
}
const exists = async (url) => {
  const res = await fetch(url.startsWith("http") ? url : `${GS}/rest/${url}`, { headers: { Authorization: AUTH } });
  if (res.status === 404) return false;
  if (!res.ok) throw new Error(`GET ${url}: HTTP ${res.status}`);
  return true;
};

// The tables to publish: every geometry table in SCHEMA, read from the database itself.
const db = new pg.Client({ connectionString: process.env.HAJKIGO_DATABASE_URL });
await db.connect();
const { rows: tables } = await db.query(
  "SELECT f_table_name AS name, srid FROM geometry_columns WHERE f_table_schema = $1 ORDER BY 1", [SCHEMA]);
await db.end();
if (tables.length === 0) throw new Error(`no geometry tables in schema ${SCHEMA} (run npm run db:demo)`);
for (const t of tables) if (t.srid !== EPSG) throw new Error(`${SCHEMA}.${t.name} is SRID ${t.srid}, expected ${EPSG}`);

if (!(await exists(`workspaces/${WORKSPACE}`))) {
  await rest("POST", "workspaces", { workspace: { name: WORKSPACE } });
  console.log(`workspace ${WORKSPACE}`);
}

if (!(await exists(`workspaces/${WORKSPACE}/datastores/${STORE}`))) {
  const u = new URL(process.env.HAJKIGO_DATABASE_URL);
  const params = {
    dbtype: "postgis", host: u.hostname, port: u.port || "5432", database: u.pathname.slice(1),
    schema: SCHEMA, user: decodeURIComponent(u.username), passwd: decodeURIComponent(u.password),
    // GeoServer's own defaults are 1 min / 10 max connections; same order as hajkigo's pool.
    "Expose primary keys": "true", "Loose bbox": "true", "Estimated extends": "true",
  };
  await rest("POST", `workspaces/${WORKSPACE}/datastores`, {
    dataStore: { name: STORE, connectionParameters: { entry: Object.entries(params).map(([k, v]) => ({ "@key": k, $: v })) } },
  });
  console.log(`store ${STORE} -> ${u.hostname}:${u.port}${u.pathname} schema ${SCHEMA}`);
}

for (const t of tables) {
  if (await exists(`workspaces/${WORKSPACE}/datastores/${STORE}/featuretypes/${t.name}`)) continue;
  await rest("POST", `workspaces/${WORKSPACE}/datastores/${STORE}/featuretypes`, {
    featureType: { name: t.name, nativeName: t.name, srs: PROJECTION, projectionPolicy: "FORCE_DECLARED" },
  });
  console.log(`layer ${WORKSPACE}:${t.name}`);
}

// Gridsets: hajkigo's tile square, top-left origin. The square divides evenly into 256 and 512 px
// tiles at every level listed, so both gridsets' tile edges fall on the same lines.
const [minx, miny, maxx, maxy] = TILE_EXTENT;
const gridsetXml = (g) => `<gridSet>
  <name>${g.name}</name>
  <description>hajkigo grid (app/shared/grid.mjs), ${g.tileSize} px tiles for ${g.use}: SWEREF 99 TM, Lantmäteriet corner</description>
  <srs><number>${EPSG}</number></srs>
  <extent><coords><double>${minx}</double><double>${miny}</double><double>${maxx}</double><double>${maxy}</double></coords></extent>
  <alignTopLeft>true</alignTopLeft>
  <resolutions>${g.resolutions.map((r) => `<double>${r}</double>`).join("")}</resolutions>
  <metersPerUnit>1.0</metersPerUnit>
  <pixelSize>2.8E-4</pixelSize>
  <scaleNames>${g.resolutions.map((_, z) => `<string>${g.name}:${z}</string>`).join("")}</scaleNames>
  <tileHeight>${g.tileSize}</tileHeight>
  <tileWidth>${g.tileSize}</tileWidth>
  <yCoordinateFirst>false</yCoordinateFirst>
</gridSet>`;
const GWC = `${GS}/gwc/rest`;
for (const g of GRIDSETS) {
  const tiles = (maxx - minx) / (g.resolutions.at(-1) * g.tileSize);
  if (!Number.isInteger(tiles)) throw new Error(`gridset ${g.name}: the tile square is not a whole number of tiles at the last level`);
  if (await exists(`${GWC}/gridsets/${g.name}`)) continue;
  await rest("PUT", `${GWC}/gridsets/${g.name}`, gridsetXml(g), "application/xml");
  console.log(`gridset ${g.name}: ${g.resolutions.length} levels, ${g.tileSize} px`);
}

for (const t of tables) {
  const name = `${WORKSPACE}:${t.name}`;
  let xml = await rest("GET", `${GWC}/layers/${name}.xml`).catch(() => null);
  if (xml === null) throw new Error(`GeoWebCache has no tile layer ${name}: is "create a cached layer for each new layer" on?`);
  const missing = GRIDSETS.filter((g) => !xml.includes(`<gridSetName>${g.name}</gridSetName>`));
  if (missing.length === 0) continue;
  const withGrids = xml.replace("<gridSubsets>",
    "<gridSubsets>" + missing.map((g) => `<gridSubset><gridSetName>${g.name}</gridSetName></gridSubset>`).join(""));
  if (withGrids === xml) throw new Error(`tile layer ${name} has no <gridSubsets> to add to`);
  await rest("POST", `${GWC}/layers/${name}.xml`, withGrids, "application/xml");
  console.log(`tile layer ${name} + ${missing.map((g) => g.name).join(", ")}`);
}
console.log(`done: ${GS}/${WORKSPACE}/wms, ${GS}/${WORKSPACE}/wfs, ${GS}/gwc/service/wmts`);
