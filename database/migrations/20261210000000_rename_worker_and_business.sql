begin;

alter type public.app_role rename value 'provider' to 'worker';
alter type public.app_role rename value 'company' to 'business';

alter table public.company_profiles rename to business_profiles;
alter table public.provider_profiles rename to worker_profiles;
alter table public.provider_services rename to worker_services;
alter table public.provider_areas rename to worker_areas;

alter table public.business_profiles rename column company_id to business_id;
alter table public.business_profiles rename column company_name to business_name;
alter table public.worker_profiles rename column provider_id to worker_id;
alter table public.worker_profiles rename column company_id to business_id;
alter table public.services rename column company_id to business_id;
alter table public.worker_services rename column provider_id to worker_id;
alter table public.worker_areas rename column provider_id to worker_id;
alter table public.availability_schedules rename column provider_id to worker_id;
alter table public.availability_exceptions rename column provider_id to worker_id;
alter table public.bookings rename column provider_id to worker_id;
alter table public.bookings rename column company_id to business_id;
alter table public.reviews rename column provider_id to worker_id;
alter table public.favorites rename column provider_id to worker_id;

-- Foreign keys and indexes keep their dependencies when columns are renamed.
-- Rename the constraint and index names used in schema inspection as well.
do $$
declare
  item record;
begin
  for item in
    select c.conrelid::regclass as relation, c.conname as old_name,
           replace(replace(c.conname, 'provider', 'worker'), 'company', 'business') as new_name
      from pg_constraint c
     where c.conrelid in (
       'public.business_profiles'::regclass, 'public.worker_profiles'::regclass,
       'public.services'::regclass, 'public.worker_services'::regclass, 'public.worker_areas'::regclass,
       'public.availability_schedules'::regclass, 'public.availability_exceptions'::regclass,
       'public.bookings'::regclass, 'public.reviews'::regclass, 'public.favorites'::regclass
     ) and c.conname ~ '(provider|company)'
  loop
    execute format('alter table %s rename constraint %I to %I', item.relation, item.old_name, item.new_name);
  end loop;
end $$;

alter index public.bookings_provider_status_idx rename to bookings_worker_status_idx;
alter index public.bookings_company_idx rename to bookings_business_idx;
alter index public.provider_services_service_idx rename to worker_services_service_idx;
alter index public.favorites_customer_provider_uq rename to favorites_customer_worker_uq;

alter sequence public.company_profiles_company_id_seq rename to business_profiles_business_id_seq;
alter sequence public.provider_profiles_provider_id_seq rename to worker_profiles_worker_id_seq;
alter sequence public.provider_services_id_pro_ser_seq rename to worker_services_id_pro_ser_seq;
alter sequence public.provider_areas_area_id_seq rename to worker_areas_area_id_seq;

alter table public.ticket_messages drop constraint ticket_messages_sender_role_check;
update public.ticket_messages
   set sender_role = case sender_role when 'provider' then 'worker' when 'company' then 'business' end
 where sender_role in ('provider', 'company');
alter table public.ticket_messages add constraint ticket_messages_sender_role_check
  check (sender_role in ('customer', 'worker', 'business', 'admin', 'system'));

update public.error_logs
   set user_role = case user_role when 'provider' then 'worker' when 'company' then 'business' end
 where user_role in ('provider', 'company');
update public.analytics_events
   set user_role = case user_role when 'provider' then 'worker' when 'company' then 'business' end
 where user_role in ('provider', 'company');

update public.worker_profiles
   set avatar_url = replace(avatar_url, '/assets/provider-', '/assets/worker-')
 where avatar_url in ('/assets/provider-ha.jpg', '/assets/provider-lan.jpg', '/assets/provider-mai.jpg', '/assets/provider-tuan.jpg');

-- Supabase Auth stores the application's role in user_metadata.
do $$
begin
  if to_regclass('auth.users') is not null then
    update auth.users as account
       set raw_user_meta_data = jsonb_set(account.raw_user_meta_data, '{role}', to_jsonb(app_user.role::text))
      from public.users as app_user
     where app_user.user_id = account.id
       and app_user.role in ('worker', 'business')
       and account.raw_user_meta_data->>'role' in ('provider', 'company');
  end if;
end $$;

notify pgrst, 'reload schema';
commit;
