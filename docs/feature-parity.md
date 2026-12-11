# Feature parity: Hajk, Origo, hajkigo

Inventory 2026-11-13, from the code under `upstream/` (Hajk `apps/client/src/plugins`, `controls`, `components`,
`models`; Hajk admin `apps/admin/src/views`; Origo `src/controls`, `src/layer`, `src/*.js`) and hajkigo `app/`.
Taken from folder and file names plus a look inside where the name was unclear: **a "yes" means the code is
there, not that it was run here**, unless the last column says so. Hajk's plugins are each switched on per map
in its admin; Origo's controls per map in its JSON.

Key: **yes** · **part** (some of it; the note says what is missing) · **—** none.
Priority for hajkigo: **A** needed for the workflows both upstreams serve (project decision, 2026-11-13);
**B** in one upstream and common in municipal maps; **C** specialised, ask which municipalities use it.

## Map and layers

| Capability | Hajk | Origo | hajkigo | Pri. |
|---|---|---|---|---|
| Layer list: groups, on/off, opacity | yes (`LayerSwitcher`) | yes (`legend`) | yes (`renderLayerList`) | — |
| Background map switch | yes | yes | yes | — |
| Legend images from WMS (GetLegendGraphic) | yes | yes | yes: WMS layers from GetLegendGraphic, own layers from their styles (2026-11-13) | — |
| Layer information (abstract, links) | yes (`LayerInfo`) | yes (legend layer info) | — | B |
| Layer types | WMS, WMTS, WFS vector | 21: WMS, WMTS, WFS, GeoJSON, KML, GPX, TopoJSON, vector tiles, COG, ArcGIS (3 kinds), XYZ, OSM, image… | PostGIS (own vector tiles), WMS, WMTS (matrix read once by the admin, stored), WFS (drawn in the browser, click info), XYZ, COG; checked against GeoServer 2026-11-13 | B: GeoJSON, KML, GPX, ArcGIS |
| Several maps, switch in the page | yes (`MapSwitcher`) | — (one JSON per page) | part: `?map=` only | B |
| Zoom, home, scale line, rotate | yes | yes | zoom, scale line; no home or rotate | B |
| Scale picker (type 1:2000) | — | yes (`scalepicker`) | — | B |
| Coordinates shown / entered / transformed | yes (`Coordinates`, CRS transform) | yes (`position`) | shown only | B |
| Geolocation | yes (`Location`) | yes (`geoposition`) | yes (`position`) | — |
| Bookmarks | yes | yes | — | B |
| Share link (view and layers in the URL) | yes (`Anchor`) | yes (`sharemap`, `permalink`) | yes (`share`, URL hash) | — |
| Time slider (WMS TIME) | yes (`TimeSlider`) | — | — | C |
| Layer swipe / compare | yes (`LayerComparer`) | — | — | C |
| Fullscreen | — | yes | — | B |
| Splash / start information / announcements | yes (`Introduction`, `InfoDialog`, `Announcement`) | yes (`splash`, `about`) | — | B |
| Light and dark theme | yes (`ThemeToggler`) | — | yes | — |
| Languages | Swedish | yes (`localization`) | Swedish, one file to add more (`i18n.js`) | — |
| Screen-reader shortcuts | yes (`SrShortcuts`) | — | not checked | A (accessibility law) |

## Click, search, select

| Capability | Hajk | Origo | hajkigo | Pri. |
|---|---|---|---|---|
| Click for information on WMS layers (GetFeatureInfo) | yes, checked against GeoServer | yes, checked against GeoServer | yes, GeoJSON answers only; checked against GeoServer (2026-11-13); only layers marked queryable are asked, set from the capabilities (2026-12-11) | — |
| Information templates (Markdown/HTML per layer) | yes | yes (`featureinfotemplates`) | yes: Hajk's Markdown with `{column}` per layer, PostGIS and WMS (`app/shared/template.mjs`, 2026-11-13); not Hajk's `{col|filter()}` or `{{if}}`, nor HTML | — |
| Search | yes: WFS sources, as-you-type, in visible layers, by drawn area; checked against GeoServer | yes, but needs a search service (none in the repo) | own PostGIS layers and WFS sources (a WFS layer, or a WMS layer with a search WFS as in Hajk), as-you-type, standard FES 2.0 filter; checked against GeoServer 2026-11-13 | — |
| Select by area / several features | yes (search tools) | yes (`selectionmanager`) | — | B |
| Export results (Excel/CSV) | yes (search results) | yes (`infowindow_exporthandler`) | part: printable report with attribute tables | B |
| Buffer | yes | — | — | C |
| Routing, Street View (Google services) | yes | — | — | C |
| Property and resident registers (FIR, KIR, `PropertyChecker`) | yes; handles personal identity numbers | — | — | C, needs sign-in and a GDPR decision first |

## Draw, measure, edit

| Capability | Hajk | Origo | hajkigo | Pri. |
|---|---|---|---|---|
| Measure length and area | yes (`Measurer`) | yes (`measure`) | yes | — |
| Draw with styles, text | yes (`Sketch`) | yes (`draw`) | yes: point, line, area, circle, rectangle, text; six Okabe–Ito colours with names; change shape, move, remove; kept per map in the browser, as Hajk; goes into prints (2026-11-13) | A |
| Import/export KML, GPX, GeoJSON drawings | yes (`Sketch`, KML/GPX models) | yes (`draganddrop`) | part: GeoJSON, KML and GPX, save and open; GPX leaves areas out, as Hajk (2026-11-14); no drag and drop | B |
| Edit data (WFS-T) | yes (`Edit`) | yes (`editor`) | — | B |
| Citizen feedback ("Tyck till") | yes (`Collector`) | — | — | C |

