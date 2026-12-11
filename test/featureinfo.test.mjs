// featureinfo.test.mjs — the WMS GetFeatureInfo answer becomes info-panel features.
// The answer below has the shape GeoServer 2.28.6 returned for the demo parcel layer
// (INFO_FORMAT application/json, 2026-11-13, the test machine); the values are shortened.

import test from "node:test";
import assert from "node:assert/strict";
import { wmsInfoFeatures } from "../app/shared/featureinfo.mjs";

const ANSWER = {
  type: "FeatureCollection",
  features: [
    { type: "Feature", id: "parcel.19900", geometry: { type: "Polygon", coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] },
      properties: { id: 19900, designation: "DEMO 85:1", area_m2: 812.5 } },
  ],
  crs: { type: "name", properties: { name: "urn:ogc:def:crs:EPSG::3006" } },
};
const layer = (infoColumns) => ({ id: "gs-parcel", title: "Fastigheter (GeoServer)", infoColumns });

test("no template: every property, with layer, id and geometry", () => {
  const [f] = wmsInfoFeatures(layer(null), ANSWER);
  assert.deepEqual(f, { layer: "gs-parcel", layerTitle: "Fastigheter (GeoServer)", id: "parcel.19900",
    properties: { id: 19900, designation: "DEMO 85:1", area_m2: 812.5 }, geometry: ANSWER.features[0].geometry });
});

test("template: only the chosen columns, in the chosen order", () => {
  const [f] = wmsInfoFeatures(layer(["area_m2", "designation"]), ANSWER);
  assert.deepEqual(Object.entries(f.properties), [["area_m2", 812.5], ["designation", "DEMO 85:1"]]);
});

test("a template column the service lacks is an error, not a silent gap", () => {
  assert.throws(() => wmsInfoFeatures(layer(["designaton"]), ANSWER), /no designaton/);
});

test("an answer that is not GeoJSON is an error", () => {
  assert.throws(() => wmsInfoFeatures(layer(null), { exceptions: [] }), /not a GeoJSON FeatureCollection/);
});

test("features without id get distinct keys", () => {
  const answer = { type: "FeatureCollection", features: [{ properties: { a: 1 } }, { properties: { a: 2 } }] };
  const ids = wmsInfoFeatures(layer(null), answer).map((f) => f.id);
  assert.equal(new Set(ids).size, 2);
});
