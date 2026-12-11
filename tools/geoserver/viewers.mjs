// viewers.mjs — point hajkigo, Hajk and Origo at the comparison GeoServer (docs/geoserver.md), each
// showing the same layers the way that viewer is normally set up against GeoServer:
// tiled WMS through GeoWebCache, on a gridset the viewer's own tile grid matches
// (tools/geoserver/publish.mjs), no background map, so a page-load measurement times GeoServer and
// the viewer, not an outside tile service.
//
// The layers are the ones the hajkigo map SOURCE_MAP shows (its PostGIS layers), read from the
// running hajkigo server's admin API, so all three viewers show the same thing.
//   hajkigo: layers "gs_<id>" (kind wms) and a map MAP_ID, written through the admin API
//   Hajk:    a second Hajk backend run folder, HAJK_RUN (git-ignored scratch/), with its own
//            App_Data holding map MAP_ID and the layers; upstream/ is left unchanged.
//            Start it with: cd scratch\hajk-geoserver && node <repo>\upstream\hajk\apps\backend\server\index.js
//   Origo:   upstream/origo/build/MAP_ID.html and MAP_ID.json (build/ is git-ignored)
// Safe to run again, also while the Hajk run folder's server is running: every file it writes is replaced whole.
// Reads GEOSERVER_URL from .env. Usage: node tools/geoserver/viewers.mjs [--hajkigo http://127.0.0.1:8080]

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PROJECTION, PROJ4_DEF, TILE_EXTENT, VIEW_LEVELS, viewResolutions } from "../../app/shared/grid.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
process.loadEnvFile(path.join(ROOT, ".env"));
if (!process.env.GEOSERVER_URL) throw new Error("GEOSERVER_URL is not set in .env (see tools/geoserver/configure.mjs)");
const GS = process.env.GEOSERVER_URL;
const argAt = process.argv.indexOf("--hajkigo");
const HAJKIGO = argAt > 0 ? process.argv[argAt + 1] : "http://127.0.0.1:8080";

const WORKSPACE = "hajkigo"; // tools/geoserver/publish.mjs
// GeoWebCache's own WMS endpoint: a tiled GetMap on one of its gridsets comes from the cache.
const GWC_WMS = `${GS}/gwc/service/wms`;
// GeoWebCache's WMS endpoint reads only WMS 1.1.1's SRS parameter (app/viewer/main.js, WMS_VERSION).
const WMS_VERSION = "1.1.1";
const WFS = `${GS}/${WORKSPACE}/wfs`;
const SOURCE_MAP = "demo";
const MAP_ID = "geoserver";
const MAP_TITLE = "GeoServer (jämförelse)";
const LAYER_PREFIX = "gs_";
const HAJK_BACKEND = path.join(ROOT, "upstream", "hajk", "apps", "backend");
const HAJK_RUN = path.join(ROOT, "scratch", "hajk-geoserver");
// Not 3002, where the stock Hajk instance runs for the earlier comparison (tools/bench/results/load_bench.csv).
const HAJK_PORT = 3003;
const ORIGO_BUILD = path.join(ROOT, "upstream", "origo", "build");
const [minx, miny, maxx, maxy] = TILE_EXTENT;
const resolutions = viewResolutions();

