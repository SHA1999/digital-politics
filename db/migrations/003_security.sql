-- The API switches to this role inside every transaction, so a missing WHERE clause cannot cross tenants.
do $$ begin if not exists (select from pg_roles where rolname = 'kshetra_app') then create role kshetra_app nologin nosuperuser nobypassrls; end if; end $$;
do $$ begin if not pg_has_role(current_user, 'kshetra_app', 'member') then execute format('grant kshetra_app to %I', current_user); end if; end $$;

create function app.current_tenant() returns uuid language sql stable as $$ select nullif(current_setting('app.tenant_id', true), '')::uuid $$;

grant usage on schema geo, app to kshetra_app;
grant select on all tables in schema geo to kshetra_app;
grant select on app.tenant, app.tenant_seat, app.member, app.poll, app.booth_result, app.seat_summary to kshetra_app;
grant select, insert, update on app.assignment, app.boundary_version to kshetra_app;
grant select, insert on app.track, app.visit, app.op, app.audit to kshetra_app;

do $$ declare t text; begin
  foreach t in array array['tenant_seat','member','assignment','track','visit','boundary_version','poll','booth_result','seat_summary','op','audit'] loop
    execute format('alter table app.%I enable row level security', t);
    execute format('create policy tenant_only on app.%I to kshetra_app using (tenant_id = app.current_tenant()) with check (tenant_id = app.current_tenant())', t);
  end loop;
  alter table app.tenant enable row level security;
  create policy tenant_only on app.tenant to kshetra_app using (id = app.current_tenant());
  alter table app.login enable row level security;
end $$;

-- The one query that must run before a tenant is known. Returns only what sign-in needs.
create function app.find_login(p_email text) returns table (password_hash text, tenant_id uuid, member_id text) language sql stable security definer set search_path = pg_catalog, app as
$$ select l.password_hash, m.tenant_id, m.id from app.login l join app.member m on m.login_id = l.id where lower(l.email) = lower(p_email) and not l.disabled and m.active order by m.tenant_id limit 1 $$;
revoke all on function app.find_login(text) from public;
grant execute on function app.find_login(text) to kshetra_app;
