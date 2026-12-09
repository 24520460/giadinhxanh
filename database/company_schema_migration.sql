-- Retired standalone migration. company_profiles and company_id foreign keys
-- are part of database/migrations/20261124000000_gia_dinh_xanh_schema.sql.
-- Kept as a notice-only compatibility file so old links do not reapply drifted DDL.
do $$ begin raise notice 'Retired: use the numbered application contract migration.'; end $$;
