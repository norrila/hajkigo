// main.js — the map viewer. Loads one map's configuration from the server,
// draws PostGIS layers as vector tiles and service layers (XYZ, WMS, COG) as
// rasters, and offers the everyday tools of Hajk and Origo: layer list with
// groups, opacity and legend; search; click for information; measuring;
// coordinates; share link; own position; a printable report; and print at a scale.
//
// Everything is in SWEREF 99 TM (EPSG:3006); the grid comes from the server
// (/api/grid, defined once in app/shared/grid.mjs).

import OlMap from "ol/Map.js"; // not "Map": that would hide the built-in Map
import View from "ol/View.js";
import Overlay from "ol/Overlay.js";
import Geolocation from "ol/Geolocation.js";
import Feature from "ol/Feature.js";
import Point from "ol/geom/Point.js";
import TileLayer from "ol/layer/Tile.js";
import VectorTileLayer from "ol/layer/VectorTile.js";
import VectorLayer from "ol/layer/Vector.js";
import XYZ from "ol/source/XYZ.js";
import TileWMS from "ol/source/TileWMS.js";
import WMTS from "ol/source/WMTS.js";
import WMTSTileGrid from "ol/tilegrid/WMTS.js";
import { bbox as bboxStrategy } from "ol/loadingstrategy.js";
import VectorTileSource from "ol/source/VectorTile.js";
import VectorSource from "ol/source/Vector.js";
import MVT from "ol/format/MVT.js";
import GeoJSON from "ol/format/GeoJSON.js";
import TileGrid from "ol/tilegrid/TileGrid.js";
import Draw, { createBox } from "ol/interaction/Draw.js";
import Modify from "ol/interaction/Modify.js";
import Translate from "ol/interaction/Translate.js";
import KML from "ol/format/KML.js";
import GPX from "ol/format/GPX.js";
import { fromCircle } from "ol/geom/Polygon.js";
import { asArray } from "ol/color.js";
import { Style, Fill, Stroke, Circle as CircleStyle, Text } from "ol/style.js";
import { ScaleLine, Attribution } from "ol/control.js";
import { register } from "ol/proj/proj4.js";
import { get as getProjection, transform } from "ol/proj.js";
import { unByKey } from "ol/Observable.js";
import proj4 from "proj4";
import { t } from "./i18n.js";
import { icon, iconButton } from "./icons.js";
import { INFO_FORMAT, INFO_FEATURE_COUNT, CLICK_TOLERANCE_PX, wmsInfoFeatures } from "../shared/featureinfo.mjs";
import { renderTemplate } from "../shared/template.mjs";
import { PIXEL_SIZE_M } from "../shared/wmts.mjs";
import { wfsGetFeatureUrl, withQuery } from "../shared/wfs.mjs";
import { searchWfs, collectHits, searchIndex } from "../shared/search.mjs";
import { toFeature } from "ol/render/Feature.js";
import { fromExtent } from "ol/geom/Polygon.js";
import { SKETCH_COLOURS, DEFAULT_SKETCH_COLOUR, SKETCH_SHAPES, sketchStorageKey, parseSketch, gpxCanCarry } from "../shared/sketch.mjs";
import { PAPER_MM, MARGIN_MM, HEADER_MM, FOOTER_MM, MM_PER_INCH, printLayout, printExtent, scaleBarMetres } from "../shared/print.mjs";

// ---------- constants ----------
const THEME_KEY = "hajkigo-theme";
const SEARCH_DELAY_MS = 200; // wait for typing to pause before asking the server
const FIT_MAX_ZOOM = 13; // do not zoom closer than ~0.5 m/px when jumping to a hit
const FIT_PADDING_PX = [60, 60, 60, 60];
// WMS 1.1.1, not OpenLayers' default 1.3.0: GeoWebCache's WMS endpoint reads only 1.1.1's SRS
// parameter (1.3.0's CRS gets "400: No SRS specified", GeoServer 2.28.6), every WMS server speaks
// 1.1.1, and its axis order is always east, north (1.3.0 puts north first for EPSG:3006).
const WMS_VERSION = "1.1.1";
const LABEL_FONT = "12px system-ui, 'Segoe UI', sans-serif";
// Okabe–Ito vermillion: highlight colour distinct from every layer colour.
const HIGHLIGHT = "#D55E00";
const DEFAULT_POINT_RADIUS = 4;
const TOAST_MS = 2000;
// Okabe–Ito reddish purple: the print frame, apart from the highlight and the measure colour.
const PRINT_FRAME = "#CC79A7";
const SKETCH_FILL_ALPHA = 0.2; // a drawn area shows what is under it
const SKETCH_CIRCLE_SIDES = 64; // a drawn circle is kept as a polygon of this many sides (GeoJSON has no circle)
const SKETCH_SAVE_MS = 300; // dragging a vertex changes the sketch many times a second: saved once it stops
const SKETCH_FONT = "bold 14px system-ui, 'Segoe UI', sans-serif";
// Files are written in WGS 84, as RFC 7946 (GeoJSON) and KML 2.2 require.
const FILE_PROJECTION = "EPSG:4326";
const DEFAULT_PRINT_DPI = 150;
// CSS's reference pixel is 1/96 inch (CSS Values 4, "px"): the screen's scale for the default print scale.
const CSS_PX_PER_M = 96 / 0.0254;
const SCALE_BAR_FRACTION = 4; // the scale bar is at most a quarter of the map's width
// A print whose layers have not all drawn by then is given up and the map put back, rather than
// leaving the screen at the print's size (a dead service, or a page in a hidden tab, which draws nothing).
const PRINT_TIMEOUT_MS = 60000;
const geojson = new GeoJSON(); // one reader/writer: WFS layers, click answers, highlight

const $ = (sel) => document.querySelector(sel);
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
// A static site (tools/static/build_site.mjs) has no server: it marks the page with this meta tag
// and holds the server's configuration answers as files beside the page. Search then asks the
// WFS sources from the browser; own PostGIS layers come as tiles cut once (layer.tiles), carrying
// their click columns, with a search index file (layer.searchIndex) (tools/static/export_site.mjs).
const STATIC = document.querySelector('meta[name="hajkigo-static"]') !== null;
const API = STATIC
  ? { grid: "api/grid.json", maps: "api/maps.json", map: (id) => `api/maps/${encodeURIComponent(id)}.json` }
  : { grid: "/api/grid", maps: "/api/maps", map: (id) => `/api/maps/${encodeURIComponent(id)}` };

async function getJson(url) {
  const r = await fetch(url);
  const body = await r.json();
  if (!r.ok) throw new Error(body.error ?? `${r.status} ${url}`);
  return body;
}
function toast(text) {
  const el = document.createElement("div");
  el.className = "toast";
  el.setAttribute("role", "status");
  el.textContent = text;
  $("#map").append(el);
  setTimeout(() => el.remove(), TOAST_MS);
}

// ---------- theme: follows the system unless the user chose ----------
function applyStoredTheme() {
  try {
    const stored = localStorage.getItem(THEME_KEY);
    if (stored) document.documentElement.dataset.theme = stored;
  } catch {
    /* storage blocked: follow the system theme */
  }
}
function toggleTheme() {
  const dark =
    document.documentElement.dataset.theme === "dark" ||
    (!document.documentElement.dataset.theme && matchMedia("(prefers-color-scheme: dark)").matches);
  const next = dark ? "light" : "dark";
  document.documentElement.dataset.theme = next;
  try {
    localStorage.setItem(THEME_KEY, next);
  } catch {
    /* not persisted; the choice still applies to this page */
  }
}
applyStoredTheme();

// ---------- start ----------
const params = new URLSearchParams(location.search);
const [grid, mapList] = await Promise.all([getJson(API.grid), getJson(API.maps)]);
const mapId = params.get("map") ?? mapList.maps[0]?.id;
if (!mapId) throw new Error("the server has no maps configured");
const cfg = await getJson(API.map(mapId));
if (STATIC && cfg.layers.some((l) => l.kind === "postgis" && !l.tiles?.extent)) throw new Error(`map ${mapId}: an own PostGIS layer has no cut tiles, or no extent for them`);
document.title = cfg.title;

proj4.defs(grid.projection, grid.proj4);
register(proj4);
const projection = getProjection(grid.projection);
projection.setExtent(grid.tileExtent);

// COG support (GeoTIFF decoders, WebGL) is ~330 kB minified, a third of the
// bundle; fetch it only when this map has a COG layer.
const cog = cfg.layers.some((l) => l.kind === "cog")
  ? await Promise.all([import("ol/layer/WebGLTile.js"), import("ol/source/GeoTIFF.js")])
  : null;

const tileGrid = new TileGrid({ extent: grid.tileExtent, resolutions: grid.tileResolutions, tileSize: grid.tileSize });

