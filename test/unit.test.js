const { describe, test } = require("node:test");
const assert = require("node:assert");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { Readable } = require("node:stream");

const validators = require("../backend/utils/validators");
const auth = require("../backend/middleware/auth");
const { autoExpirePendingBookings } = require("../backend/services/bookingService");
const { handleWorkerCalendar } = require("../backend/services/workerCalendar");
const { bookingWindow, fitsWorkingHours } = require("../backend/services/workerAvailability");
const handleBusinessRoutes = require("../backend/routes/businessRoutes");
const { migrateLocalTerminology } = require("../backend/utils/terminology");
const dbMock = require("../shared/db-mock");

function createMockRes() {
  return {
    statusCode: null,
    headers: null,
    body: null,
    writeHead(status, headers) {
      this.statusCode = status;
      this.headers = headers;
    },
    end(payload) {
      this.body = payload ? JSON.parse(payload) : null;
    }
  };
}

test("Business adds workers using live profile columns and rolls back failed assignments", async () => {
  const authId = "9591ef98-b28c-4e62-8d9a-bd7941e34e38";
  const staffId = "971707f9-8e97-4b32-9cf9-3eee82d0ea8f";
  const companyUser = "aadd05e9-8a80-4fdc-95c0-9eadadea3a0d";
  const company = {
    user_id: companyUser, business_id: "business-uuid", business_name: "Test company",
    verification_status: "verified", ward_id: "27403"
  };
  const input = {
    email: "staff@example.test", password: "StaffTest!2026",
    full_name: "Test Staff", phone_number: "0908123123", id_card_number: "079012345678",
    service_ids: ["b2795ad1-5c5b-45c1-b4e6-96daa3c6f577"]
  };
  for (const failingWard of [false, true]) {
    const events = [];
    const client = {
      auth: { admin: {
        async createUser(params) {
          assert.strictEqual(params.email, input.email);
          assert.strictEqual(params.password, input.password);
          events.push("auth");
          return { data: { user: { id: authId } } };
        },
        async deleteUser(id) {
          assert.strictEqual(id, authId);
          events.push("delete-auth");
          return {};
        }
      } },
      from(table) {
        const insert = (row) => {
          events.push(table);
          if (table === "audit_logs") return {};
          if (table === "worker_services") {
            assert.deepStrictEqual(row, [{ worker_id: staffId, service_id: "b2795ad1-5c5b-45c1-b4e6-96daa3c6f577" }]);
            return {};
          }
          if (table === "worker_areas") {
            assert.deepStrictEqual(row, [{ worker_id: staffId, ward_id: "27403" }]);
            return failingWard ? { error: { code: "23503" } } : {};
          }
          assert.strictEqual(row.user_id, authId);
          if (table === "worker_profiles") {
            const liveColumns = ["user_id", "business_id", "info", "id_card_number", "avatar_url",
              "verification_status", "average_rating", "total_reviews", "latitude", "longitude",
              "is_available_online", "created_at", "updated_at"];
            const unexpected = Object.keys(row).filter((key) => !liveColumns.includes(key));
            if (unexpected.length) {
              return { select: () => ({ single: async () => ({ error: { code: "PGRST204" } }) }) };
            }
            assert.strictEqual(row.business_id, company.business_id);
          }
          const data = table === "worker_profiles" ? { ...row, worker_id: staffId } : row;
          return { select: () => ({ single: async () => ({ data }) }) };
        };
        return {
          insert,
          upsert: insert,
          select: () => ({ eq: (column) => ({ maybeSingle: async () => ({
            data: table === "business_profiles" ? company : table === "services"
              ? { service_id: "b2795ad1-5c5b-45c1-b4e6-96daa3c6f577", business_id: null, is_active: true }
              : table === "users" && column === "user_id"
                ? { user_id: companyUser, role: "business", is_active: true } : null
          }) }) }),
          delete: () => ({ eq: async (_column, id) => {
            assert.strictEqual(id, authId);
            events.push("delete-public");
            return {};
          } })
        };
      }
    };
    const req = Readable.from([JSON.stringify(input)]);
    req.headers = { authorization: `Bearer ${auth.signAuthToken({ user_id: companyUser, role: "business" })}` };
    const res = createMockRes();
    await handleBusinessRoutes({
      req, res, client, isProd: true, method: "POST", pathname: "/api/business/workers",
      config: { supabaseServiceKey: "test-service-key" }
    });
    assert.strictEqual(res.statusCode, failingWard ? 400 : 201);
    assert.deepStrictEqual(events, ["auth", "users", "worker_profiles", "worker_services", "worker_areas",
      ...(failingWard ? ["delete-public", "delete-auth"] : ["audit_logs"])]);
    if (!failingWard) {
      assert.strictEqual(res.body.user.user_id, res.body.worker_profile.user_id);
      assert.ok(!Object.hasOwn(res.body.user, "password"));
    }
  }
});


