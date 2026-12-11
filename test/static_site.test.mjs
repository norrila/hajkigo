// static_site.test.mjs — the static demo site (tools/static/): the page's addresses become relative
// and it is marked static; a map with own PostGIS layers or unreachable services is refused; the
// committed site/api files pass the same check; a COG on the site is a committed COG file; the local
// static server answers byte ranges as Pages does; and search sources are collected as on the server.
// Run: npm test

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { staticHtml, STATIC_META } from "../tools/static/build_site.mjs";
import { spawn } from "node:child_process";
import { checkStaticMap, PAGES_URL, SITE, SITE_API, staticTileUrl, tileRange } from "../tools/static/export_site.mjs";
import { collectHits, searchIndex } from "../app/shared/search.mjs";
import { TILE_EXTENT } from "../app/shared/grid.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("the page: relative addresses, marked static", () => {
  const html = fs.readFileSync(path.join(ROOT, "app", "viewer", "index.html"), "utf8").replace("{{JS}}", "index-A.js").replace("{{CSS}}", "s-B.css");
  const out = staticHtml(html);
  assert.match(out, /src="index-A\.js"/);
  assert.match(out, /href="s-B\.css"/);
  assert.ok(out.includes(STATIC_META));
  assert.doesNotMatch(out, /(src|href)="\/(?!\/)/);
});

test("the page: an unexpected root-relative address stops the build", () => {
  assert.throws(() => staticHtml('<head><script src="/a.js"></script></head>'), /expected 2/);
});

const layer = (over) => ({ id: "x", kind: "wms", url: "https://example.org/wms", searchUrl: null, infoUrl: null, tileMatrix: null, ...over });

test("a map of public https services, and own layers with cut tiles, passes", () => {
  assert.deepEqual(checkStaticMap({ layers: [layer(), layer({ id: "y", kind: "wfs" }),
    layer({ id: "own", kind: "postgis", url: null, tiles: { url: staticTileUrl("own"), maxZoom: 13, extent: [0, 0, 1, 1] } })] }), []);
});

test("tile range: the grid's top-left tile, and a box across a tile edge", () => {
  const [e0, , , n1] = TILE_EXTENT;
  assert.deepEqual(tileRange([e0 + 1, n1 - 1, e0 + 2, n1 - 0.5], 0), { x: [0, 0], y: [0, 0] });
  const size = (TILE_EXTENT[2] - TILE_EXTENT[0]) / 2 ** 3; // metres per tile at level 3
  assert.deepEqual(tileRange([e0 + size - 1, n1 - size - 1, e0 + size + 1, n1 - size + 1], 3), { x: [0, 1], y: [0, 1] });
});

test("index search: case-insensitive prefix, capped, the feature carried", () => {
  const l = { id: "parcel", title: "Fastigheter" };
  const entries = [{ id: 1, label: "DEMO 1:1", extent: [0, 0, 1, 1], properties: { a: 1 } },
    { id: 2, label: "DEMO 1:2", extent: [0, 0, 1, 1], properties: { a: 2 } }, { id: 3, label: "Other", extent: [0, 0, 1, 1], properties: {} }];
  const hits = searchIndex(l, entries, "demo 1", 1);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].label, "DEMO 1:1");
  assert.deepEqual(hits[0].feature.properties, { a: 1 });
  assert.deepEqual(searchIndex(l, entries, "x", 10), []);
});

test("refused: own PostGIS layers, http, this machine, private and Tailscale addresses", () => {
  const problems = checkStaticMap({ layers: [
    layer({ id: "pg", kind: "postgis", url: null }), // no cut tiles
    layer({ id: "noext", kind: "postgis", url: null, tiles: { url: staticTileUrl("noext"), maxZoom: 13 } }), // no extent
    layer({ id: "plain", url: "http://example.org/wms" }),
    layer({ id: "local", url: "https://127.0.0.1:8090/geoserver/wms" }),
    layer({ id: "lan", url: "https://192.168.1.5/wms" }),
    layer({ id: "ts", url: "https://100.100.1.2/wms" }),
    layer({ id: "rel", url: "/geoserver/wms" }),
    layer({ id: "search", searchUrl: "https://localhost/wfs" }),
  ] });
  for (const id of ["pg", "noext", "plain", "local", "lan", "ts", "rel", "search"])
    assert.ok(problems.some((p) => p.startsWith(`${id}:`)), `${id} not refused: ${problems.join("; ")}`);
});