// ---------- page skeleton ----------
document.body.innerHTML = `
  <header>
    ${iconButton("layers", t.layers, "toggle-layers")}
    <h1>${esc(cfg.title)}</h1>
    ${cfg.tools.includes("search") ? `<div class="search" role="search">
      <label class="visually-hidden" for="q">${t.searchLabel}</label>
      <input id="q" type="search" autocomplete="off" placeholder="${t.search}"
             role="combobox" aria-expanded="false" aria-controls="hits">
      <ul id="hits" role="listbox" hidden></ul></div>` : ""}
    <div class="toolbar" role="toolbar">
      ${cfg.tools.includes("info") ? iconButton("info", t.info, "tool-info") : ""}
      ${cfg.tools.includes("measure") ? iconButton("ruler", t.measureLength, "tool-length") + iconButton("area", t.measureArea, "tool-area") + iconButton("trash", t.clearMeasure, "tool-clear") : ""}
      ${cfg.tools.includes("report") ? iconButton("report", t.report, "tool-report") : ""}
      ${cfg.tools.includes("print") ? iconButton("print", t.printMap, "tool-print") : ""}
      ${cfg.tools.includes("sketch") ? iconButton("edit", t.sketch, "tool-sketch") : ""}
      ${cfg.tools.includes("share") ? iconButton("share", t.share, "tool-share") : ""}
      ${cfg.tools.includes("position") ? iconButton("position", t.position, "tool-position") : ""}
      ${iconButton("theme", t.theme, "tool-theme")}
    </div>
  </header>
  <main>
    <aside id="layers" aria-label="${t.layers}"></aside>
    <div id="map" tabindex="0" aria-label="${t.mapKeys}">
      <div class="zoom">${iconButton("plus", t.zoomIn, "zoom-in")}${iconButton("minus", t.zoomOut, "zoom-out")}</div>
    </div>
    <aside id="side" class="panel-right" hidden aria-live="polite"></aside>
  </main>
  <footer><span id="coords" aria-label="${t.coordinates}">&nbsp;</span><span class="map-title">${esc(cfg.title)}</span>${cfg.accessibilityUrl ? `<a href="${esc(cfg.accessibilityUrl)}">${t.accessibility}</a>` : ""}</footer>
  <section id="report-view"></section>`;

// ---------- layers ----------
const styleCache = new Map();
function olStyle(def, label, radius = def.radius ?? DEFAULT_POINT_RADIUS) {
  const fill = def.fill ? new Fill({ color: def.fill }) : undefined;
  const stroke = def.stroke ? new Stroke({ color: def.stroke, width: def.width ?? 1 }) : undefined;
  return new Style({
    fill,
    stroke,
    // Points are drawn with the image; polygons and lines ignore it.
    image: new CircleStyle({ radius, fill: fill ?? new Fill({ color: def.stroke }), stroke }),
    text: label
      ? new Text({ text: label, font: LABEL_FONT, overflow: false, fill: new Fill({ color: "#1b1f24" }),
                   stroke: new Stroke({ color: "#ffffff", width: 3 }) })
      : undefined,
  });
}
// style.shrink_below_zoom: below that view level a point loses a pixel of radius per level, down to
// MIN_SHRUNK_RADIUS, so a dense point layer (Göteborg's addresses) does not cover the map when zoomed out.
const MIN_SHRUNK_RADIUS = 2;
function styleFunction(layerCfg) {
  const def = layerCfg.style ?? {};
  const base = olStyle(def);
  const radius = def.radius ?? DEFAULT_POINT_RADIUS;
  const shrunk = new Map(); // radius → style
  return (feature, resolution) => {
    const zoom = view.getZoomForResolution(resolution);
    // Vector tiles carry the label as "label" (the server picks the column); WFS features carry the column.
    const label = def.label && feature.get(layerCfg.kind === "wfs" ? def.label : "label");
    if (def.shrink_below_zoom != null && zoom < def.shrink_below_zoom) {
      const r = Math.max(MIN_SHRUNK_RADIUS, radius - Math.ceil(def.shrink_below_zoom - zoom));
      if (r < radius) {
        if (!shrunk.has(r)) shrunk.set(r, olStyle(def, undefined, r));
        return shrunk.get(r); // no labels on shrunk points: the view is too far out to read them
      }
    }
    if (!label || zoom < (def.label_min_zoom ?? 0)) return base;
    // One style per label text, reused across tiles.
    const key = `${layerCfg.id}\u0000${label}`;
    let s = styleCache.get(key);
    if (!s) styleCache.set(key, (s = olStyle(def, String(label))));
    return s;
  };
}
// A layer's min_zoom is in view levels and inclusive; OpenLayers' minZoom is exclusive.
const olMinZoom = (z) => (z == null ? undefined : z - 1e-6);

// A static site's tiles stop at l.tiles.maxZoom: a grid cut there makes OpenLayers stretch the
// deepest level for the views below it instead of asking for tiles that are not there. The grid keeps
// the full grid's origin, so tile numbers are unchanged, but its extent is the layer's data
// (l.tiles.extent): OpenLayers asks for no tile outside a grid's extent, and every tile inside it was
// written (tools/static/export_site.mjs), so no request is answered 404.
function staticTileSource(l) {
  const cut = new TileGrid({ origin: [grid.tileExtent[0], grid.tileExtent[3]], extent: l.tiles.extent,
    resolutions: grid.tileResolutions.slice(0, l.tiles.maxZoom + 1), tileSize: grid.tileSize });
  return new VectorTileSource({ format: new MVT(), tileGrid: cut, projection, url: l.tiles.url });
}

function buildLayer(l) {
  const common = { visible: l.visible, opacity: l.opacity, minZoom: olMinZoom(l.minZoom), maxZoom: l.maxZoom ?? undefined };
  let layer;
  if (l.kind === "postgis") {
    layer = new VectorTileLayer({
      ...common,
      declutter: Boolean(l.style?.label),
      renderMode: "hybrid",
      source: STATIC ? staticTileSource(l) : new VectorTileSource({ format: new MVT(), tileGrid, projection, url: `/tiles/${l.id}/{z}/{x}/{y}.pbf` }),
      style: styleFunction(l),
    });
  } else if (l.kind === "xyz") {
    // Web Mercator tiles, reprojected to SWEREF 99 TM in the browser.
    layer = new TileLayer({ ...common, source: new XYZ({ url: l.url, attributions: l.attribution, crossOrigin: "anonymous" }) });
  } else if (l.kind === "wms") {
    layer = new TileLayer({
      ...common,
      // hajkigo's own tile grid, not OpenLayers' default for the projection: a GeoWebCache gridset
      // made from the same grid (tools/geoserver/publish.mjs) then answers these requests from its
      // cache; requests off any gridset are drawn fresh by the WMS on every view.
      source: new TileWMS({ url: l.url, params: { LAYERS: l.serviceLayer, TILED: true, VERSION: WMS_VERSION }, projection, tileGrid,
                            attributions: l.attribution, crossOrigin: "anonymous" }),
    });
  } else if (l.kind === "wmts") {
    // The matrix was read once by the admin (app/shared/wmts.mjs); no GetCapabilities here.
    const m = l.tileMatrix;
    layer = new TileLayer({
      ...common,
      source: new WMTS({ url: l.url, layer: m.layer, matrixSet: m.matrixSet, format: m.format, style: m.style, projection,
        requestEncoding: "KVP", attributions: l.attribution, crossOrigin: "anonymous",
        tileGrid: new WMTSTileGrid({ origins: m.origins, resolutions: m.resolutions, matrixIds: m.matrixIds, tileSizes: m.tileSizes }) }),
    });
  } else if (l.kind === "wfs") {
    // Features for the view only (bbox strategy), drawn and clicked in the browser, as Hajk and Origo do.
    // The admin's min_zoom keeps a large layer from being asked for whole.
    layer = new VectorLayer({
      ...common,
      declutter: Boolean(l.style?.label),
      source: new VectorSource({ format: geojson, strategy: bboxStrategy, url: (extent) => wfsGetFeatureUrl(l, extent, grid.projection),
        attributions: l.attribution }),
      style: styleFunction(l),
    });
  } else if (l.kind === "cog") {
    // Cloud-optimised GeoTIFF read straight from a web server with range
    // requests — no tile server, no cache to build.
    const [{ default: WebGLTileLayer }, { default: GeoTIFF }] = cog;
    layer = new WebGLTileLayer({ ...common, source: new GeoTIFF({ sources: [{ url: l.url }], convertToRGB: "auto" }) });
  } else {
    throw new Error(`layer ${l.id}: kind ${l.kind} is not supported by the viewer yet`);
  }
  layer.set("cfg", l);
  return layer;
}

