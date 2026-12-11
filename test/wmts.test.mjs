// wmts.test.mjs — the tile matrix stored for a WMTS layer. The capabilities below have the
// shape OpenLayers 10.6.1's WMTSCapabilities.read() gives for GeoServer 2.28.6's
// GeoWebCache (2026-11-13, the test machine), cut to two levels; the corner is easting first there.

import test from "node:test";
import assert from "node:assert/strict";
import proj4 from "proj4";
import { wmtsTileMatrix, crsCode, PIXEL_SIZE_M } from "../app/shared/wmts.mjs";
import { PROJECTION, PROJ4_DEF as PROJ4 } from "../app/shared/grid.mjs";

const toProjected = (ll) => proj4("EPSG:4326", PROJ4, ll);
const matrix = (z, corner) => ({ Identifier: `g:${z}`, ScaleDenominator: 2.925714285714286e7 / 2 ** z,
  TopLeftCorner: corner, TileWidth: 512, TileHeight: 512, MatrixWidth: 2 ** z, MatrixHeight: 2 ** z });
const caps = (corner, extraSet) => ({
  Contents: {
    Layer: [{ Identifier: "hajkigo:parcel", WGS84BoundingBox: [17.9, 59.3, 18.0, 59.4],
      Style: [{ Identifier: "polygon", isDefault: true, LegendURL: [{ href: "https://x/legend.png" }] }],
      Format: ["image/jpeg", "image/png"],
      TileMatrixSetLink: [{ TileMatrixSet: "EPSG:900913" }, { TileMatrixSet: "other_3006" }, { TileMatrixSet: "hajkigo_3006" }] }],
    TileMatrixSet: [
      { Identifier: "EPSG:900913", SupportedCRS: "EPSG:900913", TileMatrix: [matrix(0, [0, 0])] },
      ...(extraSet ? [extraSet] : []),
      { Identifier: "hajkigo_3006", SupportedCRS: "urn:ogc:def:crs:EPSG::3006", TileMatrix: [matrix(0, corner), matrix(1, corner)] },
    ],
  },
});
const OPTS = { layerName: "hajkigo:parcel", projection: PROJECTION, toProjected, preferResolutions: [8192, 4096] };

test("GeoWebCache's easting-first corner is kept as it is", () => {
  const m = wmtsTileMatrix(caps([-1200000, 8500000]), OPTS);
  assert.equal(m.matrixSet, "hajkigo_3006");
  assert.deepEqual(m.origins, [[-1200000, 8500000], [-1200000, 8500000]]);
  assert.deepEqual(m.resolutions, [8192, 4096]); // snapped to the viewer's own, exactly
  assert.deepEqual(m.matrixIds, ["g:0", "g:1"]);
  assert.equal(m.format, "image/png");
  assert.equal(m.style, "polygon");
  assert.equal(m.legend, "https://x/legend.png");
});

test("a northing-first corner (the standard's order for EPSG:3006) is turned round", () => {
  assert.deepEqual(wmtsTileMatrix(caps([8500000, -1200000]), OPTS).origins[0], [-1200000, 8500000]);
});

test("a matrix set on the viewer's own grid wins over the service's first", () => {
  const other = { Identifier: "other_3006", SupportedCRS: "EPSG:3006",
    TileMatrix: [{ ...matrix(0, [-1200000, 8500000]), ScaleDenominator: 1e7 }] };
  assert.equal(wmtsTileMatrix(caps([-1200000, 8500000], other), OPTS).matrixSet, "hajkigo_3006");
});

test("errors: unknown layer, no set in the projection, a corner that covers nothing", () => {
  assert.throws(() => wmtsTileMatrix(caps([-1200000, 8500000]), { ...OPTS, layerName: "x" }), /no layer x/);
  assert.throws(() => wmtsTileMatrix(caps([-1200000, 8500000]), { ...OPTS, projection: "EPSG:3857" }), /no tile matrix set/);
  assert.throws(() => wmtsTileMatrix(caps([0, 0]), OPTS), /either axis order/);
});

test("CRS names", () => {
  assert.equal(crsCode("urn:ogc:def:crs:EPSG::3006"), "EPSG:3006");
  assert.equal(crsCode("http://www.opengis.net/def/crs/EPSG/0/3006"), "EPSG:3006");
  assert.equal(crsCode("EPSG:3006"), "EPSG:3006");
  assert.equal(PIXEL_SIZE_M, 0.00028);
});
