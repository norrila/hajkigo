// workers.test.mjs — the multi-process server (app/server/start.mjs) behaves
// like one server: several workers answer, and an admin change made through
// one worker is seen by all of them.
//
// Needs the hajkigo database (.env) with the demo data (npm run db:demo).
// It renames one layer's title and puts it back in `finally`.
// Run: npm test

import { test } from "node:test";
import { PORTS } from "./ports.mjs";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = PORTS.workers;
const WORKERS = 3;
// Requests on fresh connections: enough that each worker should get some.
const PROBES = 60;
const LAYER = "street";
const MAP = "demo";

// One request on its own connection (agent: false), so the OS may pick any worker.
function request(method, p, body) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const req = http.request(
      { host: "127.0.0.1", port: PORT, path: p, method, agent: false,
        headers: data ? { "Content-Type": "application/json", "Content-Length": data.length } : {} },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => resolve({ status: res.statusCode, worker: res.headers["x-worker"],
                                      json: JSON.parse(Buffer.concat(chunks).toString() || "null") }));
      });
    req.on("error", reject);
    req.end(data);
  });
}

function startServer() {
  const child = spawn(process.execPath, [path.join(ROOT, "app", "server", "start.mjs")], {
    env: { ...process.env, HAJKIGO_PORT: String(PORT), HAJKIGO_WORKERS: String(WORKERS) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  const ready = new Promise((resolve, reject) => {
    const onData = (d) => {
      log += d;
      if ((log.match(/hajkigo on http/g) ?? []).length === WORKERS) resolve();
    };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    child.on("exit", (code) => reject(new Error(`server exited (${code}) before ready:\n${log}`)));
  });
  return { child, ready };
}

async function titlesSeen() {
  const out = [];
  for (let i = 0; i < PROBES; i++) {
    const r = await request("GET", `/api/maps/${MAP}`);
    assert.equal(r.status, 200);
    out.push({ worker: r.worker, title: r.json.layers.find((l) => l.id === LAYER)?.title });
  }
  return out;
}

test("an admin change reaches every worker", { timeout: 60_000 }, async () => {
  const { child, ready } = startServer();
  let original;
  try {
    await ready;
    const before = await titlesSeen();
    const workersSeen = new Set(before.map((b) => b.worker));
    // Without this the test could pass with one worker doing all the work.
    assert.ok(workersSeen.size > 1, `only worker(s) ${[...workersSeen]} answered ${PROBES} requests`);

    original = (await request("GET", "/api/admin/config")).json.layers.find((l) => l.id === LAYER);
    assert.ok(original, `layer ${LAYER} missing — run npm run db:demo`);
    const changed = `${original.title} (test ${process.pid})`;
    const put = await request("PUT", `/api/admin/layers/${LAYER}`, { ...original, title: changed });
    assert.equal(put.status, 200, JSON.stringify(put.json));

    const after = await titlesSeen();
    const stale = after.filter((a) => a.title !== changed);
    assert.deepEqual(stale, [], "workers still serving the old title");
    assert.ok(new Set(after.map((a) => a.worker)).size > 1, "only one worker answered after the change");
  } finally {
    if (original) await request("PUT", `/api/admin/layers/${LAYER}`, original);
    child.kill();
  }
});