const olLayers = new Map(cfg.layers.map((l) => [l.id, buildLayer(l)]));
const highlightSource = new VectorSource();
const highlightLayer = new VectorLayer({
  source: highlightSource,
  style: new Style({
    stroke: new Stroke({ color: HIGHLIGHT, width: 3 }),
    fill: new Fill({ color: "rgba(213, 94, 0, 0.15)" }),
    image: new CircleStyle({ radius: 7, stroke: new Stroke({ color: HIGHLIGHT, width: 3 }) }),
  }),
});
const measureSource = new VectorSource();
const measureLayer = new VectorLayer({
  source: measureSource,
  style: new Style({ stroke: new Stroke({ color: "#0072B2", width: 2, lineDash: [6, 4] }), fill: new Fill({ color: "rgba(0,114,178,0.12)" }) }),
});
// What a print at the chosen paper and scale holds, around the view's centre.
// The user's own drawing, kept per map in this browser (see the sketch section).
const sketchSource = new VectorSource();
const sketchLayer = new VectorLayer({ source: sketchSource, style: sketchStyle });
const printSource = new VectorSource();
const printLayer = new VectorLayer({
  source: printSource,
  style: new Style({ stroke: new Stroke({ color: PRINT_FRAME, width: 3, lineDash: [10, 6] }) }),
});

// ---------- share link: state in the URL hash ----------
function readHash() {
  const h = new URLSearchParams(location.hash.slice(1));
  const num = (k) => (h.has(k) && Number.isFinite(Number(h.get(k))) ? Number(h.get(k)) : null);
  return { e: num("e"), n: num("n"), z: num("z"), layers: h.has("l") ? h.get("l").split(",").filter(Boolean) : null };
}
const start = readHash();
if (start.layers) for (const [id, layer] of olLayers) layer.setVisible(start.layers.includes(id));

const view = new View({
  projection,
  resolutions: grid.viewResolutions,
  center: [start.e ?? cfg.center[0], start.n ?? cfg.center[1]],
  zoom: start.z ?? cfg.zoom,
  constrainResolution: false,
});
const map = new OlMap({
  target: "map",
  view,
  layers: [...olLayers.values(), sketchLayer, measureLayer, highlightLayer, printLayer],
  controls: [new Attribution({ collapsible: false }), new ScaleLine()],
});

function writeHash() {
  const [e, n] = view.getCenter();
  const visible = [...olLayers].filter(([, l]) => l.getVisible()).map(([id]) => id);
  const h = `e=${Math.round(e)}&n=${Math.round(n)}&z=${view.getZoom().toFixed(2)}&l=${visible.join(",")}`;
  history.replaceState(null, "", `${location.pathname}${location.search}#${h}`);
}
map.on("moveend", writeHash);

// ---------- layer list ----------
function swatch(l) {
  const s = l.style ?? {};
  if (l.kind !== "postgis" && l.kind !== "wfs") return `<span class="swatch"></span>`;
  const isPoint = /POINT/i.test(l.geometryType ?? "");
  const isLine = /LINE/i.test(l.geometryType ?? "");
  const shape = isPoint
    ? `<circle cx="9" cy="7" r="5" fill="${esc(s.fill ?? s.stroke)}" stroke="${esc(s.stroke ?? "none")}" stroke-width="1.5"/>`
    : isLine
      ? `<path d="M1 11 L17 3" stroke="${esc(s.stroke)}" stroke-width="${esc(s.width ?? 1)}"/>`
      : `<rect x="1.5" y="1.5" width="15" height="11" fill="${esc(s.fill ?? "none")}" stroke="${esc(s.stroke ?? "none")}" stroke-width="1.5"/>`;
  return `<svg class="swatch" viewBox="0 0 18 14" aria-hidden="true">${shape}</svg>`;
}
// The service's own legend for a WMS layer, as Hajk and Origo show it: GetLegendGraphic
// (an SLD-WMS request every GeoServer and MapServer answer, also through GeoWebCache's
// /gwc/service/wms, checked 2026-11-13 on GeoServer 2.28.6). LEGEND_OPTIONS is GeoServer's
// vendor parameter (user manual, WMS > GetLegendGraphic > "Controlling legend appearance");
// other servers ignore it. SCALE (a GetLegendGraphic parameter, same manual page) leaves out the
// style rules that do not draw at that scale; without it, a style with rules per scale lists each
// class once per scale (Göteborg's buildings: 16 rows; 4 at 1:5 000; checked 2026-12-11). The
// view's scale is its resolution over the standardized 0.28 mm pixel (OGC 07-057r7, as for WMTS).
const LEGEND_OPTIONS = "fontAntiAliasing:true";
// GeoServer answers a 2 × 1 px image when no rule draws at the scale (checked 2026-12-11): shown as nothing.
const EMPTY_LEGEND_PX = 2;
const viewScale = () => Math.round(view.getResolution() / PIXEL_SIZE_M);
function legendImage(l, loading = "lazy", scale = viewScale()) {
  // WMTS: the legend the capabilities named for the layer's style, kept with its tile matrix.
  if (l.kind === "wmts" && l.tileMatrix.legend)
    return `<img class="legend" src="${esc(l.tileMatrix.legend)}" alt="${esc(`${t.legend} ${l.title}`)}" loading="${loading}">`;
  if (l.kind !== "wms") return "";
  const q = new URLSearchParams({ SERVICE: "WMS", REQUEST: "GetLegendGraphic", VERSION: WMS_VERSION, FORMAT: "image/png",
    LAYER: l.serviceLayer, LEGEND_OPTIONS, SCALE: String(scale) });
  const url = withQuery(l.url, q);
  return `<img class="legend" src="${esc(url)}" alt="${esc(`${t.legend} ${l.title}`)}" loading="${loading}">`;
}
function renderLayerList() {
  const backgrounds = cfg.layers.filter((l) => l.background);
  const overlays = cfg.layers.filter((l) => !l.background).reverse(); // top of list = drawn on top
  const groups = new Map();
  for (const l of overlays) {
    const g = l.group ?? t.otherLayers;
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(l);
  }
  const row = (l) => `
    <div class="layer">
      <input type="checkbox" id="lyr-${l.id}" data-layer="${l.id}" ${olLayers.get(l.id).getVisible() ? "checked" : ""}>
      ${swatch(l)}
      <label for="lyr-${l.id}">${esc(l.title)}</label>
      <small class="hint range-hint" data-range="${l.id}" hidden></small>
      <input type="range" min="0" max="1" step="0.05" value="${olLayers.get(l.id).getOpacity()}"
             data-opacity="${l.id}" aria-label="${t.opacity} ${esc(l.title)}">
      <div class="legend-slot" data-legend="${l.id}"></div>
    </div>`;
  const bgVisible = backgrounds.find((l) => olLayers.get(l.id).getVisible())?.id ?? "";
  $("#layers").innerHTML = `
    <h2>${t.layers}</h2>
    ${[...groups].map(([g, ls]) => `<details open><summary>${esc(g)}</summary>${ls.map(row).join("")}</details>`).join("")}
    ${backgrounds.length ? `<details open><summary>${t.background}</summary>
      ${[...backgrounds, { id: "", title: t.noBackground }].map((l) => `
        <div class="layer"><input type="radio" name="bg" id="bg-${l.id || "none"}" value="${l.id}" ${l.id === bgVisible ? "checked" : ""}>
        <span></span><label for="bg-${l.id || "none"}">${esc(l.title)}</label></div>`).join("")}
    </details>` : ""}`;
  updateLegends();
}
// A layer's legend in the list: only while it is switched on, and for the view's scale. A slot is
// rewritten only when its address changes, so an unchanged legend is not fetched again.
function updateLegends() {
  for (const slot of document.querySelectorAll("#layers [data-legend]")) {
    const l = cfg.layers.find((x) => x.id === slot.dataset.legend);
    const html = olLayers.get(l.id).getVisible() ? legendImage(l) : "";
    if (slot.dataset.html !== html) {
      slot.dataset.html = html;
      slot.innerHTML = html;
    }
  }
}
// A layer switched on but outside its zoom range draws nothing (Göteborg's addresses start at
// level 12, the map opens at 10): the list greys it out and says which way to zoom.
function updateRangeHints() {
  const z = view.getZoom();
  for (const hint of document.querySelectorAll("#layers [data-range]")) {
    const layer = olLayers.get(hint.dataset.range);
    const below = z <= layer.getMinZoom();
    const above = z > layer.getMaxZoom();
    const out = layer.getVisible() && (below || above);
    hint.closest(".layer").classList.toggle("out-of-range", out);
    hint.hidden = !out;
    hint.textContent = out ? (below ? t.zoomInToSee : t.zoomOutToSee) : "";
  }
}
renderLayerList();
updateRangeHints();
map.on("moveend", () => {
  updateLegends();
  updateRangeHints();
});
// "load" does not bubble, so it is caught on the way down.
$("#layers").addEventListener("load", (ev) => {
  if (ev.target.matches?.("img.legend")) ev.target.hidden = ev.target.naturalHeight <= EMPTY_LEGEND_PX;
}, true);
$("#layers").addEventListener("change", (ev) => {
  const el = ev.target;
  if (el.dataset.layer) {
    olLayers.get(el.dataset.layer).setVisible(el.checked);
    updateLegends();
    updateRangeHints();
  }
  if (el.name === "bg") for (const l of cfg.layers.filter((x) => x.background)) olLayers.get(l.id).setVisible(l.id === el.value);
  writeHash();
});
$("#layers").addEventListener("input", (ev) => {
  const id = ev.target.dataset.opacity;
  if (id) olLayers.get(id).setOpacity(Number(ev.target.value));
});
$(".toggle-layers").addEventListener("click", () => ($("#layers").hidden = !$("#layers").hidden));
// On a narrow screen the layer list lies over the map (viewer.css, max-width media rule), so it starts
// closed there; read from the computed style so the breakpoint is written once, in the CSS.
if (getComputedStyle($("#layers")).position === "absolute") $("#layers").hidden = true;
$(".zoom-in").addEventListener("click", () => view.animate({ zoom: view.getZoom() + 1, duration: 200 }));
$(".zoom-out").addEventListener("click", () => view.animate({ zoom: view.getZoom() - 1, duration: 200 }));
$(".tool-theme").addEventListener("click", toggleTheme);

