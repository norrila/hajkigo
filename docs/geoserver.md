# GeoServer beside hajkigo

Decision 2026-11-13: hajkigo fits the workflows Hajk and Origo already serve — layers published
as WMS, WFS and cached WMTS by GeoServer with GeoWebCache, read by QGIS and outside parties — and improves
only where measurement shows those two are slow. GeoServer is not reimplemented.

GeoServer is GPL-2.0. It runs as its own program, talked to over HTTP; hajkigo never ships, bundles or links
it (`THIRD-PARTY.md`).

Paths below under `upstream/` are the reference copies of Hajk and Origo, kept in the development repository
only; to rerun those steps, clone them there (README, Layout).

## The comparison install

| Part | Where | Version | Source, checksum checked |
|---|---|---|---|
| Java | `C:\hajkigo-geoserver\jre17` | Eclipse Temurin JRE 17.0.21+9 | api.adoptium.net, SHA-256 `fe4656bd…d117` |
| GeoServer | `C:\hajkigo-geoserver\geoserver` | 2.28.6 platform-independent binary | SourceForge `GeoServer/2.28.6`, MD5 `521955c9…95ea1` |

2.28.x rather than 3.0.x: the 2.x line is what municipal Hajk/Origo installations run today.
Default heap (a quarter of RAM) and default data directory with its sample workspaces left in place.

Set up with:

1. `node tools/geoserver/configure.mjs C:\hajkigo-geoserver\geoserver` — listen on 127.0.0.1:8090
   (8085 is reserved by Windows on the test machine), random admin password into `.env` and `users.xml`. Nobody sees it.
   Also turns on CORS (GET, HEAD, OPTIONS, POST; credentials off) with the Jetty filter GeoServer ships
   commented out in `WEB-INF/web.xml`, so viewers on other ports can draw its tiles and Hajk can POST its WFS
   searches. Writes still need the admin role (`layers.properties`, `rest.properties`). Credentials are off
   because the filter's default echoed any origin with `Allow-Credentials: true` (seen 2026-11-13), which let any
   page read GeoServer with a signed-in admin's cookie. Safe to run again.
   **Known gap:** until GeoServer saves its users again, `users.xml` holds the password as `plain:…`;
   the file is outside the repository and the server listens only on 127.0.0.1.
2. Start (from the GeoServer folder):
   `..\jre17\bin\java.exe -DGEOSERVER_DATA_DIR=data_dir -Djetty.base=. -jar start.jar`
3. `node tools/geoserver/publish.mjs` — workspace `hajkigo`, PostGIS store on the `hajkigo` database
   (schema `demo`, login from `HAJKIGO_DATABASE_URL`), one layer per table, and two GeoWebCache gridsets
   from `app/shared/grid.mjs`: `hajkigo_3006` (512 px tiles, hajkigo's tile grid) and `hajkigo_3006_256`
   (256 px tiles on the view resolutions, the OpenLayers default tile size Hajk and Origo use). Safe to run again.
4. `node tools/geoserver/viewers.mjs` (hajkigo running) — the same layers in all three viewers, as tiled
   WMS from GeoWebCache's WMS endpoint, no background map:
   - hajkigo: map `geoserver` with layers `gs_<id>`, at `http://127.0.0.1:8080/?map=geoserver`;
   - Hajk: a run folder `scratch\hajk-geoserver` (App_Data, `.env` with port 3003, its own copy of the client
     whose `appConfig.json` has `mapserviceBase` `/api/v2` — the stock `""` makes the client skip the backend;
     the map config turns the cookie notice off, as it covers the map and blocks clicks in every fresh browser).
     Start: `cd C:\hajkigo\scratch\hajk-geoserver` then
     `node C:\hajkigo\upstream\hajk\apps\backend\server\index.js`; open `http://127.0.0.1:3003/?m=geoserver`;
   - Origo: `upstream/origo/build/geoserver.html` and `.json` (git-ignored build), at
     `http://127.0.0.1:9966/geoserver.html` (`node tools/bench/serve_static.mjs upstream/origo/build 9966`).

Two settings every viewer needs against GeoWebCache's WMS endpoint (found 2026-11-13, GeoServer 2.28.6):
- **WMS 1.1.1**: a 1.3.0 request (OpenLayers' default) gets "400: No SRS specified".
- **Tiles of exactly the gridset's size**: Hajk's per-layer "hidpi" (on by default) asks for 256 × pixel
  ratio px on a high-density screen, which GWC refuses ("400: The requested tile dimensions 320x320 do not
  match those of the grid"); viewers.mjs turns it off. Origo and hajkigo set no `serverType`, so OpenLayers
  never scales their tiles.

Checked 2026-11-13 in the app's browser (pixel ratio 1.25): all three draw the layers, and a sampled tile
from each answers `geowebcache-cache-result: HIT` on its gridset. Hajk's click (GetFeatureInfo through GWC) and
search (WFS POST) and Origo's click work against GeoServer. Not checked: Origo search (it needs a search
service), styles (GeoServer's defaults in all three).

**hajkigo's viewer clicks WMS layers too (2026-11-13)**: one GetFeatureInfo per visible WMS overlay marked queryable
(the capabilities' `queryable`, set by the admin's layer picker since 2026-12-11),
`INFO_FORMAT=application/json`, `FEATURE_COUNT=10`, beside `/api/info` for its own PostGIS layers
(`app/shared/featureinfo.mjs`; the admin's "Kolumner vid klick" picks and orders the columns). On 2026-11-13 it
searched only its own PostGIS layers, so its search below is on map `demo`; WFS search followed the same day.

**GeoServer's first WFS XML request after it starts took 10.7 s** (Hajk's first search): the log shows it
resolving the hostname of every local network interface first. Later ones took 21–33 ms.

## Click and search in the browser

`tools/bench/interact_bench.mjs`, the test machine, headless Chrome, 2026-11-13, 5 runs each after one unrecorded run,
medians; the click is in the middle of each viewer's start view, the search types "DEMO 85" and waits for
"DEMO 85:1" on the page. Rows in `tools/bench/results/interact_bench.csv`.

| Viewer | click ms | click requests | search ms (shown) | search ms (requests) | search requests |
|---|---|---|---|---|---|
| hajkigo (`demo`, own server) | 271 | 1 | 221 | 3 | 1 |
| hajkigo on GeoServer (`geoserver`, WMS GetFeatureInfo; second run, same day) | 274 | 4 | — | — | — |
| hajkigo on `click` instead of `singleclick` (third run): `demo` / `geoserver` | 13 / 21 | 1 / 4 | 223 | 5 | 1 |
| Hajk on GeoServer | 282 | 4 | 367 | 37 | 3 |
| Origo on GeoServer | 18 | 2 | — | — | — |

What the user waits for is mostly the viewers' own delays, not the services:
- hajkigo and Hajk click on OpenLayers' `singleclick`, which waits about 250 ms to rule out a double click;
  Origo uses `click` (`upstream/origo/src/featureinfo.js`, `clickEvent = 'click'`) and answers in 18 ms.
- hajkigo waits 200 ms after typing (`SEARCH_DELAY_MS`), then its search takes 3 ms; Hajk's three WFS
  requests (one per layer) take 37 ms together.


Endpoints: `http://127.0.0.1:8090/geoserver/hajkigo/wms`, `…/hajkigo/wfs`, `…/gwc/service/wmts`,
`…/gwc/service/wms`.

Not done yet: a Windows service, a read-only database role for GeoServer (it uses `hajkigo_app`), layer
styles (GeoServer's defaults), listening beyond 127.0.0.1.
