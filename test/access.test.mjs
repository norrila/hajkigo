// access.test.mjs — sign-in through a trusted proxy, and groups on maps, layers and tools: the rules
// (access.mjs) and every data endpoint that must keep to them.
//
// The server test adds two maps and two layers of its own (ids t_*), copies of the demo's, and
// removes them afterwards. Needs the hajkigo database (.env) with the demo data.
// Run: npm test

import { test } from "node:test";
import { PORTS } from "./ports.mjs";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { authSettings, identify, allows, layerAllowed, allowedTools, checkGroups, isAdmin, ANONYMOUS, AUTH_HEADER } from "../app/server/access.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = PORTS.access;
const PROXY = "127.0.0.1"; // the test plays the sign-in proxy, as IIS on the same machine would
const USER = "x-control-header";
const GROUPS = "x-control-group-header";
const settings = authSettings({ HAJKIGO_AUTH: AUTH_HEADER, HAJKIGO_AUTH_TRUSTED_IPS: PROXY, HAJKIGO_ADMIN_GROUPS: "GIS-admin" });
const fakeReq = (address, headers = {}) => ({ socket: { remoteAddress: address }, headers });

test("settings: sign-in without a trusted proxy, or an unknown mode, stops the server", () => {
  assert.throws(() => authSettings({ HAJKIGO_AUTH: AUTH_HEADER }), /HAJKIGO_AUTH_TRUSTED_IPS/);
  assert.throws(() => authSettings({ HAJKIGO_AUTH: "ldap" }), /HAJKIGO_AUTH must be/);
  assert.equal(authSettings({}).mode, "off");
});

test("identify: the header is believed only from the proxy", () => {
  // Off: headers are ignored, whoever sends them.
  assert.equal(identify(fakeReq(PROXY, { [USER]: "anna" }), authSettings({})), ANONYMOUS);
  // From the proxy, DOMAIN\ is dropped and groups are lower-cased; ::ffff: is the same address.
  assert.deepEqual(identify(fakeReq("::ffff:127.0.0.1", { [USER]: "KOMMUN\\anna.berg", [GROUPS]: "GIS, Plan" }), settings),
    { name: "anna.berg", groups: ["gis", "plan"] });
  // Groups kept in the database are added.
  assert.deepEqual(identify(fakeReq(PROXY, { [USER]: "Anna" }), settings, new Map([["anna", ["Bygg"]]])).groups, ["bygg"]);
  // From anywhere else, naming a user is refused; not naming one is anonymous.
  assert.throws(() => identify(fakeReq("10.0.0.7", { [USER]: "anna" }), settings), (e) => e.status === 403);
  assert.equal(identify(fakeReq("10.0.0.7"), settings), ANONYMOUS);
  assert.equal(identify(fakeReq(PROXY), settings), ANONYMOUS);
  assert.throws(() => identify(fakeReq(PROXY, { [USER]: "anna; drop" }), settings), (e) => e.status === 400);
});

test("allows, tools, layers and admin follow the groups", () => {
  const anna = { name: "anna", groups: ["plan"] };
  assert.ok(allows([], ANONYMOUS));
  assert.ok(allows(["Plan"], anna));
  assert.ok(!allows(["plan"], ANONYMOUS));
  assert.deepEqual(allowedTools({ tools: ["search", "print"], tool_groups: { print: ["bygg"] } }, anna), ["search"]);
  const config = {
    layers: new Map([["a", { groups: [] }], ["b", { groups: ["plan"] }]]),
    maps: new Map([["open", { groups: [] }], ["internal", { groups: ["gis"] }]]),
    mapLayers: [{ map_id: "internal", layer_id: "a" }, { map_id: "open", layer_id: "b" }],
  };
  assert.ok(!layerAllowed(config, "a", anna), "a layer only in an internal map is internal");
  assert.ok(layerAllowed(config, "b", anna));
  assert.ok(!layerAllowed(config, "b", ANONYMOUS));
  assert.ok(isAdmin({ name: "per", groups: ["gis-admin"] }, settings));
  assert.ok(!isAdmin(anna, settings));
  assert.ok(!isAdmin({ name: "per", groups: [] }, authSettings({ HAJKIGO_AUTH: AUTH_HEADER, HAJKIGO_AUTH_TRUSTED_IPS: PROXY })),
    "no admin groups set = nobody through the proxy");
  assert.throws(() => checkGroups("map", { id: "m", tools: ["search"], tool_groups: { print: ["x"] } }), /does not have/);
  assert.throws(() => checkGroups("layer", { id: "l", groups: [" x"] }), /list of names/);
});

