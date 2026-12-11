import { test } from "node:test";
import assert from "node:assert/strict";
import { parseSketch, DEFAULT_SKETCH_COLOUR, SKETCH_COLOURS, sketchStorageKey, gpxCanCarry } from "../app/shared/sketch.mjs";

const point = (properties) => ({ type: "Feature", geometry: { type: "Point", coordinates: [15, 60] }, properties });
const collection = (...features) => JSON.stringify({ type: "FeatureCollection", features });

test("a sketch keeps its colours and texts", () => {
  const doc = parseSketch(collection(point({ colour: SKETCH_COLOURS[2], text: "Brunn" })));
  assert.deepEqual(doc.features[0].properties, { colour: SKETCH_COLOURS[2], text: "Brunn" });
});

test("an unknown or missing colour becomes the default", () => {
  const doc = parseSketch(collection(point({ colour: "#123456" }), point(null)));
  assert.deepEqual(doc.features.map((f) => f.properties.colour), [DEFAULT_SKETCH_COLOUR, DEFAULT_SKETCH_COLOUR]);
});

test("a wrong file is refused with a reason", () => {
  assert.throws(() => parseSketch("{"), SyntaxError);
  assert.throws(() => parseSketch(JSON.stringify({ type: "Feature" })), /FeatureCollection/);
  assert.throws(() => parseSketch(collection({ type: "Feature", geometry: { type: "GeometryCollection" } })), /feature 0: geometry/);
  assert.throws(() => parseSketch(collection(point({ text: 5 }))), /text is not a string/);
});

test("each map has its own stored sketch", () => {
  assert.notEqual(sketchStorageKey("demo"), sketchStorageKey("services"));
});

test("GPX carries points and lines, not areas", () => {
  assert.deepEqual(["Point", "LineString", "MultiLineString"].map(gpxCanCarry), [true, true, true]);
  assert.deepEqual(["Polygon", "MultiPolygon", "MultiPoint"].map(gpxCanCarry), [false, false, false]);
});
