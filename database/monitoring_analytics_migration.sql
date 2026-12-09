-- Retired standalone migration. error_logs and analytics_events are included in
-- database/migrations/20261124000000_gia_dinh_xanh_schema.sql.
do $$ begin raise notice 'Retired: monitoring tables are part of the application contract migration.'; end $$;