// ---------- side panel: info, report and print ----------
const report = new Map(); // "layer:id" → feature from the server
let sideMode = null;
const SIDE_MODES = { info: { title: t.info, button: ".tool-info" }, report: { title: t.report, button: ".tool-report" },
                     print: { title: t.printMap, button: ".tool-print" }, sketch: { title: t.sketch, button: ".tool-sketch" } };
const SIDE_BUTTONS = Object.values(SIDE_MODES).map((m) => m.button).join(", ");
function showSide(mode, html) {
  if (mode !== "print") leavePrint();
  if (mode !== "sketch") leaveSketch();
  sideMode = mode;
  const side = $("#side");
  side.hidden = false;
  // From a toolbar button, focus goes into the panel (its heading, tabindex -1) so a keyboard user
  // is where the panel is; from a map click it stays on the map and the live region reads it.
  const fromToolbar = document.activeElement?.closest(".toolbar");
  side.innerHTML = `<h2 tabindex="-1">${SIDE_MODES[mode].title}${iconButton("close", t.close, "side-close")}</h2>${html}`;
  if (fromToolbar) side.querySelector("h2").focus();
  for (const b of document.querySelectorAll(SIDE_BUTTONS)) b.setAttribute("aria-pressed", "false");
  $(SIDE_MODES[mode].button)?.setAttribute("aria-pressed", "true");
}
function hideSide() {
  // Focus inside the panel would be lost with it: give it back to the tool that opened the panel.
  const hadFocus = $("#side").contains(document.activeElement);
  const opener = sideMode && $(SIDE_MODES[sideMode].button);
  $("#side").hidden = true;
  if (hadFocus) (opener ?? $("#map")).focus();
  sideMode = null;
  highlightSource.clear();
  leavePrint();
  leaveSketch();
  for (const b of document.querySelectorAll(SIDE_BUTTONS)) b.setAttribute("aria-pressed", "false");
}
// The layer's template when it has one (renderTemplate escapes everything), else a table.
// A template that does not fit the data shows the table and says why, rather than a blank card.
function featureBody(f) {
  const template = cfg.layers.find((l) => l.id === f.layer)?.infoTemplate;
  if (template) {
    try {
      return `<div class="template">${renderTemplate(template, f.properties)}</div>`;
    } catch (e) {
      toast(`${t.templateError} ${f.layerTitle}: ${e.message}`);
    }
  }
  const rows = Object.entries(f.properties)
    .map(([k, v]) => `<tr><th scope="row">${esc(k)}</th><td>${esc(v)}</td></tr>`)
    .join("");
  return `<table>${rows}</table>`;
}
function featureCard(f, inReport) {
  const key = `${f.layer}:${f.id}`;
  return `<div class="feature"><h3>${esc(f.layerTitle)}</h3>${featureBody(f)}
    ${inReport
      ? `<button type="button" class="btn" data-remove="${esc(key)}">${t.remove}</button>`
      : `<button type="button" class="btn" data-add="${esc(key)}" ${report.has(key) ? "disabled" : ""}>${report.has(key) ? t.inReport : t.addToReport}</button>`}
  </div>`;
}
let lastInfo = [];
function highlight(features) {
  highlightSource.clear();
  // A WMS answer may carry no geometry (a raster, or a server that leaves it out): nothing to draw.
  highlightSource.addFeatures(features.filter((f) => f.geometry).map((f) => geojson.readFeature({ type: "Feature", geometry: f.geometry })));
}
function showInfo(features) {
  lastInfo = features;
  highlight(features);
  showSide("info", features.length ? features.map((f) => featureCard(f, false)).join("") : `<p class="hint">${t.noFeatures}</p>`);
}
function showReport() {
  const list = [...report.values()];
  highlight(list);
  showSide("report", list.length
    ? `<p><button type="button" class="btn primary" data-print>${icon("print")} ${t.print}</button>
         <button type="button" class="btn" data-clear-report>${t.clearReport}</button></p>
       <p class="hint">${list.length} ${t.objects}</p>${list.map((f) => featureCard(f, true)).join("")}`
    : `<p class="hint">${t.reportEmpty}</p>`);
}
$("#side").addEventListener("click", (ev) => {
  const b = ev.target.closest("button");
  if (!b) return;
  if (b.classList.contains("side-close")) return hideSide();
  if (b.dataset.add) {
    const f = lastInfo.find((x) => `${x.layer}:${x.id}` === b.dataset.add);
    report.set(b.dataset.add, f);
    b.disabled = true;
    b.textContent = t.inReport;
  }
  if (b.dataset.remove) {
    report.delete(b.dataset.remove);
    showReport();
  }
  if ("clearReport" in b.dataset) {
    report.clear();
    showReport();
  }
  if ("print" in b.dataset) printReport();
});
$("#side").addEventListener("change", (ev) => {
  if (ev.target.form?.id === "print-form") drawPrintFrame();
  if (ev.target.form?.id === "sketch-form") sketchFormChanged(ev.target);
});
$("#side").addEventListener("submit", (ev) => {
  if (ev.target.getAttribute("id") !== "print-form") return;
  ev.preventDefault();
  printMap();
});

// ---------- tools: info (default), measure, sketch ----------
let activeTool = cfg.tools.includes("info") ? "info" : null;
let toolInteractions = []; // the drawing interactions of the tool in use; a new tool removes them
let measureTip = null;
function addToolInteraction(interaction) {
  map.addInteraction(interaction);
  toolInteractions.push(interaction);
  return interaction;
}
function setTool(tool) {
  for (const i of toolInteractions) map.removeInteraction(i);
  toolInteractions = [];
  activeTool = tool;
  if (tool !== "sketch" && sideMode === "sketch") hideSide();
  $(".tool-length")?.setAttribute("aria-pressed", String(tool === "length"));
  $(".tool-area")?.setAttribute("aria-pressed", String(tool === "area"));
  if (tool === "length" || tool === "area") startMeasure(tool === "length" ? "LineString" : "Polygon");
}
// Lengths and areas are planar in SWEREF 99 TM. Its scale factor is 0.9996 on
// the central meridian (15° E) and grows away from it, so far from 15° E a
// length can be off by up to about 0.1 % — fine for a viewer, not for survey.
function formatMeasure(geom) {
  if (geom.getType() === "Polygon") {
    const a = geom.getArea();
    return a >= 1e5 ? `${(a / 1e4).toLocaleString("sv-SE", { maximumFractionDigits: 2 })} ha` : `${Math.round(a).toLocaleString("sv-SE")} m²`;
  }
  const len = geom.getLength();
  return len >= 1000 ? `${(len / 1000).toLocaleString("sv-SE", { maximumFractionDigits: 3 })} km` : `${len.toFixed(1)} m`;
}
function startMeasure(type) {
  const draw = addToolInteraction(new Draw({ source: measureSource, type }));
  let listener;
  draw.on("drawstart", (ev) => {
    const el = document.createElement("div");
    el.className = "measure-tip";
    measureTip = new Overlay({ element: el, offset: [0, -12], positioning: "bottom-center" });
    map.addOverlay(measureTip);
    listener = ev.feature.getGeometry().on("change", (e) => {
      const g = e.target;
      el.textContent = formatMeasure(g);
      measureTip.setPosition(g.getType() === "Polygon" ? g.getInteriorPoint().getCoordinates() : g.getLastCoordinate());
    });
  });
  draw.on("drawend", () => unByKey(listener));
}
$(".tool-info")?.addEventListener("click", () => {
  setTool("info");
  showSide("info", `<p class="hint">${t.infoHint}</p>`);
});
$(".tool-length")?.addEventListener("click", () => setTool(activeTool === "length" ? "info" : "length"));
$(".tool-area")?.addEventListener("click", () => setTool(activeTool === "area" ? "info" : "area"));
$(".tool-clear")?.addEventListener("click", () => {
  measureSource.clear();
  for (const o of [...map.getOverlays().getArray()]) map.removeOverlay(o);
});
$(".tool-report")?.addEventListener("click", () => (sideMode === "report" ? hideSide() : showReport()));
$(".tool-print")?.addEventListener("click", () => (sideMode === "print" ? hideSide() : showPrint()));
$(".tool-sketch")?.addEventListener("click", () => (sideMode === "sketch" ? hideSide() : showSketch()));

