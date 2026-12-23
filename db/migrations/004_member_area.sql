-- Admins, managers and coordinators can give a field worker a mandal or a village. The newest change wins, whatever order phones send them in.
alter table app.member add column area_at bigint not null default 0, add column area_op text not null default '';
grant update (mandal, booths, area_at, area_op) on app.member to kshetra_app;
