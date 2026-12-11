// sketch.mjs — what a sketch (the user's own drawing on the map) may hold, shared by the viewer
// and its tests. A sketch is kept as GeoJSON (RFC 7946, https://www.rfc-editor.org/rfc/rfc7946):
// in the browser's localStorage per map, as Hajk keeps its sketches
// (upstream/hajk/apps/client/src/plugins/Sketch/models/SketchModel.js, LocalStorageHelper),
// and in the files the user saves and opens.

// Okabe & Ito (2008), "Color Universal Design", https://jfly.uni-koeln.de/color/ — the six that
// are not already taken on the map: vermillion is the highlight, reddish purple the print frame.
// Each has a name in i18n.js (sketchColours), so a colour is never told by its look alone.
export const SKETCH_COLOURS = ["#0072B2", "#E69F00", "#009E73", "#56B4E9", "#F0E442", "#000000"];
export const DEFAULT_SKETCH_COLOUR = SKETCH_COLOURS[0];

// The shapes the user can draw, and the OpenLayers Draw type that draws each. A circle and a
// rectangle are drawn as "Circle" and kept as polygons, since GeoJSON and KML have no circle.
export const SKETCH_SHAPES = {
  point: "Point",
  line: "LineString",
  polygon: "Polygon",
  circle: "Circle",
  rectangle: "Circle",
  text: "Point",
};
const GEOMETRY_TYPES = new Set(["Point", "LineString", "Polygon", "MultiPoint", "MultiLineString", "MultiPolygon"]);

// What GPX (1.1, https://www.topografix.com/GPX/1/1/) can carry: a waypoint, a route or a track,
// as OpenLayers 10.6.1 writes them (ol/format/GPX.js, GEOMETRY_TYPE_TO_NODENAME: Point → wpt,
// LineString → rte, MultiLineString → trk). An area has no GPX form and is left out of a GPX
// file, as Hajk does (upstream/hajk/apps/client/src/models/GpxModel.js).
const GPX_GEOMETRY_TYPES = new Set(["Point", "LineString", "MultiLineString"]);
export const gpxCanCarry = (geometryType) => GPX_GEOMETRY_TYPES.has(geometryType);

export const sketchStorageKey = (mapId) => `hajkigo.sketch.${mapId}`;

// Reads a stored or opened sketch and checks it, so a wrong file is refused with a reason instead
// of drawing nothing or half of it. A colour that is not one of SKETCH_COLOURS (a file from
// elsewhere) becomes the default; a text must be a string.
export function parseSketch(text) {
  const doc = JSON.parse(text);
  if (doc?.type !== "FeatureCollection" || !Array.isArray(doc.features)) {
    throw new Error("not a GeoJSON FeatureCollection");
  }
  for (const [i, f] of doc.features.entries()) {
    if (f?.type !== "Feature") throw new Error(`feature ${i}: not a Feature`);
    if (!GEOMETRY_TYPES.has(f.geometry?.type)) throw new Error(`feature ${i}: geometry ${f.geometry?.type} is not supported`);
    const p = f.properties ?? {};
    if (p.text !== undefined && typeof p.text !== "string") throw new Error(`feature ${i}: text is not a string`);
    f.properties = { ...p, colour: SKETCH_COLOURS.includes(p.colour) ? p.colour : DEFAULT_SKETCH_COLOUR };
  }
  return doc;
}
