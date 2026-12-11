# Specifications built against

| What | Document | Version / date | Publisher | URL | Status |
|---|---|---|---|---|---|
| Vector tiles | Mapbox Vector Tile Specification | 2.1 | Mapbox | https://github.com/mapbox/vector-tile-spec/tree/master/2.1 | used through PostGIS `ST_AsMVT`; not re-read for this project |
| Projection | EPSG:3006 SWEREF99 TM | EPSG registry | IOGP | https://epsg.io/3006 | proj4 string in `app/shared/grid.mjs` |
| Tile matrix | Lantmäteriet SWEREF 99 TM WMTS matrix set (4096 m/px at level 0, origin −1 200 000, 8 500 000) | — | Lantmäteriet | — | **unverified, recalled**; check against the service's GetCapabilities before adding a Lantmäteriet layer |
| Accessibility | Lag (2018:1937) om tillgänglighet till digital offentlig service, via EN 301 549 → WCAG 2.1 AA | 2018 | Riksdagen / DIGG | https://www.riksdagen.se/sv/dokument-och-lagar/dokument/svensk-forfattningssamling/lag-20181937-om-tillganglighet-till-digital_sfs-2018-1937/ | target; partly checked 2026-11-13 (`docs/feature-parity.md` gap 8) |
| Accessibility (built to) | Web Content Accessibility Guidelines (WCAG) 2.2 | W3C Recommendation, 2023-10-05 | W3C | https://www.w3.org/TR/WCAG22/ | built to: covers 2.1 AA, which the law asks; contrast checked by `test/contrast.test.mjs` |
| COG | Cloud Optimized GeoTIFF | OGC 21-026, 1.0 | OGC | https://docs.ogc.org/is/21-026/21-026.html | via OpenLayers/geotiff.js; no COG tested yet |
| WMTS | OpenGIS Web Map Tile Service Implementation Standard | 1.0.0, OGC 07-057r7 | OGC | https://portal.ogc.org/files/?artifact_id=35326 | used for the 0.28 mm pixel size and TopLeftCorner axis order in `app/shared/wmts.mjs`; **not re-read, recalled** — GeoWebCache's actual corner order was measured instead |
| Filter | OGC Filter Encoding 2.0 Encoding Standard | 2.0.0, OGC 09-026r2 | OGC | https://docs.ogc.org/is/09-026r2/09-026r2.html | PropertyIsLike for WFS search in `app/shared/wfs.mjs`; **not re-read, recalled**; checked against GeoServer 2.28.6 |
| WFS | OpenGIS Web Feature Service 2.0 Interface Standard | 2.0.0, OGC 09-025r2 | OGC | https://docs.ogc.org/is/09-025r2/09-025r2.html | key-value GetFeature in `app/shared/wfs.mjs`; **not re-read, recalled**; axis order measured on GeoServer 2.28.6 |
| WMS / WFS / WMTS server | GeoServer User Manual (REST API, GeoWebCache REST, security/passwords) | 2.28.x (server 2.28.6) | Open Source Geospatial Foundation | https://docs.geoserver.org/2.28.x/en/user/ | used by `tools/geoserver/`; the OGC standards themselves (WMS 1.3.0, WFS 2.0, WMTS 1.0) not yet re-read for this project |
