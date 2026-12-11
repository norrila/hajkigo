// tile_load.mjs — how many map users can one hajkigo server serve?
//
// Simulates users who each look at a series of map views: every view is a random
// centre inside the data's extent at a random zoom, and the user fetches every
// vector tile the viewport needs, for every PostGIS layer the map shows at that
// zoom — what the viewer does after a pan or zoom. Each user has its own
// keep-alive connection pool of BROWSER_CONNECTIONS, as a browser does over HTTP/1.1.
// There is no think time, so this is a worst case: every user pans continuously.
//
// The same sequence of views runs twice:
//   pass "first"  — on a freshly started server this is the cold cache case
//                   (start the server just before; the X-Cache counts show it)
//   pass "repeat" — the same views again, now from the server's memory cache
//
// Reported per pass: tile requests, req/s, tile latency p50/p95/p99, the time a
// user waits for a whole view (all its tiles), MB sent (gzip), cache hit share.
// Appends one row per pass to tools/bench/results/tile_load.csv.
//
// Usage (server running, .env present so the data extent can be read):
//   node tools/bench/tile_load.mjs --users 50 --views 20
// Options: --base http://127.0.0.1:8080 --map demo --viewport 1920x1080 --seed 1
//          --note "machine busy" (free text kept with the row, e.g. what else the machine was doing)
//          --zooms 9-14 (view levels; default: the map's start zoom to +ZOOM_SPAN)
//          --processes 6 (client processes; default CLIENT_CORE_SHARE of the cores)
//
// One Node process sends from one core, which capped a single client near
// 14,000 tiles/s on the test machine; the users are split between client processes (every
// Nth user each), started together for each pass, and their raw timings merged.
//
// Client and server on the same machine share its CPU: the numbers are a lower
// bound on what the server alone would do. Stdlib plus pg (already a dependency).

import fs from "node:fs";
import { fork } from "node:child_process";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RESULTS_CSV = path.join(HERE, "results", "tile_load.csv");
// Chromium, Firefox and Safari open at most 6 HTTP/1.1 connections per host.
const BROWSER_CONNECTIONS = 6;
// From the map's start view down to about block level: 5 levels = 32x closer.
const ZOOM_SPAN = 5;
const PASSES = ["first", "repeat"];
const CSV_HEADER =
  "timestamp,machine,cpu,base,users,views_per_user,viewport,zooms,seed,pass,requests,errors,seconds," +
  "req_per_s,MB,unique_tiles,misses,cache_hit_pct,tile_p50_ms,tile_p95_ms,tile_p99_ms,view_p50_ms,view_p95_ms," +
  "workers_seen,note,client_processes";

// ---------- arguments ----------
function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 2) {
    if (!argv[i].startsWith("--") || argv[i + 1] === undefined) throw new Error(`bad argument near ${argv[i]}`);
    out[argv[i].slice(2)] = argv[i + 1];
  }
  return out;
}
const a = parseArgs(process.argv.slice(2));
const BASE = a.base ?? "http://127.0.0.1:8080";
const USERS = Number(a.users ?? 50);
const VIEWS = Number(a.views ?? 20);
const [VW, VH] = (a.viewport ?? "1920x1080").split("x").map(Number);
const SEED = Number(a.seed ?? 1);
const NOTE = (a.note ?? "").replaceAll(/[,\r\n]/g, " "); // kept CSV-safe
// A quarter of the cores for the client, the rest for the server it measures.
const CLIENT_CORE_SHARE = 1 / 4;
const CLIENT_PROCESSES = Number(a.processes ??
  Math.max(1, Math.floor((os.availableParallelism?.() ?? os.cpus().length) * CLIENT_CORE_SHARE)));
// Set on the forked client processes: which share of the users is theirs.
const PART_ENV = "TILE_LOAD_PART";
const PART = process.env[PART_ENV] === undefined ? undefined : Number(process.env[PART_ENV]);
for (const [k, v] of Object.entries({ USERS, VIEWS, VW, VH, SEED, CLIENT_PROCESSES })) {
  if (!Number.isInteger(v) || v <= 0) throw new Error(`${k} must be a positive integer, got ${v}`);
}

// Small seeded generator (mulberry32) so both passes, and later runs, see the same views.
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

async function getJson(p) {
  const r = await fetch(BASE + p);
  if (!r.ok) throw new Error(`${p}: HTTP ${r.status}`);
  return r.json();
}

// ---------- what the server serves ----------
const grid = await getJson("/api/grid");
const mapId = a.map ?? (await getJson("/api/maps")).maps[0]?.id;
if (!mapId) throw new Error("server has no maps");
const map = await getJson(`/api/maps/${encodeURIComponent(mapId)}`);
const admin = await getJson("/api/admin/config"); // source tables, for the data extent
const layers = map.layers.filter((l) => l.kind === "postgis" && l.visible);
if (!layers.length) throw new Error(`map ${mapId} shows no PostGIS layer at start`);

