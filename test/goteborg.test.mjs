// goteborg.test.mjs — the Göteborg open-data map (db/demo_goteborg.sql) still works against
// Göteborgs Stad's live services: each layer answers in EPSG:3006 with CORS (the viewer asks
// from the browser), and each WMS layer's queryable matches what the service's capabilities say.
// Needs: the database with `npm run db:goteborg`, and internet access. Run: npm test

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { PROJECTION } from "../app/shared/grid.mjs";
import { capabilitiesUrl } from "../app/shared/capabilities.mjs";
import { wfsGetFeatureUrl, withQuery } from "../app/shared/wfs.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
if (fs.existsSync(path.join(ROOT, ".env"))) process.loadEnvFile(path.join(ROOT, ".env"));
const MAP_ID = "goteborg";
const HALF_BOX_M = 600; // a 1.2 km square around the map's centre: inside the city, so data is drawn
const ORIGIN = "https://example.org"; // any other site: CORS must let it read the answer
const TIMEOUT_MS = 30000;
// The address WFS returns some points just outside the asked box: 86 of 1 085, at most 46.4 m (measured
// 2026-12-11 on this box; a 100 m box came back exact). Guess, unverified: it filters in its own CRS on the
// box's reprojected envelope. A swapped axis order, which this test is for, is off by millions of metres.
const BOX_SLACK_M = 100;

const pool = new pg.Pool({ connectionString: process.env.HAJKIGO_DATABASE_URL });
const { rows: [map] } = await pool.query("SELECT * FROM config.map WHERE id = $1", [MAP_ID]);
const { rows: layers } = await pool.query(
  `SELECT l.* FROM config.map_layer ml JOIN config.layer l ON l.id = ml.layer_id WHERE ml.map_id = $1 ORDER BY ml.sort_order`, [MAP_ID]);
await pool.end();
assert.ok(map, `map ${MAP_ID} is missing: run npm run db:goteborg`);
const box = [map.center_e - HALF_BOX_M, map.center_n - HALF_BOX_M, map.center_e + HALF_BOX_M, map.center_n + HALF_BOX_M];

const get = (url) => fetch(url, { headers: { Origin: ORIGIN }, signal: AbortSignal.timeout(TIMEOUT_MS) });
const assertCors = (r) => assert.ok(["*", ORIGIN].includes(r.headers.get("access-control-allow-origin")),
  `no CORS for ${ORIGIN}: ${r.headers.get("access-control-allow-origin")}`);

// The <Layer> element whose <Name> is name, and its queryable attribute ("1" or "true"; absent = false).
// Reads the attribute on the layer itself; a value inherited from a parent layer is not seen.
function capsQueryable(xml, name) {
  const at = xml.indexOf(`<Name>${name}</Name>`);
  assert.ok(at >= 0, `layer ${name} not in the capabilities`);
  const open = xml.lastIndexOf("<Layer", at);
  const tag = xml.slice(open, xml.indexOf(">", open));
  return /queryable="(1|true)"/.test(tag);
}

// Four live services, and the COG on the demo site (checked in test/static_site.test.mjs: a committed COG file).
test("the map has its five layers", () => assert.equal(layers.length, 5));

for (const l of layers.filter((x) => x.kind === "wms")) {
  test(`${l.id}: a map image in ${PROJECTION}, readable from another site`, async () => {
    const r = await get(withQuery(l.url, new URLSearchParams({ SERVICE: "WMS", VERSION: "1.1.1", REQUEST: "GetMap",
      LAYERS: l.service_layer, STYLES: "", SRS: PROJECTION, BBOX: box.join(","), WIDTH: "512", HEIGHT: "512", FORMAT: "image/png" })));
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("content-type"), "image/png"); // a ServiceException comes back as XML
    assertCors(r);
  });
  test(`${l.id}: queryable as the service's capabilities say`, async () => {
    const xml = await (await get(capabilitiesUrl(l.url, "WMS"))).text();
    assert.equal(l.queryable, capsQueryable(xml, l.service_layer));
  });
}

for (const l of layers.filter((x) => x.kind === "wfs")) {
  test(`${l.id}: GeoJSON features in ${PROJECTION}, easting first, with the searched column`, async () => {
    const r = await get(withQuery(wfsGetFeatureUrl({ id: l.id, url: l.url, serviceLayer: l.service_layer }, box, PROJECTION), "COUNT=5"));
    assert.equal(r.status, 200);
    assertCors(r);
    const { features } = await r.json();
    assert.ok(features.length > 0, "no features in the box");
    const [e, n] = features[0].geometry.coordinates;
    assert.ok(e >= box[0] - BOX_SLACK_M && e <= box[2] + BOX_SLACK_M && n >= box[1] - BOX_SLACK_M && n <= box[3] + BOX_SLACK_M,
      `first point ${e},${n} outside the box`);
    assert.ok(l.search_column in features[0].properties, `no ${l.search_column} column`);
  });
}
