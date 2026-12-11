// main.mjs — hajkigo's one server process: the viewer and admin pages, vector
// tiles cut by PostGIS, click/search/feature queries, and the admin API.
//
// Settings come from the environment (or .env next to package.json):
//   HAJKIGO_DATABASE_URL  postgres://… for the hajkigo database (required)
//   HAJKIGO_HOST          address to listen on (default 127.0.0.1 = this machine only)
//   HAJKIGO_PORT          port (default 8080)
//   HAJKIGO_WORKERS, HAJKIGO_TILE_CACHE_MB, HAJKIGO_DB_CONNECTIONS — see shares.mjs
//   HAJKIGO_PUBLIC_URLS   service addresses as the browser should see them — see publicUrls, layers.mjs
// `npm start` runs start.mjs, which starts HAJKIGO_WORKERS copies of this file (default 1).
//
// Sign-in (HAJKIGO_AUTH and friends) and groups on maps, layers and tools: access.mjs.
// The admin answers this machine, and through the sign-in proxy a member of HAJKIGO_ADMIN_GROUPS.

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import pg from "pg";
import { loadConfig, publicMap, publicUrls, belowMinZoom, quoteIdent } from "./layers.mjs";
import { authSettings, identify, isAdmin, visibleMaps, layerAllowed, layerPublic, USER_NAME } from "./access.mjs";
import { serverShares, poolSize, RELOAD_MESSAGE, RELOADED_MESSAGE, RELOAD_TIMEOUT_MS, STOP_MESSAGE, STOP_TIMEOUT_MS, STOP_SIGNALS } from "./shares.mjs";
import { CLICK_TOLERANCE_PX, INFO_FEATURE_COUNT } from "../shared/featureinfo.mjs";
import { searchWfs, collectHits } from "../shared/search.mjs";
import { capabilitiesUrl } from "../shared/capabilities.mjs";
import { PROJECTION, gridInfo } from "../shared/grid.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const DIST = path.join(ROOT, "app", "dist");
const ENV_FILE = path.join(ROOT, ".env");
if (fs.existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);

const DATABASE_URL = process.env.HAJKIGO_DATABASE_URL;
if (!DATABASE_URL) throw new Error("HAJKIGO_DATABASE_URL is not set: run tools/db/new_password.mjs (README, Install)");
const HOST = process.env.HAJKIGO_HOST ?? "127.0.0.1";
const PORT = Number(process.env.HAJKIGO_PORT ?? 8080);
const SRID = Number(PROJECTION.split(":")[1]);
const AUTH = authSettings(); // throws on a sign-in setting that would leave the server open
const TO_PUBLIC = publicUrls(process.env.HAJKIGO_PUBLIC_URLS); // throws on a malformed pair

// Run alone (`node app/server/main.mjs`) this is the whole server. Started by
// start.mjs it is one of several worker processes, which share the totals
// below: each gets its share of the cache and of the database connections.
const { workers: WORKERS, cacheBytes: TOTAL_CACHE_BYTES, dbConnections: TOTAL_DB_CONNECTIONS } = serverShares();
const TILE_CACHE_BYTES = Math.floor(TOTAL_CACHE_BYTES / WORKERS);
const POOL_SIZE = poolSize(WORKERS, TOTAL_DB_CONNECTIONS);
// How long a browser may reuse a tile or a config answer without asking again.
const TILE_MAX_AGE_S = 300;
// GetCapabilities for the admin's layer picker. A large GeoServer's WMS capabilities run to a few
// MB and can take seconds to build; the limits stop a wrong URL from hanging or flooding a worker.
const CAPABILITIES_TIMEOUT_MS = 30_000;
const CAPABILITIES_MAX_BYTES = 50 * 1048576;
const MAX_REPORT_IDS = 500;

const pool = new pg.Pool({ connectionString: DATABASE_URL, max: POOL_SIZE, statement_timeout: 15000 });
let config = await loadConfig(pool);
// start.mjs hands every worker the same version, so ETags match whichever worker answers.
let configVersion = process.env.HAJKIGO_CONFIG_VERSION ?? crypto.randomUUID();

