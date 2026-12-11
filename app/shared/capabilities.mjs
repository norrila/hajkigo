// capabilities.mjs — what a WMS, WMTS or WFS service offers, from its GetCapabilities, for the
// admin's layer picker. Hajk's admin does the same: its layer manager reads the capabilities through
// its own proxy (upstream/hajk/apps/admin/src/models/layermanager.js, getWFSCapabilities and its
// neighbours) and lists the layers to choose from. Here the server fetches them too
// (/api/admin/capabilities), so a service that sends no CORS headers can still be read.
//
// Specs: OGC WMS 1.3.0 (OGC 06-042), 7.2.4.6: a Layer with a Name can be requested, one with only a
// Title is a category; layers nest and inherit. OGC WMTS 1.0.0 (OGC 07-057r7), Contents/Layer with
// ows:Identifier. OGC WFS 2.0.0 (OGC 09-025r2), FeatureTypeList/FeatureType/Name.

import { withQuery } from "./wfs.mjs";

export const CAPABILITY_SERVICES = ["WMS", "WMTS", "WFS"];
// The layer kinds in the admin that are read from a service, and the service each one is.
export const KIND_SERVICE = { wms: "WMS", wmts: "WMTS", wfs: "WFS" };

export function capabilitiesUrl(url, service) {
  if (!CAPABILITY_SERVICES.includes(service)) throw new Error(`service must be one of ${CAPABILITY_SERVICES}, got ${service}`);
  const u = new URL(url); // throws on a URL that is not whole
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error(`only http and https services, got ${u.protocol}`);
  return withQuery(url, new URLSearchParams({ SERVICE: service, REQUEST: "GetCapabilities" }));
}

const byTitle = (a, b) => a.title.localeCompare(b.title, "sv");

// WMS: every layer that has a Name, at any depth, as { name, title, group, queryable }; group is the titles of
// the categories above it ("Plan / Detaljplaner"), so two layers with the same title can be told apart.
// caps is what OpenLayers' WMSCapabilities.read returns (Capability.Layer, with Layer children);
// its queryable is already inherited from the parent layer and false when absent.
export function wmsLayers(caps) {
  const root = caps?.Capability?.Layer;
  if (!root) throw new Error("no Capability/Layer in the WMS capabilities");
  const out = [];
  const walk = (layer, path) => {
    if (layer.Name) out.push({ name: layer.Name, title: layer.Title || layer.Name, group: path.join(" / "), queryable: layer.queryable === true });
    const below = layer.Title && layer !== root ? [...path, layer.Title] : path;
    for (const child of layer.Layer ?? []) walk(child, below);
  };
  walk(root, []);
  return out.sort(byTitle);
}

// WMTS: caps is what OpenLayers' WMTSCapabilities.read returns (Contents.Layer[]).
export function wmtsLayers(caps) {
  const layers = caps?.Contents?.Layer;
  if (!layers) throw new Error("no Contents/Layer in the WMTS capabilities");
  return layers.map((l) => ({ name: l.Identifier, title: l.Title || l.Identifier, group: "" })).sort(byTitle);
}

// WFS: OpenLayers has no WFS capabilities reader, so this takes the parsed XML document and reads
// each FeatureType's Name and Title, whatever namespace prefix the server uses.
export function wfsFeatureTypes(doc) {
  const types = [...doc.getElementsByTagNameNS("*", "FeatureType")];
  if (!types.length && !doc.getElementsByTagNameNS("*", "FeatureTypeList").length) {
    throw new Error("no FeatureTypeList in the WFS capabilities");
  }
  const child = (el, name) => el.getElementsByTagNameNS("*", name)[0]?.textContent.trim() ?? "";
  return types.map((t) => ({ name: child(t, "Name"), title: child(t, "Title") || child(t, "Name"), group: "" }))
    .filter((t) => t.name).sort(byTitle);
}
