// HAJKIGO_PUBLIC_URLS: internal service addresses are given to the browser under the public
// address the proxy (IIS, tools/signin/dev_proxy.mjs) serves them on (app/server/layers.mjs).
import test from "node:test";
import assert from "node:assert/strict";
import { publicUrls, parsePublicUrls, publicMap } from "../app/server/layers.mjs";

const SETTING = "http://127.0.0.1:8090/geoserver=/geoserver";

test("an internal prefix becomes the public one, path and query kept", () => {
  const toPublic = publicUrls(SETTING);
  assert.equal(toPublic("http://127.0.0.1:8090/geoserver/gwc/service/wms"), "/geoserver/gwc/service/wms");
  assert.equal(toPublic("http://127.0.0.1:8090/geoserver?service=WMS"), "/geoserver?service=WMS");
  assert.equal(toPublic("http://127.0.0.1:8090/geoserver"), "/geoserver");
});

test("only whole path segments match", () => {
  const toPublic = publicUrls(SETTING);
  assert.equal(toPublic("http://127.0.0.1:8090/geoserver2/wms"), "http://127.0.0.1:8090/geoserver2/wms");
  assert.equal(toPublic("https://maps.example.se/wms"), "https://maps.example.se/wms");
});

test("null passes through; no setting changes nothing", () => {
  assert.equal(publicUrls(SETTING)(null), null);
  const same = publicUrls(undefined);
  assert.equal(same("http://127.0.0.1:8090/geoserver/wms"), "http://127.0.0.1:8090/geoserver/wms");
});

test("several pairs, trailing slashes trimmed", () => {
  const pairs = parsePublicUrls(" http://127.0.0.1:8090/geoserver/=/geoserver/ , http://10.0.0.5/qgis=https://karta.example.se/qgis");
  assert.deepEqual(pairs, [
    ["http://127.0.0.1:8090/geoserver", "/geoserver"],
    ["http://10.0.0.5/qgis", "https://karta.example.se/qgis"],
  ]);
});

test("a malformed pair is refused", () => {
  for (const bad of ["/geoserver", "=/geoserver", "127.0.0.1:8090=/geoserver", "http://a/b=geoserver", "http://a/b=//x"])
    assert.throws(() => parsePublicUrls(bad), /HAJKIGO_PUBLIC_URLS/, bad);
});

test("publicMap will not run without toPublic", () => {
  assert.throws(() => publicMap({ maps: new Map(), layers: new Map() }, "x", null), /toPublic/);
});
