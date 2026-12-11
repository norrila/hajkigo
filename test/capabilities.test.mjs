// capabilities.test.mjs — the admin's layer picker: which layers a WMS or WMTS capabilities
// document offers, and the GetCapabilities request. The input objects have the shape OpenLayers'
// WMSCapabilities / WMTSCapabilities readers return. The WFS reader needs a browser's DOMParser
// and is checked in the admin against GeoServer instead (not here).
// Run: npm test

import { test } from "node:test";
import assert from "node:assert/strict";
import { capabilitiesUrl, wmsLayers, wmtsLayers } from "../app/shared/capabilities.mjs";

test("WMS: named layers at every depth, with the categories above them", () => {
  const caps = { Capability: { Layer: { Title: "GeoServer", Layer: [
    { Name: "demo:vag", Title: "Vägar", queryable: true },
    { Title: "Plan", Layer: [
      { Name: "plan:dp", Title: "Detaljplaner" },
      { Title: "Översikt", Layer: [{ Name: "plan:op", Title: "Översiktsplan" }] },
    ] },
    { Name: "demo:utan_titel" },
  ] } } };
  assert.deepEqual(wmsLayers(caps), [
    { name: "demo:utan_titel", title: "demo:utan_titel", group: "", queryable: false }, // no Title: its Name stands in
    { name: "plan:dp", title: "Detaljplaner", group: "Plan", queryable: false },
    { name: "demo:vag", title: "Vägar", group: "", queryable: true }, // queryable as the capabilities say
    { name: "plan:op", title: "Översiktsplan", group: "Plan / Översikt", queryable: false }, // Ö sorts last in Swedish
  ]);
});

test("WMS: a named root layer is offered too", () => {
  assert.deepEqual(wmsLayers({ Capability: { Layer: { Name: "all", Title: "Allt" } } }),
    [{ name: "all", title: "Allt", group: "", queryable: false }]);
});

test("WMTS: each Contents layer by its Identifier", () => {
  const caps = { Contents: { Layer: [{ Identifier: "orto", Title: "Ortofoto" }, { Identifier: "bas" }] } };
  assert.deepEqual(wmtsLayers(caps), [{ name: "bas", title: "bas", group: "" }, { name: "orto", title: "Ortofoto", group: "" }]);
});

test("not capabilities: a clear error, not an empty list", () => {
  assert.throws(() => wmsLayers({}), /no Capability\/Layer/);
  assert.throws(() => wmtsLayers({}), /no Contents\/Layer/);
});

test("the request: added to the URL's own query, http(s) only", () => {
  assert.equal(capabilitiesUrl("https://karta.example/geoserver/wms", "WMS"),
    "https://karta.example/geoserver/wms?SERVICE=WMS&REQUEST=GetCapabilities");
  assert.equal(capabilitiesUrl("https://karta.example/ows?map=plan", "WFS"),
    "https://karta.example/ows?map=plan&SERVICE=WFS&REQUEST=GetCapabilities");
  assert.throws(() => capabilitiesUrl("file:///C:/secret.xml", "WMS"), /only http and https/);
  assert.throws(() => capabilitiesUrl("geoserver/wms", "WMS"));
  assert.throws(() => capabilitiesUrl("https://karta.example/wms", "WCS"), /service must be one of/);
});
