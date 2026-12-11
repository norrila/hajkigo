-- demo_data.sql — invented municipal data for trying hajkigo (npm run db:demo).
-- NOTHING here is real: a regular street grid with jittered parcels around an
-- arbitrary point in SWEREF 99 TM (EPSG:3006). It is sized so tile and query
-- speed can be measured on realistic volumes (~40 000 parcels, ~30 000
-- buildings), not to look like any real kommun. Re-running replaces it.
--
-- random() is seeded so every machine gets the same data and the same
-- benchmark numbers mean the same thing.

BEGIN;
SELECT setseed(0.42);

DROP SCHEMA IF EXISTS demo CASCADE;
CREATE SCHEMA demo;

-- Grid parameters, in metres (SWEREF 99 TM units).
CREATE TEMP TABLE p ON COMMIT DROP AS SELECT
  660000.0 AS e0,    -- south-west corner, east
  6578000.0 AS n0,   -- south-west corner, north
  200 AS cols, 200 AS rows,
  60.0 AS cell,      -- parcel pitch
  5 AS block;        -- a street every 5 parcels

-- Parcels (fastigheter): one per grid cell, shrunk and jittered.
CREATE TABLE demo.parcel AS
SELECT row_number() OVER ()::int AS id,
       format('DEMO %s:%s', (c / p.block) * 40 + (r / p.block) + 1, (c % p.block) * p.block + (r % p.block) + 1) AS designation,
       ST_SetSRID(ST_MakeEnvelope(
         p.e0 + c * p.cell + 2 + random() * 3,  p.n0 + r * p.cell + 2 + random() * 3,
         p.e0 + (c + 1) * p.cell - 2 - random() * 3, p.n0 + (r + 1) * p.cell - 2 - random() * 3), 3006)::geometry(Polygon, 3006) AS geom
FROM p, generate_series(0, p.cols - 1) c, generate_series(0, p.rows - 1) r;
ALTER TABLE demo.parcel ADD COLUMN area_m2 int;
UPDATE demo.parcel SET area_m2 = round(ST_Area(geom));

-- Buildings (byggnader): about 80 % of parcels have one, rotated a little.
CREATE TABLE demo.building AS
SELECT row_number() OVER ()::int AS id,
       (ARRAY['Bostad', 'Bostad', 'Bostad', 'Verksamhet', 'Industri', 'Samhällsfunktion', 'Komplementbyggnad'])[1 + floor(random() * 7)::int] AS purpose,
       round((3 + random() * 18)::numeric, 1) AS height_m,
       (1900 + floor(random() * 125))::int AS built_year,
       ST_Rotate(ST_Scale(geom_c, 1, 1), (random() - 0.5) * 0.4, ST_Centroid(geom_c))::geometry(Polygon, 3006) AS geom
FROM (
  SELECT ST_Expand(ST_Centroid(geom), 6 + random() * 10, 5 + random() * 8) AS geom_c
  FROM demo.parcel WHERE random() < 0.8
) b;

-- Streets: lines between blocks, every fifth one a main road.
CREATE TABLE demo.street AS
SELECT row_number() OVER ()::int AS id,
       format('%s %s', CASE WHEN dir = 'e' THEN 'Östra gatan' ELSE 'Norra vägen' END, i) AS name,
       CASE WHEN i % 5 = 0 THEN 'Huvudgata' ELSE 'Lokalgata' END AS class,
       geom::geometry(LineString, 3006) AS geom
FROM p, LATERAL (
  SELECT 'e' AS dir, i, ST_SetSRID(ST_MakeLine(ST_MakePoint(p.e0, p.n0 + i * p.block * p.cell),
                                               ST_MakePoint(p.e0 + p.cols * p.cell, p.n0 + i * p.block * p.cell)), 3006) AS geom
  FROM generate_series(0, p.rows / p.block) i
  UNION ALL
  SELECT 'n', i, ST_SetSRID(ST_MakeLine(ST_MakePoint(p.e0 + i * p.block * p.cell, p.n0),
                                        ST_MakePoint(p.e0 + i * p.block * p.cell, p.n0 + p.rows * p.cell)), 3006)
  FROM generate_series(0, p.cols / p.block) i
) s;

-- Detail plans (detaljplaner): 8 x 8 blocks of 25 x 25 parcels each.
CREATE TABLE demo.detail_plan AS
SELECT row_number() OVER ()::int AS id,
       format('DP-%s', 1960 + (i * 8 + j)) AS plan_id,
       (ARRAY['Bostäder', 'Verksamheter', 'Blandad bebyggelse', 'Natur', 'Skola'])[1 + floor(random() * 5)::int] AS land_use,
       make_date(1960 + (i * 8 + j), 1 + floor(random() * 12)::int, 1) AS adopted,
       ST_SetSRID(ST_MakeEnvelope(p.e0 + i * 25 * p.cell, p.n0 + j * 25 * p.cell,
                                  p.e0 + (i + 1) * 25 * p.cell, p.n0 + (j + 1) * 25 * p.cell), 3006)::geometry(Polygon, 3006) AS geom
FROM p, generate_series(0, 7) i, generate_series(0, 7) j;

-- Points of interest: schools, preschools, libraries.
CREATE TABLE demo.poi AS
SELECT row_number() OVER ()::int AS id,
       kind, format('%s %s', kind, n) AS name,
       ST_SetSRID(ST_MakePoint(p.e0 + random() * p.cols * p.cell, p.n0 + random() * p.rows * p.cell), 3006)::geometry(Point, 3006) AS geom