// ---------- tile cache: least recently used, bounded by bytes ----------
const tileCache = new Map();
let tileCacheBytes = 0;
function cacheGet(key) {
  const v = tileCache.get(key);
  if (v) {
    tileCache.delete(key);
    tileCache.set(key, v);
  }
  return v;
}
function cachePut(key, buf) {
  tileCache.set(key, buf);
  tileCacheBytes += buf.length;
  for (const [k, b] of tileCache) {
    if (tileCacheBytes <= TILE_CACHE_BYTES) break;
    tileCache.delete(k);
    tileCacheBytes -= b.length;
  }
}
// Tiles being made right now, by key. When many users miss the same tile at
// once (everyone opens the map at the same place), they share one query
// instead of each running it: measured on the test machine at 500 simulated users,
// 70,572 queries for 49,060 distinct tiles before this.
const tilesInFlight = new Map();
const gzip = promisify(zlib.gzip); // on libuv's thread pool, not the request thread
function makeTile(layer, key, z, x, y) {
  let p = tilesInFlight.get(key);
  if (p) return p;
  const version = configVersion;
  p = (async () => {
    const { rows } = await pool.query(layer.tileSql, [z, x, y]);
    // Stored gzipped: MVT is protobuf and compresses 3–5x; most browsers ask for gzip.
    const tile = await gzip(rows[0]?.mvt ?? Buffer.alloc(0));
    // A tile made under a configuration that has since changed is sent once, not kept.
    if (version === configVersion) cachePut(key, tile);
    return tile;
  })().finally(() => {
    if (tilesInFlight.get(key) === p) tilesInFlight.delete(key);
  });
  tilesInFlight.set(key, p);
  return p;
}
async function reloadConfig(version = crypto.randomUUID()) {
  config = await loadConfig(pool);
  configVersion = version;
  tileCache.clear();
  tileCacheBytes = 0;
  tilesInFlight.clear();
}
// After an admin change: reload here, then have start.mjs tell the other
// worker processes, which each hold their own config and tile cache.
// Resolves once start.mjs reports every other worker reloaded, so the admin
// page's "saved" is true for every worker that may answer the next request.
const reloadsWaiting = new Map(); // version -> resolve
async function configChanged() {
  await reloadConfig();
  if (!process.send) return; // single process: nobody else to tell
  const version = configVersion;
  const allReloaded = new Promise((resolve) => reloadsWaiting.set(version, resolve));
  process.send({ type: RELOAD_MESSAGE, version });
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`other workers did not reload within ${RELOAD_TIMEOUT_MS} ms`)),
                       RELOAD_TIMEOUT_MS);
  });
  try { await Promise.race([allReloaded, timeout]); }
  finally { clearTimeout(timer); reloadsWaiting.delete(version); }
}
process.on("message", (m) => {
  if (m?.type === STOP_MESSAGE) return stop();
  if (m?.type === RELOADED_MESSAGE) return reloadsWaiting.get(m.version)?.();
  if (m?.type !== RELOAD_MESSAGE) return;
  reloadConfig(m.version).then(
    () => process.send({ type: RELOADED_MESSAGE, version: m.version }),
    (e) => {
      // A worker left on the old configuration would serve stale maps: stop it, start.mjs replaces it.
      console.error("config reload failed, worker exits", e);
      process.exit(1);
    });
});

