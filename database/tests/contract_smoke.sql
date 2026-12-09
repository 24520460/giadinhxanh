-- Run after the application migration and seed_demo.sql on a disposable database.
begin;
do $$
begin
  if not exists (select 1 from public.bookings where booking_id = 1001 and dispatch_type = 'broadcast' and provider_id is null) then
    raise exception 'Broadcast booking must start without a provider assignment';
  end if;
  if not exists (select 1 from public.bookings where booking_id = 1002 and dispatch_type = 'direct' and provider_id = 301) then
    raise exception 'Accepted booking must have a direct provider assignment';
  end if;
  if not exists (
    select 1 from public.bookings b
    join public.customer_profiles c using (customer_id)
    join public.services s using (service_id)
    join public.wards w using (ward_id)
    where b.booking_id = 1001
  ) then
    raise exception 'Demo booking foreign key chain is incomplete';
  end if;
  if not exists (
    select 1 from public.provider_services ps
    join public.provider_profiles p using (provider_id)
    join public.services s using (service_id)
    where ps.provider_id = 301 and ps.service_id = 101
  ) then
    raise exception 'Provider service foreign key chain is incomplete';
  end if;
end
$$;
rollback;