// A static site's own layer, clicked: what /api/info does on the server (features within the
// tolerance of the point, nearest first, at most INFO_FEATURE_COUNT), done on the loaded tiles'
// features. Tested by geometry, not by drawn pixels, so a parcel with no fill is found from inside.
// A feature cut across tiles comes once per tile; its id keeps one.
function ownFeaturesNear(l, [e, n], tolerance) {
  const found = new Map();
  for (const rf of olLayers.get(l.id).getFeaturesInExtent([e - tolerance, n - tolerance, e + tolerance, n + tolerance])) {
    const f = toFeature(rf);
    const g = f.getGeometry();
    const [ce, cn] = g.getClosestPoint([e, n]);
    const d = g.intersectsCoordinate([e, n]) ? 0 : Math.hypot(ce - e, cn - n);
    if (d <= tolerance && !(found.get(f.getId())?.d <= d)) found.set(f.getId(), { f, d });
  }
  return [...found.values()].sort((a, b) => a.d - b.d).slice(0, INFO_FEATURE_COUNT).map((x) => x.f);
}

// One question per source, all at once: hajkigo's own /api/info for every visible PostGIS
// layer, and one WMS GetFeatureInfo per visible, queryable WMS overlay (backgrounds are not asked).
// A source that fails is named in a toast; the others still show.
let clickSeq = 0; // a slower answer to an earlier click must not replace a newer one
// "click", not "singleclick": singleclick holds every click ~250 ms to rule out a double click,
// which was nearly all of the click's time (docs/geoserver.md). Origo does the same
// (upstream/origo/src/featureinfo.js, clickEvent 'click'). A double click (zoom) now also asks
// twice; clickSeq keeps only the second answer.
map.on("click", async (ev) => {
  if (activeTool !== "info") return;
  const seq = ++clickSeq;
  const visible = cfg.layers.filter((l) => olLayers.get(l.id).isVisible(view));
  const postgis = visible.filter((l) => l.kind === "postgis");
  const wms = visible.filter((l) => l.kind === "wms" && !l.background && l.queryable);
  const wmtsInfo = visible.filter((l) => l.kind === "wmts" && l.infoUrl);
  const wfs = new Set(visible.filter((l) => l.kind === "wfs").map((l) => olLayers.get(l.id)));
  const [e, n] = ev.coordinate;
  const res = view.getResolution();
  const asks = [];
  if (postgis.length && !STATIC)
    asks.push({ title: postgis.map((l) => l.title).join(", "),
      run: getJson(`/api/info?e=${e}&n=${n}&res=${res}&layers=${postgis.map((l) => l.id).join(",")}`).then((b) => b.features) });
  for (const l of wms) {
    const url = olLayers.get(l.id).getSource().getFeatureInfoUrl(ev.coordinate, res, projection,
      { INFO_FORMAT, FEATURE_COUNT: INFO_FEATURE_COUNT });
    asks.push(askWms(l, url));
  }
  // A WMTS layer is asked through its click WMS (infoUrl), as a WMS layer of the same name would be.
  for (const l of wmtsInfo) {
    asks.push(askWms(l, infoSource(l).getFeatureInfoUrl(ev.coordinate, res, projection, { INFO_FORMAT, FEATURE_COUNT: INFO_FEATURE_COUNT })));
  }
  // A static site's own layers: their tiles carry the click columns, so the click is answered from them.
  if (STATIC)
    for (const l of postgis) {
      const fs = ownFeaturesNear(l, ev.coordinate, res * CLICK_TOLERANCE_PX);
      if (fs.length) asks.push({ title: l.title, run: Promise.resolve().then(() =>
        wmsInfoFeatures(l, { type: "FeatureCollection", features: fs.map((f) => geojson.writeFeatureObject(f)) })) });
    }
  // WFS features are already in the browser: picked at the pixel, then put through the same
  // column check as a GetFeatureInfo answer.
  const picked = new Map();
  if (wfs.size)
    map.forEachFeatureAtPixel(ev.pixel, (f, olLayer) => {
      if (!picked.has(olLayer)) picked.set(olLayer, []);
      picked.get(olLayer).push(f);
    }, { layerFilter: (x) => wfs.has(x), hitTolerance: CLICK_TOLERANCE_PX });
  for (const [olLayer, fs] of picked) {
    const l = olLayer.get("cfg");
    asks.push({ title: l.title, run: Promise.resolve().then(() =>
      wmsInfoFeatures(l, { type: "FeatureCollection", features: fs.slice(0, INFO_FEATURE_COUNT).map((f) => geojson.writeFeatureObject(f)) })) });
  }
  const results = await Promise.allSettled(asks.map((a) => a.run));
  if (seq !== clickSeq) return;
  const failed = asks.filter((a, i) => results[i].status === "rejected");
  results.forEach((r, i) => r.status === "rejected" && console.error(`info: ${asks[i].title}`, r.reason));
  if (failed.length) toast(`${t.infoError} ${failed.map((a) => a.title).join(", ")}`);
  // In the layer list's order, whichever source answered first.
  const order = new Map(cfg.layers.map((l, i) => [l.id, i]));
  const features = results.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
  showInfo(features.sort((a, b) => order.get(a.layer) - order.get(b.layer)));
});

// ---------- coordinates ----------
const fmt = (v, d) => v.toLocaleString("sv-SE", { minimumFractionDigits: d, maximumFractionDigits: d });
map.on("pointermove", (ev) => {
  if (ev.dragging) return;
  const [e, n] = ev.coordinate;
  const [lon, lat] = transform(ev.coordinate, projection, "EPSG:4326");
  // Swedish convention: northing first (N, E), SWEREF 99 TM in metres.
  $("#coords").textContent = `N ${fmt(n, 0)}  E ${fmt(e, 0)}  ·  ${fmt(lat, 5)}° N  ${fmt(lon, 5)}° E`;
});

// ---------- share ----------
$(".tool-share")?.addEventListener("click", async () => {
  writeHash();
  try {
    await navigator.clipboard.writeText(location.href);
    toast(t.copied);
  } catch {
    // No clipboard permission: show the link so it can be copied by hand.
    prompt(t.share, location.href);
  }
});

// ---------- own position ----------
$(".tool-position")?.addEventListener("click", () => {
  const geo = new Geolocation({ projection, tracking: true, trackingOptions: { enableHighAccuracy: true } });
  geo.once("change:position", () => {
    const p = geo.getPosition();
    geo.setTracking(false);
    highlightSource.clear();
    highlightSource.addFeature(new Feature(new Point(p)));
    view.animate({ center: p, zoom: Math.max(view.getZoom(), FIT_MAX_ZOOM - 2), duration: 300 });
  });
  geo.once("error", (e) => toast(`${t.positionError}: ${e.message}`));
});

