// static_site.test.mjs — the static demo site (tools/static/): the page's addresses become relative
// and it is marked static; a map with own PostGIS layers or unreachable services is refused; the
// committed site/api files pass the same check; and search sources are collected as on the server.
// Run: npm test

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { staticHtml, STATIC_META } from "../tools/static/build_site.mjs";
import { checkStaticMap, SITE_API } from "../tools/static/export_config.mjs";
import { collectHits } from "../app/shared/search.mjs";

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

test("a map of public https services passes", () => {
  assert.deepEqual(checkStaticMap({ layers: [layer(), layer({ id: "y", kind: "wfs" })] }), []);
});

test("refused: own PostGIS layers, http, this machine, private and Tailscale addresses", () => {
  const problems = checkStaticMap({ layers: [
    layer({ id: "pg", kind: "postgis", url: null }),
    layer({ id: "plain", url: "http://example.org/wms" }),
    layer({ id: "local", url: "https://127.0.0.1:8090/geoserver/wms" }),
    layer({ id: "lan", url: "https://192.168.1.5/wms" }),
    layer({ id: "ts", url: "https://100.100.1.2/wms" }),
    layer({ id: "rel", url: "/geoserver/wms" }),
    layer({ id: "search", searchUrl: "https://localhost/wfs" }),
  ] });
  for (const id of ["pg", "plain", "local", "lan", "ts", "rel", "search"])
    assert.ok(problems.some((p) => p.startsWith(`${id}:`)), `${id} not refused: ${problems.join("; ")}`);
});

test("the committed site/api: every map passes, and its search sources name their column", () => {
  const { maps } = JSON.parse(fs.readFileSync(path.join(SITE_API, "maps.json"), "utf8"));
  assert.ok(maps.length > 0);
  for (const { id } of maps) {
    const map = JSON.parse(fs.readFileSync(path.join(SITE_API, "maps", `${id}.json`), "utf8"));
    assert.deepEqual(checkStaticMap(map), [], id);
    for (const l of map.layers.filter((x) => x.searchable)) assert.ok(l.searchColumn, `${id}/${l.id}: no searchColumn`);
  }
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
