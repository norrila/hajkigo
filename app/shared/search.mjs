// search.mjs — the search box's WFS sources and how their answers are put together, shared by the
// server (/api/search) and by the viewer on a static site (tools/static/), where there is no server
// and the browser asks the WFS itself. A hit is { layer, layerTitle, id, label, extent, feature? }.

import { wfsSearchUrl, geojsonExtent } from "./wfs.mjs";
import { wmsInfoFeatures } from "./featureinfo.mjs";

// How long one search source may take before it is reported as failed.
export const SEARCH_SOURCE_TIMEOUT_MS = 5000;

// layer: the viewer's layer config ({ id, title, serviceLayer, searchColumn, infoColumns });
// sourceUrl: the WFS to ask (the server may use an internal address, the browser the public one).
// The hit carries the feature itself, since there is no table to fetch it from by id.
export async function searchWfs(layer, sourceUrl, text, maxHits, projection) {
  const url = wfsSearchUrl({ url: sourceUrl, serviceLayer: layer.serviceLayer }, layer.searchColumn, text, maxHits, projection);
  const r = await fetch(url, { signal: AbortSignal.timeout(SEARCH_SOURCE_TIMEOUT_MS) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const answer = await r.json();
  const features = wmsInfoFeatures(layer, answer);
  return answer.features.map((f, i) => ({ layer: layer.id, layerTitle: layer.title, id: features[i].id,
    label: String(f.properties?.[layer.searchColumn] ?? ""), extent: geojsonExtent(f.geometry), feature: features[i] }));
}

// Ask every source at once; a failed source is named, not dropped silently, so the viewer can
// say which layers did not answer. sources: [{ id, title }]; run(source) resolves to its hits.
export async function collectHits(sources, run) {
  const answers = await Promise.allSettled(sources.map(run));
  const hits = answers.flatMap((a) => (a.status === "fulfilled" ? a.value : []));
  const failed = answers.flatMap((a, i) => (a.status === "rejected"
    ? [{ layer: sources[i].id, title: sources[i].title, message: a.reason?.message ?? String(a.reason) }] : []));
  return { hits, failed };
}

// The static site's search over an own PostGIS layer: a prefix match on the index file
// tools/static/export_site.mjs writes ([{ id, label, extent, properties }], sorted by label),
// case-insensitive, as the server's lower(column) LIKE 'text%' ORDER BY column.
export function searchIndex(layer, entries, text, maxHits) {
  const prefix = text.toLowerCase();
  const hits = [];
  for (const e of entries) {
    if (!e.label.toLowerCase().startsWith(prefix)) continue;
    hits.push({ layer: layer.id, layerTitle: layer.title, id: e.id, label: e.label, extent: e.extent,
      feature: { layer: layer.id, layerTitle: layer.title, id: e.id, properties: e.properties, geometry: null } });
    if (hits.length === maxHits) break;
  }
  return hits;
}
