-- Shared geography. No tenant owns it, every tenant can read it, only migrations and imports write it.
create extension if not exists postgis;
create schema if not exists geo;
create schema if not exists app;

create table geo.source (
  id text primary key, title text not null, url text, licence text not null, retrieved date, note text
);

-- Administrative and electoral units are separate trees. They overlap but neither contains the other,
-- so nothing here assumes that a mandal sits inside one constituency.
create table geo.admin_unit (
  id        bigint generated always as identity primary key,
  level     text not null check (level in ('state','district','mandal','village')),
  parent_id bigint references geo.admin_unit,
  idx       int,                       -- position in the client data bundle, unique per level and seat
  seat      text,                      -- seat whose bundle carries this unit
  lgd_code  int,                       -- Local Government Directory code; null where the source has none
  name text not null, name_te text, gram_panchayat text,
  source_id text references geo.source, synthetic boolean not null default false,
  valid_from date, valid_to date,      -- districts and mandals are reorganised often
  geom geometry(MultiPolygon, 4326),
  unique (seat, level, idx)
);
create table geo.electoral_unit (
  id        bigint generated always as identity primary key,
  level     text not null check (level in ('parliament','assembly','ward','booth')),
  parent_id bigint references geo.electoral_unit,
  idx       int, seat text not null,   -- seat key such as AP-160
  number    text, name text not null, name_te text,
  source_id text references geo.source, synthetic boolean not null default false,
  valid_from date, valid_to date,      -- delimitation and booth lists change between polls
  geom geometry(MultiPolygon, 4326) not null,
  unique (seat, level, idx)
);
-- Where the two trees meet. Filled by spatial overlay, with the share of the booth inside each village.
create table geo.booth_village (
  booth_id bigint references geo.electoral_unit on delete cascade, village_id bigint references geo.admin_unit on delete cascade,
  share real not null check (share > 0 and share <= 1.0001), primary key (booth_id, village_id)
);
create table geo.street (
  seat text not null, idx int not null, booth_idx int not null, class smallint not null, name text, length_m real not null, houses int not null default 0,
  geom geometry(LineString, 4326) not null, primary key (seat, idx)
);
create table geo.building (
  seat text not null, house text not null, street_idx int not null, area_m2 real, geom geometry(Polygon, 4326) not null, primary key (seat, house)
);
comment on table geo.building is 'Footprints from open data. Holds no names, addresses or elector identities.';

create index on geo.admin_unit using gist (geom);     create index on geo.admin_unit (parent_id);
create index on geo.electoral_unit using gist (geom); create index on geo.electoral_unit (parent_id);
create index on geo.street using gist (geom);         create index on geo.street (seat, booth_idx);
create index on geo.building using gist (geom);       create index on geo.building (seat, street_idx);
