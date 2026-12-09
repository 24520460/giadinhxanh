-- Synthetic, non-authenticating demo fixture. No passwords, secrets or real PII.
-- IDs are fixed so frontend screenshots and FK-linked examples are reproducible.
insert into public.provinces ("provinceId", name) values
  ('79', 'Demo Province')
on conflict ("provinceId") do nothing;

insert into public.wards (ward_id, name, "provinceId") values
  ('D0001', 'Demo Ward', '79')
on conflict (ward_id) do nothing;

insert into public.users (user_id, full_name, phone_number, email, role) values
  ('00000000-0000-4000-8000-000000000101', 'Demo Customer', 'DEMO-CUSTOMER-01', 'customer@example.invalid', 'customer'),
  ('00000000-0000-4000-8000-000000000201', 'Demo Provider', 'DEMO-PROVIDER-01', 'provider@example.invalid', 'provider'),
  ('00000000-0000-4000-8000-000000000501', 'Demo Business', 'DEMO-BUSINESS-01', 'business@example.invalid', 'company')
on conflict (user_id) do nothing;

insert into public.customer_profiles (customer_id, user_id, default_address, ward_id, latitude, longitude) values
  (101, '00000000-0000-4000-8000-000000000101', 'Demo address', 'D0001', 10.0, 106.0)
on conflict (customer_id) do nothing;

insert into public.company_profiles (company_id, user_id, company_name, tax_code, address, ward_id, verification_status) values
  (501, '00000000-0000-4000-8000-000000000501', 'Demo Home Services', 'DEMO-TAX-501', 'Demo address', 'D0001', 'verified')
on conflict (company_id) do nothing;

insert into public.provider_profiles (provider_id, user_id, company_id, info, verification_status, is_available_online) values
  (301, '00000000-0000-4000-8000-000000000201', 501, 'Synthetic provider fixture', 'verified', true)
on conflict (provider_id) do nothing;

insert into public.service_categories (category_id, category_name, slug, description) values
  (1, 'Home Cleaning', 'demo-home-cleaning', 'Synthetic demo category'),
  (2, 'Home Cooking', 'demo-home-cooking', 'Synthetic demo category')
on conflict (category_id) do nothing;

insert into public.services (service_id, category_id, company_id, title, description, price, pricing_type, estimated_duration, duration_minutes, image_url) values
  (101, 1, 501, 'Demo Home Cleaning', 'Synthetic service fixture', 100000, 'hourly', 120, 120, '/assets/cleaning-livingroom.jpg'),
  (102, 2, 501, 'Demo Home Cooking', 'Synthetic service fixture', 150000, 'fixed', 120, 120, '/assets/cooking-family-meal.jpg')
on conflict (service_id) do nothing;

insert into public.provider_services (provider_id, service_id) values (301, 101), (301, 102)
on conflict (provider_id, service_id) do nothing;

insert into public.provider_areas (provider_id, ward_id) values (301, 'D0001')
on conflict (provider_id, ward_id) do nothing;

-- New orders are broadcast and unassigned; a second fixture shows the post-accept assignment state.
insert into public.bookings (booking_id, customer_id, provider_id, company_id, service_id, dispatch_type, scheduled_time, address, ward_id, total_amount, status, payment_status, notes) values
  (1001, 101, null, 501, 101, 'broadcast', now() + interval '2 days', 'Demo address', 'D0001', 100000, 'pending', 'unpaid', '[BROADCAST_POOL] Synthetic demo order'),
  (1002, 101, 301, 501, 102, 'direct', now() + interval '3 days', 'Demo address', 'D0001', 150000, 'confirmed', 'unpaid', 'Synthetic accepted-order fixture')
on conflict (booking_id) do nothing;

insert into public.booking_status_history (booking_id, previous_status, new_status, reason)
select 1001, null, 'pending', 'Synthetic demo order created'
where not exists (select 1 from public.booking_status_history where booking_id = 1001 and reason = 'Synthetic demo order created');
insert into public.booking_status_history (booking_id, previous_status, new_status, reason)
select 1002, 'pending', 'confirmed', 'Synthetic demo provider accepted order'
where not exists (select 1 from public.booking_status_history where booking_id = 1002 and reason = 'Synthetic demo provider accepted order');

-- Keep generated identities above the explicit demo IDs.
select setval(pg_get_serial_sequence('public.customer_profiles', 'customer_id'), greatest(101, (select max(customer_id) from public.customer_profiles)), true);
select setval(pg_get_serial_sequence('public.company_profiles', 'company_id'), greatest(501, (select max(company_id) from public.company_profiles)), true);
select setval(pg_get_serial_sequence('public.provider_profiles', 'provider_id'), greatest(301, (select max(provider_id) from public.provider_profiles)), true);
select setval(pg_get_serial_sequence('public.service_categories', 'category_id'), greatest(2, (select max(category_id) from public.service_categories)), true);
select setval(pg_get_serial_sequence('public.services', 'service_id'), greatest(102, (select max(service_id) from public.services)), true);
select setval(pg_get_serial_sequence('public.bookings', 'booking_id'), greatest(1002, (select max(booking_id) from public.bookings)), true);
select setval(pg_get_serial_sequence('public.booking_status_history', 'history_id'), greatest(2, (select max(history_id) from public.booking_status_history)), true);
