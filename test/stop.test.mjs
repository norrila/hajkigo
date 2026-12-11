// stop.test.mjs — a worker told to stop (STOP_MESSAGE, what start.mjs sends when the service is
// stopped) finishes a request in flight, closes its database pool and exits 0, inside
// STOP_TIMEOUT_MS. Exit 1 means it hit the timeout or the pool failed to close.
//
// Not covered: the launcher's own Ctrl+C handling. Node on Windows cannot send a console Ctrl+C
// to a child (child.kill() is TerminateProcess), so that path is checked by stopping the real
// service (docs/windows-service.md).
//
// Needs the hajkigo database (.env). Run: npm test

import { test } from "node:test";
import { PORTS } from "./ports.mjs";
import assert from "node:assert/strict";
import { fork } from "node:child_process";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { STOP_MESSAGE, STOP_TIMEOUT_MS } from "../app/server/shares.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = PORTS.stop;
const STOP_MARGIN_MS = 2000;

test("a worker told to stop exits 0 after its open request", { timeout: 30_000 }, async () => {
  const child = fork(path.join(ROOT, "app", "server", "main.mjs"), [], {
    env: { ...process.env, HAJKIGO_PORT: String(PORT) },
    stdio: ["ignore", "pipe", "pipe", "ipc"],
  });
  let log = "";
  // A keep-alive connection left idle must not hold the stop open.
  const agent = new http.Agent({ keepAlive: true });
  const exited = new Promise((resolve) => child.on("exit", (code) => resolve(code)));
  try {
    await new Promise((resolve, reject) => {
      const onData = (d) => { log += d; if (log.includes("hajkigo on http")) resolve(); };
      child.stdout.on("data", onData);
      child.stderr.on("data", onData);
      exited.then((code) => reject(new Error(`server exited (${code}):\n${log}`)));
    });
    const status = await new Promise((resolve, reject) => {
      http.get({ host: "127.0.0.1", port: PORT, path: "/api/maps", agent }, (res) => {
        res.resume();
        res.on("end", () => resolve(res.statusCode));
      }).on("error", reject);
    });
    assert.ok(status < 500, `a request before the stop answered ${status}`);
    const started = performance.now();
    child.send({ type: STOP_MESSAGE });
    // A margin past the worker's own timeout, so a hung worker fails here instead of hanging the run.
    const code = await Promise.race([exited,
      new Promise((resolve) => setTimeout(resolve, STOP_TIMEOUT_MS + STOP_MARGIN_MS, "still running"))]);
    const took = performance.now() - started;
    assert.equal(code, 0, `exit code ${code}:\n${log}`);
    assert.ok(took < STOP_TIMEOUT_MS, `stop took ${took.toFixed(0)} ms`);
  } finally {
    agent.destroy();
    if (child.exitCode === null) child.kill();
  }
});