const [Z_MIN, Z_MAX] = a.zooms
  ? a.zooms.split("-").map(Number)
  : [Math.round(map.zoom), Math.min(Math.round(map.zoom) + ZOOM_SPAN, grid.viewResolutions.length - 1)];
if (!(Z_MIN <= Z_MAX && Z_MAX < grid.viewResolutions.length)) throw new Error(`bad zoom range ${Z_MIN}-${Z_MAX}`);

// Data extent: union of the shown layers' tables, read from the database
// (read-only) so the views land where the data is.
process.loadEnvFile(path.join(HERE, "..", "..", ".env"));
if (!process.env.HAJKIGO_DATABASE_URL) throw new Error("HAJKIGO_DATABASE_URL missing from .env");
const db = new pg.Client({ connectionString: process.env.HAJKIGO_DATABASE_URL });
await db.connect();
const q = (s) => `"${s.replaceAll('"', '""')}"`;
const unions = layers.map((l) => {
  const src = admin.layers.find((x) => x.id === l.id);
  if (!src) throw new Error(`layer ${l.id} missing from admin config`);
  return `SELECT ST_Extent(${q(src.geom_column)}) AS e FROM ${q(src.source_schema)}.${q(src.source_table)}`;
});
const { rows } = await db.query(
  `SELECT ST_XMin(e) x0, ST_YMin(e) y0, ST_XMax(e) x1, ST_YMax(e) y1 FROM (SELECT ST_Extent(e) e FROM (${unions.join(" UNION ALL ")}) u) t`,
);
await db.end();
const EXT = [rows[0].x0, rows[0].y0, rows[0].x1, rows[0].y1].map(Number);
if (!EXT.every(Number.isFinite)) throw new Error("the shown layers have no data");

// ---------- views → tile URLs ----------
const [OX, , , OY] = grid.tileExtent; // tile origin is the grid's top-left corner
function tileZoomFor(viewZoom) {
  const res = grid.viewResolutions[viewZoom];
  const z = grid.tileResolutions.indexOf(res);
  if (z < 0) throw new Error(`view resolution ${res} has no tile level`);
  return z;
}
function viewTiles(cx, cy, viewZoom) {
  const res = grid.viewResolutions[viewZoom];
  const z = tileZoomFor(viewZoom);
  const span = grid.tileSize * grid.tileResolutions[z]; // metres per tile
  const [minx, maxx] = [cx - (VW / 2) * res, cx + (VW / 2) * res];
  const [miny, maxy] = [cy - (VH / 2) * res, cy + (VH / 2) * res];
  const urls = [];
  for (const l of layers) {
    if (l.minZoom != null && viewZoom < l.minZoom) continue; // the viewer does not ask
    if (l.maxZoom != null && viewZoom > l.maxZoom) continue;
    for (let x = Math.floor((minx - OX) / span); x <= Math.floor((maxx - OX) / span); x++)
      for (let y = Math.floor((OY - maxy) / span); y <= Math.floor((OY - miny) / span); y++)
        urls.push(`/tiles/${l.id}/${z}/${x}/${y}.pbf`);
  }
  return urls;
}
const plan = Array.from({ length: USERS }, (_, u) => {
  const r = rng(SEED * 100003 + u);
  return Array.from({ length: VIEWS }, () => {
    const vz = Z_MIN + Math.floor(r() * (Z_MAX - Z_MIN + 1));
    return viewTiles(EXT[0] + r() * (EXT[2] - EXT[0]), EXT[1] + r() * (EXT[3] - EXT[1]), vz);
  });
});

// ---------- fetching ----------
const target = new URL(BASE);
function fetchTile(agent, p) {
  return new Promise((resolve) => {
    const t0 = performance.now();
    const req = http.get(
      { host: target.hostname, port: target.port, path: p, agent, headers: { "Accept-Encoding": "gzip" } },
      (res) => {
        let bytes = 0;
        res.on("data", (c) => (bytes += c.length));
        res.on("end", () =>
          resolve({ ms: performance.now() - t0, ok: res.statusCode === 200 || res.statusCode === 204, bytes,
                    hit: res.headers["x-cache"] === "hit", miss: res.headers["x-cache"] === "miss",
                    worker: res.headers["x-worker"] }));
      },
    );
    req.on("error", (e) => resolve({ ms: performance.now() - t0, ok: false, bytes: 0, hit: false, err: e.message }));
  });
}
// At most `limit` requests in flight, like a browser's per-host connection cap.
async function fetchAll(agent, urls, limit) {
  const out = [];
  let next = 0;
  const worker = async () => {
    while (next < urls.length) out.push(await fetchTile(agent, urls[next++]));
  };
  await Promise.all(Array.from({ length: Math.min(limit, urls.length) }, worker));
  return out;
}