test("Business production updates worker assignments and account status for its own staff", async () => {
  const businessId = "63bb773b-2ef3-4fe5-80a6-d2e5e6afc701";
  const workerId = "971707f9-8e97-4b32-9cf9-3eee82d0ea8f";
  const ownService = "b2795ad1-5c5b-45c1-b4e6-96daa3c6f577";
  const sharedService = "84ee76c6-c48e-4715-b87b-237024e26697";
  const outsideService = "4b9a08ec-d38b-4772-b9d9-23908bf21510";
  const companyUser = { user_id: "company-user", role: "business", is_active: true };
  const workerUser = { user_id: "worker-user", role: "worker", is_active: true };
  const worker = { worker_id: workerId, user_id: workerUser.user_id, business_id: businessId,
    verification_status: "verified", is_available_online: true };
  const data = {
    users: [companyUser, workerUser],
    business_profiles: [{ business_id: businessId, user_id: companyUser.user_id, verification_status: "verified" }],
    worker_profiles: [worker],
    worker_services: [ownService, outsideService].map(service_id => ({ worker_id: workerId, service_id })),
    worker_areas: [],
    services: [{ service_id: ownService, business_id: businessId, is_active: true },
      { service_id: sharedService, business_id: null, is_active: true },
      { service_id: outsideService, business_id: "other-business", is_active: true }],
    audit_logs: []
  };
  const client = { from(table) {
    const filters = [];
    let operation = "read";
    let payload;
    const execute = () => {
      const selected = data[table].filter(row => filters.every(check => check(row)));
      if (operation === "update") selected.forEach(row => Object.assign(row, payload));
      if (operation === "delete") data[table] = data[table].filter(row => !selected.includes(row));
      if (operation === "insert") data[table].push(...payload);
      return { data: selected };
    };
    const q = {
      select: () => q,
      eq: (key, value) => { filters.push(row => row[key] === value); return q; },
      in: (key, values) => { filters.push(row => values.includes(row[key])); return q; },
      maybeSingle: async () => ({ data: execute().data[0] || null }),
      update: values => { operation = "update"; payload = values; return q; },
      delete: () => { operation = "delete"; return q; },
      upsert: values => { operation = "insert"; payload = values; return q; },
      insert: values => { operation = "insert"; payload = values; return q; },
      then: resolve => Promise.resolve(execute()).then(resolve)
    };
    return q;
  } };
  const token = auth.signAuthToken(companyUser);
  const request = async (method, action, payload) => {
    const req = Readable.from([JSON.stringify(payload)]);
    req.headers = { authorization: "Bearer " + token };
    const res = createMockRes();
    await handleBusinessRoutes({ req, res, method, pathname: "/api/business/workers/" + workerId + "/" + action,
      isProd: true, client });
    return res;
  };
  const foreign = await request("PUT", "services", { service_ids: [outsideService] });
  assert.strictEqual(foreign.statusCode, 403);
  const assignment = await request("PUT", "services", { expected_service_ids: [ownService], service_ids: [sharedService] });
  assert.strictEqual(assignment.statusCode, 200);
  assert.deepStrictEqual(assignment.body.service_ids, [sharedService]);
  assert.deepStrictEqual(data.worker_services.map(row => row.service_id), [outsideService, sharedService]);
  const locked = await request("PATCH", "toggle-ban", { expected_is_active: true, is_active: false });
  assert.strictEqual(locked.statusCode, 200);
  assert.strictEqual(workerUser.is_active, false);
  assert.strictEqual(worker.is_available_online, false);
  assert.strictEqual(worker.verification_status, "verified");
});