async function api(p, method = "GET", body) {
  const res = await fetch(HAJKIGO + p, {
    method, headers: body ? { "Content-Type": "application/json" } : {}, body: body && JSON.stringify(body) });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${p}: HTTP ${res.status} ${text.slice(0, 300)}`);
  return JSON.parse(text);
}

// ---------- the layers, from hajkigo's own map ----------
const cfg = await api("/api/admin/config");
const map = cfg.maps.find((m) => m.id === SOURCE_MAP);
if (!map) throw new Error(`hajkigo has no map ${SOURCE_MAP} (run npm run db:demo)`);
const byId = new Map(cfg.layers.map((l) => [l.id, l]));
const entries = cfg.mapLayers.filter((ml) => ml.map_id === SOURCE_MAP && byId.get(ml.layer_id).kind === "postgis")
  .sort((a, b) => a.sort_order - b.sort_order);
if (entries.length === 0) throw new Error(`map ${SOURCE_MAP} has no PostGIS layers`);
const layers = entries.map((e) => {
  const l = byId.get(e.layer_id);
  return { ...e, ...l, serviceLayer: `${WORKSPACE}:${l.source_table}` };
});
// The view zoom is an index into viewResolutions() in all three viewers.
if (!(map.zoom >= 0 && map.zoom < VIEW_LEVELS)) throw new Error(`map ${SOURCE_MAP}: zoom ${map.zoom} outside 0..${VIEW_LEVELS - 1}`);

// ---------- hajkigo ----------
for (const l of layers) {
  await api(`/api/admin/layers/${LAYER_PREFIX}${l.id}`, "PUT", {
    title: l.title, kind: "wms", url: GWC_WMS, service_layer: l.serviceLayer, style: {}, attribution: null,
    min_zoom: l.min_zoom, is_background: false,
  });
}
await api(`/api/admin/maps/${MAP_ID}`, "PUT", { title: MAP_TITLE, center_e: map.center_e, center_n: map.center_n, zoom: map.zoom, tools: map.tools });
await api(`/api/admin/maps/${MAP_ID}/layers`, "PUT", layers.map((l) => ({
  layer_id: `${LAYER_PREFIX}${l.id}`, group_title: l.group_title, sort_order: l.sort_order, visible: l.visible, opacity: l.opacity })));
console.log(`hajkigo: ${HAJKIGO}/?map=${MAP_ID}`);

// ---------- Hajk ----------
// Ids are strings in Hajk's layers.json; ours are prefixed so they cannot meet the sample ones.
const hajkWmsId = (l) => `${LAYER_PREFIX}${l.id}`;
const hajkWfsId = (l) => `${LAYER_PREFIX}${l.id}_search`;
const searchable = layers.filter((l) => l.search_column);
// Overwrites its own files rather than deleting the folder: a running Hajk keeps the folder open,
// and a recursive delete next to the static/ junctions must never reach upstream's folders.
fs.mkdirSync(HAJK_RUN, { recursive: true });
fs.cpSync(path.join(HAJK_BACKEND, "App_Data"), path.join(HAJK_RUN, "App_Data"), { recursive: true, force: true });
// The backend serves <working folder>/static/client at / (upstream server/common/server.js) and every
// other folder in static/ under its own name. The client is copied, not linked: it needs its own
// appConfig.json. The stock one has mapserviceBase "", which makes the client skip the backend and
// fetch "<m>.json" as a static file (upstream client/src/index.jsx, fetchConfig), so ?m= finds no map.
// The other static folders are shared through junctions.
const hajkStatic = path.join(HAJK_BACKEND, "static");
const runStatic = path.join(HAJK_RUN, "static");
// An earlier version of this script made static/ itself a junction: remove only that link, never its target.
if (fs.existsSync(runStatic) && fs.lstatSync(runStatic).isSymbolicLink()) fs.unlinkSync(runStatic);
fs.mkdirSync(runStatic, { recursive: true });
for (const entry of fs.readdirSync(hajkStatic, { withFileTypes: true })) {
  if (!entry.isDirectory() || entry.name === "client") continue;
  const link = path.join(runStatic, entry.name);
  if (!fs.existsSync(link)) fs.symlinkSync(path.join(hajkStatic, entry.name), link, "junction");
  if (fs.realpathSync(link) !== fs.realpathSync(path.join(hajkStatic, entry.name))) throw new Error(`${link} is not a link to Hajk's ${entry.name}`);
}
const runClient = path.join(runStatic, "client");
fs.cpSync(path.join(hajkStatic, "client"), runClient, { recursive: true, force: true });
const appConfig = JSON.parse(fs.readFileSync(path.join(runClient, "appConfig.json"), "utf8"));
// The backend's v2 API (the startup log: "API versions enabled: [ '2' ]"); same origin, so no proxy.
appConfig.mapserviceBase = "/api/v2";
appConfig.proxy = "";
appConfig.defaultMap = MAP_ID;
fs.writeFileSync(path.join(runClient, "appConfig.json"), JSON.stringify(appConfig, null, 2));
const env = fs.readFileSync(path.join(HAJK_BACKEND, ".env"), "utf8");
if (!/^PORT=/m.test(env)) throw new Error("Hajk .env has no PORT line");
fs.writeFileSync(path.join(HAJK_RUN, ".env"), env.replace(/^PORT=.*$/m, `PORT=${HAJK_PORT}`));

const layersJson = JSON.parse(fs.readFileSync(path.join(HAJK_RUN, "App_Data", "layers.json"), "utf8"));
layersJson.wmslayers.push(...layers.map((l) => ({
  id: hajkWmsId(l), caption: l.title, url: GWC_WMS, owner: "", date: "", content: "", legend: "", projection: PROJECTION,
  layers: [l.serviceLayer],
  layersInfo: [{ id: l.serviceLayer, caption: l.title, legend: "", infobox: "", style: "", queryable: true }],
  searchFields: null, displayFields: null, visibleAtStart: l.visible, tiled: true, opacity: l.opacity, singleTile: false,
  imageFormat: "image/png", serverType: "geoserver", attribution: "", infoVisible: false, version: WMS_VERSION,
  infoFormat: "application/json", zIndex: null,
  // Off, as a Hajk admin sets it for a GeoWebCache layer: with it on, a screen whose pixel ratio is not 1
  // asks for 256 × ratio px tiles (320 at 1.25), which GWC refuses ("400: The requested tile dimensions
  // 320x320 do not match those of the grid", GeoServer 2.28.6). Hajk's admin form defaults it to on.
  hidpi: false,
})));
layersJson.wfslayers.push(...searchable.map((l) => ({
  id: hajkWfsId(l), caption: l.title, url: WFS, layers: [l.serviceLayer], searchFields: [l.search_column],
  displayFields: [l.search_column], infobox: "", aliasDict: "", geometryField: l.geom_column, outputFormat: "GML3",
})));
fs.writeFileSync(path.join(HAJK_RUN, "App_Data", "layers.json"), JSON.stringify(layersJson, null, 2));

