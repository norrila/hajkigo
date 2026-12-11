// featureinfo.mjs — turn a WMS GetFeatureInfo answer into the features hajkigo's
// info panel shows, the same shape /api/info returns for PostGIS layers:
//   { layer, layerTitle, id, properties, geometry }
//
// The answer is GeoJSON (INFO_FORMAT application/json): GeoServer's GeoJSON output for
// GetFeatureInfo, which gives each feature an id "<type name>.<feature id>" and its
// geometry in the request's SRS — here the map's own projection, so it can be
// highlighted as it is. Other WMS servers may offer other formats; those are not read.
// GetFeatureInfo itself: OGC 01-068r3, Web Map Service 1.1.1 (2002), section 7.3.

export const INFO_FORMAT = "application/json";
// Features per layer and click. GeoServer's default is 1, which would hide all but one of
// several overlapping features (e.g. a parcel and the plan over it in one layer group).
export const INFO_FEATURE_COUNT = 10; // also the cap on own layers (/api/info) and WFS
// How near a click must be, in screen pixels: turned into metres for /api/info, used as is for WFS.
export const CLICK_TOLERANCE_PX = 6;

// layer: the viewer's layer config ({ id, title, infoColumns }); infoColumns null or
// empty means every property, in the server's order; otherwise those, in that order.
export function wmsInfoFeatures(layer, answer) {
  if (answer?.type !== "FeatureCollection" || !Array.isArray(answer.features))
    throw new Error(`layer ${layer.id}: the GetFeatureInfo answer is not a GeoJSON FeatureCollection`);
  const columns = layer.infoColumns?.length ? layer.infoColumns : null;
  return answer.features.map((f, i) => {
    const props = f.properties ?? {};
    if (columns) {
      const missing = columns.filter((c) => !(c in props));
      // A misspelt column would silently vanish from every answer; say so instead.
      if (missing.length) throw new Error(`layer ${layer.id}: the service has no ${missing.join(", ")}`);
    }
    return {
      layer: layer.id,
      layerTitle: layer.title,
      // Without an id the feature still shows; the index keeps the report's keys apart.
      id: f.id ?? `#${i}`,
      properties: columns ? Object.fromEntries(columns.map((c) => [c, props[c]])) : props,
      geometry: f.geometry ?? null,
    };
  });
}
