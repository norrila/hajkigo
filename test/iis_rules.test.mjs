// tools/iis/web.config passes only GeoServer's map services through IIS (and so through the test
// proxy, which reads the same rule): every path the maps call, and none of its admin or REST paths.
import test from "node:test";
import assert from "node:assert/strict";
import { serviceRules, isServicePath } from "../tools/iis/rules.mjs";

const RULES = serviceRules();

test("the service paths the maps call are passed on", () => {
  for (const p of ["/geoserver/gwc/service/wms?REQUEST=GetMap", "/geoserver/gwc/service/wmts", "/geoserver/wfs",
    "/geoserver/ows?service=WFS", "/geoserver/wms", "/GeoServer/WFS"])
    assert.ok(isServicePath(RULES, p), p);
});

test("GeoServer's admin pages, REST API and look-alikes are not", () => {
  for (const p of ["/geoserver/web/", "/geoserver/web/?wicket", "/geoserver/rest/workspaces", "/geoserver/",
    "/geoserver", "/geoserver/j_spring_security_check", "/geoserver/gwc/rest/seed", "/geoserver/wfs/x",
    "/geoserver2/wfs", "/geoserver/gwc/service/wms/../../rest", "/", "/admin"])
    assert.ok(!isServicePath(RULES, p), p);
});
