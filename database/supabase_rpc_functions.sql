-- Retired legacy RPC definitions targeted a different schema (BIGINT IDs,
-- old role/status enums and columns absent from this application).
-- The runtime contract uses authenticated Node routes and PostgreSQL constraints;
-- backend code does not call Supabase .rpc(). Do not apply the old RPC bodies.
do $$ begin raise notice 'Retired: booking workflows are implemented by backend/routes and the application contract schema.'; end $$;