FROM p, (SELECT (ARRAY['Skola', 'Förskola', 'Bibliotek', 'Vårdcentral'])[1 + floor(random() * 4)::int] AS kind, n
         FROM generate_series(1, 300) n) k;

ALTER TABLE demo.parcel ADD PRIMARY KEY (id);
ALTER TABLE demo.building ADD PRIMARY KEY (id);
ALTER TABLE demo.street ADD PRIMARY KEY (id);
ALTER TABLE demo.detail_plan ADD PRIMARY KEY (id);
ALTER TABLE demo.poi ADD PRIMARY KEY (id);
CREATE INDEX ON demo.parcel USING gist (geom);
CREATE INDEX ON demo.building USING gist (geom);
CREATE INDEX ON demo.street USING gist (geom);
CREATE INDEX ON demo.detail_plan USING gist (geom);
CREATE INDEX ON demo.poi USING gist (geom);
-- Text search on designations and names (the search box uses ILIKE prefix).
CREATE INDEX ON demo.parcel (lower(designation) text_pattern_ops);
CREATE INDEX ON demo.poi (lower(name) text_pattern_ops);
CREATE INDEX ON demo.street (lower(name) text_pattern_ops);
ANALYZE demo.parcel, demo.building, demo.street, demo.detail_plan, demo.poi;

-- Publish them: layers and one map. Colours are Okabe–Ito (CVD-safe):
-- Okabe M, Ito K (2008) "Color Universal Design", https://jfly.uni-koeln.de/color/
DELETE FROM config.map_layer WHERE map_id IN ('demo', 'intern');
DELETE FROM config.map WHERE id IN ('demo', 'intern');
DELETE FROM config.user_group WHERE user_name IN ('anna', 'per');
DELETE FROM config.layer WHERE id IN ('osm', 'parcel', 'building', 'street', 'detail_plan', 'poi');

INSERT INTO config.layer (id, title, kind, url, attribution, is_background) VALUES
  ('osm', 'OpenStreetMap', 'xyz', 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
   '© OpenStreetMap contributors', true);

INSERT INTO config.layer (id, title, kind, source_schema, source_table, geom_column, id_column,
                          info_columns, search_column, style, min_zoom) VALUES
  ('detail_plan', 'Detaljplaner', 'postgis', 'demo', 'detail_plan', 'geom', 'id',
   '{plan_id,land_use,adopted}', NULL,
   '{"stroke": "#CC79A7", "fill": "#CC79A71A", "width": 2}', NULL),
  ('parcel', 'Fastigheter', 'postgis', 'demo', 'parcel', 'geom', 'id',
   '{designation,area_m2}', 'designation',
   '{"stroke": "#E69F00", "fill": "#00000000", "width": 1, "label": "designation", "label_min_zoom": 11}', 8),
  ('building', 'Byggnader', 'postgis', 'demo', 'building', 'geom', 'id',
   '{purpose,height_m,built_year}', NULL,
   '{"stroke": "#555555", "fill": "#999999", "width": 0.5}', 8),
  ('street', 'Gator', 'postgis', 'demo', 'street', 'geom', 'id',
   '{name,class}', 'name',
   '{"stroke": "#0072B2", "width": 2}', NULL),
  ('poi', 'Skolor och service', 'postgis', 'demo', 'poi', 'geom', 'id',
   '{name,kind}', 'name',
   '{"stroke": "#FFFFFF", "fill": "#009E73", "radius": 5, "width": 1.5}', NULL);

-- One click template, to show the feature (Markdown with {column}, as Hajk's infobox).
UPDATE config.layer SET info_template = E'## {designation}

- Area: **{area_m2}** m²'
 WHERE id = 'parcel';

INSERT INTO config.map (id, title, center_e, center_n, zoom, tools) VALUES
  ('demo', 'Demokommun', 666000, 6584000, 9,'{search,info,measure,report,share,position,coordinates}');

INSERT INTO config.map_layer (map_id, layer_id, group_title, sort_order, visible) VALUES
  ('demo', 'osm', NULL, 0, true),
  ('demo', 'detail_plan', 'Planering', 10, false),
  ('demo', 'parcel', 'Fastigheter och byggnader', 20, true),
  ('demo', 'building', 'Fastigheter och byggnader', 30, true),
  ('demo', 'street', 'Kommunikation', 40, true),
  ('demo', 'poi', 'Service', 50, true);

-- Sign-in demo (docs/sign-in.md; try it with tools/signin/dev_proxy.mjs): detail plans are for
-- the plan group only, an internal map for plan, its print tool for gis-admin; anna is a planner,
-- per a GIS administrator (HAJKIGO_ADMIN_GROUPS=gis-admin opens the admin to him).
UPDATE config.layer SET groups = '{plan}' WHERE id = 'detail_plan';
INSERT INTO config.map (id, title, center_e, center_n, zoom, tools, groups, tool_groups) VALUES
  ('intern', 'Plankarta (intern)', 666000, 6584000, 9, '{search,info,measure,print,sketch,share}',
   '{plan}', '{"print": ["gis-admin"]}');
INSERT INTO config.map_layer (map_id, layer_id, group_title, sort_order, visible) VALUES
  ('intern', 'osm', NULL, 0, true),
  ('intern', 'detail_plan', 'Planering', 10, true),
  ('intern', 'parcel', 'Fastigheter och byggnader', 20, true),
  ('intern', 'building', 'Fastigheter och byggnader', 30, false);
INSERT INTO config.user_group (user_name, group_name) VALUES
  ('anna', 'plan'), ('per', 'plan'), ('per', 'gis-admin');

COMMIT;
