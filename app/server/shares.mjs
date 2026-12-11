// shares.mjs — how many worker processes, and how the tile cache and database
// connections are split between them. One definition, read by start.mjs (which
// forks the workers) and by main.mjs (each worker, or the single process).
//
// Settings (environment or .env):
//   HAJKIGO_WORKERS        worker processes (default 1: see DEFAULT_WORKERS)
//   HAJKIGO_TILE_CACHE_MB  tile cache for the whole server (default: 1/16 of RAM, at most 512)
//   HAJKIGO_DB_CONNECTIONS database connections for the whole server (default: one per core, at least 4)

import os from "node:os";

// Message a worker sends after an admin change; start.mjs passes it to the others.
export const RELOAD_MESSAGE = "hajkigo:reload-config";
// Each other worker answers with this once reloaded; start.mjs sends it on to the
// worker that made the change when all have, so the admin reply means "every worker has it".
export const RELOADED_MESSAGE = "hajkigo:config-reloaded";
// An admin change fails (HTTP 500) rather than wait longer than this for the other workers.
export const RELOAD_TIMEOUT_MS = 10_000;
// Sent by start.mjs when the server is asked to stop: the worker stops taking connections,
// finishes the requests it has, closes its database pool and exits 0.
export const STOP_MESSAGE = "hajkigo:stop";
// How long a stop may take before the processes are ended anyway. Below WinSW's default
// stoptimeout of 15 s (https://github.com/winsw/winsw/blob/v2.12.0/doc/xmlConfigFile.md#stoptimeout),
// after which WinSW kills the launcher and the workers are left to the operating system.
export const STOP_TIMEOUT_MS = 10_000;
// Ctrl+C in a console and WinSW's stop both arrive as SIGINT in Node on Windows; SIGBREAK is
// Ctrl+Break; SIGTERM is what other launchers send (https://nodejs.org/api/process.html#signal-events).
export const STOP_SIGNALS = ["SIGINT", "SIGTERM", "SIGBREAK"];
// A worker needs a second connection so one slow query does not hold up its other tiles.
export const MIN_WORKER_CONNECTIONS = 2;
// Cache ceiling: enough for a municipality's busy tiles; more RAM is better left to PostgreSQL.
const MAX_CACHE_MB = 512;
const RAM_SHARE_FOR_CACHE = 1 / 16;
// Tile requests come in bursts of 10–30 when the map moves; each tile is one query.
const MIN_DB_CONNECTIONS = 4;

export const cpuCount = () => os.availableParallelism?.() ?? os.cpus().length;

function positiveInteger(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) throw new Error(`${name} must be a positive whole number, got "${raw}"`);
  return n;
}

// Worker count the launcher should start.
// One process by default until the database cost is decided. Measured on the test machine
// (24 cores, idle; tools/bench/results/tile_load.csv, 2026-11-13; 500 simulated
// users, 6 client processes on the same machine), tiles/s cold / cached:
//   1 worker 17,693 / 22,858   2: 23,768 / 33,265   4: 31,475 / 44,536
//   8: 33,716 / 50,797 (1,208 connections refused)   16 and 24: slower, refusals.
// The cost: each worker has its own tile cache, so cold the database ran
// 49,060 tile queries with 1 worker and 122,693 with 4.
const DEFAULT_WORKERS = 1;
export const workersWanted = () => positiveInteger("HAJKIGO_WORKERS", DEFAULT_WORKERS);

// Totals for the whole server, and the number of processes sharing them.
// HAJKIGO_WORKER_COUNT is set by start.mjs on each worker; a process started
// on its own is a server of one.
export function serverShares() {
  return {
    workers: positiveInteger("HAJKIGO_WORKER_COUNT", 1),
    cacheBytes: positiveInteger("HAJKIGO_TILE_CACHE_MB",
      Math.floor(Math.min(MAX_CACHE_MB, (os.totalmem() / 1048576) * RAM_SHARE_FOR_CACHE))) * 1048576,
    dbConnections: positiveInteger("HAJKIGO_DB_CONNECTIONS", Math.max(MIN_DB_CONNECTIONS, cpuCount())),
  };
}

// One worker's database pool; the whole server opens workers × this.
export const poolSize = (workers, totalWanted) => Math.max(MIN_WORKER_CONNECTIONS, Math.ceil(totalWanted / workers));