function get(p, headers = {}, method = "GET", body) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port: PORT, path: p, method, agent: false,
      headers: body ? { ...headers, "content-type": "application/json" } : headers }, (res) => {
      let body = "";
      res.on("data", (d) => (body += d));
      res.on("end", () => resolve({ status: res.statusCode, cache: res.headers["cache-control"],
        json: res.headers["content-type"]?.startsWith("application/json") ? JSON.parse(body) : null }));
    });
    req.on("error", reject);
    req.end(body && JSON.stringify(body));
  });
}
const put = (p, body, headers = {}) => get(p, headers, "PUT", body);

// A copy of a demo layer under a new id, with its own groups.
const COPY_LAYER = `INSERT INTO config.layer
  SELECT (jsonb_populate_record(NULL::config.layer, to_jsonb(l) || jsonb_build_object('id', $1::text, 'groups', $3::text[]))).*
    FROM config.layer l WHERE id = $2`;
const CLEAN = ["DELETE FROM config.map WHERE id LIKE 't\\_%'", "DELETE FROM config.layer WHERE id LIKE 't\\_%'",
  "DELETE FROM config.user_group WHERE user_name ILIKE 't\\_%'"];

test("server: maps, layers and tools are kept to their groups on every endpoint", { timeout: 30_000 }, async () => {
  // .env when there is one (as tools/db/run_sql.mjs); the variable may also come from the environment.
  if (fs.existsSync(path.join(ROOT, ".env"))) process.loadEnvFile(path.join(ROOT, ".env"));
  if (!process.env.HAJKIGO_DATABASE_URL) throw new Error("HAJKIGO_DATABASE_URL is not set (run tools/db/new_password.mjs first)");
  const db = new pg.Client({ connectionString: process.env.HAJKIGO_DATABASE_URL });
  await db.connect();
  let child;
  try {
    for (const sql of CLEAN) await db.query(sql);
    await db.query(COPY_LAYER, ["t_street", "street", ["plan"]]);
    await db.query(COPY_LAYER, ["t_parcel", "parcel", []]);
    await db.query(`INSERT INTO config.map (id, title, center_e, center_n, zoom, tools, tool_groups, groups) VALUES
      ('t_open', 'open', 0, 0, 1, '{search,print}', '{"print": ["plan"]}', '{}'),
      ('t_internal', 'internal', 0, 0, 1, '{search}', '{}', '{gis}')`);
    await db.query(`INSERT INTO config.map_layer (map_id, layer_id) VALUES ('t_open', 't_street'), ('t_internal', 't_parcel')`);

    child = spawn(process.execPath, [path.join(ROOT, "app", "server", "main.mjs")], {
      env: { ...process.env, HAJKIGO_PORT: String(PORT), HAJKIGO_AUTH: AUTH_HEADER, HAJKIGO_AUTH_TRUSTED_IPS: PROXY,
             HAJKIGO_ADMIN_GROUPS: "gis-admin" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    await new Promise((resolve, reject) => {
      let log = "";
      const onData = (d) => { log += d; if (log.includes("hajkigo on http")) resolve(); };
      child.stdout.on("data", onData);
      child.stderr.on("data", onData);
      child.on("exit", (code) => reject(new Error(`server exited (${code}):\n${log}`)));
    });
    // Through the proxy: anonymous (no name), planner (plan), gis (gis); X-Forwarded-For as IIS adds it.
    const as = (name, groups) => ({ "X-Forwarded-For": "10.0.0.7", ...(name ? { [USER]: name, [GROUPS]: groups } : {}) });
    const anon = as(null);
    const planner = as("anna", "plan");
    const gis = as("per", "gis");

    const ids = async (h) => (await get("/api/maps", h)).json.maps.map((m) => m.id).filter((id) => id.startsWith("t_"));
    assert.deepEqual(await ids(anon), ["t_open"]);
    assert.deepEqual((await ids(gis)).sort(), ["t_internal", "t_open"]);
    assert.equal((await get("/api/maps/t_internal", anon)).status, 404);

    const open = async (h) => (await get("/api/maps/t_open", h)).json;
    assert.deepEqual((await open(anon)).layers.map((l) => l.id), [], "t_street is for plan only");
    assert.deepEqual((await open(anon)).tools, ["search"], "print is for plan only");
    assert.deepEqual((await open(planner)).layers.map((l) => l.id), ["t_street"]);
    assert.deepEqual((await open(planner)).tools, ["search", "print"]);
    assert.equal((await open(planner)).user, "anna");

    // The data endpoints refuse what the map config hid.
    const TILE = "/tiles/t_parcel/0/0/0.pbf";
    assert.equal((await get(TILE, anon)).status, 404);
    assert.ok([200, 204].includes((await get(TILE, gis)).status), "allowed (204 = above the layer's min zoom)");
    assert.match((await get(TILE, gis)).cache, /^private/, "a restricted tile must not sit in a shared cache");
    assert.match((await get("/tiles/parcel/0/0/0.pbf", anon)).cache, /^public/);
    assert.equal((await get("/api/info?e=0&n=0&res=1&layers=t_parcel", planner)).status, 404);
    assert.equal((await get("/api/features?layer=t_street&ids=1", anon)).status, 404);
    assert.equal((await get("/api/features?layer=t_street&ids=1", planner)).status, 200);
    const search = async (h) => (await get("/api/search?map=t_open&q=%C3%B6stra", h)).json.hits.map((x) => x.layer);
    assert.deepEqual([...new Set(await search(anon))], [], "anonymous search does not reach t_street");
    assert.deepEqual([...new Set(await search(planner))], ["t_street"]);

    // The admin is open to admin groups only.
    assert.equal((await get("/api/admin/config", planner)).status, 403);
    assert.equal((await get("/api/admin/config", as("lena", "GIS-admin"))).status, 200);
    assert.equal((await get("/api/admin/config")).status, 200, "this machine, no proxy");

    // Groups kept in the database (admin → Grupper) count as the proxy's own, and only an admin sets them.
    const lena = as("T_Lena", "");
    const USERS = "/api/admin/user-groups/T_Lena";
    assert.equal((await put(USERS, { groups: ["gis"] }, planner)).status, 403);
    assert.equal((await put("/api/admin/user-groups/KOMMUN%5Clena", { groups: ["gis"] })).status, 400, "no DOMAIN\\");
    assert.equal((await put(USERS, { groups: ["GIS"] })).status, 200);
    assert.deepEqual((await get("/api/admin/config")).json.userGroups.find((r) => r.user_name === "t_lena").groups, ["gis"],
      "stored lower-case, as identify() compares");
    assert.deepEqual((await ids(lena)).sort(), ["t_internal", "t_open"]);
    assert.equal((await put(USERS, { groups: [] })).status, 200);
    assert.deepEqual(await ids(lena), ["t_open"], "an empty list removes the user");
  } finally {
    child?.kill();
    for (const sql of CLEAN) await db.query(sql);
    await db.end();
  }
});
