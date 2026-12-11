// layers.mjs — load the published layers and maps from config.*, check every
// PostGIS layer against the database, and build the SQL that reads them.
//
// Table and column names come from the admin, so they are never pasted into
// SQL as given: each must exist in the database (checked here, against the
// catalog) and is then quoted with quoteIdent. Values always go as $n
// parameters.

import { TILE_EXTENT, TILE_SIZE, PROJECTION, viewZoomOfTile } from "../shared/grid.mjs";
import { templateFields, withTemplateFields } from "../shared/template.mjs";
import { resolveToolOptions } from "../shared/tooloptions.mjs";
import { allows, allowedTools, checkGroups } from "./access.mjs";

// Layers whose click answer is picked in the browser (WMS GetFeatureInfo, WFS features).
const SERVICE_INFO_KINDS = new Set(["wms", "wfs"]);

const SRID = Number(PROJECTION.split(":")[1]);
// MVT geometry is quantised to this many units per tile edge; 4096 is the
// value ST_AsMVT and the Mapbox Vector Tile spec v2.1 use as default.
const MVT_EXTENT = 4096;
// Extra units around each tile so line and polygon edges do not show seams.
const MVT_BUFFER = 64;

export const quoteIdent = (name) => `"${String(name).replaceAll('"', '""')}"`;

// HAJKIGO_PUBLIC_URLS: a service this server reaches on an address the browser cannot
// (GeoServer on http://127.0.0.1:8090 behind IIS) is given to the browser under the address
// the proxy serves it on. Comma list of <internal prefix>=<public prefix>, e.g.
//   http://127.0.0.1:8090/geoserver=/geoserver
// The stored url stays the internal one: the server's own requests (WFS search) keep using it.
// A prefix matches only whole path segments, so .../geoserver does not catch .../geoserver2.
// parsePublicUrls gives the [internal, public] pairs (tools/signin/dev_proxy.mjs serves them);
// publicUrls gives url → url for the browser; with no setting, every url is passed on unchanged.
export function parsePublicUrls(text = "") {
  return text.split(",").map((s) => s.trim()).filter(Boolean).map((pair) => {
    const at = pair.indexOf("=");
    const from = pair.slice(0, at).trim().replace(/\/+$/, "");
    const to = pair.slice(at + 1).trim().replace(/\/+$/, "");
    if (at < 1 || !/^https?:\/\/[^/]+/.test(from) || !(/^\/[^/]/.test(to) || /^https?:\/\/[^/]+/.test(to)))
      throw new Error(`HAJKIGO_PUBLIC_URLS: "${pair}" is not <http(s)://internal prefix>=</public path or http(s)://prefix>`);
    return [from, to];
  });
}

