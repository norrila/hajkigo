-- demo_goteborg.sql — a map of real open data, read live from Göteborgs Stad's own services
-- (npm run db:goteborg). Needs db/schema.sql only, not the invented demo data. Re-running replaces it.
--
-- Source: Göteborgs Stad, "Öppna geodata" (https://opengeodata.goteborg.se). Each service's
-- GetCapabilities states Fees "Kostnadsfri" and AccessConstraints "Inga begränsningar (CC0)"
-- (read 2026-12-11). All three services answer in EPSG:3006 and send Access-Control-Allow-Origin: *,
-- which the viewer needs: it asks them from the browser (app/viewer/main.js, buildLayer).
-- If a service drops EPSG:3006 or CORS, its layer stays blank: run test/goteborg.test.mjs.

BEGIN;

DELETE FROM config.map_layer WHERE map_id = 'goteborg';
DELETE FROM config.map WHERE id = 'goteborg';
DELETE FROM config.layer WHERE id IN ('gbg_stadskarta', 'gbg_orto', 'gbg_bebyggelse', 'gbg_adresser', 'gbg_orto_cog');

-- Göteborg's service URLs, named once.
CREATE TEMP TABLE gbg (name text PRIMARY KEY, url text NOT NULL) ON COMMIT DROP;
INSERT INTO gbg VALUES
  ('stadskarta', 'https://opengeodata.goteborg.se/services/stadskarta/wms/v4'),
  ('ortofoto',   'https://opengeodata.goteborg.se/services/ortofoto/wms/v1'),
  ('adresser',   'https://opengeodata.goteborg.se/services/adresser/wfs/v1'),
  -- A 1 km cut of the orthophoto as one cloud-optimised GeoTIFF (tools/static/make_cog.mjs), served as a
  -- plain file by the static demo site; the browser reads it with range requests, no map server.
  ('cog',        'https://norrila.github.io/hajkigo/cog/gbg_orto_centrum.tif');

INSERT INTO config.layer (id, title, kind, url, service_layer, attribution, is_background,
                          search_column, info_columns, info_template, style, min_zoom)
SELECT l.id, l.title, l.kind, gbg.url, l.service_layer, 'Göteborgs Stad, CC0', l.is_background,
       l.search_column, l.info_columns::text[], l.info_template, l.style::jsonb, l.min_zoom
  FROM (VALUES
    ('gbg_stadskarta', 'Stadskarta', 'wms', 'stadskarta', 'stadskarta', true,
     NULL, NULL, NULL, '{}', NULL),
    ('gbg_orto', 'Ortofoto', 'wms', 'ortofoto', 'orto', true,
     NULL, NULL, NULL, '{}', NULL),
    ('gbg_bebyggelse', 'Byggnader', 'wms', 'stadskarta', 'bebyggelse', false,
     NULL, NULL, NULL, '{}', NULL),
    -- 101 872 addresses (numberMatched, 2026-12-11): drawn from view level 10 (4 m/px), the map's opening level,
    -- so they show without zooming in. Measured 2026-12-14 around the opening centre, 1000 × 750 px view:
    -- level 12 567 addresses, 11 1 826, 10 8 642 (about 3 MB of GeoJSON), 9 30 327 (too many to load per view).
    -- Colour: Okabe–Ito vermillion (CVD-safe); Okabe M, Ito K (2008) "Color Universal Design",
    -- https://jfly.uni-koeln.de/color/
    ('gbg_adresser', 'Adresser', 'wfs', 'adresser', 'adresser-v1:adresser', false,
     'adress', '{adress,gatunamn,nummer,littera}', E'## {adress}\n\nGata: {gatunamn}',
     '{"stroke": "#FFFFFF", "fill": "#D55E00", "radius": 4, "width": 1, "shrink_below_zoom": 12}', 10),
    ('gbg_orto_cog', 'Ortofoto centrum (COG)', 'cog', 'cog', NULL, false,
     NULL, NULL, NULL, '{}', NULL)
  ) AS l(id, title, kind, service, service_layer, is_background,
         search_column, info_columns, info_template, style, min_zoom)
  JOIN gbg ON gbg.name = l.service;

-- Göteborg's capabilities mark stadskarta and bebyggelse not queryable: a click must not ask them.
UPDATE config.layer SET queryable = false WHERE id IN ('gbg_stadskarta', 'gbg_bebyggelse');

-- Centre: Göteborg Centralstation area, from WGS84 57.7089 N 11.9746 E to SWEREF 99 TM (proj4).
INSERT INTO config.map (id, title, center_e, center_n, zoom, tools) VALUES
  ('goteborg', 'Göteborg (öppna data)', 319758, 6400326, 10,
   '{search,info,measure,print,sketch,share,position,coordinates}');

INSERT INTO config.map_layer (map_id, layer_id, group_title, sort_order, visible) VALUES
  ('goteborg', 'gbg_stadskarta', NULL, 0, true),
  ('goteborg', 'gbg_orto', NULL, 1, false),
  ('goteborg', 'gbg_bebyggelse', 'Göteborgs Stad', 10, false),
  ('goteborg', 'gbg_orto_cog', 'Göteborgs Stad', 5, true),
  ('goteborg', 'gbg_adresser', 'Göteborgs Stad', 20, true);

COMMIT;