test("the committed site/api: every map passes, and its search sources name their column", () => {
  const { maps } = JSON.parse(fs.readFileSync(path.join(SITE_API, "maps.json"), "utf8"));
  assert.ok(maps.length > 0);
  for (const { id } of maps) {
    const map = JSON.parse(fs.readFileSync(path.join(SITE_API, "maps", `${id}.json`), "utf8"));
    assert.deepEqual(checkStaticMap(map), [], id);
    for (const l of map.layers.filter((x) => x.searchable)) assert.ok(l.searchColumn, `${id}/${l.id}: no searchColumn`);
    // An own layer's search index and at least one tile are there.
    for (const l of map.layers.filter((x) => x.kind === "postgis")) {
      if (l.searchIndex) assert.ok(fs.existsSync(path.join(SITE_API, "..", l.searchIndex)), `${l.searchIndex} missing`);
      // Every tile the viewer can ask for (inside the extent, levels 0 to maxZoom) is a file: no 404s.
      // A level the layer does not draw (below its minimum zoom) is not asked for.
      for (let z = 0; z <= l.tiles.maxZoom; z++) {
        if (!fs.existsSync(path.join(SITE, "tiles", l.id, String(z)))) continue;
        const { x, y } = tileRange(l.tiles.extent, z);
        for (let tx = x[0]; tx <= x[1]; tx++)
          for (let ty = y[0]; ty <= y[1]; ty++)
            assert.ok(fs.existsSync(path.join(SITE, "tiles", l.id, String(z), String(tx), `${ty}.pbf`)), `${l.id} ${z}/${tx}/${ty} missing`);
      }
      assert.ok(fs.existsSync(path.join(SITE, "tiles", l.id, String(l.tiles.maxZoom))), `tiles of ${l.id} missing`);
    }
  }
});

// GDAL writes this into the first bytes of every file its COG driver makes (read from our file: the
// header says GDAL_STRUCTURAL_METADATA ... LAYOUT=IFDS_BEFORE_DATA)
// (https://gdal.org/en/stable/drivers/raster/cog.html, "Header ghost area").
const COG_MARK = "LAYOUT=IFDS_BEFORE_DATA";
const COG_HEADER_BYTES = 1024;

test("a COG layer on the demo site is a committed COG file", () => {
  const { maps } = JSON.parse(fs.readFileSync(path.join(SITE_API, "maps.json"), "utf8"));
  const cogs = maps.flatMap(({ id }) => JSON.parse(fs.readFileSync(path.join(SITE_API, "maps", `${id}.json`), "utf8")).layers)
    .filter((l) => l.kind === "cog" && l.url.startsWith(PAGES_URL));
  assert.ok(cogs.length > 0, "the demo shows no COG of its own");
  for (const l of cogs) {
    const file = path.join(SITE, ...l.url.slice(PAGES_URL.length).split("/"));
    assert.ok(fs.existsSync(file), `${l.id}: ${file} missing`);
    const head = Buffer.alloc(COG_HEADER_BYTES);
    const fd = fs.openSync(file, "r");
    fs.readSync(fd, head, 0, COG_HEADER_BYTES, 0);
    fs.closeSync(fd);
    assert.ok(head.subarray(0, 4).equals(Buffer.from("II*\0", "latin1")), `${l.id}: not a little-endian TIFF`);
    assert.ok(head.toString("latin1").includes(COG_MARK), `${l.id}: not written as a COG`);
  }
});

test("the local static server answers a byte range with 206, as Pages does", async (t) => {
  const server = spawn(process.execPath, [path.join(ROOT, "tools", "bench", "serve_static.mjs"), SITE, "0"]);
  t.after(() => server.kill());
  const base = await new Promise((resolve, reject) => {
    server.stdout.on("data", (d) => { const m = /http:\/\/\S+/.exec(String(d)); if (m) resolve(m[0]); });
    server.on("exit", (code) => reject(new Error(`server exited ${code}`)));
  });
  const whole = fs.readFileSync(path.join(SITE_API, "grid.json"));
  const r = await fetch(`${base}/api/grid.json`, { headers: { Range: "bytes=2-9" } });
  assert.equal(r.status, 206);
  assert.equal(r.headers.get("content-range"), `bytes 2-9/${whole.length}`);
  assert.ok(Buffer.from(await r.arrayBuffer()).equals(whole.subarray(2, 10)));
  const tail = await fetch(`${base}/api/grid.json`, { headers: { Range: "bytes=-4" } });
  assert.ok(Buffer.from(await tail.arrayBuffer()).equals(whole.subarray(whole.length - 4)));
  assert.equal((await fetch(`${base}/api/grid.json`, { headers: { Range: `bytes=${whole.length}-` } })).status, 416);
});

test("search: hits of the sources that answered, failed ones named", async () => {
  const sources = [{ id: "a", title: "A" }, { id: "b", title: "B" }];
  const { hits, failed } = await collectHits(sources, async (s) => {
    if (s.id === "b") throw new Error("HTTP 500");
    return [{ layer: "a", label: "x" }];
  });
  assert.deepEqual(hits, [{ layer: "a", label: "x" }]);
  assert.deepEqual(failed, [{ layer: "b", title: "B", message: "HTTP 500" }]);
});
