# Database contract

This document describes the PostgreSQL contract used by `backend/` and `shared/db-mock.js`. The numbered migration is the source of truth; the former baseline, company add-on, monitoring add-on and RPC file targeted incompatible models and are now notice-only compatibility files.

## Apply to a clean Supabase database

The project does not use the default `supabase/migrations` directory. Apply the single numbered migration directly, then load the synthetic fixture and run the smoke assertions against a disposable Supabase project/database:

```powershell
$env:DATABASE_URL = "<disposable Supabase PostgreSQL connection string>"
psql "$env:DATABASE_URL" -v ON_ERROR_STOP=1 -f database/migrations/20261124000000_gia_dinh_xanh_schema.sql
psql "$env:DATABASE_URL" -v ON_ERROR_STOP=1 -f database/seed_demo.sql
psql "$env:DATABASE_URL" -v ON_ERROR_STOP=1 -f database/tests/contract_smoke.sql
```

Use a new empty project or database. `seed_demo.sql` is repeatable and inserts synthetic records only. It creates no Auth credentials and its `example.invalid` users cannot sign in. The migration requires Supabase's standard `anon` and `authenticated` roles. The Node backend uses the service-role key; direct client access is limited by RLS.

`database/company_schema_migration.sql`, `database/monitoring_analytics_migration.sql` and `database/supabase_rpc_functions.sql` are retired notice-only files. Do not apply them as additional migrations. Company, monitoring and analytics tables are already in the numbered contract. The app calls authenticated Node routes; there are no Supabase `.rpc()` calls in the backend.

## Model decisions

- A booking is created as `dispatch_type = 'broadcast'`, with `provider_id = NULL`, status `pending`. Provider matching and acceptance happen after creation.
- On acceptance, the backend sets `provider_id`, changes the status to `confirmed`, and changes `dispatch_type` to `direct`. Here, “direct” means assigned to a specific provider after acceptance; the current customer booking flow does not create targeted direct bookings.
- Provider/worker assignment is never required at booking creation. The product uses the role name `provider`; there is no separate `worker` role/table.
- Booking lifecycle states are `pending`, `confirmed`, `in_progress`, `completed`, `cancelled`, `rejected`, and `auto_cancelled`. Payment is tracked on the booking as `unpaid`, `paid`, `refunded`, or `failed`; there is no separate payments table in the app contract.
- Categories and services are hidden with boolean `status` and `is_active`. Existing bookings retain their service reference; service deletion is blocked when bookings exist.

## Mapping from the retired baseline to the application contract

| Retired baseline name | Contract table/columns | Notes |
| --- | --- | --- |
| `provinces`, `wards` | `provinces("provinceId", name)`, `wards(ward_id, name, "provinceId")` | Geographic reference keys retain mock/API spelling. |
| `profiles` | `users` (`user_id`, `role`, `is_active`) | `user_id` is the UUID shared with Supabase Auth. The app mirror does not FK to `auth.users` so auth provisioning fallback and synthetic fixtures remain valid. |
| `customers` | `customer_profiles` (`customer_id`, `user_id`, `ward_id`, address, coordinates) | `customer_id` is a bigint identity; profile ownership uses the Auth UUID. |
| `businesses` | `company_profiles` | Company verification and contact fields match company routes. |
| `workers` | `provider_profiles` | Runtime role is `provider`; provider IDs are bigint identities. |
| `addresses` | `customer_addresses` | Uses `address_id`, `customer_id`, `ward_id`, `is_default`; address ID is UUID to match the production route. |
| `service_categories` | `service_categories` (`category_id`, `parent_id`, `category_name`, boolean `status`) | IDs match local mock and admin APIs. |
| `services` | `services` (`service_id`, `category_id`, `company_id`, `title`, `price`, `pricing_type`, `estimated_duration`, `is_active`) | Pricing types are `hourly` and `fixed`. |
| `service_categories_map`, `service_images`, `service_workers` | `provider_services` and `provider_areas` | These are the associations currently read and written by backend routes. Service imagery is `services.image_url`. |
| Worker schedule/exception concepts | `availability_schedules`, `availability_exceptions` | Provider ID, weekday/date, start/end time, availability and reason match dispatch queries. |
| baseline `bookings` | `bookings` (`booking_id`, `customer_id`, nullable `provider_id`, `service_id`, `dispatch_type`, `scheduled_time`, totals, status) | IDs are bigint identities. `provider_id` is nullable for new broadcast jobs. |
| baseline booking status enum | `booking_status` | Uses the backend lifecycle values listed above, including `rejected` and `auto_cancelled`. |
| Booking status events | `booking_status_history(booking_id, previous_status, new_status, changed_by, reason)` | `changed_by` is the Auth UUID when available. |
| Review/ticket support | `reviews`, `support_tickets`, `ticket_messages`, `customer_addresses` | Names and fields follow current Node route payloads (`status=hidden`, message `content`, address `tag`). |
| User signals | `favorites`, `notifications`, `ai_conversations`, `ai_messages` | Favorite targets are exclusive service/provider references; notification and AI payload IDs follow the API. |
| Monitoring | `error_logs`, `analytics_events` | Runtime telemetry tables, now included in the numbered schema migration. |
| quotes, quantity adjustments, payments, disputes, worker reports, discipline, and cancellation records | Removed from the runtime contract | No current backend route or mock table consumes these tables. Payment fields live on `bookings`. |
| baseline support/notification/audit names | `support_tickets`, `ticket_messages`, `notifications`, `audit_logs` | Columns match the objects emitted by backend services. |
| baseline review status enum | `reviews.status` | `published` or `hidden`, as used by review moderation. |

## Roles, statuses and identifiers

| Concept | Contract values/type |
| --- | --- |
| Roles | `customer`, `provider`, `company`, `admin` (`app_role`) |
| Company/provider verification | `pending`, `verified`, `rejected`, `banned` |
| Booking | `pending`, `confirmed`, `in_progress`, `completed`, `cancelled`, `rejected`, `auto_cancelled` |
| Payment | `unpaid`, `paid`, `refunded`, `failed` |
| Dispatch | `broadcast`, `direct` (broadcast first, direct after provider acceptance) |
| Ticket status / priority | `open`, `in_progress`, `waiting_customer`, `resolved`, `closed` / `low`, `medium`, `high`, `urgent` |
| Main identity | `users.user_id` UUID; mirrors the Supabase Auth user ID |
| Domain IDs | Customer, company, provider, category, service, booking and ticket IDs are bigint identities; address IDs are UUIDs. Provider/service associations reference their domain IDs. |
| Event IDs | `notifications.notification_id`, `audit_logs.log_id`, `ticket_messages.message_id`, and `customer_addresses.address_id` are UUIDs; telemetry IDs and AI conversation IDs are text; AI message IDs are bigint identities |

Province/ward keys retain the mock/backend names (`provinceId`, `ward_id`) to avoid a second mapping layer in API responses. PostGIS, worker-only tables, quote/payment ledgers and the old `app_role` values are not part of this contract.

## Verification

`database/tests/contract_smoke.sql` asserts the FK chain and both broadcast/unassigned and post-accept/direct booking states. It runs inside a transaction and rolls back. Run it only after the numbered migration and seed against a disposable clean Supabase database.
