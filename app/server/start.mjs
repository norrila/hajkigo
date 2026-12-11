// start.mjs — what `npm start` runs: HAJKIGO_WORKERS hajkigo worker processes
// (main.mjs, default 1, see shares.mjs), all listening on the same port.
//
// Why: one Node process runs its JavaScript on one core. Measured on the test machine
// (tools/bench/tile_load.mjs, 500 simulated users) a single process topped out
// at ~15,000 tiles/s with every other core idle.
//
// What the workers share and what they do not:
//   - the port: Node's cluster module hands each new connection to a worker
//     (on Windows the operating system picks, https://nodejs.org/api/cluster.html#how-it-works)
//   - the tile cache is per worker, each getting 1/N of HAJKIGO_TILE_CACHE_MB,
//     so a popular tile can be made once per worker, not once per server
//   - database connections: HAJKIGO_DB_CONNECTIONS split between workers
//   - configuration: after an admin change the worker that made it tells this
//     process, which tells the others to reload and empty their caches
//
// A worker that dies after it started serving is replaced. If one dies before
// it was ready (bad settings, database down), the whole server stops with an error.
// HAJKIGO_WORKERS=1 runs a single worker; `node app/server/main.mjs` runs no launcher at all.

import cluster from "node:cluster";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { workersWanted, serverShares, poolSize, RELOAD_MESSAGE, RELOADED_MESSAGE, STOP_MESSAGE, STOP_TIMEOUT_MS, STOP_SIGNALS } from "./shares.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ENV_FILE = path.join(HERE, "..", "..", ".env");
if (fs.existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);
if (!process.env.HAJKIGO_DATABASE_URL) throw new Error("HAJKIGO_DATABASE_URL is not set: run tools/db/new_password.mjs (README, Install)");

const workers = workersWanted();
const { dbConnections } = serverShares();
const connections = workers * poolSize(workers, dbConnections);

// PostgreSQL refuses connections past max_connections, and the same server may
// host other databases (other applications on the same server). Fail now rather than under load.
{
  const db = new pg.Client({ connectionString: process.env.HAJKIGO_DATABASE_URL });
  await db.connect();
  const { rows } = await db.query(
    `SELECT current_setting('max_connections')::int AS max,
            current_setting('superuser_reserved_connections')::int AS reserved,
            (SELECT count(*)::int FROM pg_stat_activity) AS in_use`);
  await db.end();
  const free = rows[0].max - rows[0].reserved - rows[0].in_use;
  if (connections > free) {
    throw new Error(`${workers} workers would open ${connections} database connections, but PostgreSQL has ` +
      `${free} free (max_connections ${rows[0].max}, ${rows[0].in_use} in use). ` +
      `Set HAJKIGO_WORKERS or HAJKIGO_DB_CONNECTIONS lower.`);
  }
}

// Round-robin: this process accepts each connection and passes it to the next
// worker. Node's default on Windows is to let the OS choose, and measured here
// (test/workers.test.mjs) the OS gave all 60 of 60 new connections to one worker.
// https://nodejs.org/api/cluster.html#clusterschedulingpolicy
cluster.schedulingPolicy = cluster.SCHED_RR;
cluster.setupPrimary({ exec: path.join(HERE, "main.mjs") });
let version = crypto.randomUUID();
const ready = new Set();
// Reloads in progress: version -> { origin: the worker that made the change,
// waiting: ids of workers not yet reloaded }.
const reloads = new Map();

function reloadDone(version, workerId) {
  const r = reloads.get(version);
  if (!r) return;
  r.waiting.delete(workerId);
  if (r.waiting.size > 0) return;
  reloads.delete(version);
  if (!r.origin.isDead()) r.origin.send({ type: RELOADED_MESSAGE, version });
}

function fork(id) {
  const w = cluster.fork({
    HAJKIGO_WORKER_ID: String(id),
    HAJKIGO_WORKER_COUNT: String(workers),
    HAJKIGO_CONFIG_VERSION: version,
  });
  w.on("listening", () => ready.add(w.id));
  w.on("message", (m) => {
    if (m?.type === RELOADED_MESSAGE) return reloadDone(m.version, w.id);
    if (m?.type !== RELOAD_MESSAGE) return;
    version = m.version; // a replacement worker starts on the current version
    const others = Object.values(cluster.workers).filter((o) => o !== w);
    reloads.set(m.version, { origin: w, waiting: new Set(others.map((o) => o.id)) });
    for (const other of others) other.send(m);
    reloadDone(m.version, undefined); // answers at once when there are no others
  });
  w.on("exit", (code, signal) => {
    // A dead worker will not answer; its replacement starts on the current version.
    for (const v of [...reloads.keys()]) reloadDone(v, w.id);
    if (stopping) {
      if (Object.values(cluster.workers).every((o) => o === w || o.isDead())) process.exit(0);
      return;
    }
    if (!ready.has(w.id)) {
      console.error(`worker ${id} stopped before it was ready (code ${code}); stopping the server`);
      process.exit(1);
    }
    ready.delete(w.id);
    console.error(`worker ${id} stopped (code ${code}, signal ${signal}); starting a new one`);
    fork(id);
  });
}

// Stop: as a Windows service WinSW sends Ctrl+C (SIGINT here) and kills this process after its
// stoptimeout (15 s). Each worker is told to finish and exit; none is replaced; this process
// exits 0 when the last has gone, or 1 after STOP_TIMEOUT_MS.
let stopping = false;
function stopAll(signal) {
  if (stopping) return;
  stopping = true;
  console.log(`hajkigo: ${signal}, stopping ${Object.keys(cluster.workers).length} workers`);
  setTimeout(() => { console.error("hajkigo: workers did not stop in time"); process.exit(1); }, STOP_TIMEOUT_MS).unref();
  const live = Object.values(cluster.workers).filter((w) => !w.isDead());
  if (!live.length) process.exit(0);
  for (const w of live) w.send({ type: STOP_MESSAGE });
}
for (const signal of STOP_SIGNALS) process.on(signal, () => stopAll(signal));

console.log(`hajkigo: starting ${workers} workers, ${connections} database connections in all`);
for (let i = 1; i <= workers; i++) fork(i);