// Distinct tiles in the whole plan: more misses than this means the server ran
// the same tile query more than once (several users missing the same tile at once).
const UNIQUE = new Set(plan.flat(2)).size;
const pct = (sorted, p) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))] : NaN);
const r1 = (n) => Math.round(n * 10) / 10;

// One client process's share of a pass: raw numbers, merged by the coordinator.
async function runShare(users) {
  const tileMs = [];
  const viewMs = [];
  const workers = new Set();
  let bytes = 0, hits = 0, misses = 0, errors = 0, firstError;
  await Promise.all(
    users.map(async (userViews) => {
      const agent = new http.Agent({ keepAlive: true, maxSockets: BROWSER_CONNECTIONS });
      for (const urls of userViews) {
        const v0 = performance.now();
        const got = await fetchAll(agent, urls, BROWSER_CONNECTIONS);
        viewMs.push(performance.now() - v0);
        for (const g of got) {
          tileMs.push(g.ms);
          bytes += g.bytes;
          if (g.hit) hits++;
          if (g.miss) misses++; // tile queries the server ran
          if (g.worker) workers.add(g.worker);
          if (!g.ok) { errors++; firstError ??= g.err ?? "HTTP error"; }
        }
      }
      agent.destroy();
    }),
  );
  return { tileMs, viewMs, bytes, hits, misses, errors, firstError, workers: [...workers] };
}

function summarise(name, seconds, shares) {
  const lat = shares.flatMap((s) => s.tileMs).sort((x, y) => x - y);
  const vs = shares.flatMap((s) => s.viewMs).sort((x, y) => x - y);
  const sum = (k) => shares.reduce((t, s) => t + s[k], 0);
  return {
    pass: name,
    requests: lat.length,
    errors: sum("errors"),
    seconds: r1(seconds),
    req_per_s: Math.round(lat.length / seconds),
    MB: r1(sum("bytes") / 1e6),
    misses: sum("misses"),
    cache_hit_pct: r1((100 * sum("hits")) / lat.length),
    tile_p50_ms: r1(pct(lat, 50)),
    tile_p95_ms: r1(pct(lat, 95)),
    tile_p99_ms: r1(pct(lat, 99)),
    view_p50_ms: Math.round(pct(vs, 50)),
    view_p95_ms: Math.round(pct(vs, 95)),
    // Distinct X-Worker values; a single-process server sends none and counts as 1.
    workers_seen: Math.max(1, new Set(shares.flatMap((s) => s.workers)).size),
    firstError: shares.find((s) => s.firstError)?.firstError,
  };
}

// ---------- client process: wait for "run", do its users, report ----------
if (PART !== undefined) {
  const mine = plan.filter((_, u) => u % CLIENT_PROCESSES === PART); // every Nth user
  process.on("message", async (m) => {
    if (m === "exit") process.exit(0);
    process.send(await runShare(mine));
  });
  process.send("ready");
} else {
  // ---------- coordinator: start the clients, run each pass on all at once ----------
  console.log(`${USERS} users × ${VIEWS} views, viewport ${VW}x${VH}, view zoom ${Z_MIN}-${Z_MAX}, ` +
              `layers ${layers.map((l) => l.id).join(",")}, extent ${EXT.map(Math.round).join(",")}, ` +
              `${CLIENT_PROCESSES} client processes`);
  const clients = Array.from({ length: CLIENT_PROCESSES }, (_, i) =>
    fork(fileURLToPath(import.meta.url), process.argv.slice(2), { env: { ...process.env, [PART_ENV]: String(i) } }));
  const nextMessage = (c) => new Promise((resolve, reject) => {
    c.once("message", resolve);
    c.once("exit", (code) => reject(new Error(`client process exited (${code})`)));
  });
  await Promise.all(clients.map(nextMessage)); // each has built its plan
  if (!fs.existsSync(RESULTS_CSV)) fs.writeFileSync(RESULTS_CSV, CSV_HEADER + "\n");
  const stamp = new Date().toISOString();
  const cpu = os.cpus()[0]?.model.trim().replaceAll(",", " ") ?? "unknown";
  for (const name of PASSES) {
    const t0 = performance.now();
    const replies = clients.map(nextMessage);
    for (const c of clients) c.send(name);
    const shares = await Promise.all(replies);
    const r = summarise(name, (performance.now() - t0) / 1000, shares);
    console.log(r);
    const row = [stamp, os.hostname(), cpu, BASE, USERS, VIEWS, `${VW}x${VH}`, `${Z_MIN}-${Z_MAX}`, SEED, r.pass,
                 r.requests, r.errors, r.seconds, r.req_per_s, r.MB, UNIQUE, r.misses, r.cache_hit_pct, r.tile_p50_ms,
                 r.tile_p95_ms, r.tile_p99_ms, r.view_p50_ms, r.view_p95_ms, r.workers_seen, NOTE, CLIENT_PROCESSES];
    fs.appendFileSync(RESULTS_CSV, row.join(",") + "\n");
  }
  for (const c of clients) c.send("exit");
}
