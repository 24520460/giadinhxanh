-- Retired standalone migration. business_profiles and business_id foreign keys
-- are part of the numbered migrations in database/migrations/.
-- Kept as a notice-only compatibility file so old links do not reapply drifted DDL.
do $$ begin raise notice 'Retired: use the numbered application contract migration.'; end $$;
