# So sánh từng test · Final Review

Commit gốc và snapshot Final Review được chạy trong hai bản sao cô lập. Bảng lấy kết quả suite đầy đủ, gồm 71 test riêng. Kết quả bộ lọc baseline có trong results.json.

| Suite | Test | Base | Final | Phân loại và assertion |
| --- | --- | --- | --- | --- |
| Unit | Customer booking broadcast sends matching wizard data and tracks only server confirmation | PASS | PASS | PASS → PASS |
| Unit | Customer booking direct mode sends selected worker and matching server response | PASS | PASS | PASS → PASS |
| Unit | Customer booking accepts the server-authoritative customer ID for the requested ward | PASS | PASS | PASS → PASS |
| Unit | Customer booking missing required values does not call API | PASS | PASS | PASS → PASS |
| Unit | Customer booking direct mode rejects a worker that is not in the eligible service list | PASS | PASS | PASS → PASS |
| Unit | Customer booking reloads the worker list when the selected worker becomes unavailable | PASS | PASS | PASS → PASS |
| Unit | Customer booking API error, timeout, invalid ID, or mismatched server data stays in wizard without fake booking | PASS | PASS | PASS → PASS |
| Unit | Review form and submission reject unfinished, cancelled, and missing bookings | PASS | PASS | PASS → PASS |
| Unit | invoice payment applies server data only after success; failure and duplicate stay safe | PASS | PASS | PASS → PASS |
| Unit | QR payment updates booking and history only after success; failure is retryable | PASS | PASS | PASS → PASS |
| Unit | review is added only after API success; failure preserves form and prevents duplicate submit | PASS | PASS | PASS → PASS |
| Unit | booking cancellation changes status/history only after API success and blocks duplicate submit | PASS | PASS | PASS → PASS |
| Unit | Local store upgrades worker and business names without changing record IDs or user text | PASS | PASS | PASS → PASS |
| Unit | isValidPhoneVN validates Vietnamese phone numbers accurately | PASS | PASS | PASS → PASS |
| Unit | isValidEmail validates email format accurately | PASS | PASS | PASS → PASS |
| Unit | isUuid validates UUID strings accurately | PASS | PASS | PASS → PASS |
| Unit | normalizeId handles numeric IDs, UUIDs, empty inputs, and leading-zero codes | PASS | PASS | PASS → PASS |
| Unit | validateScheduledTime rejects past and malformed dates, accepts future and empty | PASS | PASS | PASS → PASS |
| Unit | validateNonNegativeAmount accepts 0 and positive numbers, rejects negative and non-finite | PASS | PASS | PASS → PASS |
| Unit | signAuthToken & verifyAuthToken round-trip and reject tampered/expired tokens | PASS | PASS | PASS → PASS |
| Unit | resolveAuthUser reads Bearer and x-gdx-token headers | PASS | PASS | PASS → PASS |
| Unit | requireAuth returns 401 when unauthenticated, 403 on wrong role, user on match | PASS | PASS | PASS → PASS |
| Unit | autoExpirePendingBookings expires only pending bookings older than 24h | PASS | PASS | PASS → PASS |
| Unit | db-mock maintains referential integrity and hides sensitive fields in public view | PASS | PASS | PASS → PASS |
| Unit | formatters compute distance, money, XSS escaping, CCCD masking, and timers | PASS | PASS | PASS → PASS |
| Integration full | INT-01: Auth registration enforces phone, password, and blocks public worker registration | PASS | PASS | PASS → PASS |
| Integration full | INT-02 [SECURITY]: Unauthenticated write operations on bookings MUST be rejected with 401 | PASS | PASS | PASS → PASS |
| Integration full | INT-03 [SECURITY]: Backend must derive customer_id & worker_id from token, ignoring spoofed body IDs | PASS | PASS | PASS → PASS |
| Integration full | INT-04 [RBAC]: Role-scoped GET /api/bookings and GET /api/bookings/:id must enforce ownership | PASS | PASS | PASS → PASS |
| Integration full | INT-05 [CONCURRENCY]: Two workers accepting the same broadcast booking concurrently yields [200, 409] | PASS | PASS | PASS → PASS |
| Integration full | INT-06 [STATE MACHINE & OWNERSHIP]: Reject illegal status jumps and cross-worker mutations | PASS | PASS | PASS → PASS |
| Integration full | INT-07 [CONTRACT PARITY]: PATCH /api/bookings/:id/incidental (called by worker.js) must succeed | PASS | PASS | PASS → PASS |
| Integration full | INT-08: Worker online-gps, Customer addresses/favorites/tickets, and Admin RBAC | PASS | PASS | PASS → PASS |
| Integration full | INT-09: Worker capabilities persist description and replace or clear areas | PASS | PASS | PASS → PASS |
| Integration full | INT-10 [DIRECT DISPATCH & OWNERSHIP]: Only assigned worker can accept; customer/worker IDs come from token | FAIL | FAIL | FAIL → FAIL, test/integration.test.js:467 |
| Integration full | INT-11 [SECURITY REGRESSION]: Banned login 403, cross-worker incidental 403, unauth pay/gps 401, internal ticket hidden | PASS | FAIL | Thay đổi contract, test/integration.test.js:553 |
| Integration full | INT-12 [DEVOPS, CRASHLYTICS & ANALYTICS]: Environments, error deduplication/resolve, and analytics funnel | PASS | PASS | PASS → PASS |
| API full | db-mock exports createInitialStore and initializes 16 required tables | PASS | PASS | PASS → PASS |
| API full | db-mock maintains referential relationships between users and profiles | PASS | PASS | PASS → PASS |
| API full | db-mock initializes extended tables (addresses, ticket messages, notifications, audit_logs, AI chat) | PASS | PASS | PASS → PASS |
| API full | GET /api/status returns 200 with mode and table counts | PASS | PASS | PASS → PASS |
| API full | GET /api/bootstrap loads 16 tables + worker_public_profiles view | PASS | PASS | PASS → PASS |
| API full | POST /api/bookings creates a new booking with history record | FAIL | FAIL | FAIL → FAIL, test/api.test.js:202 |
| API full | POST /api/rpc/transition-status updates booking status and logs audit trail | FAIL | FAIL | FAIL → FAIL, test/api.test.js:220 |
| API full | POST /api/supabase/reset-local resets persistent store to pristine seed data | PASS | PASS | PASS → PASS |
| API full | POST /api/onboarding/customer saves spatial GPS coordinates (latitude, longitude) | PASS | PASS | PASS → PASS |
| API full | PUT /api/profile/customer updates default address and ward seamlessly | PASS | PASS | PASS → PASS |
| API full | GET /api/geo/reverse validates coordinates and returns Vietnamese reverse geocoding info | FAIL | FAIL | FAIL → FAIL, test/api.test.js:279 |
| API full | POST /api/auth/register enforces password requirement and allows login verification | PASS | PASS | PASS → PASS |
| API full | Job Dispatch Inbox & Concurrency: POST /api/bookings supports broadcast pool and /accept prevents double-booking (expired lock) | FAIL | FAIL | FAIL → FAIL, test/api.test.js:346 |
| API full | VietQR Payment: POST /api/bookings/:id/pay confirms transaction and records paid state in database | PASS | PASS | PASS → PASS |
| API full | Production Mode: /api/status?mode=production activates zero-mock production state | PASS | PASS | PASS → PASS |
| API full | Production Mode: POST /api/supabase/reset-local?mode=production is blocked with 403 Forbidden | PASS | PASS | PASS → PASS |
| API full | Double-booking & schedule exception prevention: POST /api/bookings returns 409 Conflict | FAIL | FAIL | FAIL → FAIL, test/api.test.js:431 |
| API full | 24h Auto-expiration: POST /api/rpc/auto-expire expires overdue pending bookings | PASS | PASS | PASS → PASS |
| API full | In-app Notifications: GET, read, and read-all endpoints | PASS | PASS | PASS → PASS |
| API full | Support Ticket Messages: GET & POST /api/tickets/:id/messages with internal notes support | PASS | FAIL | Thay đổi contract, test/api.test.js:483 |
| API full | Customer Saved Addresses: CRUD /api/customer/addresses | PASS | PASS | PASS → PASS |
| API full | Favorites: POST /api/favorites/toggle supports both services and workers | PASS | PASS | PASS → PASS |
| API full | Reviews require a completed booking owned by the customer and are unique per booking | PASS | PASS | PASS → PASS |
| API full | Review Moderation & Audit Logs: soft-hide review and log admin action (requires Admin auth) | PASS | PASS | PASS → PASS |
| API full | Security & Input Validation Fixes: phone regex, past scheduled_time, negative incidental, and RBAC | PASS | PASS | PASS → PASS |
| API full | Clean Path SPA Routes: /home, /auth/login, /bookings/new, /worker/jobs, /admin/kyc and /business/* return 200 HTML | PASS | PASS | PASS → PASS |
| API full | Frontend assets are served from their organized paths and legacy aliases remain available | PASS | PASS | PASS → PASS |
| API full | Business B2B2C Workflow: Business registration, Admin KYC, Staff/Service management, Worker service restriction & Support Image | PASS | FAIL | Thay đổi contract, test/api.test.js:747 |
| API full | AI Chatbot Assistant: POST /api/ai/chat grounded domain reasoning & memory | PASS | PASS | PASS → PASS |
| API full | Business lifecycle with validated staff credentials and service availability | NOT RUN | PASS | Test mới |
| E2E Chrome | E2E-1: Homepage and all 5 portals render with zero pageerror and zero HTTP >= 400 | PASS | PASS | PASS → PASS |
| E2E Chrome | E2E-2: Customer creates broadcast booking via Booking Wizard UI (1.2) -> Partner accepts & completes (2.1 -> 2.2) | FAIL | FAIL | FAIL → FAIL, test/e2e.test.js:116 |
| E2E Chrome | E2E-3 [CONTRACT CHECK]: Partner Incidental Cost Modal (2.7) network request must succeed (HTTP 200) | PASS | PASS | PASS → PASS |
| E2E Chrome | E2E-4: Notifications Drawer & AI Assistant Chat Drawer work end-to-end | PASS | PASS | PASS → PASS |
