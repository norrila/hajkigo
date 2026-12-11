// wfs.mjs — WFS GetFeature requests for a WFS layer (drawn in the browser, as Hajk's and
// Origo's WFS layers are) and for search over WFS sources (run by the server, /api/search).
//
// Spec: OGC WFS 2.0.0 (OGC 09-025r2), key-value encoding. outputFormat application/json
// is not in the standard; GeoServer, QGIS Server and deegree answer it, and Hajk and Origo
// both ask for it.
// Axis order, measured on GeoServer 2.28.6 (2026-11-13, the test machine, demo parcel layer): with the
// short form "EPSG:3006" both BBOX and the returned coordinates are easting, northing; with
// the URN form "urn:ogc:def:crs:EPSG::3006" BBOX is read northing first (0 hits for an
// easting-first box). So the short form is used throughout. Other servers not checked.

export const WFS_VERSION = "2.0.0";
export const WFS_FORMAT = "application/json";

export const withQuery = (url, q) => `${url}${url.includes("?") ? "&" : "?"}${q}`;

// layer: { url, serviceLayer }; extent: [minE, minN, maxE, maxN] in projection (e.g. "EPSG:3006").
export function wfsGetFeatureUrl(layer, extent, projection) {
  if (!extent.every(Number.isFinite)) throw new Error(`layer ${layer.id}: extent ${extent} is not four numbers`);
  const q = new URLSearchParams({
    SERVICE: "WFS", VERSION: WFS_VERSION, REQUEST: "GetFeature", TYPENAMES: layer.serviceLayer,
    OUTPUTFORMAT: WFS_FORMAT, SRSNAME: projection, BBOX: `${extent.join(",")},${projection}`,
  });
  return withQuery(layer.url, q);
}

// Search: a case-insensitive prefix match on one column, as Hajk's search does, written
// as the standard filter (OGC Filter Encoding 2.0, OGC 09-026r2, PropertyIsLike) rather
// than GeoServer's own CQL_FILTER, so any WFS 2.0 server can answer it.
// The filter's wildcard, single-character and escape characters are chosen here; the
// user's text has all three escaped, so "50%" or "a*b" are searched as typed.
const LIKE = { wildCard: "*", singleChar: ".", escapeChar: "!" };
const xmlEscape = (s) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c]);
const likeEscape = (s) => s.replace(/[!*.]/g, (c) => LIKE.escapeChar + c);

// source: { url, serviceLayer }; column: the searched property; count: most features.
export function wfsSearchUrl(source, column, text, count, projection) {
  const filter = `<fes:Filter xmlns:fes="http://www.opengis.net/fes/2.0">` +
    `<fes:PropertyIsLike wildCard="${LIKE.wildCard}" singleChar="${LIKE.singleChar}" escapeChar="${LIKE.escapeChar}" matchCase="false">` +
    `<fes:ValueReference>${xmlEscape(column)}</fes:ValueReference>` +
    `<fes:Literal>${xmlEscape(likeEscape(text))}${LIKE.wildCard}</fes:Literal></fes:PropertyIsLike></fes:Filter>`;
  const q = new URLSearchParams({
    SERVICE: "WFS", VERSION: WFS_VERSION, REQUEST: "GetFeature", TYPENAMES: source.serviceLayer,
    OUTPUTFORMAT: WFS_FORMAT, SRSNAME: projection, COUNT: String(count), SORTBY: `${column} ASC`, FILTER: filter,
  });
  return withQuery(source.url, q);
}

// [minX, minY, maxX, maxY] of a GeoJSON geometry (RFC 7946), any type; null without coordinates.
export function geojsonExtent(geometry) {
  const e = [Infinity, Infinity, -Infinity, -Infinity];
  const walk = (c) => {
    if (typeof c[0] === "number") {
      e[0] = Math.min(e[0], c[0]); e[1] = Math.min(e[1], c[1]); e[2] = Math.max(e[2], c[0]); e[3] = Math.max(e[3], c[1]);
    } else c.forEach(walk);
  };
  if (geometry?.type === "GeometryCollection") geometry.geometries.forEach((g) => walk(g.coordinates ?? []));
  else walk(geometry?.coordinates ?? []);
  return Number.isFinite(e[0]) ? e : null;
}
