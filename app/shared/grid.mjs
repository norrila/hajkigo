// grid.mjs — the one definition of hajkigo's coordinate system and tile grid,
// imported by the server (to cut vector tiles) and by the viewer (to request
// them and to set the map's zoom levels). Change it here only.
//
// Projection: SWEREF 99 TM, EPSG:3006 — Sweden's national projection since
// 2007 and what municipal data is delivered in. proj4 definition from the
// EPSG registry (https://epsg.io/3006), GRS 1980, UTM zone 33 parameters.
//
// View resolutions follow Lantmäteriet's SWEREF 99 TM WMTS matrix set
// (4096 m/px at level 0, halving per level, top-left corner −1 200 000,
// 8 500 000), so their background maps line up level for level. Source:
// Lantmäteriet, "Topografisk webbkarta Visning, cache" service description —
// recalled, not checked against a named version; to be recorded in
// docs/specifications.md when the Lantmäteriet layer is added.

export const PROJECTION = "EPSG:3006";
export const PROJ4_DEF = "+proj=utm +zone=33 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs +type=crs";

// Lantmäteriet's top-left corner and level-0 resolution.
const ORIGIN_E = -1200000;
const ORIGIN_N = 8500000;
export const VIEW_RESOLUTION_0 = 4096; // metres per pixel at view zoom 0
export const VIEW_LEVELS = 16; // down to 4096 / 2^15 = 0.125 m/px

// Vector tiles: 512 px tiles over a square that starts at the same corner and
// is 4 194 304 m wide (= 4096 m/px × 1024 px), so it covers Sweden with room
// to spare and tile edges fall on Lantmäteriet's grid lines. PostGIS cuts
// tiles with ST_TileEnvelope(z, x, y, bounds), which needs a square.
export const TILE_SIZE = 512;
const SQUARE = VIEW_RESOLUTION_0 * 1024;
export const TILE_EXTENT = [ORIGIN_E, ORIGIN_N - SQUARE, ORIGIN_E + SQUARE, ORIGIN_N];

export const viewResolutions = () =>
  Array.from({ length: VIEW_LEVELS }, (_, z) => VIEW_RESOLUTION_0 / 2 ** z);

// Resolution (m/px) of vector tile level z.
export const tileResolution = (z) => SQUARE / 2 ** z / TILE_SIZE;
export const tileResolutions = () => Array.from({ length: VIEW_LEVELS + 2 }, (_, z) => tileResolution(z));

// The view zoom whose resolution a tile level matches (may be fractional).
// The grid as /api/grid hands it to the viewer (and the static site writes it to a file).
export const gridInfo = () => ({
  projection: PROJECTION,
  proj4: PROJ4_DEF,
  tileExtent: TILE_EXTENT,
  tileSize: TILE_SIZE,
  tileResolutions: tileResolutions(),
  viewResolutions: viewResolutions(),
});
export const viewZoomOfTile = (z) => Math.log2(VIEW_RESOLUTION_0 / tileResolution(z));
