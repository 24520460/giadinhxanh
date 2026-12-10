-- Run after both application migrations and seed_demo.sql on a disposable database.
begin;
do $$
begin
  if not exists (select 1 from public.bookings where booking_id = 1001 and dispatch_type = 'broadcast' and worker_id is null) then
    raise exception 'Broadcast booking must start without a worker assignment';
  end if;
  if not exists (select 1 from public.bookings where booking_id = 1002 and dispatch_type = 'direct' and worker_id = 301) then
    raise exception 'Accepted booking must have a direct worker assignment';
  end if;
  if not exists (
    select 1 from public.bookings b
    join public.customer_profiles c using (customer_id)
    join public.services s using (service_id)
    join public.wards w on w.ward_id = b.ward_id
    where b.booking_id = 1001
  ) then
    raise exception 'Demo booking foreign key chain is incomplete';
  end if;
  if not exists (
    select 1 from public.worker_services ps
    join public.worker_profiles p using (worker_id)
    join public.services s using (service_id)
    where ps.worker_id = 301 and ps.service_id = 101
  ) then
    raise exception 'Worker service foreign key chain is incomplete';
  end if;
  if not exists (
    select 1 from public.worker_profiles w
    join public.business_profiles b using (business_id)
    join public.users worker_user on worker_user.user_id = w.user_id
    join public.users business_user on business_user.user_id = b.user_id
    where w.worker_id = 301 and b.business_id = 501
      and worker_user.role = 'worker' and business_user.role = 'business'
  ) then
    raise exception 'Worker and business profiles must retain their account roles and association';
  end if;
end
$$;
rollback;