test("Worker area search combines both HCM codes and finds modern wards by former districts", async () => {
  const { buildWorkerAreaCatalog, workerAreaMatches, workerAreaSearchTerms } = await import(
    pathToFileURL(path.resolve(__dirname, "../public/js/portals/worker-areas.js")).href
  );
  const catalog = buildWorkerAreaCatalog([
    { provinceId: "79", name: "TP. Hồ Chí Minh" },
    { provinceId: "29", name: "Thành phố Hồ Chí Minh" },
    { provinceId: "01", name: "Thành phố Hà Nội" }
  ], [
    { ward_id: "27403", provinceId: "79", name: "Phường Tân Phú, Quận 7" },
    { ward_id: "70101063", provinceId: "29", name: "Phường Sài Gòn" },
    { ward_id: "70129104", provinceId: "29", name: "Phường Gia Định" },
    { ward_id: "70115086", provinceId: "29", name: "Phường Bình Đông" },
    { ward_id: "00112", provinceId: "01", name: "Phường Dịch Vọng Hậu" }
  ]);
  const search = (query) => {
    const terms = workerAreaSearchTerms(query);
    return catalog.places.filter((place) => workerAreaMatches(place, terms))
      .map((place) => place.ward.ward_id);
  };
  assert.strictEqual(catalog.provinces.length, 2);
  assert.strictEqual(catalog.places[0].provinceId, catalog.places[1].provinceId);
  assert.deepStrictEqual(search("q.1 tphcm"), ["70101063"]);
  assert.deepStrictEqual(search("quan binh thanh"), ["70129104"]);
  assert.deepStrictEqual(search("huyen binh chanh"), ["70115086"]);
  assert.deepStrictEqual(search("dich vong"), ["00112"]);
});

test("Worker can save and remove hourly and all-day breaks on the production schema", async () => {
  const day = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
  const breaks = [];
  const client = {
    from(table) {
      const filters = {};
      const matchingBreaks = () => breaks.filter((row) =>
        Object.entries(filters).every(([key, value]) => String(row[key]) === String(value)));
      let removing = false;
      const query = {
        select: () => query,
        gte: () => query,
        lt: () => query,
        eq(key, value) {
          assert.notStrictEqual(key, "is_available");
          filters[key] = value;
          return query;
        },
        maybeSingle: async () => ({ data: matchingBreaks()[0] || null }),
        insert(row) {
          assert.ok(!Object.hasOwn(row, "is_available"));
          assert.strictEqual(typeof row.start_time, "string");
          assert.strictEqual(typeof row.end_time, "string");
          breaks.push({ ...row, id: "1" });
          return query;
        },
        single: async () => ({ data: breaks.at(-1) }),
        delete() {
          removing = true;
          return query;
        },
        then(resolve) {
          const found = table === "bookings" ? [] : matchingBreaks();
          if (removing) found.forEach((row) => breaks.splice(breaks.indexOf(row), 1));
          return Promise.resolve({ data: found }).then(resolve);
        }
      };
      return query;
    }
  };
  for (const [start, end, savedStart, savedEnd] of [
    ["12:00", "14:00", "12:00", "14:00"],
    [null, null, "00:00", "24:00"]
  ]) {
    const res = createMockRes();
    await handleWorkerCalendar({
      isProd: true, client, res, method: "POST",
      req: Readable.from([JSON.stringify({ date: day, start_time: start, end_time: end })])
    }, 201);
    assert.strictEqual(res.statusCode, 201);
    assert.strictEqual(res.body.exception.start_time, savedStart);
    assert.strictEqual(res.body.exception.end_time, savedEnd);
    const deleteRes = createMockRes();
    await handleWorkerCalendar({
      isProd: true, client, res: deleteRes, method: "DELETE", searchParams: new URLSearchParams({ rest_id: "1" })
    }, 201);
    assert.strictEqual(deleteRes.statusCode, 200);
    assert.deepStrictEqual(breaks, []);
  }
});