// Does url start with prefix, ending at a path segment boundary?
export const underPrefix = (url, prefix) => url.startsWith(prefix) && /^($|[/?#])/.test(url.slice(prefix.length));

export function publicUrls(text = "") {
  const pairs = parsePublicUrls(text);
  return (url) => {
    if (url == null) return url;
    const hit = pairs.find(([from]) => underPrefix(url, from));
    return hit ? hit[1] + url.slice(hit[0].length) : url;
  };
}

// Read config.* and the columns of every PostGIS source. Throws on a layer
// whose table, geometry or id column does not exist — a wrong config should
// stop the server, not show an empty map.
export async function loadConfig(pool) {
  const { rows: layers } = await pool.query("SELECT * FROM config.layer ORDER BY id");
  const { rows: maps } = await pool.query("SELECT * FROM config.map ORDER BY id");
  const { rows: mapLayers } = await pool.query(
    "SELECT * FROM config.map_layer ORDER BY map_id, sort_order, layer_id"
  );
  const { rows: members } = await pool.query("SELECT user_name, group_name FROM config.user_group");
  const memberships = new Map();
  for (const r of members) {
    const key = r.user_name.toLowerCase();
    memberships.set(key, [...(memberships.get(key) ?? []), r.group_name]);
  }
  const byId = new Map();
  for (const layer of layers) {
    checkGroups("layer", layer);
    if (layer.kind === "postgis") await describeSource(pool, layer);
    byId.set(layer.id, layer);
  }
  for (const m of maps) {
    try {
      checkGroups("map", m);
      m.toolOptions = resolveToolOptions(m.tool_options);
      // Becomes a link in the viewer: only a web address, never javascript: or data:.
      if (m.accessibility_url && !/^https?:$/.test(new URL(m.accessibility_url).protocol)) {
        throw new Error(`accessibility_url: ${m.accessibility_url} is not an http(s) address`);
      }
    } catch (e) {
      throw new Error(`map ${m.id}: ${e.message}`);
    }
  }
  return { layers: byId, maps: new Map(maps.map((m) => [m.id, m])), mapLayers, memberships };
}

async function describeSource(pool, layer) {
  const { rows: geom } = await pool.query(
    `SELECT srid, type FROM geometry_columns
      WHERE f_table_schema = $1 AND f_table_name = $2 AND f_geometry_column = $3`,
    [layer.source_schema, layer.source_table, layer.geom_column]
  );
  if (geom.length !== 1) {
    throw new Error(
      `layer ${layer.id}: ${layer.source_schema}.${layer.source_table}.${layer.geom_column} is not a geometry column`
    );
  }
  if (!(geom[0].srid > 0)) throw new Error(`layer ${layer.id}: geometry has no SRID`);
  const { rows: cols } = await pool.query(
    `SELECT column_name FROM information_schema.columns
      WHERE table_schema = $1 AND table_name = $2 ORDER BY ordinal_position`,
    [layer.source_schema, layer.source_table]
  );
  const names = cols.map((c) => c.column_name).filter((c) => c !== layer.geom_column);
  const need = [layer.id_column, layer.search_column, layer.style?.label, ...(layer.info_columns ?? []),
    ...templateFields(layer.info_template)].filter(Boolean);
  const missing = need.filter((c) => !names.includes(c));
  if (missing.length) throw new Error(`layer ${layer.id}: no column(s) ${missing.join(", ")}`);
  layer.srid = geom[0].srid;
  layer.geometryType = geom[0].type;
  // A template's columns are sent too, so the card can be filled from what /api/info returns.
  layer.infoColumns = withTemplateFields(layer.info_columns, layer.info_template) ?? names.filter((c) => c !== layer.id_column);
  layer.table = `${quoteIdent(layer.source_schema)}.${quoteIdent(layer.source_table)}`;
  // Geometry in the map's projection; transformed only when stored otherwise.
  const g = `t.${quoteIdent(layer.geom_column)}`;
  layer.geom3006 = layer.srid === SRID ? g : `ST_Transform(${g}, ${SRID})`;
  layer.tileSql = buildTileSql(layer);
}

// One tile of one layer as Mapbox Vector Tile bytes. Only the id and the
// label column travel in the server's tiles; attributes are fetched on click,
// which keeps tiles small. columns: more properties to carry, for the static
// site (tools/static/export_site.mjs), where a click is answered from the tile.
export function buildTileSql(layer, columns = []) {
  const g = quoteIdent(layer.geom_column);
  const label = layer.style?.label ? `, t.${quoteIdent(layer.style.label)} AS label` : "";
  const extra = columns.filter((c) => c !== layer.id_column).map((c) => `, t.${quoteIdent(c)}`).join("");
  const bounds = `ST_MakeEnvelope(${TILE_EXTENT.join(", ")}, ${SRID})`;
  const envInSource = layer.srid === SRID ? "b.env" : `ST_Transform(b.env, ${layer.srid})`;
  return `
    WITH b AS (SELECT ST_TileEnvelope($1, $2, $3, ${bounds}) AS env),
    f AS (
      SELECT t.${quoteIdent(layer.id_column)} AS id${label}${extra},
             ST_AsMVTGeom(${layer.geom3006}, b.env, ${MVT_EXTENT}, ${MVT_BUFFER}, true) AS geom
        FROM ${layer.table} t, b
       WHERE t.${g} && ${envInSource}
    )
    SELECT ST_AsMVT(f, ${pgLiteral(layer.id)}, ${MVT_EXTENT}, 'geom', 'id') AS mvt FROM f WHERE geom IS NOT NULL`;
}

const pgLiteral = (s) => `'${String(s).replaceAll("'", "''")}'`;

// Is tile level z too far out for this layer? min_zoom is in view zoom levels.
export const belowMinZoom = (layer, z) =>
  layer.min_zoom != null && viewZoomOfTile(z) < layer.min_zoom - 1e-9;

export const tileSize = TILE_SIZE;

// What the viewer needs to know about a map, as this user may see it: never table names or SQL.
// null when there is no such map or the user may not open it (the two are not told apart).
// toPublic: publicUrls(...), applied to every service address the browser will ask (required, so a
// new caller cannot hand out internal addresses by forgetting it).
export function publicMap(config, mapId, user, toPublic) {
  if (typeof toPublic !== "function") throw new Error("publicMap: toPublic (publicUrls) is required");
  const map = config.maps.get(mapId);
  if (!map || !allows(map.groups, user)) return null;
  const entries = config.mapLayers.filter((ml) => ml.map_id === mapId && allows(config.layers.get(ml.layer_id).groups, user));
  return {
    id: map.id,
    title: map.title,
    center: [map.center_e, map.center_n],
    zoom: map.zoom,
    tools: allowedTools(map, user),
    toolOptions: map.toolOptions,
    accessibilityUrl: map.accessibility_url,
    layers: entries.map((ml) => {
      const l = config.layers.get(ml.layer_id);
      return {
        id: l.id,
        title: l.title,
        kind: l.kind,
        group: ml.group_title,
        visible: ml.visible,
        opacity: ml.opacity,
        background: l.is_background,
        queryable: l.queryable, // kind = wms: asked on click
        geometryType: l.geometryType ?? null,
        searchable: Boolean(l.search_column),
        searchColumn: l.search_column ?? null,
        searchUrl: toPublic(l.search_url ?? null), // kind = wms: the WFS searched for it
        style: l.style,
        url: l.kind === "postgis" ? null : toPublic(l.url),
        serviceLayer: l.service_layer,
        tileMatrix: l.kind === "wmts" ? { ...l.tile_matrix, legend: toPublic(l.tile_matrix.legend) } : null,
        // WMS/WFS click columns: the admin's "Kolumner vid klick" (plus the template's), in that order;
        // null = every property.
        // PostGIS layers apply theirs on the server (/api/info), so they get none here.
        infoColumns: SERVICE_INFO_KINDS.has(l.kind) || l.info_url ? withTemplateFields(l.info_columns, l.info_template) : null,
        infoUrl: toPublic(l.info_url ?? null), // kind = wmts: the WMS that answers a click
        infoTemplate: l.info_template ?? null,
        attribution: l.attribution,
        minZoom: l.min_zoom,
        maxZoom: l.max_zoom,
      };
    }),
  };
}
