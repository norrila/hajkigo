-- schema.sql — hajkigo's configuration tables, run by hajkigo_app (npm run db:init).
-- Safe to run again: every statement is IF NOT EXISTS.
--
-- config.layer   one row per layer the admin has published: where its data is
--                (a PostGIS table, a WMS/WMTS/XYZ service or a COG file), how
--                it is drawn, what is searchable.
-- config.map     one row per map (a kommun can have several: public, internal…)
-- config.map_layer which layers a map shows, in which group and order.
--
-- Coordinates: every map in the prototype uses SWEREF 99 TM (EPSG:3006), the
-- national projection Swedish municipal data is delivered in. Data tables may
-- be in any SRID; tiles are cut in 3006 (see app/shared/grid.mjs).

CREATE SCHEMA IF NOT EXISTS config;

CREATE TABLE IF NOT EXISTS config.layer (
  id            text PRIMARY KEY CHECK (id ~ '^[a-z0-9_-]{1,64}$'),
  title         text NOT NULL,
  kind          text NOT NULL CHECK (kind IN ('postgis', 'wms', 'wmts', 'wfs', 'xyz', 'cog')),
  -- kind = postgis
  source_schema text,
  source_table  text,
  geom_column   text,
  id_column     text,
  -- columns shown on click and in reports; NULL = all non-geometry columns
  info_columns  text[],
  -- card shown on click: Markdown with {column} placeholders (Hajk's infobox syntax,
  -- app/shared/template.mjs); NULL = a table of info_columns
  info_template text,
  -- column searched by the search box; NULL = not searchable
  search_column text,
  -- WFS searched for a WMS layer (Hajk's "search source"); a WFS layer searches its own url
  search_url    text,
  -- kind = wms / wmts / wfs / xyz / cog
  url           text,
  service_layer text,
  -- kind = wmts: the tile matrix read once from GetCapabilities by the admin (app/shared/wmts.mjs)
  tile_matrix   jsonb,
  -- drawing: { "stroke": "#0072B2", "fill": "#0072B233", "width": 1, "radius": 4, "label": "column" }
  style         jsonb NOT NULL DEFAULT '{}',
  attribution   text,
  min_zoom      int,
  max_zoom      int,
  is_background boolean NOT NULL DEFAULT false,
  CHECK (kind <> 'postgis' OR (source_schema IS NOT NULL AND source_table IS NOT NULL
                               AND geom_column IS NOT NULL AND id_column IS NOT NULL)),
  CHECK (kind = 'postgis' OR url IS NOT NULL),
  CONSTRAINT layer_wmts_matrix CHECK (kind <> 'wmts' OR tile_matrix IS NOT NULL),
  CONSTRAINT layer_search_source CHECK (search_column IS NULL OR kind IN ('postgis', 'wfs') OR search_url IS NOT NULL)
);

-- Columns added after a database was first made: CREATE TABLE IF NOT EXISTS leaves an
-- existing table as it is, so each later column is added here too (re-run safe).
ALTER TABLE config.layer ADD COLUMN IF NOT EXISTS info_template text;
ALTER TABLE config.layer ADD COLUMN IF NOT EXISTS tile_matrix jsonb;
ALTER TABLE config.layer ADD COLUMN IF NOT EXISTS search_url text;
-- kind = wmts: the WMS asked for click information, with the same service_layer name, since WMTS
-- tiles carry no features. Origo does it with a separate layer (featureinfoLayer,
-- upstream/origo/src/getfeatureinfo.js); a URL beside the layer is the same idea as search_url.
ALTER TABLE config.layer ADD COLUMN IF NOT EXISTS info_url text;
-- Who may see the layer: group names; empty = everyone (Hajk's visibleForGroups). app/server/access.mjs.
ALTER TABLE config.layer ADD COLUMN IF NOT EXISTS groups text[] NOT NULL DEFAULT '{}';
-- kind = wms: whether the service answers GetFeatureInfo for this layer (the capabilities'
-- queryable attribute, as Hajk's layer manager stores it); false = the viewer does not ask on click.
ALTER TABLE config.layer ADD COLUMN IF NOT EXISTS queryable boolean NOT NULL DEFAULT true;
ALTER TABLE config.layer DROP CONSTRAINT IF EXISTS layer_info_url;
ALTER TABLE config.layer ADD CONSTRAINT layer_info_url CHECK (info_url IS NULL OR kind = 'wmts');
ALTER TABLE config.layer DROP CONSTRAINT IF EXISTS layer_search_source;
ALTER TABLE config.layer ADD CONSTRAINT layer_search_source CHECK (search_column IS NULL OR kind IN ('postgis', 'wfs') OR search_url IS NOT NULL);
ALTER TABLE config.layer DROP CONSTRAINT IF EXISTS layer_kind_check;
ALTER TABLE config.layer ADD CONSTRAINT layer_kind_check CHECK (kind IN ('postgis', 'wms', 'wmts', 'wfs', 'xyz', 'cog'));
ALTER TABLE config.layer DROP CONSTRAINT IF EXISTS layer_wmts_matrix;
ALTER TABLE config.layer ADD CONSTRAINT layer_wmts_matrix CHECK (kind <> 'wmts' OR tile_matrix IS NOT NULL);

CREATE TABLE IF NOT EXISTS config.map (
  id          text PRIMARY KEY CHECK (id ~ '^[a-z0-9_-]{1,64}$'),
  title       text NOT NULL,
  -- start view in EPSG:3006
  center_e    double precision NOT NULL,
  center_n    double precision NOT NULL,
  zoom        double precision NOT NULL,
  -- tools turned on for this map, e.g. {search, info, measure, report, share, position}
  tools       text[] NOT NULL DEFAULT '{}'
);
-- Settings for the map's tools, only what differs from the defaults: {"print": {"scales": [...]}}.
-- What may be set, with defaults and limits: app/shared/tooloptions.mjs.
ALTER TABLE config.map ADD COLUMN IF NOT EXISTS tool_options jsonb NOT NULL DEFAULT '{}';
-- The site's accessibility statement (tillgänglighetsredogörelse), which Lag (2018:1937) asks of
-- a public body's website; linked from the viewer's footer. http(s) only, checked by loadConfig.
ALTER TABLE config.map ADD COLUMN IF NOT EXISTS accessibility_url text;
-- Who may open the map, and who may use each tool ({"print": ["gis"]}; a tool not named is open).
-- Empty = everyone. app/server/access.mjs.
ALTER TABLE config.map ADD COLUMN IF NOT EXISTS groups text[] NOT NULL DEFAULT '{}';
ALTER TABLE config.map ADD COLUMN IF NOT EXISTS tool_groups jsonb NOT NULL DEFAULT '{}';

CREATE TABLE IF NOT EXISTS config.map_layer (
  map_id      text NOT NULL REFERENCES config.map (id) ON DELETE CASCADE,
  layer_id    text NOT NULL REFERENCES config.layer (id) ON DELETE CASCADE,
  group_title text,
  sort_order  int  NOT NULL DEFAULT 0,
  visible     boolean NOT NULL DEFAULT true,
  opacity     real NOT NULL DEFAULT 1 CHECK (opacity BETWEEN 0 AND 1),
  PRIMARY KEY (map_id, layer_id)
);

-- Group memberships kept here, for a sign-in proxy that sends only the user name (IIS Windows
-- authentication does). Added to the groups the proxy sends, if any. user_name without DOMAIN\.
CREATE TABLE IF NOT EXISTS config.user_group (
  user_name  text NOT NULL CHECK (user_name ~ '^[A-Za-z0-9._-]{1,104}$'),
  group_name text NOT NULL CHECK (group_name <> ''),
  PRIMARY KEY (user_name, group_name)
);
