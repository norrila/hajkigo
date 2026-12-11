# Third-party software

Everything hajkigo ships, builds with, or needs installed beside it. How this compares with Hajk and
Origo: `docs/dependencies.md`.

## npm packages

Every package in `package-lock.json`, one row each; `test/third-party.test.mjs` fails when one is
missing or its version here is not the installed one. Licence and version from each installed
`package.json`, checked 2026-11-16. Notices: bundled licence comments go to `app/dist/*.LEGAL.txt`
(esbuild `legalComments: "linked"`), served next to the bundle. `npm audit --omit=dev`: 0 advisories
(2026-11-16).

| Package | Version | Licence | Brought in by | Used for |
|---|---|---|---|---|
| ol (OpenLayers) | 10.6.1 | BSD-2-Clause | — | map viewer and admin |
| proj4 | 2.19.10 | MIT | — | SWEREF 99 TM ↔ WGS84 in the browser |
| pg (node-postgres) | 8.16.3 | MIT | — | database access from the server |
| esbuild | 0.25.10 | MIT | — | bundling (build only) |
| @esbuild/<platform> | 0.25.10 | MIT | esbuild | esbuild's binary; only this machine's is installed (here win32-x64); build only |
| @petamoriken/float16 | 3.9.3 | MIT | ol | GeoTIFF 16-bit floats |
| @types/rbush | 4.0.0 | MIT | ol | type declarations only |
| earcut | 3.2.4 | ISC | ol | polygon triangulation (WebGL) |
| geotiff | 2.1.3 | MIT | ol | COG layers (loaded only when a map has one) |
| lerc | 3.0.0 | Apache-2.0 | ol | GeoTIFF LERC |
| pako | 2.2.0 | MIT AND Zlib | ol | GeoTIFF deflate |
| parse-headers | 2.0.6 | MIT | ol | GeoTIFF HTTP range answers |
| pbf | 4.0.1 | BSD-3-Clause | ol | vector tile (MVT) decoding |
| protocol-buffers-schema | 3.6.1 | MIT | ol | part of pbf |
| quick-lru | 6.1.2 | MIT | ol | GeoTIFF block cache |
| quickselect | 3.0.0 | ISC | ol | part of rbush |
| rbush | 4.0.1 | MIT | ol | spatial index |
| resolve-protobuf-schema | 2.1.0 | MIT | ol | part of pbf |
| web-worker | 1.5.0 | Apache-2.0 | ol | GeoTIFF decoding |
| xml-utils | 1.10.2 | CC0-1.0 | ol | GeoTIFF metadata |
| zstddec | 0.1.0 | MIT AND BSD-3-Clause | ol | GeoTIFF zstd |
| mgrs | 1.0.0 | MIT | proj4 | part of proj4 |
| wkt-parser | 1.9.0 | MIT | proj4 | part of proj4 |
| pg-cloudflare | 1.4.1 | MIT | pg | part of pg (Cloudflare sockets; unused here) |
| pg-connection-string | 2.14.1 | MIT | pg | part of pg |
| pg-int8 | 1.0.1 | ISC | pg | part of pg |
| pg-pool | 3.14.0 | MIT | pg | connection pool |
| pg-protocol | 1.16.1 | MIT | pg | part of pg |
| pg-types | 2.2.0 | MIT | pg | part of pg |
| pgpass | 1.0.5 | MIT | pg | part of pg |
| postgres-array | 2.0.0 | MIT | pg | part of pg |
| postgres-bytea | 1.0.1 | MIT | pg | part of pg |
| postgres-date | 1.0.7 | MIT | pg | part of pg |
| postgres-interval | 1.2.0 | MIT | pg | part of pg |
| split2 | 4.2.0 | ISC | pg | part of pgpass |
| xtend | 4.0.2 | MIT | pg | part of postgres-interval |

## Programs installed beside hajkigo

Never shipped or bundled with it: separate programs, reached over HTTP or the PostgreSQL protocol.

| Program | Version (this machine) | Licence | Needed | Used for |
|---|---|---|---|---|
| Node.js | 24.19.0 (`engines`: ≥22) | MIT | yes | runs the server |
| PostgreSQL | 18.6 | PostgreSQL Licence | yes | the hajkigo database |
| PostGIS (with GEOS 3.14.1dev, PROJ 8.2.1) | 3.6.2 | PostGIS GPL-2.0-or-later; GEOS LGPL-2.1; PROJ MIT (recalled, not checked in their files) | yes | vector tiles (`ST_AsMVT`), search, geometry |
| GeoServer (with GeoWebCache) | 2.28.6 | GPL-2.0 (GeoServer: its license/NOTICE.txt, checked); GeoWebCache LGPL-3.0 (recalled, not found in the 2.28.6 zip — unverified) | for WMS/WFS/WMTS layers | WMS/WFS/WMTS for the map, QGIS and outside parties, as in Hajk and Origo installations; see `docs/geoserver.md` |
| Eclipse Temurin JRE | 17.0.21+9 | GPL-2.0 with Classpath Exception | with GeoServer | runs GeoServer |
| WinSW | 2.12.0 (WinSW.NET461.exe) | MIT (its LICENSE.txt at the v2.12.0 tag, checked 2026-11-15) | on a Windows server | runs hajkigo as a Windows service; downloaded by the installer, never in the repository (`docs/windows-service.md`) |
| GDAL | 3.13.3 | MIT (recalled, not checked in its files) | only to remake the demo's COG | `gdal_translate` reads the orthophoto WMS and writes the COG (`tools/static/make_cog.mjs`) |
| IIS URL Rewrite and Application Request Routing | as offered by Microsoft | Microsoft's own licence terms, free download (not checked) | only behind IIS | reverse proxy and HTTPS (`docs/iis.md`) |

## Upstream code

Kept under `upstream/` for reference; not shipped.

| Project | Licence |
|---|---|
| Hajk (hajkmap/Hajk) | MIT |
| Origo (origo-map/origo) | BSD-2-Clause |
| origo-admin (haninge-geodata/origo-admin) | BSD-2-Clause |

## Data

The demo map's background is OpenStreetMap tiles (© OpenStreetMap contributors, ODbL; tiles under the
OSMF tile usage policy — fine for a demo, not for production traffic).

The Göteborg map (`db/demo_goteborg.sql`) reads Göteborgs Stad's open geodata (https://opengeodata.goteborg.se):
each service's capabilities state "Inga begränsningar (CC0)" (read 2026-12-11). `site/cog/gbg_orto_centrum.tif`
is a 1 km cut of their orthophoto made from that service (`tools/static/make_cog.mjs`), shipped on the demo site
under the same CC0 terms; credited on the map as "Göteborgs Stad, CC0".
