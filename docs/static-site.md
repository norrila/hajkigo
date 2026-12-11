# The static demo site (GitHub Pages)

A public demo that needs no server: the viewer bundle plus the configuration the server would hand an
anonymous visitor, written to files. The browser draws the layers and searches straight from the public
services, so the site holds no database, no admin page and nothing that could be attacked beyond static files.

## What it can show

Maps made only of public services (WMS, WMTS, WFS, XYZ, COG) over https that send CORS headers and answer in
EPSG:3006. Checked in the browser (2026-12-11): the map, search over WFS sources and the click card; the map
canvas is readable for print. Measure, sketch, share and position ask no server. Own PostGIS
layers do not: they need the server's vector tiles and click answers, and `export_config.mjs` refuses such a map.

The demo map is Göteborgs Stad's open data (`db/demo_goteborg.sql`, CC0), at https://norrila.github.io/hajkigo/.

## Make and check it

1. `npm run db:goteborg` — the map in the local database.
2. `npm run site:export` — writes `site/api/` from the database (refuses PostGIS layers, http, private addresses).
   Commit `site/api/`: the site is built from these files, with no database.
3. `npm run site:build` — the viewer bundle and `site/api/` into `_site/` (git-ignored), addresses made relative,
   the page marked static, the admin page left out.
4. Look at it under a sub-path, as Pages serves it: copy `_site` to `scratch\pages\demo`, then
   `node tools\bench\serve_static.mjs scratch\pages 9967` and open http://127.0.0.1:9967/demo/.

`test/static_site.test.mjs` checks the page rewrite, the refusals and the committed files; `test/goteborg.test.mjs`
checks Göteborg's services still answer.

## Publish

`.github/workflows/pages.yml` builds and deploys `_site/` on every push to `main`. In the repository's
Settings → Pages, set Source to "GitHub Actions" (done for norrila/hajkigo).

The public repository is a copy without development-only files: `node tools/release/export_public.mjs <folder>`
writes the committed tree, leaving out `upstream/` and the AI assistant's settings, ready to commit there.
