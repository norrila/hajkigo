# The static demo site (GitHub Pages)

A public demo that needs no server: the viewer bundle plus what the server would hand an anonymous visitor,
written to files. The site holds no database, no admin page and nothing that could be attacked beyond static files.

## What it can show

- **Public services** (WMS, WMTS, WFS, XYZ) over https that send CORS headers and answer in EPSG:3006. The
  browser asks them itself, and searches WFS sources itself.
- **Own PostGIS layers**, cut once into vector tiles (`site/tiles/<layer>/<z>/<x>/<y>.pbf`, levels up to 13,
  1 m per pixel; the viewer over-zooms past it). Every tile inside the layer's extent is a file, a blank one
  empty, and the viewer asks for none outside it, so a visitor's console shows no 404s. Each tile carries the layer's click columns, so a click is
  answered from the tile, and a searchable layer gets an index file (`site/api/search/<layer>.json`, a prefix
  match as the server's). A search hit zooms to the feature's box; it has no outline.
- **COG** (cloud-optimised GeoTIFF) files placed in `site/`: the browser reads only the byte ranges it needs,
  with no map server. The Göteborg map shows a 1 km cut of the city's orthophoto this way
  (`site/cog/gbg_orto_centrum.tif`, 0.25 m, 5.0 MB, made by `tools/static/make_cog.mjs`).

Checked in the browser (2026-12-11): the map, search, the click card, the COG down to 0.25 m. Measure, sketch,
share, print and position ask no server. Layers closed to anonymous visitors are not exported.

The demo is at https://norrila.github.io/hajkigo/: Göteborgs Stad's open data (`db/demo_goteborg.sql`, CC0) and the
invented demo town (`db/demo_data.sql`).

## Make and check it

1. `npm run db:goteborg` — the Göteborg map in the local database (`npm run db:demo`, `db/demo_data.sql`, for the demo town).
2. `npm run site:export` — writes `site/api/` and `site/tiles/` from the database. It refuses http, private
   addresses and closed maps. Commit them: the site is built from these files, with no database.
3. Only to remake the COG: `node tools/static/make_cog.mjs <path to gdal_translate.exe>`, then commit `site/cog/`.
4. `npm run site:build` — the viewer bundle and `site/` into `_site/` (git-ignored), addresses made relative,
   the page marked static, the admin page left out.
5. Look at it under a sub-path, as Pages serves it: copy `_site` to a folder `demo` inside any empty folder (here
   `scratch\pages`, git-ignored), then `node tools\bench\serve_static.mjs scratch\pages 9967` and open
   http://127.0.0.1:9967/demo/. That server answers
   byte ranges as Pages does. The Göteborg COG layer points at the Pages copy, so before it is published,
   change its `url` in the scratch copy's `api/maps/goteborg.json` to `cog/gbg_orto_centrum.tif`.

`test/static_site.test.mjs` checks the page rewrite, the refusals, the committed files (a COG layer's file is
there and is a COG) and the local server's byte ranges; `test/goteborg.test.mjs` checks Göteborg's services
still answer.

## Who can read a COG

The viewer reads a COG straight from the browser (OpenLayers' GeoTIFF source: HTTP range requests); neither
hajkigo's server nor GeoServer is in between. So whoever can fetch the file's address can read all of it.

- **Open data**: any static host that answers range requests (206) and, on another site, sends CORS headers.
  GitHub Pages does both (checked 2026-12-11 on this site).
- **Restricted data**: serve the files from IIS on the same site as hajkigo, behind the same sign-in as the
  map, so the browser sends its sign-in with each range request and needs no CORS. IIS's static file handler
  answers range requests itself (not yet checked on the test machine). hajkigo's layer groups hide a layer's
  configuration only, not a file's address: the file host must refuse visitors outside the group.
  No reverse proxy to a separate server is needed for files IIS can read from disk (`docs/iis.md`, "COG files").
- **Not from hajkigo's own server**: it serves the pages and its API, and answers no byte ranges, so a COG
  layer's `url` always points at a file host.

## Known limits

- A search hit from an index file zooms to the feature's box and shows its card, but draws no outline: the
  index holds boxes, not geometries, to stay small.
- The Göteborg COG layer reads from the published site (`PAGES_URL` in `tools/static/export_site.mjs`), so it is
  blank until the site is pushed, and a fork's site still reads this one's file.
- Göteborg's address WFS returns some points up to 46.4 m outside the box asked for (86 of 1 085, measured
  2026-12-11); the viewer draws them, and `test/goteborg.test.mjs` allows 100 m.
- Tiles are cut to level 13 (1 m per pixel) and enlarged past it: fine lines stay sharp to the last view
  level, but a layer whose detail needs more than 12.5 cm steps would need a deeper cut (four times the files
  per level).

## Publish

`.github/workflows/pages.yml` builds and deploys `_site/` on every push to `main`. In the repository's
Settings → Pages, set Source to "GitHub Actions" (done for norrila/hajkigo).

The public repository is a copy without development-only files: `node tools/release/export_public.mjs <folder>`
writes the committed tree, leaving out `upstream/` and the AI assistant's settings, ready to commit there.