test("Default working hours are 07:00 to 22:00 Vietnam time, with full-day breaks taking precedence", () => {
  const day = "2026-12-21";
  const at = (time) => bookingWindow({ scheduled_time: `${day}T${time}:00+07:00` }, { estimated_duration: 120 });
  assert.strictEqual(fitsWorkingHours(at("06:59"), [], []), false);
  assert.strictEqual(fitsWorkingHours(at("07:00"), [], []), true);
  assert.strictEqual(fitsWorkingHours(at("20:00"), [], []), true);
  assert.strictEqual(fitsWorkingHours(at("20:01"), [], []), false);
  const custom = [{ day_of_week: 1, start_time: "05:00", end_time: "10:00" }];
  assert.strictEqual(fitsWorkingHours(at("06:00"), custom, []), true);
  const savedBreak = { exception_date: day, start_time: "00:00:00", end_time: "24:00:00" };
  const olderBreak = { exception_date: day, start_time: null, end_time: null };
  for (const rest of [savedBreak, olderBreak]) {
    assert.strictEqual(fitsWorkingHours(at("07:00"), [], [rest]), false);
    assert.strictEqual(fitsWorkingHours(at("20:00"), [], [rest]), false);
    assert.strictEqual(fitsWorkingHours(at("06:00"), custom, [rest]), false);
  }
});

test("Local store upgrades worker and business names without changing record IDs or user text", () => {
  const oldStore = {
    users: [{ role: "provider", full_name: "Example provider" }, { role: "company" }],
    provider_profiles: [{ provider_id: 201, company_id: 501, avatar_url: "/assets/provider-lan.jpg" }],
    company_profiles: [{ company_id: 501, company_name: "Cleaning company" }],
    bookings: [{ booking_id: 1042, provider_id: 201, company_id: 501 }],
    ticket_messages: [{ sender_role: "company", content: "Contact the provider" }],
    notifications: [{ link: "/provider/shift/1042" }],
  };
  const migrated = migrateLocalTerminology(oldStore);
  assert.deepStrictEqual(migrated, {
    users: [{ role: "worker", full_name: "Example provider" }, { role: "business" }],
    worker_profiles: [{ worker_id: 201, business_id: 501, avatar_url: "/assets/worker-lan.jpg" }],
    business_profiles: [{ business_id: 501, business_name: "Cleaning company" }],
    bookings: [{ booking_id: 1042, worker_id: 201, business_id: 501 }],
    ticket_messages: [{ sender_role: "business", content: "Contact the provider" }],
    notifications: [{ link: "/worker/shift/1042" }],
  });
  assert.deepStrictEqual(migrateLocalTerminology(migrated), migrated);
});

describe("UNIT TESTS — Backend Validators", () => {
  test("isValidPhoneVN validates Vietnamese phone numbers accurately", () => {
    assert.strictEqual(validators.isValidPhoneVN("0901234567"), true);
    assert.strictEqual(validators.isValidPhoneVN("02838889999"), true);
    assert.strictEqual(validators.isValidPhoneVN(" 0912345678 "), true);

    assert.strictEqual(validators.isValidPhoneVN("84901234567"), false);
    assert.strictEqual(validators.isValidPhoneVN("09012345"), false);
    assert.strictEqual(validators.isValidPhoneVN("090123456789"), false);
    assert.strictEqual(validators.isValidPhoneVN("09012abcde"), false);
    assert.strictEqual(validators.isValidPhoneVN(""), false);
    assert.strictEqual(validators.isValidPhoneVN(null), false);
  });

  test("isValidEmail validates email format accurately", () => {
    assert.strictEqual(validators.isValidEmail("user@giadinhxanh.vn"), true);
    assert.strictEqual(validators.isValidEmail("a.b+1@sub.domain.com"), true);

    assert.strictEqual(validators.isValidEmail("invalid-email"), false);
    assert.strictEqual(validators.isValidEmail("user@"), false);
    assert.strictEqual(validators.isValidEmail("@domain.com"), false);
    assert.strictEqual(validators.isValidEmail("user @domain.com"), false);
    assert.strictEqual(validators.isValidEmail(""), false);
  });

  test("isUuid validates UUID strings accurately", () => {
    assert.strictEqual(validators.isUuid("a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11"), true);
    assert.strictEqual(validators.isUuid("A0EEBC99-9C0B-4EF8-BB6D-6BB9BD380A11"), true);

    assert.strictEqual(validators.isUuid("1042"), false);
    assert.strictEqual(validators.isUuid("not-a-uuid"), false);
    assert.strictEqual(validators.isUuid(12345), false);
    assert.strictEqual(validators.isUuid(null), false);
  });

  test("normalizeId handles numeric IDs, UUIDs, empty inputs, and leading-zero codes", () => {
    assert.strictEqual(validators.normalizeId("101"), 101);
    assert.strictEqual(validators.normalizeId(202), 202);
    assert.strictEqual(
      validators.normalizeId("a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11"),
      "a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11"
    );
    assert.strictEqual(validators.normalizeId(""), null);
    assert.strictEqual(validators.normalizeId(null), null);
    assert.strictEqual(validators.normalizeId(undefined), null);
  });

  test("validateScheduledTime rejects past and malformed dates, accepts future and empty", () => {
    const emptyRes = validators.validateScheduledTime("");
    assert.strictEqual(emptyRes.ok, true);
    assert.ok(Date.parse(emptyRes.iso) > 0);

    const futureIso = new Date(Date.now() + 3600 * 1000).toISOString();
    const futureRes = validators.validateScheduledTime(futureIso);
    assert.strictEqual(futureRes.ok, true);

    const pastRes = validators.validateScheduledTime("2020-01-01T09:00:00.000Z");
    assert.strictEqual(pastRes.ok, false);

    const badRes = validators.validateScheduledTime("not-a-date");
    assert.strictEqual(badRes.ok, false);
  });

  test("validateNonNegativeAmount accepts 0 and positive numbers, rejects negative and non-finite", () => {
    assert.deepStrictEqual(validators.validateNonNegativeAmount(0), { ok: true, value: 0 });
    assert.deepStrictEqual(validators.validateNonNegativeAmount("150000"), { ok: true, value: 150000 });
    assert.strictEqual(validators.validateNonNegativeAmount(-1).ok, false);
    assert.strictEqual(validators.validateNonNegativeAmount("abc").ok, false);
    assert.strictEqual(validators.validateNonNegativeAmount(Infinity).ok, false);
  });
});