const hajkMap = JSON.parse(fs.readFileSync(path.join(HAJK_RUN, "App_Data", "map_1.json"), "utf8"));
Object.assign(hajkMap.map, {
  title: MAP_TITLE, projection: PROJECTION, center: [map.center_e, map.center_n], zoom: map.zoom,
  minZoom: 0, maxZoom: VIEW_LEVELS - 1, resolutions, origin: [minx, maxy], extent: TILE_EXTENT,
  // No cookie notice: it covers the map on every fresh browser profile, so a scripted map click
  // (tools/bench/interact_bench.mjs) would land on it. hajkigo and Origo show none either.
  showCookieNotice: false,
});
// Tools matching hajkigo's: layers, click info, search, measure, coordinates, position, share link.
const HAJK_TOOLS = ["layerswitcher", "infoclick", "search", "measurer", "coordinates", "location", "anchor"];
hajkMap.tools = hajkMap.tools.filter((t) => HAJK_TOOLS.includes(t.type));
const tool = (type) => hajkMap.tools.find((t) => t.type === type);
for (const t of HAJK_TOOLS) if (!tool(t)) throw new Error(`Hajk's map_1.json has no ${t} tool to start from`);
const groups = [...new Set(layers.map((l) => l.group_title ?? MAP_TITLE))];
Object.assign(tool("layerswitcher").options, {
  baselayers: [], enableOSM: false, OSMVisibleAtStart: false, enableQuickAccessPresets: false, quickAccessPresets: [],
  groups: groups.map((g, i) => ({
    id: `${MAP_ID}-group-${i}`, type: "group", name: g, toggled: true, expanded: true, parent: "-1", groups: [],
    layers: layers.filter((l) => (l.group_title ?? MAP_TITLE) === g)
      .map((l) => ({ id: hajkWmsId(l), drawOrder: l.sort_order, visibleAtStart: l.visible, infobox: "" })),
  })),
});
tool("search").options.layers = searchable.map((l) => ({ id: hajkWfsId(l), visibleForGroups: [] }));
const coord = tool("coordinates").options;
const sample = coord.transformations[0];
coord.transformations = [
  { ...sample, code: PROJECTION, default: true, hint: "SWEREF 99 TM", title: "SWEREF 99 TM", xtitle: "E", ytitle: "N", inverseAxis: false, decimals: 0 },
  { ...sample, code: "EPSG:4326", default: false, hint: "WGS 84", title: "WGS 84", xtitle: "Lng", ytitle: "Lat", inverseAxis: true, decimals: 6 },
];
fs.writeFileSync(path.join(HAJK_RUN, "App_Data", `${MAP_ID}.json`), JSON.stringify(hajkMap, null, 2));
console.log(`Hajk: run folder ${HAJK_RUN}, then http://127.0.0.1:${HAJK_PORT}/?m=${MAP_ID}`);

// ---------- Origo ----------
const origo = JSON.parse(fs.readFileSync(path.join(ORIGO_BUILD, "index.json"), "utf8"));
Object.assign(origo, {
  projectionCode: PROJECTION, projectionExtent: TILE_EXTENT, extent: TILE_EXTENT,
  proj4Defs: [{ code: PROJECTION, projection: PROJ4_DEF }],
  center: [map.center_e, map.center_n], zoom: map.zoom, resolutions,
  // Origo's default grid is 256 px aligned bottom-left (src/viewer.js); GeoWebCache's gridset is top-left.
  tileGridOptions: { alignBottomLeft: false, extent: TILE_EXTENT, resolutions, tileSize: [256, 256] },
  source: { geoserver: { url: GWC_WMS } },
  groups: groups.map((g) => ({ name: g, title: g, expanded: true })),
  layers: [...layers].reverse().map((l) => ({  // Origo draws the first layer on top
    name: l.serviceLayer, title: l.title, group: l.group_title ?? MAP_TITLE, source: "geoserver", type: "WMS",
    visible: l.visible, opacity: l.opacity, queryable: true, version: WMS_VERSION,
  })),
});
fs.writeFileSync(path.join(ORIGO_BUILD, `${MAP_ID}.json`), JSON.stringify(origo, null, 2));
const html = fs.readFileSync(path.join(ORIGO_BUILD, "index.html"), "utf8");
if (!html.includes("'index.json'")) throw new Error("Origo index.html does not load 'index.json'");
fs.writeFileSync(path.join(ORIGO_BUILD, `${MAP_ID}.html`), html.replace("'index.json'", `'${MAP_ID}.json'`));
console.log(`Origo: http://127.0.0.1:9966/${MAP_ID}.html (served by tools/bench/serve_static.mjs)`);
