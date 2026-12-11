# hajkigo

A fast web map for Swedish municipalities: one Node process serves the map, vector tiles cut by PostGIS,
search and click queries, and an admin page. Built after measuring Hajk (https://github.com/hajkmap/Hajk) and
Origo (https://github.com/origo-map/origo) — see `tools/bench/results/load_bench.csv`.

**Demo**: https://norrila.github.io/hajkigo/ — Göteborgs Stad's open data (CC0) with an orthophoto COG, and an
invented town from PostGIS cut into tiles; a static site with no server (`docs/static-site.md`).

**History**: this repository is a published copy of the project's committed tree, so it starts with a single
commit. Development, since 2026-11-12, happens in a private repository together with the
reference copies of Hajk and Origo used for the benchmarks; each release here is a new commit made from it
(`tools/release/export_public.mjs`).

- **Viewer** (`/`): layers with groups, opacity and legend; search over own layers and WFS sources; click for
  information (own layers, WMS GetFeatureInfo, WFS) with Markdown templates; measure length and area; draw
  (sketch, with GeoJSON, KML and GPX files); print at a chosen scale and paper size; coordinates in SWEREF 99 TM
  and WGS84; share link; own position; printable report. Swedish UI, light and dark theme, keyboard use.
- **Admin** (`/admin`, from the server itself, or through IIS for an admin group: `docs/sign-in.md`): publish PostGIS tables, WMS, WMTS, WFS, XYZ and
  COG as layers (service layers picked from GetCapabilities); build maps from them; tool settings and access groups
  per map, layer and tool.
- **No GeoServer, no tile cache to seed**: vector tiles are made on request and kept in memory; aerial photos
  are served as Cloud-Optimised GeoTIFF straight from any web server.

## Install on Windows (PostgreSQL with PostGIS already installed)

Needs Node.js 22 or newer. In a PowerShell window, from the repository folder (the docs' examples use
`C:\hajkigo` for it):

1. `npm ci` then `npm run build`
2. `node tools\db\new_password.mjs` — makes the app's database password and writes it to `.env` (never shown).
3. As the PostgreSQL administrator (asks for that password):
   `& "C:\Program Files\PostgreSQL\18\bin\psql.exe" -h 127.0.0.1 -U postgres -d postgres -f db\create_database.sql`
   (use your own `psql.exe` path). Creates the role `hajkigo_app` and the database `hajkigo`, nothing else.
4. `npm run db:init` — configuration tables. `npm run db:demo` — optional invented demo data. `npm run db:goteborg` — optional map of
   Göteborgs Stad's open data (CC0), read live from their WMS and WFS (needs internet).
5. `npm start` and open http://127.0.0.1:8080/ (admin: http://127.0.0.1:8080/admin).

Settings (in `.env`): `HAJKIGO_DATABASE_URL`, `HAJKIGO_HOST` (default 127.0.0.1), `HAJKIGO_PORT` (8080),
`HAJKIGO_WORKERS` (server processes, default 1; 4 served about twice the tiles on a 24-core machine, see `app/server/shares.mjs` and `tools/bench/results/tile_load.csv`), `HAJKIGO_TILE_CACHE_MB` (whole server, split
between workers; default 1/16 of RAM, max 512), `HAJKIGO_DB_CONNECTIONS` (whole server, default one per core),
`HAJKIGO_LOG_REQUESTS`, `HAJKIGO_PUBLIC_URLS` (service addresses as the browser sees them behind IIS, see `docs/iis.md`); sign-in and groups: `HAJKIGO_AUTH` and the settings in `docs/sign-in.md`, which also says how to try sign-in
on this machine without IIS (`tools/signin/dev_proxy.mjs`). `npm start` refuses to start if PostgreSQL lacks the free connections it needs.
`npm test` — needs the database with the demo data (`db:demo` and `db:goteborg`) and internet access (Göteborg's services).

Dependencies, and how they compare with Hajk and Origo: `THIRD-PARTY.md`, `docs/dependencies.md`.
A static demo site for GitHub Pages, with no server: `docs/static-site.md`.
Running as a Windows service: `docs/windows-service.md` (WinSW; you download one file, the tool writes its settings). Behind IIS: `docs/iis.md`.

## Layout

- `app/server/` — `start.mjs` (launches `HAJKIGO_WORKERS` `main.mjs` workers, default 1), HTTP server (`main.mjs`),
  shared settings (`shares.mjs`), layer configuration / tile SQL (`layers.mjs`)
- `test/` — `npm test`
- `app/shared/grid.mjs` — the one definition of projection and tile grid
- `app/viewer/`, `app/admin/` — pages; `npm run build` bundles them into `app/dist/`
- `db/` — database setup, schema, demo data
- `site/`, `tools/static/`, `.github/workflows/pages.yml` — the static demo site (`docs/static-site.md`)
- `tools/release/export_public.mjs` — copies the committed tree for the public repository
- `tools/bench/` — page-load benchmark (`load_bench.mjs`), tile load test with simulated users
  (`tile_load.mjs`) and their results; `tools/db/` — database helpers
- `upstream/` — Hajk, Origo and origo-admin, unchanged, for the comparison benchmarks: not in the public
  repository; clone them there to rerun `tools/bench/` and `tools/geoserver/viewers.mjs`