describe("UNIT TESTS — Auth Middleware (JWT-lite & RBAC)", () => {
  test("signAuthToken & verifyAuthToken round-trip and reject tampered/expired tokens", () => {
    const token = auth.signAuthToken({
      user_id: "u-101",
      role: "customer",
      full_name: "Nguyễn Minh Thảo"
    });
    const decoded = auth.verifyAuthToken(token);
    assert.deepStrictEqual(decoded, {
      user_id: "u-101",
      role: "customer",
      full_name: "Nguyễn Minh Thảo"
    });

    const parts = token.split(".");
    const tamperedSig = `${parts[0]}.${parts[1]}.invalidSigXYZ`;
    assert.strictEqual(auth.verifyAuthToken(tamperedSig), null);

    const tamperedPayload = `${parts[0]}.${Buffer.from(JSON.stringify({ sub: "admin", role: "admin", exp: 9999999999 })).toString("base64url")}.${parts[2]}`;
    assert.strictEqual(auth.verifyAuthToken(tamperedPayload), null);

    const expiredToken = auth.signAuthToken({ user_id: "u-1", role: "customer" }, -10);
    assert.strictEqual(auth.verifyAuthToken(expiredToken), null);

    assert.strictEqual(auth.verifyAuthToken("malformed"), null);
    assert.strictEqual(auth.verifyAuthToken(null), null);
  });

  test("resolveAuthUser reads Bearer and x-gdx-token headers", () => {
    const token = auth.signAuthToken({ user_id: "u-2", role: "worker", full_name: "Lan" });
    const u1 = auth.resolveAuthUser({ headers: { authorization: `Bearer ${token}` } });
    assert.strictEqual(u1.user_id, "u-2");
    assert.strictEqual(u1.role, "worker");

    const u2 = auth.resolveAuthUser({ headers: { "x-gdx-token": token } });
    assert.strictEqual(u2.user_id, "u-2");

    assert.strictEqual(auth.resolveAuthUser({ headers: {} }), null);
  });

  test("requireAuth returns 401 when unauthenticated, 403 on wrong role, user on match", () => {
    const res401 = createMockRes();
    const out401 = auth.requireAuth({ headers: {} }, res401, ["admin"]);
    assert.strictEqual(out401, null);
    assert.strictEqual(res401.statusCode, 401);

    const custToken = auth.signAuthToken({ user_id: "u-1", role: "customer" });
    const res403 = createMockRes();
    const out403 = auth.requireAuth({ headers: { authorization: `Bearer ${custToken}` } }, res403, ["admin"]);
    assert.strictEqual(out403, null);
    assert.strictEqual(res403.statusCode, 403);

    const adminToken = auth.signAuthToken({ user_id: "u-9", role: "admin" });
    const res200 = createMockRes();
    const out200 = auth.requireAuth({ headers: { authorization: `Bearer ${adminToken}` } }, res200, ["admin"]);
    assert.strictEqual(out200.role, "admin");
    assert.strictEqual(res200.statusCode, null);
  });
});

