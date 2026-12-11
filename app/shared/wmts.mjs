// wmts.mjs — a WMTS layer's tile matrix, read once from the service's GetCapabilities
// (by the admin page) and stored with the layer, so the viewer never fetches the
// capabilities document (665 kB from GeoServer 2.28.6's GeoWebCache, 2026-11-13).
// Hajk's admin does the same; Origo has the matrix written into its JSON by hand.
//
// Input: the capabilities as OpenLayers' WMTSCapabilities.read() returns them.
// Output: plain numbers the viewer hands to OpenLayers' WMTSTileGrid.
//
// Spec: OGC WMTS 1.0.0 (OGC 07-057r7). Resolution = ScaleDenominator × 0.28 mm, the
// standard's "standardized rendering pixel size", for a CRS in metres.
// Axis order: the standard puts TopLeftCorner in the CRS's own axis order (northing first
// for EPSG:3006), but GeoWebCache writes easting first (seen in its capabilities,
// 2026-11-13). So the order is decided from the data: the one under which the coarsest
// matrix covers the layer's WGS84BoundingBox. Neither covering it is an error.

export const PIXEL_SIZE_M = 0.00028; // OGC 07-057r7: standardized rendering pixel size, 0.28 mm

// "urn:ogc:def:crs:EPSG::3006", "http://www.opengis.net/def/crs/EPSG/0/3006", "EPSG:3006" → "EPSG:3006"
export function crsCode(s) {
  const m = String(s ?? "").match(/EPSG(?::|::|\/\d+\/|\/0\/)(\d+)$/i);
  return m ? `EPSG:${m[1]}` : String(s ?? "");
}

// caps: WMTSCapabilities.read() output. layerName: the service's layer identifier.
// projection: e.g. "EPSG:3006" (metres). toProjected([lon, lat]) → [x, y] in that projection.
// preferResolutions: the viewer's own tile resolutions; a matrix set made from the same grid
// (tools/geoserver/publish.mjs makes one) is chosen over others, so tiles need no resampling.
export function wmtsTileMatrix(caps, { layerName, projection, toProjected, preferResolutions = [] }) {
  const layer = caps?.Contents?.Layer?.find((l) => l.Identifier === layerName);
  if (!layer) throw new Error(`the service has no layer ${layerName}`);
  const linked = new Set((layer.TileMatrixSetLink ?? []).map((k) => k.TileMatrixSet));
  const sets = (caps.Contents.TileMatrixSet ?? []).filter((s) => linked.has(s.Identifier) && crsCode(s.SupportedCRS) === projection);
  if (!sets.length) throw new Error(`layer ${layerName} has no tile matrix set in ${projection}`);
  // ScaleDenominator × 0.28 mm is rarely exact in binary (8192.000000000001): a resolution within
  // a billionth of one of the viewer's is taken to be that one, so zoom levels line up exactly.
  const own = (res) => preferResolutions.find((r) => Math.abs(res - r) <= r * 1e-9);
  const resolution = (m) => own(m.ScaleDenominator * PIXEL_SIZE_M) ?? m.ScaleDenominator * PIXEL_SIZE_M;
  const score = (s) => s.TileMatrix.filter((m) => own(m.ScaleDenominator * PIXEL_SIZE_M) !== undefined).length;
  const set = sets.reduce((best, s) => (score(s) > score(best) ? s : best)); // ties: the service's first

  const matrices = set.TileMatrix;
  const resolutions = matrices.map(resolution);
  const [w, s, e, n] = layer.WGS84BoundingBox ?? [];
  if (![w, s, e, n].every(Number.isFinite)) throw new Error(`layer ${layerName} has no WGS84BoundingBox to place it by`);
  const [cx, cy] = toProjected([(w + e) / 2, (s + n) / 2]);
  const covers = (x0, y0, m, res) =>
    cx >= x0 && cx <= x0 + m.MatrixWidth * m.TileWidth * res && cy <= y0 && cy >= y0 - m.MatrixHeight * m.TileHeight * res;
  const [a, b] = matrices[0].TopLeftCorner;
  const swap = !covers(a, b, matrices[0], resolutions[0]);
  if (swap && !covers(b, a, matrices[0], resolutions[0]))
    throw new Error(`matrix set ${set.Identifier} does not cover layer ${layerName} in either axis order`);

  const style = layer.Style?.find((st) => st.isDefault) ?? layer.Style?.[0];
  const formats = layer.Format ?? [];
  return {
    layer: layerName,
    matrixSet: set.Identifier,
    format: formats.includes("image/png") ? "image/png" : formats[0],
    style: style?.Identifier ?? "",
    legend: style?.LegendURL?.[0]?.href ?? null,
    matrixIds: matrices.map((m) => m.Identifier),
    resolutions,
    origins: matrices.map((m) => (swap ? [m.TopLeftCorner[1], m.TopLeftCorner[0]] : [...m.TopLeftCorner])),
    tileSizes: matrices.map((m) => [m.TileWidth, m.TileHeight]),
  };
}
