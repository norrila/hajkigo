// admin_local.test.mjs — without a signed-in admin group the admin answers only this machine, and not a request
// a proxy on this machine passed on (it would carry Forwarded or X-Forwarded-For): IIS in front of
// hajkigo connects from 127.0.0.1 for every browser on the network.
//
// Needs the hajkigo database (.env) and a build (npm run build) for the admin page.
// Run: npm test

import { test } from "node:test";
import { PORTS } from "./ports.mjs";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = PORTS.adminLocal;
const PROXIED = [{ "X-Forwarded-For": "10.0.0.7" }, { Forwarded: "for=10.0.0.7" }, { "X-Original-URL": "/admin" }];

function get(p, headers = {}) {
  return new Promise((resolve, reject) => {
    http.get({ host: "127.0.0.1", port: PORT, path: p, headers, agent: false }, (res) => {
      res.resume();
      res.on("end", () => resolve(res.statusCode));
    }).on("error", reject);
  });
}

test("admin: open from this machine, refused through a proxy", { timeout: 30_000 }, async () => {
  const child = spawn(process.execPath, [path.join(ROOT, "app", "server", "main.mjs")], {
    env: { ...process.env, HAJKIGO_PORT: String(PORT) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  try {
    await new Promise((resolve, reject) => {
      let log = "";
      const onData = (d) => { log += d; if (log.includes("hajkigo on http")) resolve(); };
      child.stdout.on("data", onData);
      child.stderr.on("data", onData);
      child.on("exit", (code) => reject(new Error(`server exited (${code}):\n${log}`)));
    });
    assert.equal(await get("/api/admin/config"), 200);
    assert.equal(await get("/admin"), 200);
    for (const h of PROXIED) {
      assert.equal(await get("/api/admin/config", h), 403, `api with ${Object.keys(h)}`);
      assert.equal(await get("/admin", h), 403, `page with ${Object.keys(h)}`);
    }
    // The viewer stays open to everyone.
    assert.equal(await get("/", PROXIED[0]), 200);
  } finally {
    child.kill();
  }
});