// ---------- static files: compressed once, kept in memory ----------
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".json": "application/json; charset=utf-8",
};
const staticCache = new Map();
function staticFile(urlPath) {
  const rel = urlPath === "/" ? "/index.html" : urlPath === "/admin" ? "/admin.html" : urlPath;
  const file = path.join(DIST, rel);
  if (!file.startsWith(DIST + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return null;
  const mtime = fs.statSync(file).mtimeMs;
  const hit = staticCache.get(file);
  if (hit && hit.mtime === mtime) return hit;
  const raw = fs.readFileSync(file);
  const type = TYPES[path.extname(file)] ?? "application/octet-stream";
  const compressible = /^(text\/|image\/svg|application\/json)/.test(type);
  const entry = {
    mtime,
    type,
    raw,
    br: compressible ? zlib.brotliCompressSync(raw) : null,
    gzip: compressible ? zlib.gzipSync(raw) : null,
    etag: `"${crypto.createHash("sha1").update(raw).digest("base64url")}"`,
    // Hashed bundle names never change content; pages are revalidated.
    immutable: /-[A-Z0-9]{8}\.(js|css)$/.test(rel),
  };
  staticCache.set(file, entry);
  return entry;
}

// ---------- helpers ----------
function send(res, status, body, headers = {}) {
  res.writeHead(status, headers);
  res.end(body);
}
function sendJson(req, res, status, obj, extra = {}) {
  const body = Buffer.from(JSON.stringify(obj));
  const gz = /\bgzip\b/.test(req.headers["accept-encoding"] ?? "") && body.length > 1024;
  send(res, status, gz ? zlib.gzipSync(body) : body, {
    "Content-Type": "application/json; charset=utf-8",
    ...(gz ? { "Content-Encoding": "gzip" } : {}),
    ...extra,
  });
}
class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
// A request from this machine, and not passed on by a proxy: a reverse proxy here (IIS, as Hajk is
// usually deployed) connects from 127.0.0.1 for every browser on the network, and says so in one of
// these headers (Forwarded: RFC 7239; X-Forwarded-For: de facto; X-Original-URL: IIS URL Rewrite).
const LOOPBACK = ["127.0.0.1", "::1", "::ffff:127.0.0.1"];
const PROXY_HEADERS = ["forwarded", "x-forwarded-for", "x-forwarded-host", "x-original-url"];
const isLocal = (req) => LOOPBACK.includes(req.socket.remoteAddress) && !PROXY_HEADERS.some((h) => h in req.headers);
const ADMIN_PAGES = new Set(["/admin", "/admin.html"]);
const ADMIN_REFUSED = "admin is open from this machine, or through the sign-in proxy to HAJKIGO_ADMIN_GROUPS";
const adminAllowed = (req, user) => isLocal(req) || isAdmin(user, AUTH);
// A layer this user may not read answers as one that does not exist.
function postgisLayer(id, user) {
  const layer = config.layers.get(id);
  if (!layer || layer.kind !== "postgis" || !layerAllowed(config, id, user)) throw new HttpError(404, `no PostGIS layer ${id}`);
  return layer;
}
function requireNumber(params, name) {
  const v = Number(params.get(name));
  if (!Number.isFinite(v)) throw new HttpError(400, `${name} must be a number`);
  return v;
}
async function readBody(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  } catch {
    throw new HttpError(400, "body is not JSON");
  }
}
// Properties of one row as plain JSON (dates as ISO strings).
const infoSelect = (layer) =>
  layer.infoColumns.map((c) => `t.${quoteIdent(c)}`).join(", ");

// ---------- routes ----------
async function handle(req, res) {
  const url = new URL(req.url, "http://x");
  const p = url.pathname;
  const q = url.searchParams;
  const user = identify(req, AUTH, config.memberships);

  // Vector tile: /tiles/<layer>/<z>/<x>/<y>.pbf
  let m = p.match(/^\/tiles\/([a-z0-9_-]+)\/(\d+)\/(\d+)\/(\d+)\.pbf$/);
  if (m) {
    const layer = postgisLayer(m[1], user);
    const [z, x, y] = m.slice(2).map(Number);
    const headers = {
      "Content-Type": "application/vnd.mapbox-vector-tile",
      // A restricted layer's tiles must not be kept by a proxy and handed to the next person.
      "Cache-Control": `${layerPublic(config, layer.id) ? "public" : "private"}, max-age=${TILE_MAX_AGE_S}`,
    };
    if (belowMinZoom(layer, z)) return send(res, 204, null, headers);
    const key = `${layer.id}/${z}/${x}/${y}`;
    let tile = cacheGet(key);
    // X-Cache tells a load test (tools/bench/tile_load.mjs) how often the cache
    // answered: hit, wait (joined a query already running) or miss (ran one).
    headers["X-Cache"] = tile ? "hit" : tilesInFlight.has(key) ? "wait" : "miss";
    if (!tile) tile = await makeTile(layer, key, z, x, y);
    if (/\bgzip\b/.test(req.headers["accept-encoding"] ?? "")) {
      return send(res, 200, tile, { ...headers, "Content-Encoding": "gzip" });
    }
    return send(res, 200, zlib.gunzipSync(tile), headers);
  }

  if (p === "/api/grid") {
    return sendJson(req, res, 200, gridInfo(), { "Cache-Control": "public, max-age=3600" });
  }

  if (p === "/api/maps") {
    const maps = visibleMaps(config, user).map((x) => ({ id: x.id, title: x.title }));
    // private: the answer depends on who asks.
    return sendJson(req, res, 200, { maps, user: user.name }, { "Cache-Control": "private, no-cache" });
  }

  m = p.match(/^\/api\/maps\/([a-z0-9_-]+)$/);
  if (m) {
    const map = publicMap(config, m[1], user, TO_PUBLIC);
    if (!map) throw new HttpError(404, `no map ${m[1]}`);
    return sendJson(req, res, 200, { ...map, user: user.name, version: configVersion }, { "Cache-Control": "private, no-cache" });
  }

  // Click: features of the given layers within a few pixels of (e, n).
  if (p === "/api/info") {
    const e = requireNumber(q, "e");
    const n = requireNumber(q, "n");
    const tolerance = requireNumber(q, "res") * CLICK_TOLERANCE_PX;
    const ids = (q.get("layers") ?? "").split(",").filter(Boolean);
    const results = [];
    for (const id of ids) {
      const layer = postgisLayer(id, user);
      const { rows } = await pool.query(
        `SELECT t.${quoteIdent(layer.id_column)} AS __id, ${infoSelect(layer)},
                ST_AsGeoJSON(${layer.geom3006}, 2)::json AS __geom
           FROM ${layer.table} t
          WHERE ST_DWithin(${layer.geom3006}, ST_SetSRID(ST_MakePoint($1, $2), ${SRID}), $3)
          ORDER BY ST_Distance(${layer.geom3006}, ST_SetSRID(ST_MakePoint($1, $2), ${SRID}))
          LIMIT ${INFO_FEATURE_COUNT}`,
        [e, n, tolerance]
      );
      for (const r of rows) results.push(toFeature(layer, r));
    }
    return sendJson(req, res, 200, { features: results });
  }

  // Search: prefix match on each searchable layer of a map.
  if (p === "/api/search") {
    const map = publicMap(config, q.get("map") ?? "", user, TO_PUBLIC);
    if (!map) throw new HttpError(404, "no such map");
    if (!map.tools.includes("search")) throw new HttpError(403, "search is not open to you on this map");
    const text = (q.get("q") ?? "").trim();
    const { maxHits, minChars } = map.toolOptions.search; // per map, app/shared/tooloptions.mjs
    if (text.length < minChars) return sendJson(req, res, 200, { hits: [] });
    const pattern = text.toLowerCase().replace(/[\\%_]/g, (c) => "\\" + c) + "%";
    const searchPostgis = async (layer) => {
      const col = quoteIdent(layer.search_column);
      const { rows } = await pool.query(
        `SELECT t.${quoteIdent(layer.id_column)} AS id, t.${col}::text AS label,
                ST_XMin(b) AS xmin, ST_YMin(b) AS ymin, ST_XMax(b) AS xmax, ST_YMax(b) AS ymax
           FROM ${layer.table} t, LATERAL (SELECT ST_Envelope(${layer.geom3006}) AS b) e
          WHERE lower(t.${col}::text) LIKE $1
          ORDER BY t.${col} LIMIT ${maxHits}`,
        [pattern]
      );
      return rows.map((r) => ({ layer: layer.id, layerTitle: layer.title, id: r.id, label: r.label,
                                extent: [r.xmin, r.ymin, r.xmax, r.ymax] }));
    };
    // A WFS layer searches its own url; a WMS layer its search_url (Hajk's search source), asked
    // at the internal address (the raw row), not the one handed to browsers.
    const { hits, failed } = await collectHits(map.layers.filter((l) => l.searchable), (ml) => {
      const layer = config.layers.get(ml.id);
      return layer.kind === "postgis" ? searchPostgis(layer) : searchWfs(ml, layer.search_url ?? layer.url, text, maxHits, PROJECTION);
    });
    for (const f of failed) console.error(`search: layer ${f.layer}: ${f.message}`);
    return sendJson(req, res, 200, { hits, failed });
  }

  // Features by id, for highlight and reports: /api/features?layer=parcel&ids=1,2
  if (p === "/api/features") {
    const layer = postgisLayer(q.get("layer") ?? "", user);
    const ids = (q.get("ids") ?? "").split(",").filter(Boolean);
    if (ids.length > MAX_REPORT_IDS) throw new HttpError(400, `at most ${MAX_REPORT_IDS} ids`);
    const { rows } = await pool.query(
      `SELECT t.${quoteIdent(layer.id_column)} AS __id, ${infoSelect(layer)},
              ST_AsGeoJSON(${layer.geom3006}, 2)::json AS __geom
         FROM ${layer.table} t WHERE t.${quoteIdent(layer.id_column)}::text = ANY($1)`,
      [ids]
    );
    return sendJson(req, res, 200, { features: rows.map((r) => toFeature(layer, r)) });
  }

  if (p.startsWith("/api/admin/")) return handleAdmin(req, res, p, user);
  if (ADMIN_PAGES.has(p) && !adminAllowed(req, user)) throw new HttpError(403, ADMIN_REFUSED);

  if (req.method === "GET") {
    const f = staticFile(p);
    if (f) {
      if (req.headers["if-none-match"] === f.etag) return send(res, 304, null);
      const accept = req.headers["accept-encoding"] ?? "";
      const enc = f.br && /\bbr\b/.test(accept) ? "br" : f.gzip && /\bgzip\b/.test(accept) ? "gzip" : null;
      return send(res, 200, enc ? f[enc] : f.raw, {
        "Content-Type": f.type,
        ETag: f.etag,
        "Cache-Control": f.immutable ? "public, max-age=31536000, immutable" : "no-cache",
        ...(enc ? { "Content-Encoding": enc } : {}),
      });
    }
  }
  throw new HttpError(404, "not found");
}

function toFeature(layer, row) {
  const { __id, __geom, ...props } = row;
  return { layer: layer.id, layerTitle: layer.title, id: __id, properties: props, geometry: __geom };
}

// ---------- admin ----------
const LAYER_FIELDS = ["title", "kind", "source_schema", "source_table", "geom_column", "id_column",
  "info_columns", "info_template", "search_column", "search_url", "info_url", "url", "service_layer", "tile_matrix", "style", "attribution", "min_zoom", "max_zoom", "is_background", "queryable", "groups"];
const MAP_FIELDS = ["title", "center_e", "center_n", "zoom", "tools", "tool_options", "accessibility_url", "groups", "tool_groups"];

async function handleAdmin(req, res, p, user) {
  if (!adminAllowed(req, user)) throw new HttpError(403, ADMIN_REFUSED);

  if (p === "/api/admin/config" && req.method === "GET") {
    const [layers, maps, mapLayers, userGroups] = await Promise.all([
      pool.query("SELECT * FROM config.layer ORDER BY id"),
      pool.query("SELECT * FROM config.map ORDER BY id"),
      pool.query("SELECT * FROM config.map_layer ORDER BY map_id, sort_order"),
      pool.query(`SELECT user_name, array_agg(group_name ORDER BY group_name) AS groups
                    FROM config.user_group GROUP BY user_name ORDER BY user_name`),
    ]);
    return sendJson(req, res, 200, { layers: layers.rows, maps: maps.rows, mapLayers: mapLayers.rows,
      userGroups: userGroups.rows });
  }

  // A service's GetCapabilities, fetched here for the admin's layer picker as Hajk's admin does
  // through its proxy, so a service without CORS headers can be read too. Admin only, and the
  // admin answers only this machine (isLocal), so this is not an open proxy.
  if (p === "/api/admin/capabilities" && req.method === "GET") {
    const q = new URL(req.url, "http://x").searchParams;
    let target;
    try { target = capabilitiesUrl(q.get("url") ?? "", q.get("service")); }
    catch (e) { throw new HttpError(400, e.message); }
    let r;
    try { r = await fetch(target, { signal: AbortSignal.timeout(CAPABILITIES_TIMEOUT_MS) }); }
    catch (e) { throw new HttpError(502, `the service did not answer: ${e.cause?.message ?? e.message}`); }
    if (!r.ok) throw new HttpError(502, `the service answered ${r.status} ${r.statusText}`);
    const body = Buffer.from(await r.arrayBuffer());
    if (body.length > CAPABILITIES_MAX_BYTES) throw new HttpError(502, `capabilities larger than ${CAPABILITIES_MAX_BYTES} bytes`);
    return send(res, 200, body, { "content-type": r.headers.get("content-type") ?? "application/xml", "cache-control": "no-store" });
  }

  // Tables with a geometry column the admin can publish as layers.
  if (p === "/api/admin/sources" && req.method === "GET") {
    const { rows } = await pool.query(`
      SELECT g.f_table_schema AS schema, g.f_table_name AS table, g.f_geometry_column AS geom,
             g.srid, g.type,
             (SELECT array_agg(column_name::text ORDER BY ordinal_position) FROM information_schema.columns c
               WHERE c.table_schema = g.f_table_schema AND c.table_name = g.f_table_name
                 AND c.column_name <> g.f_geometry_column) AS columns
        FROM geometry_columns g
       WHERE g.f_table_schema NOT IN ('config', 'pg_catalog', 'information_schema', 'topology', 'tiger')
       ORDER BY 1, 2`);
    return sendJson(req, res, 200, { sources: rows });
  }

  let m = p.match(/^\/api\/admin\/(layers|maps)\/([a-z0-9_-]+)$/);
  if (m) {
    const [table, fields] = m[1] === "layers" ? ["config.layer", LAYER_FIELDS] : ["config.map", MAP_FIELDS];
    const id = m[2];
    if (req.method === "DELETE") {
      await pool.query(`DELETE FROM ${table} WHERE id = $1`, [id]);
    } else if (req.method === "PUT") {
      const body = await readBody(req);
      const cols = fields.filter((f) => f in body);
      const values = cols.map((c) =>
        c === "style" || c === "tool_options" || c === "tool_groups" ? JSON.stringify(body[c] ?? {})
        : c === "tile_matrix" ? (body[c] == null ? null : JSON.stringify(body[c])) // jsonb, as style
        : body[c] === "" ? null : body[c]);
      // Write, then check the whole configuration loads; undo if it does not,
      // so a typo in a table name cannot take the map down.
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query(
          `INSERT INTO ${table} (id, ${cols.join(", ")}) VALUES ($1, ${cols.map((_, i) => `$${i + 2}`).join(", ")})
           ON CONFLICT (id) DO UPDATE SET ${cols.map((c) => `${c} = EXCLUDED.${c}`).join(", ")}`,
          [id, ...values]
        );
        await loadConfig(client);
        await client.query("COMMIT");
      } catch (e) {
        await client.query("ROLLBACK");
        throw new HttpError(400, e.message);
      } finally {
        client.release();
      }
    } else throw new HttpError(405, "use PUT or DELETE");
    await configChanged();
    return sendJson(req, res, 200, { ok: true });
  }

  // Replace one user's groups (config.user_group): {groups: [...]}; an empty list removes the user.
  // Names are stored lower-case, as identify() compares them (access.mjs).
  m = p.match(/^\/api\/admin\/user-groups\/([^/]+)$/);
  if (m && req.method === "PUT") {
    const name = decodeURIComponent(m[1]).toLowerCase();
    if (!USER_NAME.test(name)) throw new HttpError(400, "a user name is letters, digits, . _ or - (no DOMAIN\\)");
    const { groups } = await readBody(req);
    if (!Array.isArray(groups) || groups.some((g) => typeof g !== "string" || g.trim() !== g || g === "")) {
      throw new HttpError(400, "groups must be a list of names");
    }
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("DELETE FROM config.user_group WHERE lower(user_name) = $1", [name]);
      for (const g of new Set(groups.map((x) => x.toLowerCase()))) {
        await client.query("INSERT INTO config.user_group (user_name, group_name) VALUES ($1, $2)", [name, g]);
      }
      await client.query("COMMIT");
    } catch (e) {
      await client.query("ROLLBACK");
      throw new HttpError(400, e.message);
    } finally {
      client.release();
    }
    await configChanged();
    return sendJson(req, res, 200, { ok: true });
  }

  // Replace a map's layer list: [{layer_id, group_title, sort_order, visible, opacity}]
  m = p.match(/^\/api\/admin\/maps\/([a-z0-9_-]+)\/layers$/);
  if (m && req.method === "PUT") {
    const entries = await readBody(req);
    if (!Array.isArray(entries)) throw new HttpError(400, "body must be a list");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("DELETE FROM config.map_layer WHERE map_id = $1", [m[1]]);
      for (const [i, e] of entries.entries()) {
        await client.query(
          `INSERT INTO config.map_layer (map_id, layer_id, group_title, sort_order, visible, opacity)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [m[1], e.layer_id, e.group_title || null, e.sort_order ?? i * 10, e.visible ?? true, e.opacity ?? 1]
        );
      }
      await client.query("COMMIT");
    } catch (e) {
      await client.query("ROLLBACK");
      throw new HttpError(400, e.message);
    } finally {
      client.release();
    }
    await configChanged();
    return sendJson(req, res, 200, { ok: true });
  }
  throw new HttpError(404, "no such admin endpoint");
}

// Stop cleanly: refuse new connections, let the open requests finish, close the database
// pool, exit 0. Under start.mjs the launcher sends STOP_MESSAGE; a worker ignores the console's
// Ctrl+C itself (it reaches every process on the console), so only the launcher decides, and it
// does not start a replacement for a worker it is stopping.
let stopping = false;
function stop() {
  if (stopping) return;
  stopping = true;
  setTimeout(() => { console.error("stop took too long; exiting"); process.exit(1); }, STOP_TIMEOUT_MS).unref();
  // close() also drops idle keep-alive sockets (Node 19+, https://nodejs.org/api/http.html#serverclosecallback).
  server.close(() => pool.end().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); }));
}
for (const signal of STOP_SIGNALS) process.on(signal, process.send ? () => {} : stop);

const server = http
  .createServer((req, res) => {
    const started = performance.now();
    // Which worker answered: lets test/workers.test.mjs see that several did.
    if (WORKERS > 1) res.setHeader("X-Worker", process.env.HAJKIGO_WORKER_ID);
    handle(req, res)
      .catch((e) => {
        const status = e.status ?? 500;
        if (status >= 500) console.error(e);
        if (!res.headersSent) sendJson(req, res, status, { error: e.message });
      })
      .finally(() => {
        if (process.env.HAJKIGO_LOG_REQUESTS) {
          console.log(`${res.statusCode} ${req.method} ${req.url} ${(performance.now() - started).toFixed(1)} ms`);
        }
      });
  })
  .listen(PORT, HOST, () => {
    const who = WORKERS > 1 ? `worker ${process.env.HAJKIGO_WORKER_ID} of ${WORKERS}` : "single process";
    console.log(`hajkigo on http://${HOST}:${PORT} (${who}) — ${config.layers.size} layers, ${config.maps.size} maps, ` +
      `tile cache ${Math.round(TILE_CACHE_BYTES / 1048576)} MB, ${POOL_SIZE} db connections`);
  });