## Output

| Capability | Hajk | Origo | hajkigo | Pri. |
|---|---|---|---|---|
| Print to PDF: paper size, scale, title, legend | yes (`Print`) | yes (`print`) | yes: A4/A3, orientation, Hajk's default scales and dpi, title, frame on the map, scale bar, attributions; PDF through the browser's print dialog; a legend box on the sheet (visible layers, swatch or service legend), on by default as Origo (2026-11-14) | — |
| Download data by area (GeoSuite, FME Server) | yes (`GeosuiteExport`, `FmeServer`) | — | — | C |
| Offline use | — | yes (`offline`) | — | C |
| Documents / stories beside the map | yes (`DocumentHandler`, `Informative`) | — | — | C |

## Administration and platform

| Capability | Hajk | Origo | hajkigo | Pri. |
|---|---|---|---|---|
| Admin console | yes: layers, map tree, tools, search, documents (legacy Backbone/MUI) | not in the viewer; separate `origo-admin` (Next.js, MongoDB, OIDC, Docker; main marked unstable) | yes: layers, maps, tool settings (`app/admin`); a layer is picked from the service's GetCapabilities (WMS, WMTS, WFS), read through the server as Hajk's layer manager does (2026-11-15) | — |
| Sign-in, access per map/layer/tool | yes (Active Directory groups) | — (via origo-admin's IdP) | yes: trusted header from IIS, groups from the header or `config.user_group`, enforced on tiles, click, search and report; no LDAP lookup yet (`docs/sign-in.md`, 2026-11-16) | A |
| Proxy for services needing auth/CORS | yes | — | part: own server; not a general proxy | B |
| Plugin mechanism | yes | yes (separate repos) | — | B |
| Analytics (Matomo, Plausible) | yes | — | — | C |
| Cookie notice | yes | — | — (sets no cookies) | — |
| Windows service install | — | — | yes: WinSW v2.12.0, settings written by `tools/service/service.mjs`, restart on failure, rolling logs, clean stop within WinSW's 15 s (`docs/windows-service.md`, 2026-11-15); not yet installed on a real server | A |
| Static site, no server (GitHub Pages) | — | yes (a JSON config beside the page) | yes: public services, own PostGIS layers cut into tiles with click and search, COG files (`docs/static-site.md`, 2026-12-11) | — |
| Behind IIS (reverse proxy, HTTPS) | yes: its AD sign-in expects IIS in front (`backend/.env.example`) | not checked | guide: `docs/iis.md` (ARR and URL Rewrite, own site at the root, admin closed through the proxy); not tried on a real IIS | A |

## What hajkigo has that the others lack

- Its own vector tiles straight from PostGIS, cached, with a worker pool (`app/server`).
- A public demo on Göteborgs Stad's open data: https://norrila.github.io/hajkigo/ (2026-12-11).
- 139 kB of JavaScript against 1642 (Hajk) and 761 kB (Origo); first map 81 ms against 369 and 360 ms (`tools/bench/results/load_bench.csv`, the test machine, 2026-11-12).

## Gaps that block the shared workflows (priority A)

1. ~~Click for information on WMS layers; Markdown templates~~ (done 2026-11-13; Hajk's filters and conditionals not yet).
2. ~~WMTS and WFS layer types; WMS legend images~~ (done 2026-11-13; click info on a WMTS layer through its click WMS, `info_url`, as Origo's featureinfoLayer).
3. ~~Search over WFS sources (as Hajk)~~ (done 2026-11-13; one column per layer, Hajk allows several).
4. ~~Print to PDF at a chosen scale and paper size~~ (done 2026-11-13; legend on the sheet 2026-11-14; scales and dpi are
   Hajk's defaults unless the map's tool options say otherwise).
5. ~~Drawing (Sketch)~~ (done 2026-11-13; GPX 2026-11-14; no undo of a removal, no per-feature line width).
6. Sign-in with access per map, layer and tool — built 2026-11-16 (`docs/sign-in.md`); open: LDAP groups, GeoServer layer security.
7. ~~Admin for search and tool settings~~ (done 2026-11-13: per map, print scales and dpi, search hits and minimum
   characters, checked on save in `app/shared/tooloptions.mjs`; search column and layers were already in the layer form).
8. Accessibility checked against the Swedish accessibility law for public websites (DOS-lagen, Lag (2018:1937)) — WCAG
   level to be taken from the law's referenced standard, not checked here.
   Partly done 2026-11-13: contrast of every token pair, both themes (`test/contrast.test.mjs`; button and input edges
   raised to 3:1 with `--control-border`); the map takes keyboard focus (arrows pan, + and − zoom, Enter asks for
   information at the marked centre); Escape closes the side panel; focus moves into a panel opened from the toolbar and
   back to its button. Checked by script: `lang`, one `h1`, `main`, a name on every button and input, no image without
   `alt`. Not done: a screen-reader run (NVDA), the admin by keyboard, drawing a sketch without a mouse (Hajk cannot
   either). The accessibility statement (tillgänglighetsredogörelse) the law asks of the site is linked from the
   viewer's footer when the map has its address (admin, map form; http(s) only).
