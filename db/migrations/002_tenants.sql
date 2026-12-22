-- Tenant data. Every table carries tenant_id and is locked down by row-level security in 003.
create table app.tenant (id uuid primary key default gen_random_uuid(), slug text not null unique, name text not null, synthetic boolean not null default false, created_at timestamptz not null default now());
create table app.tenant_seat (tenant_id uuid not null references app.tenant on delete cascade, seat text not null, primary key (tenant_id, seat));

-- Sign-in identities. The application role cannot read this table; see app.find_login in 003.
create table app.login (id uuid primary key default gen_random_uuid(), email text not null, password_hash text not null, disabled boolean not null default false, created_at timestamptz not null default now());
create unique index on app.login (lower(email));

create table app.member (
  tenant_id uuid not null references app.tenant on delete cascade, id text not null, login_id uuid references app.login on delete set null,
  name text not null, name_te text not null, role text not null check (role in ('state_admin','manager','coordinator','worker','analyst')),
  seat text not null, mandal int not null default -1, booths int[] not null default '{}', active boolean not null default true, primary key (tenant_id, id)
);
create index on app.member (login_id);

create table app.assignment (
  tenant_id uuid not null references app.tenant on delete cascade, id text not null, seat text not null, day date not null, member_id text not null, booth int not null,
  streets int[] not null check (cardinality(streets) between 1 and 2000), mode text not null check (mode in ('walk','auto','car')),
  status text not null check (status in ('pending','active','done')), note text not null default '', created_by text not null, created_at bigint not null,
  status_at bigint not null, status_op text not null default '', primary key (tenant_id, id),
  foreign key (tenant_id, member_id) references app.member (tenant_id, id), foreign key (tenant_id, created_by) references app.member (tenant_id, id)
);
create index on app.assignment (tenant_id, seat, day);

create table app.track (
  tenant_id uuid not null references app.tenant on delete cascade, id text not null, seat text not null, day date not null, member_id text not null,
  mode text not null check (mode in ('walk','auto','car')), started_at bigint not null,
  fixes jsonb not null,                        -- [lng, lat, seconds, accuracy] exactly as the phone recorded them
  path geometry(LineStringM, 4326) not null,   -- the same fixes with M = seconds, for spatial queries
  length_m real not null, primary key (tenant_id, id), foreign key (tenant_id, member_id) references app.member (tenant_id, id)
);
create index on app.track (tenant_id, seat, day); create index on app.track using gist (path);

-- A visit says that someone called at a building. There is no column for party preference, caste,
-- religion or elector identity, and the API refuses unknown fields.
create table app.visit (
  tenant_id uuid not null references app.tenant on delete cascade, id text not null, seat text not null, house text not null, street int not null, booth int not null,
  member_id text not null, at bigint not null, outcome text not null check (outcome in ('met','locked','revisit')), primary key (tenant_id, id),
  foreign key (tenant_id, member_id) references app.member (tenant_id, id)
);
create index on app.visit (tenant_id, seat, booth); create index on app.visit (tenant_id, house);

-- Boundary edits never overwrite the source. Each save is a new version; publishing marks one of them.
create table app.boundary_version (
  tenant_id uuid not null references app.tenant on delete cascade, id text not null, seat text not null, layer text not null, unit bigint not null, name text not null,
  geom geometry(MultiPolygon, 4326) not null check (st_isvalid(geom)), open_issues int not null default 0, saved_by text not null, saved_at bigint not null,
  published_by text, published_at bigint, primary key (tenant_id, id)
);
create index on app.boundary_version (tenant_id, seat, layer, unit, saved_at desc); create index on app.boundary_version using gist (geom);

-- Results stop at booth totals. The check keeps impossible counts out.
create table app.poll (tenant_id uuid not null references app.tenant on delete cascade, id text not null, seat text not null, label text not null, cycle int not null, synthetic boolean not null, primary key (tenant_id, id));
create table app.booth_result (
  tenant_id uuid not null, poll_id text not null, booth int not null, electors int not null check (electors >= 0), votes int[] not null check (cardinality(votes) = 5 and 0 <= all (votes)),
  primary key (tenant_id, poll_id, booth), foreign key (tenant_id, poll_id) references app.poll (tenant_id, id) on delete cascade,
  check (votes[1] + votes[2] + votes[3] + votes[4] + votes[5] <= electors)
);
-- One summary row per seat and tenant for the state view.
create table app.seat_summary (tenant_id uuid not null references app.tenant on delete cascade, seat text not null, ord int not null, data jsonb not null, synthetic boolean not null, updated_at timestamptz not null default now(), primary key (tenant_id, seat));

-- Every accepted change, in server order. Clients pull from here with a cursor.
create table app.op (
  tenant_id uuid not null references app.tenant on delete cascade, id text not null, seq bigint generated always as identity, seat text not null, type text not null, actor text not null, device text not null,
  at bigint not null, received_at timestamptz not null default now(), body jsonb not null, primary key (tenant_id, id)
);
create index on app.op (tenant_id, seq); create index on app.op (tenant_id, (body->'data'->>'id')) where type = 'assignment.status';

-- Hash-chained activity history: each row's hash covers the previous row's hash.
create table app.audit (
  tenant_id uuid not null references app.tenant on delete restrict, n int not null, at bigint not null, actor text not null, action text not null, target text not null,
  prev char(64) not null, hash char(64) not null, primary key (tenant_id, n), unique (tenant_id, prev)
);
create function app.audit_is_append_only() returns trigger language plpgsql as $$ begin raise exception 'activity history is append-only'; end $$;
create trigger audit_no_change before update or delete on app.audit for each row execute function app.audit_is_append_only();
create trigger audit_no_truncate before truncate on app.audit for each statement execute function app.audit_is_append_only();