// ---------- search ----------
// The static site's search: what /api/search does for WFS sources, asked from the browser.
// The page's own minimum length and hit cap (the map's tool options) apply, as on the server.
const indexes = new Map(); // layer id → its search index, read once, on the first search
async function searchInBrowser(text) {
  const { maxHits } = cfg.toolOptions.search;
  return collectHits(cfg.layers.filter((l) => l.searchable), async (l) => {
    if (l.kind !== "postgis") return searchWfs(l, l.searchUrl ?? l.url, text, maxHits, grid.projection);
    // A failed read is forgotten, so the next search tries again.
    if (!indexes.has(l.id)) indexes.set(l.id, getJson(l.searchIndex).catch((e) => { indexes.delete(l.id); throw e; }));
    return searchIndex(l, await indexes.get(l.id), text, maxHits);
  });
}
const q = $("#q");
if (q) {
  const list = $("#hits");
  let timer = null;
  let hits = [];
  let selected = -1;
  const close = () => {
    list.hidden = true;
    q.setAttribute("aria-expanded", "false");
    selected = -1;
  };
  const render = () => {
    list.innerHTML = hits.length
      ? hits.map((h, i) => `<li role="option" id="hit-${i}" data-i="${i}" aria-selected="${i === selected}">${esc(h.label)}<small>${esc(h.layerTitle)}</small></li>`).join("")
      : `<li role="option" aria-disabled="true">${t.noHits}</li>`;
    list.hidden = false;
    q.setAttribute("aria-expanded", "true");
    q.setAttribute("aria-activedescendant", selected >= 0 ? `hit-${selected}` : "");
  };
  const choose = async (h) => {
    close();
    q.value = h.label;
    view.fit(h.extent, { padding: FIT_PADDING_PX, maxZoom: FIT_MAX_ZOOM, duration: 300 });
    // A WFS hit brings its feature; an own layer's is fetched by id.
    if (h.feature) return showInfo([h.feature]);
    const { features } = await getJson(`/api/features?layer=${h.layer}&ids=${encodeURIComponent(h.id)}`);
    showInfo(features);
  };
  q.addEventListener("input", () => {
    clearTimeout(timer);
    const text = q.value.trim();
    if (text.length < cfg.toolOptions.search.minChars) return close();
    timer = setTimeout(async () => {
      const answer = STATIC ? await searchInBrowser(text)
        : await getJson(`/api/search?map=${encodeURIComponent(mapId)}&q=${encodeURIComponent(text)}`);
      hits = answer.hits;
      if (answer.failed?.length) toast(`${t.searchError} ${answer.failed.map((f) => f.title).join(", ")}`);
      selected = -1;
      if (q.value.trim() === text) render();
    }, SEARCH_DELAY_MS);
  });
  q.addEventListener("keydown", (ev) => {
    if (list.hidden) return;
    if (ev.key === "ArrowDown") selected = Math.min(hits.length - 1, selected + 1);
    else if (ev.key === "ArrowUp") selected = Math.max(0, selected - 1);
    else if (ev.key === "Enter" && hits[Math.max(0, selected)]) return choose(hits[Math.max(0, selected)]);
    else if (ev.key === "Escape") return close();
    else return;
    ev.preventDefault();
    render();
  });
  list.addEventListener("click", (ev) => {
    const li = ev.target.closest("li[data-i]");
    if (li) choose(hits[Number(li.dataset.i)]);
  });
  document.addEventListener("click", (ev) => {
    if (!ev.target.closest(".search")) close();
  });
}