describe("UNIT TESTS — Booking Service & Shared Mock Store", () => {
  test("autoExpirePendingBookings expires only pending bookings older than 24h", async () => {
    const oldTime = new Date(Date.now() - 25 * 3600 * 1000).toISOString();
    const freshTime = new Date(Date.now() - 2 * 3600 * 1000).toISOString();
    const fakeDb = {
      bookings: [
        { booking_id: 1, customer_id: 101, status: "pending", created_at: oldTime },
        { booking_id: 2, customer_id: 101, status: "pending", created_at: freshTime },
        { booking_id: 3, customer_id: 101, status: "confirmed", created_at: oldTime }
      ],
      customer_profiles: [{ customer_id: 101, user_id: "u-101" }],
      booking_status_history: [],
      notifications: []
    };

    const expiredCount = await autoExpirePendingBookings(fakeDb, false, null, { persist: false });
    assert.strictEqual(expiredCount, 1);
    assert.strictEqual(fakeDb.bookings[0].status, "auto_cancelled");
    assert.strictEqual(fakeDb.bookings[1].status, "pending");
    assert.strictEqual(fakeDb.bookings[2].status, "confirmed");
    assert.strictEqual(fakeDb.booking_status_history.length, 1);
    assert.strictEqual(fakeDb.booking_status_history[0].new_status, "auto_cancelled");
    assert.strictEqual(fakeDb.notifications.length, 1);
  });

  test("db-mock maintains referential integrity and hides sensitive fields in public view", () => {
    const db = dbMock.createInitialStore();
    const userIds = new Set(db.users.map((u) => u.user_id));
    const catIds = new Set(db.service_categories.map((c) => c.category_id));
    const custIds = new Set(db.customer_profiles.map((c) => c.customer_id));

    for (const cp of db.customer_profiles) {
      assert.ok(userIds.has(cp.user_id), `customer ${cp.customer_id} references valid user`);
    }
    for (const pp of db.worker_profiles) {
      assert.ok(userIds.has(pp.user_id), `worker ${pp.worker_id} references valid user`);
    }
    for (const svc of db.services) {
      assert.ok(catIds.has(svc.category_id), `service ${svc.service_id} references valid category`);
    }
    for (const bk of db.bookings) {
      assert.ok(custIds.has(bk.customer_id), `booking ${bk.booking_id} references valid customer`);
    }

    const publicProvs = dbMock.getWorkerPublicProfiles(db);
    assert.ok(publicProvs.length > 0);
    for (const p of publicProvs) {
      assert.strictEqual(p.id_card_number, undefined, "Public view must not leak id_card_number");
    }
  });
});

describe("UNIT TESTS — Frontend Formatters ES Module", () => {
  test("formatters compute distance, money, XSS escaping, CCCD masking, and timers", async () => {
    const fmtUrl = pathToFileURL(path.resolve(__dirname, "../public/js/core/formatters.js")).href;
    const fmt = await import(fmtUrl);

    assert.strictEqual(fmt.calcDistanceKm(10.77, 106.7, 10.77, 106.7), "0.4");
    const dist = Number(fmt.calcDistanceKm(10.7289, 106.7124, 10.7769, 106.7009));
    assert.ok(dist > 4 && dist < 7, `Expected ~5.5 km, got ${dist}`);

    assert.ok(fmt.formatMoney(255000).includes("255.000"));
    assert.ok(fmt.formatMoney(0).includes("0"));

    const xss = fmt.escapeHtml(`<script>alert("x")</script> & 'ok'`);
    assert.ok(!xss.includes("<script>"));
    assert.ok(xss.includes("&lt;script&gt;"));
    assert.ok(xss.includes("&amp;"));

    assert.strictEqual(fmt.formatTimer(3665), "01:01:05");
    assert.strictEqual(fmt.formatSeconds(65), "00:01:05");
    assert.strictEqual(fmt.formatCccd("079098001234"), "079••••1234");

    assert.ok(fmt.statusBadge("pending").includes("Chờ"));
    assert.ok(fmt.paymentBadge("paid").includes("badge"));
    assert.ok(fmt.priorityBadge("high").includes("badge"));
  });
});
