// wfs.test.mjs — WFS search requests (FES 2.0 PropertyIsLike) and GeoJSON extents.

import test from "node:test";
import assert from "node:assert/strict";
import { wfsSearchUrl, geojsonExtent, WFS_VERSION } from "../app/shared/wfs.mjs";

const SOURCE = { url: "http://gs/geoserver/wfs", serviceLayer: "hajkigo:poi" };
const filterOf = (url) => new URL(url).searchParams.get("FILTER");

test("a case-insensitive prefix filter on the column, sorted and capped", () => {
  const p = new URL(wfsSearchUrl(SOURCE, "name", "Skola", 10, "EPSG:3006")).searchParams;
  assert.equal(p.get("VERSION"), WFS_VERSION);
  assert.equal(p.get("TYPENAMES"), "hajkigo:poi");
  assert.equal(p.get("COUNT"), "10");
  assert.equal(p.get("SORTBY"), "name ASC");
  assert.equal(p.get("SRSNAME"), "EPSG:3006");
  assert.match(p.get("FILTER"), /matchCase="false"/);
  assert.match(p.get("FILTER"), /<fes:ValueReference>name<\/fes:ValueReference><fes:Literal>Skola\*<\/fes:Literal>/);
});

test("the user's wildcards, escape character and XML are taken literally", () => {
  assert.match(filterOf(wfsSearchUrl(SOURCE, "name", "a*b.c!", 10, "EPSG:3006")), /<fes:Literal>a!\*b!\.c!!\*<\/fes:Literal>/);
  assert.match(filterOf(wfsSearchUrl(SOURCE, "name", "<x>&'", 10, "EPSG:3006")), /<fes:Literal>&lt;x&gt;&amp;&apos;\*<\/fes:Literal>/);
});

test("extent of points, polygons and collections; none without coordinates", () => {
  assert.deepEqual(geojsonExtent({ type: "Point", coordinates: [5, 6] }), [5, 6, 5, 6]);
  assert.deepEqual(geojsonExtent({ type: "MultiPolygon", coordinates: [[[[0, 0], [4, 1], [2, 3], [0, 0]]], [[[-1, 2], [1, 9], [0, 2], [-1, 2]]]] }),
    [-1, 0, 4, 9]);
  assert.deepEqual(geojsonExtent({ type: "GeometryCollection", geometries: [{ type: "Point", coordinates: [1, 1] }, { type: "Point", coordinates: [3, -2] }] }),
    [1, -2, 3, 1]);
  assert.equal(geojsonExtent(null), null);
});