// ---------- report: map image + attribute tables, printed by the browser ----------
// The map image joins every layer canvas, following OpenLayers' "export map"
// example (https://openlayers.org/en/latest/examples/export-map.html).
function mapImage() {
  const size = map.getSize();
  const ratio = window.devicePixelRatio;
  const out = document.createElement("canvas");
  out.width = size[0] * ratio;
  out.height = size[1] * ratio;
  const ctx = out.getContext("2d");
  for (const canvas of map.getViewport().querySelectorAll(".ol-layer canvas, canvas.ol-layer")) {
    if (!canvas.width) continue;
    const opacity = canvas.parentNode.style.opacity || canvas.style.opacity;
    ctx.globalAlpha = opacity === "" ? 1 : Number(opacity);
    const m = canvas.style.transform.match(/^matrix\(([^(]*)\)$/);
    const matrix = m
      ? m[1].split(",").map(Number)
      : [parseFloat(canvas.style.width) / canvas.width, 0, 0, parseFloat(canvas.style.height) / canvas.height, 0, 0];
    ctx.setTransform(...matrix);
    ctx.drawImage(canvas, 0, 0);
  }
  return out.toDataURL("image/png");
}
function printReport() {
  const list = [...report.values()];
  const extent = highlightSource.getExtent();
  if (list.length) view.fit(extent, { padding: FIT_PADDING_PX, maxZoom: FIT_MAX_ZOOM });
  map.once("rendercomplete", () => {
    let img;
    try {
      img = `<img alt="${t.report}" src="${mapImage()}">`;
    } catch (e) {
      // A service without CORS headers taints the canvas; say so on the page.
      img = `<p><strong>${t.imageError}</strong> ${esc(e.message)}</p>`;
    }
    // Grouped by hand: Map.groupBy needs Safari 17.4, newer than the build's target (app/build.mjs).
    const byLayer = new Map();
    for (const f of list) byLayer.set(f.layerTitle, [...(byLayer.get(f.layerTitle) ?? []), f]);
    $("#report-view").className = "";
    $("#report-view").innerHTML = `<h1>${esc(cfg.title)} — ${t.reportTitle}</h1>
      <p>${t.reportCreated} ${new Date().toLocaleString("sv-SE")}</p>${img}
      ${[...byLayer].map(([title, fs]) => {
        const cols = Object.keys(fs[0].properties);
        return `<h2>${esc(title)}</h2><table><thead><tr>${cols.map((c) => `<th>${esc(c)}</th>`).join("")}</tr></thead>
          <tbody>${fs.map((f) => `<tr>${cols.map((c) => `<td>${esc(f.properties[c])}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
      }).join("")}`;
    window.print();
  });
  map.renderSync();
}

// ---------- print: the map at a chosen scale and paper, to paper or PDF by the browser ----------
// As Hajk's and Origo's print tools: paper, orientation, scale and resolution are chosen, a frame
// on the map shows what will be printed, and the sheet carries a title, scale, scale bar, date and
// attributions. The PDF is the browser's own ("Save as PDF" in its print dialog): no PDF library.
let printKey = null; // keeps the frame on the view's centre while the print panel is open
function printChoice() {
  const f = new FormData($("#print-form"));
  return { paper: f.get("paper"), landscape: f.get("orientation") === "landscape",
           scale: Number(f.get("scale")), dpi: Number(f.get("dpi")), title: f.get("title"), legend: f.get("legend") === "on" };
}
function drawPrintFrame() {
  printSource.clear();
  printSource.addFeature(new Feature(fromExtent(printExtent(view.getCenter(), printLayout(printChoice())))));
}
function leavePrint() {
  printSource.clear();
  if (printKey) unByKey(printKey);
  printKey = null;
}
function showPrint() {
  // Start at the print scale nearest the screen's, so the frame first shows about what is on screen.
  const screenScale = view.getResolution() * CSS_PX_PER_M;
  const { scales, dpis } = cfg.toolOptions.print; // per map, set in the admin
  const nearestTo = (values, target) => values.reduce((a, b) => (Math.abs(Math.log(b / target)) < Math.abs(Math.log(a / target)) ? b : a));
  const options = (values, chosen, label) => values.map((v) => `<option value="${v}"${v === chosen ? " selected" : ""}>${label(v)}</option>`).join("");
  showSide("print", `<form id="print-form" class="print-form">
      <label for="p-title">${t.printTitle}</label><input id="p-title" name="title" value="${esc(cfg.title)}">
      <label for="p-paper">${t.paper}</label><select id="p-paper" name="paper">${options(Object.keys(PAPER_MM), "A4", (p) => p)}</select>
      <label for="p-orientation">${t.orientation}</label><select id="p-orientation" name="orientation">
        <option value="landscape">${t.landscape}</option><option value="portrait">${t.portrait}</option></select>
      <label for="p-scale">${t.scale}</label><select id="p-scale" name="scale">${options(scales, nearestTo(scales, screenScale), (v) => `1:${v.toLocaleString("sv-SE")}`)}</select>
      <label for="p-dpi">${t.dpi}</label><select id="p-dpi" name="dpi">${options(dpis, nearestTo(dpis, DEFAULT_PRINT_DPI), (v) => `${v} dpi`)}</select>
      <span></span><label><input type="checkbox" name="legend" checked> ${t.printLegend}</label>
      <span></span><button type="submit" class="btn primary">${icon("print")} ${t.print}</button>
    </form><p class="hint">${t.printHint}</p>`);
  drawPrintFrame();
  printKey ??= view.on("change:center", drawPrintFrame);
}
// The sheet's legend, as Origo's print legend (upstream/origo/src/controls/print/print-legend.js):
// a box over the map's lower left corner listing the visible layers that are not background, the top
// one first, each with the swatch or service legend the layer list shows. Legend images are loaded
// at once (not lazily), and the print waits for them (legendLoaded).
function printLegend(scale) {
  const shown = cfg.layers.filter((l) => !l.background && olLayers.get(l.id).isVisible(view)).reverse();
  if (!shown.length) return "";
  const rows = shown.map((l) => `<li>${swatch(l)}<span>${esc(l.title)}</span>${legendImage(l, "eager", scale)}</li>`).join("");
  return `<div class="print-legend"><h2>${t.printLegend}</h2><ul>${rows}</ul></div>`;
}
// Resolves when every image in the element has loaded or failed; a failed legend is printed without
// its picture (the layer's title still shows), and a slow one gives up after PRINT_TIMEOUT_MS.
function legendLoaded(element) {
  const pending = [...element.querySelectorAll(".print-legend img")].filter((img) => !img.complete)
    .map((img) => new Promise((resolve) => { img.addEventListener("load", resolve); img.addEventListener("error", resolve); }));
  return Promise.race([Promise.all(pending), new Promise((resolve) => setTimeout(resolve, PRINT_TIMEOUT_MS))]);
}
const metresText = (m) => (m >= 1000 ? `${m / 1000} km` : `${m} m`);
// A bar of two halves, black and white, its length in millimetres on paper.
function scaleBarSvg(metres, mm) {
  return `<svg class="scale-bar" width="${mm}mm" height="2mm" viewBox="0 0 ${mm} 2" role="img" aria-label="${metresText(metres)}">
    <rect x="0" y="0" width="${mm / 2}" height="2" fill="#000"/><rect x="${mm / 2}" y="0" width="${mm / 2}" height="2" fill="#fff" stroke="#000" stroke-width="0.3"/></svg>
    <span>0</span><span style="margin-left:${mm}mm">${metresText(metres)}</span>`;
}
// Following OpenLayers' "export PDF" example (https://openlayers.org/en/latest/examples/export-pdf.html):
// the map is drawn once at the print's size and at the resolution that gives the chosen scale, the
// canvases are joined (mapImage), and the screen size and resolution are put back. The size is set
// on the map's element, as Hajk does (upstream/hajk/apps/client/src/plugins/Print/PrintModel.js),
// not with map.setSize: OpenLayers watches the element and would put its own size back on a resize.
function printMap() {
  const choice = printChoice();
  const layout = printLayout(choice);
  const element = map.getTargetElement();
  const elementStyle = element.getAttribute("style");
  const resolution = view.getResolution();
  const attributions = cfg.layers.filter((l) => l.attribution && olLayers.get(l.id).isVisible(view)).map((l) => l.attribution);
  // The map's size is in CSS pixels and its canvas has devicePixelRatio as many, so the image has layout.pixels.
  let css = layout.pixels.map((p) => p / window.devicePixelRatio);
  let wanted = layout.groundM[0] / css[0];
  // The view draws no finer than its finest resolution. A larger scale (1:200 at 150 dpi) is drawn
  // at that, with fewer pixels, and the image keeps its size on paper: the scale holds, the dots
  // per inch drop, and a toast says to what.
  const finest = Math.min(...grid.viewResolutions);
  const lowered = wanted < finest;
  if (lowered) {
    wanted = finest;
    css = layout.groundM.map((m) => m / finest);
  }
  const restore = () => {
    if (elementStyle === null) element.removeAttribute("style");
    else element.setAttribute("style", elementStyle);
    map.updateSize();
    view.setResolution(resolution);
    printLayer.setVisible(true);
  };
  printLayer.setVisible(false);
  Object.assign(element.style, { flex: "none", width: `${css[0]}px`, height: `${css[1]}px` });
  map.updateSize();
  view.setResolution(wanted);
  // The view clamps to its resolutions' range: a scale it cannot show is refused, not printed wrong.
  if (Math.abs(view.getResolution() - wanted) > wanted * 1e-6) {
    restore();
    return toast(t.printScaleError);
  }
  const giveUp = setTimeout(() => {
    unByKey(drawn);
    restore();
    toast(t.printTimeout);
  }, PRINT_TIMEOUT_MS);
  const drawn = map.once("rendercomplete", () => {
    clearTimeout(giveUp);
    // A print drawn at any other size than asked would come out at the wrong scale: refused.
    if (map.getSize().some((v, i) => Math.abs(v - css[i]) > 1)) {
      restore();
      return toast(t.printResized);
    }
    let img;
    try {
      img = `<img alt="${esc(choice.title)}" src="${mapImage()}" style="width:${layout.mapMm[0]}mm;height:${layout.mapMm[1]}mm">`;
    } catch (e) {
      img = `<p style="height:${layout.mapMm[1]}mm"><strong>${t.imageError}</strong> ${esc(e.message)}</p>`;
    }
    restore();
    const bar = scaleBarMetres(layout.groundM[0] / SCALE_BAR_FRACTION);
    const view_ = $("#report-view");
    view_.className = "sheet";
    view_.style.width = `${layout.mapMm[0]}mm`;
    view_.innerHTML = `<h1 style="height:${HEADER_MM}mm">${esc(choice.title)}</h1><div class="sheet-map">${img}${choice.legend ? printLegend(choice.scale) : ""}</div>
      <div class="sheet-foot" style="height:${FOOTER_MM}mm">
        <div class="scale-bar-box">${scaleBarSvg(bar, (bar * 1000) / choice.scale)}</div>
        <div>${t.scale} 1:${choice.scale.toLocaleString("sv-SE")} (${choice.paper}) · ${t.gridNorth}<br>
          ${new Date().toLocaleDateString("sv-SE")}${attributions.length ? " · " + attributions.map(esc).join(" · ") : ""}</div>
      </div>`;
    // The paper size and margin hold for this print only; the report keeps the browser's defaults.
    const page = document.createElement("style");
    page.textContent = `@page { size: ${layout.pageMm[0]}mm ${layout.pageMm[1]}mm; margin: ${MARGIN_MM}mm; }`;
    document.head.append(page);
    window.addEventListener("afterprint", () => {
      page.remove();
      view_.style.width = "";
    }, { once: true });
    if (lowered) toast(`${t.printDpiLowered} ${Math.round((css[0] * window.devicePixelRatio) / (layout.mapMm[0] / MM_PER_INCH))} dpi`);
    legendLoaded(view_).then(() => window.print());
  });
  map.renderSync();
}

// ---------- sketch: the user's own drawing ----------
// As Hajk's Sketch plugin (upstream/hajk/apps/client/src/plugins/Sketch/): draw points, lines,
// areas, circles, rectangles and texts in a chosen colour; change, move and remove them; save
// them to a file and open them again. The sketch is kept per map in this browser's localStorage,
// as Hajk does, and goes into prints and reports with the rest of the map.
const SKETCH_EDITS = ["modify", "move", "delete"];
let sketchMode = "point";
let sketchColour = DEFAULT_SKETCH_COLOUR;
let sketchSaveTimer = null;
let sketchDraw = null; // the drawing interaction while a shape is chosen
function sketchStyle(f) {
  const colour = f.get("colour") ?? DEFAULT_SKETCH_COLOUR;
  const text = f.get("text");
  if (text) {
    return new Style({ text: new Text({ text, font: SKETCH_FONT, fill: new Fill({ color: colour }), stroke: new Stroke({ color: "#fff", width: 3 }) }) });
  }
  return new Style({
    stroke: new Stroke({ color: colour, width: 3 }),
    fill: new Fill({ color: [...asArray(colour).slice(0, 3), SKETCH_FILL_ALPHA] }),
    image: new CircleStyle({ radius: 6, fill: new Fill({ color: colour }), stroke: new Stroke({ color: "#fff", width: 2 }) }),
  });
}
const sketchFileOptions = { dataProjection: FILE_PROJECTION, featureProjection: projection };
function sketchGeoJson() {
  return JSON.stringify(geojson.writeFeaturesObject(sketchSource.getFeatures(), sketchFileOptions));
}
function saveSketch() {
  clearTimeout(sketchSaveTimer);
  sketchSaveTimer = setTimeout(() => {
    try {
      if (sketchSource.getFeatures().length) localStorage.setItem(sketchStorageKey(mapId), sketchGeoJson());
      else localStorage.removeItem(sketchStorageKey(mapId));
    } catch (e) {
      toast(`${t.sketchSaveError} ${e.message}`);
    }
  }, SKETCH_SAVE_MS);
}
function loadSketch() {
  let stored = null;
  try {
    stored = localStorage.getItem(sketchStorageKey(mapId));
  } catch (e) {
    return toast(`${t.sketchLoadError} ${e.message}`);
  }
  if (!stored) return;
  try {
    sketchSource.addFeatures(geojson.readFeatures(parseSketch(stored), sketchFileOptions));
  } catch (e) {
    toast(`${t.sketchLoadError} ${e.message}`);
  }
}
loadSketch();
sketchSource.on(["addfeature", "removefeature", "changefeature", "clear"], saveSketch);

function sketchText() {
  return $("#s-text")?.value.trim() ?? "";
}
function startSketchMode() {
  setTool("sketch");
  if (sketchMode === "modify") {
    addToolInteraction(new Modify({ source: sketchSource }));
  } else if (sketchMode === "move") {
    addToolInteraction(new Translate({ layers: [sketchLayer] }));
  } else if (sketchMode === "delete") {
    // Removing is done by the map's click listener below; nothing to add here.
  } else {
    const draw = (sketchDraw = addToolInteraction(new Draw({
      source: sketchSource,
      type: SKETCH_SHAPES[sketchMode],
      ...(sketchMode === "rectangle" ? { geometryFunction: createBox() } : {}),
    })));
    // A text is placed where the user clicks; without a text there is nothing to show, so it asks.
    if (sketchMode === "text") draw.setActive(Boolean(sketchText()));
    draw.on("drawend", (ev) => {
      const g = ev.feature.getGeometry();
      if (g.getType() === "Circle") ev.feature.setGeometry(fromCircle(g, SKETCH_CIRCLE_SIDES));
      ev.feature.set("colour", sketchColour);
      if (sketchMode === "text") ev.feature.set("text", sketchText());
    });
  }
}
function sketchFormChanged(input) {
  if (input.name === "mode") sketchMode = input.value;
  if (input.name === "colour") sketchColour = input.value;
  if (input.name === "file") return openSketchFile(input);
  if (input.name === "text") return;
  $("#s-text").disabled = sketchMode !== "text";
  startSketchMode();
}
function showSketch() {
  const radio = (name, value, chosen, label, extra = "") =>
    `<label class="choice"><input type="radio" name="${name}" value="${value}"${value === chosen ? " checked" : ""}>${extra}${label}</label>`;
  showSide("sketch", `<form id="sketch-form" class="sketch-form">
      <fieldset><legend>${t.sketchDraw}</legend>
        ${Object.keys(SKETCH_SHAPES).map((s) => radio("mode", s, sketchMode, t.sketchShapes[s])).join("")}</fieldset>
      <label for="s-text">${t.sketchText}</label><input id="s-text" name="text" ${sketchMode === "text" ? "" : "disabled"}>
      <fieldset><legend>${t.sketchEdit}</legend>
        ${SKETCH_EDITS.map((s) => radio("mode", s, sketchMode, t.sketchEdits[s])).join("")}</fieldset>
      <fieldset><legend>${t.sketchColour}</legend>
        ${SKETCH_COLOURS.map((c, i) => radio("colour", c, sketchColour, t.sketchColours[i], `<span class="swatch" style="background:${c}"></span>`)).join("")}</fieldset>
      <fieldset><legend>${t.sketchFile}</legend>
        <button type="button" class="btn" data-sketch-save="geojson">${t.sketchSaveGeoJson}</button>
        <button type="button" class="btn" data-sketch-save="kml">${t.sketchSaveKml}</button>
        <button type="button" class="btn" data-sketch-save="gpx">${t.sketchSaveGpx}</button>
        <label class="btn">${t.sketchOpen}<input type="file" name="file" accept=".geojson,.json,.kml,.gpx" class="visually-hidden"></label></fieldset>
      <p><button type="button" class="btn" data-sketch-clear>${t.sketchClear}</button></p>
      <div id="sketch-confirm"></div>
    </form><p class="hint">${t.sketchHint}</p>`);
  startSketchMode();
}
function leaveSketch() {
  if (activeTool === "sketch") setTool(cfg.tools.includes("info") ? "info" : null);
}
// Remove: a click on a drawn feature, while "remove" is chosen.
map.on("click", (ev) => {
  if (activeTool !== "sketch" || sketchMode !== "delete") return;
  const hit = map.forEachFeatureAtPixel(ev.pixel, (f) => f, { layerFilter: (l) => l === sketchLayer, hitTolerance: CLICK_TOLERANCE_PX });
  if (hit) sketchSource.removeFeature(hit);
});
function downloadText(text, type, name) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}
function saveSketchFile(format) {
  if (!sketchSource.getFeatures().length) return toast(t.sketchEmpty);
  if (format === "geojson") return downloadText(sketchGeoJson(), "application/geo+json", `${mapId}-${t.sketchFileName}.geojson`);
  if (format === "gpx") return saveSketchGpx();
  // KML carries each feature's look as its own style: the sketch's style is written onto copies.
  const copies = sketchSource.getFeatures().map((f) => {
    const c = f.clone();
    c.setStyle(sketchStyle(f));
    if (f.get("text")) c.set("name", f.get("text"));
    return c;
  });
  downloadText(new KML().writeFeatures(copies, sketchFileOptions), "application/vnd.google-earth.kml+xml", `${mapId}-${t.sketchFileName}.kml`);
}
// GPX has points and lines only; the areas are left out and a toast says how many. A text is the
// waypoint's name. GPX has no colour: a file opened again comes back in the default colour.
function saveSketchGpx() {
  const features = sketchSource.getFeatures();
  const copies = features.filter((f) => gpxCanCarry(f.getGeometry().getType())).map((f) => {
    const c = f.clone();
    if (f.get("text")) c.set("name", f.get("text"));
    return c;
  });
  if (!copies.length) return toast(t.sketchGpxNone);
  downloadText(new GPX().writeFeatures(copies, sketchFileOptions), "application/gpx+xml", `${mapId}-${t.sketchFileName}.gpx`);
  if (copies.length < features.length) toast(`${features.length - copies.length} ${t.sketchGpxLeftOut}`);
}
// A KML or GPX file from elsewhere keeps its shapes and drops its own looks for the sketch's
// default colour; a named point becomes a text, as the sketch saves its texts.
function adoptForeign(features) {
  for (const f of features) {
    f.set("colour", DEFAULT_SKETCH_COLOUR);
    if (f.getGeometry()?.getType() === "Point" && f.get("name")) f.set("text", f.get("name"));
  }
  return features;
}
async function openSketchFile(input) {
  const file = input.files[0];
  input.value = ""; // the same file can be opened again
  if (!file) return;
  try {
    const text = await file.text();
    let features;
    if (/\.kml$/i.test(file.name)) {
      features = adoptForeign(new KML({ extractStyles: false }).readFeatures(text, sketchFileOptions));
    } else if (/\.gpx$/i.test(file.name)) {
      features = adoptForeign(new GPX().readFeatures(text, sketchFileOptions));
    } else {
      features = geojson.readFeatures(parseSketch(text), sketchFileOptions);
    }
    sketchSource.addFeatures(features);
    toast(`${features.length} ${t.sketchOpened}`);
  } catch (e) {
    toast(`${t.sketchOpenError} ${e.message}`);
  }
}
// The text is read as it is typed, so the click that places it is not lost to a late change event.
$("#side").addEventListener("input", (ev) => {
  if (ev.target.id === "s-text" && sketchMode === "text") sketchDraw?.setActive(Boolean(sketchText()));
});
$("#side").addEventListener("click", (ev) => {
  const b = ev.target.closest("button");
  if (!b) return;
  if (b.dataset.sketchSave) saveSketchFile(b.dataset.sketchSave);
  // Removing every drawn feature cannot be undone: it asks first, with worded buttons (OK before Cancel).
  if ("sketchClear" in b.dataset) {
    const n = sketchSource.getFeatures().length;
    if (!n) return toast(t.sketchEmpty);
    $("#sketch-confirm").innerHTML = `<p>${t.sketchClearAsk.replace("{n}", n)}</p>
      <button type="button" class="btn primary" data-sketch-clear-yes>${t.sketchClearYes}</button>
      <button type="button" class="btn" data-sketch-clear-no>${t.cancel}</button>`;
  }
  if ("sketchClearYes" in b.dataset) sketchSource.clear();
  if ("sketchClearYes" in b.dataset || "sketchClearNo" in b.dataset) $("#sketch-confirm").innerHTML = "";
});

// ---------- keyboard (WCAG 2.2 2.1.1 Keyboard) ----------
// OpenLayers' default KeyboardPan and KeyboardZoom (arrows, + and −) act once the map element
// has focus, hence its tabindex. Enter does what a click does, at the centre of the map, marked
// by a ring while the map has keyboard focus (viewer.css, #map:focus-visible::after).
$("#map").addEventListener("keydown", (ev) => {
  if (ev.key !== "Enter" || ev.target !== $("#map")) return;
  const coordinate = view.getCenter();
  map.dispatchEvent({ type: "click", map, coordinate, pixel: map.getPixelFromCoordinate(coordinate) });
});
// Escape closes the side panel, from anywhere but the search box (which closes its own list).
document.addEventListener("keydown", (ev) => {
  if (ev.key !== "Escape" || ev.target.id === "q" || $("#side").hidden) return;
  hideSide();
});

// The WMS source that answers clicks on a WMTS layer: never drawn, only used to build the
// GetFeatureInfo request, on the same tile grid as the WMS layers so the asked box is the same.
const infoSources = new Map();
function infoSource(l) {
  if (!infoSources.has(l.id)) {
    infoSources.set(l.id, new TileWMS({ url: l.infoUrl, params: { LAYERS: l.serviceLayer, TILED: true, VERSION: WMS_VERSION }, projection, tileGrid }));
  }
  return infoSources.get(l.id);
}
// One GetFeatureInfo request for a layer. A WMS error is a ServiceException in XML: its JSON
// parse fails and the layer is named.
function askWms(l, url) {
  return { title: l.title, run: fetch(url).then((r) => { if (!r.ok) throw new Error(`${r.status}`); return r.json(); })
    .then((answer) => wmsInfoFeatures(l, answer)) };
}
