const { describe, test, before, after } = require("node:test");
const assert = require("node:assert");
const http = require("node:http");
const path = require("node:path");
const { spawn } = require("node:child_process");

const { signAuthToken } = require("../backend/middleware/auth");
const { createInitialStore } = require("../shared/db-mock");

let targetPort = 3000;
let serverProcess = null;

function mondayAtTenVietnam(daysFromNow) {
  const date = new Date(Date.now() + daysFromNow * 86400000);
  date.setUTCDate(date.getUTCDate() + (8 - date.getUTCDay()) % 7);
  date.setUTCHours(3, 0, 0, 0);
  return date.toISOString();
}

function pingServer(port) {
  return new Promise((resolve) => {
    const req = http.get(`http://127.0.0.1:${port}/api/status`, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on("error", () => resolve(false));
    req.setTimeout(500, () => {
      req.destroy();
      resolve(false);
    });
  });
}

function makeRequest(method, reqPath, body = null, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port: targetPort,
        path: reqPath,
        method,
        headers: {
          "Content-Type": "application/json",
          ...headers
        }
      },
      (res) => {
        let data = "";
        res.on("data", (chunk) => {
          data += chunk;
        });
        res.on("end", () => {
          try {
            resolve({ statusCode: res.statusCode, data: JSON.parse(data) });
          } catch {
            resolve({ statusCode: res.statusCode, raw: data });
          }
        });
      }
    );
    req.on("error", reject);
    if (body !== null) req.write(JSON.stringify(body));
    req.end();
  });
}

describe("INTEGRATION TESTS — Auth, Security, Order Lifecycle, Contract Parity", () => {
  const seed = createInitialStore();
  const custProfile = seed.customer_profiles[0];
  const otherCustProfile = seed.customer_profiles[1];
  const prov1Profile = seed.worker_profiles[0];
  const prov2Profile = seed.worker_profiles[1];

  const custToken = signAuthToken({
    user_id: custProfile.user_id,
    role: "customer",
    full_name: "Minh Thảo"
  });
  const otherCustToken = signAuthToken({
    user_id: otherCustProfile.user_id,
    role: "customer",
    full_name: "Khách Khác"
  });
  const prov1Token = signAuthToken({
    user_id: prov1Profile.user_id,
    role: "worker",
    full_name: "Thợ 1"
  });
  const prov2Token = signAuthToken({
    user_id: prov2Profile.user_id,
    role: "worker",
    full_name: "Thợ 2"
  });
  const adminToken = signAuthToken({
    user_id: "c2eebc99-9c0b-4ef8-bb6d-6bb9bd380c99",
    role: "admin",
    full_name: "Admin"
  });

  before(async () => {
    const isRunning = await pingServer(3000);
    if (!isRunning) {
      serverProcess = spawn(process.execPath, ["server.js"], {
        cwd: path.resolve(__dirname, ".."),
        stdio: "pipe"
      });
      for (let i = 0; i < 25; i++) {
        await new Promise((r) => setTimeout(r, 200));
        if (await pingServer(3000)) break;
      }
    }
    await makeRequest("POST", "/api/supabase/reset-local");
  });

  after(async () => {
    await makeRequest("POST", "/api/supabase/reset-local");
    if (serverProcess) serverProcess.kill();
  });

  test("INT-01: Auth registration enforces phone, password, and blocks public worker registration", async () => {
    const badPhone = await makeRequest("POST", "/api/auth/register", {
      full_name: "Bad Phone",
      phone_number: "12345",
      password: "Password123",
      role: "customer"
    });
    assert.strictEqual(badPhone.statusCode, 400);

    const provReg = await makeRequest("POST", "/api/auth/register", {
      full_name: "Freelance Prov",
      phone_number: "0988112233",
      password: "Password123",
      role: "worker"
    });
    assert.strictEqual(provReg.statusCode, 403);

    const uniquePhone = "09" + String(Date.now()).slice(-8);
    const okReg = await makeRequest("POST", "/api/auth/register", {
      full_name: "Khách Mới",
      phone_number: uniquePhone,
      email: `${uniquePhone}@test.vn`,
      password: "Password123",
      role: "customer"
    });
    assert.strictEqual(okReg.statusCode, 201);
    assert.ok(okReg.data.token);

    const dupReg = await makeRequest("POST", "/api/auth/register", {
      full_name: "Trùng SĐT",
      phone_number: uniquePhone,
      password: "Password123",
      role: "customer"
    });
    assert.strictEqual(dupReg.statusCode, 409);

    const badLogin = await makeRequest("POST", "/api/auth/login", {
      identifier: uniquePhone,
      password: "WrongPassword"
    });
    assert.strictEqual(badLogin.statusCode, 401);
  });

  test("INT-02 [SECURITY]: Unauthenticated write operations on bookings MUST be rejected with 401", async () => {
    const future = new Date(Date.now() + 3 * 86400000).toISOString();
    const unauthCreate = await makeRequest("POST", "/api/bookings", {
      customer_id: custProfile.customer_id,
      service_id: 301,
      ward_id: "27403",
      address: "Unauth Test",
      scheduled_time: future
    });
    assert.strictEqual(unauthCreate.statusCode, 401, "POST /api/bookings without token must return 401");

    const unauthAccept = await makeRequest("POST", "/api/bookings/1042/accept", {
      worker_id: prov1Profile.worker_id
    });
    assert.strictEqual(unauthAccept.statusCode, 401, "POST /api/bookings/:id/accept without token must return 401");

    const unauthStart = await makeRequest("POST", "/api/bookings/1042/start", {});
    assert.strictEqual(unauthStart.statusCode, 401, "POST /api/bookings/:id/start without token must return 401");

    const unauthComplete = await makeRequest("POST", "/api/bookings/1042/complete", {});
    assert.strictEqual(unauthComplete.statusCode, 401, "POST /api/bookings/:id/complete without token must return 401");
  });

  test("INT-03 [SECURITY]: Backend must derive customer_id & worker_id from token, ignoring spoofed body IDs", async () => {
    const future = mondayAtTenVietnam(35);
    const createRes = await makeRequest(
      "POST",
      "/api/bookings",
      {
        customer_id: 99999,
        worker_id: null,
        service_id: 301,
        ward_id: "27403",
        address: "14 Phú Mỹ Hưng, Q7",
        scheduled_time: future,
        total_amount: 255000
      },
      { Authorization: `Bearer ${custToken}` }
    );
    assert.strictEqual(createRes.statusCode, 201);
    assert.strictEqual(
      createRes.data.booking.customer_id,
      custProfile.customer_id,
      "Saved customer_id must come from token (101), not spoofed body (99999)"
    );

    const bkId = createRes.data.booking.booking_id;
    const acceptRes = await makeRequest(
      "POST",
      `/api/bookings/${bkId}/accept`,
      { worker_id: 99999 },
      { Authorization: `Bearer ${prov1Token}` }
    );
    assert.strictEqual(acceptRes.statusCode, 200);
    assert.strictEqual(
      acceptRes.data.booking.worker_id,
      prov1Profile.worker_id,
      "Saved worker_id must come from token (201), not spoofed body (99999)"
    );
  });

  test("INT-04 [RBAC]: Role-scoped GET /api/bookings and GET /api/bookings/:id must enforce ownership", async () => {
    const unauthList = await makeRequest("GET", "/api/bookings");
    assert.strictEqual(unauthList.statusCode, 401, "GET /api/bookings must require authentication");

    const custList = await makeRequest("GET", "/api/bookings", null, {
      Authorization: `Bearer ${custToken}`
    });
    assert.strictEqual(custList.statusCode, 200);
    assert.ok(Array.isArray(custList.data.bookings));
    assert.ok(custList.data.bookings.length > 0);
    const sampleId = custList.data.bookings[0].booking_id;

    const crossDetail = await makeRequest("GET", `/api/bookings/${sampleId}`, null, {
      Authorization: `Bearer ${otherCustToken}`
    });
    assert.strictEqual(crossDetail.statusCode, 403, "Another customer must get 403 on GET /api/bookings/:id");
  });

  test("INT-05 [CONCURRENCY]: Two workers accepting the same broadcast booking concurrently yields [200, 409]", async () => {
    const future = mondayAtTenVietnam(42);
    const createRes = await makeRequest(
      "POST",
      "/api/bookings",
      {
        customer_id: custProfile.customer_id,
        worker_id: null,
        service_id: 301,
        ward_id: "27403",
        address: "Concurrent Test Address",
        scheduled_time: future,
        total_amount: 170000
      },
      { Authorization: `Bearer ${custToken}` }
    );
    assert.strictEqual(createRes.statusCode, 201);
    const bkId = createRes.data.booking.booking_id;

    const [r1, r2] = await Promise.all([
      makeRequest(
        "POST",
        `/api/bookings/${bkId}/accept`,
        { worker_id: prov1Profile.worker_id },
        { Authorization: `Bearer ${prov1Token}` }
      ),
      makeRequest(
        "POST",
        `/api/bookings/${bkId}/accept`,
        { worker_id: prov2Profile.worker_id },
        { Authorization: `Bearer ${prov2Token}` }
      )
    ]);

    const sorted = [r1.statusCode, r2.statusCode].sort();
    assert.deepStrictEqual(sorted, [200, 409], `Expected [200, 409], got [${sorted}]`);
  });

  test("INT-06 [STATE MACHINE & OWNERSHIP]: Reject illegal status jumps and cross-worker mutations", async () => {
    const future = mondayAtTenVietnam(49);
    const createRes = await makeRequest(
      "POST",
      "/api/bookings",
      {
        customer_id: custProfile.customer_id,
        worker_id: null,
        service_id: 301,
        ward_id: "27403",
        address: "State Machine Test",
        scheduled_time: future,
        total_amount: 200000
      },
      { Authorization: `Bearer ${custToken}` }
    );
    const bkId = createRes.data.booking.booking_id;

    // Cannot start or complete while pending
    const startPending = await makeRequest(
      "POST",
      `/api/bookings/${bkId}/start`,
      {},
      { Authorization: `Bearer ${prov1Token}` }
    );
    assert.ok([400, 403, 409].includes(startPending.statusCode), "Cannot /start a pending booking");

    // Accept by prov1
    const acc = await makeRequest(
      "POST",
      `/api/bookings/${bkId}/accept`,
      { worker_id: prov1Profile.worker_id },
      { Authorization: `Bearer ${prov1Token}` }
    );
    assert.strictEqual(acc.statusCode, 200);

    // Cross-worker start must be 403
    const prov2Start = await makeRequest(
      "POST",
      `/api/bookings/${bkId}/start`,
      {},
      { Authorization: `Bearer ${prov2Token}` }
    );
    assert.strictEqual(prov2Start.statusCode, 403, "Another worker must not /start prov1's booking");

    // Cannot complete while confirmed (skipping in_progress)
    const jumpComplete = await makeRequest(
      "POST",
      `/api/bookings/${bkId}/complete`,
      {},
      { Authorization: `Bearer ${prov1Token}` }
    );
    assert.ok([400, 409].includes(jumpComplete.statusCode), "Cannot jump confirmed -> completed");

    // Valid start -> complete
    const startOk = await makeRequest(
      "POST",
      `/api/bookings/${bkId}/start`,
      {},
      { Authorization: `Bearer ${prov1Token}` }
    );
    assert.strictEqual(startOk.statusCode, 200);
    assert.strictEqual(startOk.data.booking.status, "in_progress");

    const completeOk = await makeRequest(
      "POST",
      `/api/bookings/${bkId}/complete`,
      {},
      { Authorization: `Bearer ${prov1Token}` }
    );
    assert.strictEqual(completeOk.statusCode, 200);
    assert.strictEqual(completeOk.data.booking.status, "completed");

    // Cannot cancel completed booking
    const cancelCompleted = await makeRequest(
      "POST",
      `/api/bookings/${bkId}/cancel`,
      { reason: "Too late" },
      { Authorization: `Bearer ${custToken}` }
    );
    assert.ok([400, 409].includes(cancelCompleted.statusCode), "Cannot cancel already completed booking");
  });

  test("INT-07 [CONTRACT PARITY]: PATCH /api/bookings/:id/incidental (called by worker.js) must succeed", async () => {
    const patchRes = await makeRequest(
      "PATCH",
      "/api/bookings/1042/incidental",
      {
        total_incidental: 25000,
        incidental_Specify: "Nước lau sàn chuyên dụng"
      },
      { Authorization: `Bearer ${prov1Token}` }
    );
    assert.strictEqual(
      patchRes.statusCode,
      200,
      `Frontend calls PATCH /api/bookings/:id/incidental, got HTTP ${patchRes.statusCode}`
    );
    assert.strictEqual(patchRes.data.ok, true);
  });

  test("INT-08: Worker online-gps, Customer addresses/favorites/tickets, and Admin RBAC", async () => {
    const gpsRes = await makeRequest(
      "PATCH",
      "/api/worker/online-gps",
      {
        worker_id: prov1Profile.worker_id,
        is_available_online: false,
        lattitude: 0,
        longtitude: 0
      },
      { Authorization: `Bearer ${prov1Token}` }
    );
    assert.strictEqual(gpsRes.statusCode, 200);
    assert.strictEqual(gpsRes.data.ok, true);
    assert.strictEqual(gpsRes.data.worker_profile.user_id, prov1Profile.user_id);
    assert.strictEqual(gpsRes.data.worker_profile.is_available_online, false);
    assert.strictEqual(gpsRes.data.worker_profile.lattitude, 0);
    assert.strictEqual(gpsRes.data.worker_profile.longtitude, 0);

    const bootstrap = await makeRequest("GET", "/api/bootstrap", null, { Authorization: `Bearer ${prov1Token}` });
    assert.strictEqual(bootstrap.statusCode, 200);
    const savedProfile = bootstrap.data.db.worker_profiles.find((profile) => profile.user_id === prov1Profile.user_id);
    assert.strictEqual(savedProfile.is_available_online, false);
    assert.strictEqual(savedProfile.lattitude, 0);
    assert.strictEqual(savedProfile.longtitude, 0);

    const addrRes = await makeRequest(
      "POST",
      "/api/customer/addresses",
      {
        customer_id: custProfile.customer_id,
        label: "Nhà Test",
        street_address: "123 Lê Lợi, Q1",
        ward_id: "27403"
      },
      { Authorization: `Bearer ${custToken}` }
    );
    assert.strictEqual(addrRes.statusCode, 201);

    const unauthAdmin = await makeRequest("GET", "/api/admin/audit-logs");
    assert.strictEqual(unauthAdmin.statusCode, 401);

    const custAdmin = await makeRequest("GET", "/api/admin/audit-logs", null, {
      Authorization: `Bearer ${custToken}`
    });
    assert.strictEqual(custAdmin.statusCode, 403);

    const okAdmin = await makeRequest("GET", "/api/admin/audit-logs", null, {
      Authorization: `Bearer ${adminToken}`
    });
    assert.strictEqual(okAdmin.statusCode, 200);
  });

  test("INT-09: Worker capabilities persist description and replace or clear areas", async () => {
    const workerId = prov2Profile.worker_id;
    const headers = { Authorization: `Bearer ${prov2Token}` };
    const info = "Nhận việc theo khu vực đã đăng ký.";

    for (const wardIds of [["27403"], ["27403", "00112"], []]) {
      const result = await makeRequest("PUT", "/api/worker/capabilities", {
        worker_id: workerId,
        info,
        ward_ids: wardIds
      }, headers);
      assert.strictEqual(result.statusCode, 200);
      assert.strictEqual(result.data.ok, true);

      const bootstrap = await makeRequest("GET", "/api/bootstrap", null, headers);
      assert.strictEqual(bootstrap.statusCode, 200);
      const { worker_profiles, worker_areas } = bootstrap.data.db;
      const profile = worker_profiles.find((item) => item.user_id === prov2Profile.user_id);
      assert.strictEqual(profile.info, info);
      const confirmedWardIds = worker_areas.filter((area) => area.worker_id === workerId).map((area) => area.ward_id);
      assert.deepStrictEqual(confirmedWardIds.sort(), [...wardIds].sort());
    }

    const areaOnly = await makeRequest("PUT", "/api/worker/capabilities", {
      worker_id: prov1Profile.worker_id,
      ward_ids: ["00112", "00112"]
    }, headers);
    assert.strictEqual(areaOnly.statusCode, 200);
    assert.strictEqual(areaOnly.data.worker_profile.worker_id, workerId);
    assert.strictEqual(areaOnly.data.worker_profile.info, info);

    const invalid = await makeRequest("PUT", "/api/worker/capabilities", {
      ward_ids: ["unknown"]
    }, headers);
    assert.strictEqual(invalid.statusCode, 400);

    const bootstrap = await makeRequest("GET", "/api/bootstrap", null, headers);
    const savedWardIds = bootstrap.data.db.worker_areas
      .filter((area) => area.worker_id === workerId)
      .map((area) => area.ward_id);
    assert.deepStrictEqual(savedWardIds, ["00112"]);

    const bookingFields = {
      service_id: 301,
      ward_id: "00112",
      scheduled_time: mondayAtTenVietnam(14)
    };
    const customerHeaders = { Authorization: `Bearer ${custToken}` };
    const matching = await makeRequest("GET", `/api/bookings/eligible-workers?${new URLSearchParams(bookingFields)}`, null, customerHeaders);
    assert.strictEqual(matching.statusCode, 200);
    assert.ok(matching.data.workers.some((worker) => worker.worker_id === workerId));

    const booking = await makeRequest("POST", "/api/bookings", {
      ...bookingFields,
      address: "Địa chỉ kiểm thử khu vực mới",
      worker_id: workerId
    }, customerHeaders);
    assert.strictEqual(booking.statusCode, 201);
    const jobs = await makeRequest("GET", "/api/worker/jobs", null, headers);
    assert.strictEqual(jobs.statusCode, 200);
    assert.ok(jobs.data.jobs.some((job) => job.booking_id === booking.data.booking.booking_id));
  });

  test("Assigned services stay scoped to the authenticated worker", async () => {
    const endpoint = "/api/worker/assigned-services";
    const anonymous = await makeRequest("GET", endpoint);
    assert.strictEqual(anonymous.statusCode, 401);
    const customer = await makeRequest("GET", endpoint, null, { Authorization: "Bearer " + custToken });
    assert.strictEqual(customer.statusCode, 403);
    const worker = await makeRequest("GET", endpoint, null, { Authorization: "Bearer " + prov2Token });
    assert.strictEqual(worker.statusCode, 200);
    assert.strictEqual(worker.data.worker_id, prov2Profile.worker_id);
    const serviceIds = seed.worker_services.filter(row => row.worker_id === prov2Profile.worker_id)
      .map(row => String(row.service_id)).sort();
    assert.deepStrictEqual(worker.data.services.map(service => String(service.service_id)).sort(), serviceIds);
  });

  test("Worker calendar hides and blocks orders that overlap a saved rest period", async () => {
    const workerId = prov2Profile.worker_id;
    const worker = { Authorization: `Bearer ${prov2Token}` };
    const otherWorker = { Authorization: `Bearer ${prov1Token}` };
    const customer = { Authorization: `Bearer ${custToken}` };
    const scheduled = mondayAtTenVietnam(28);
    const day = scheduled.slice(0, 10);
    const calendarPath = "/api/worker/calendar";
    const weekPath = `${calendarPath}?week=${day}`;
    const ward = "27403";
    const bookingData = {
      service_id: 301, ward_id: ward, address: "Worker calendar test",
      scheduled_time: scheduled
    };
    const areas = await makeRequest("PUT", "/api/worker/capabilities", { ward_ids: [ward] }, worker);
    assert.strictEqual(areas.statusCode, 200);
    const canBook = async (fields = bookingData) => {
      const path = "/api/bookings/eligible-workers?" + new URLSearchParams(fields);
      const result = await makeRequest("GET", path, null, customer);
      return result.data.workers.some((item) => item.worker_id === workerId);
    };
    assert.ok(await canBook());
    const broadcast = await makeRequest("POST", "/api/bookings", bookingData, customer);
    assert.strictEqual(broadcast.statusCode, 201);
    const broadcastId = broadcast.data.booking.booking_id;

    const rest = await makeRequest("POST", calendarPath, {
      date: day, start_time: "12:00", end_time: "14:00", reason: "Nghỉ trưa"
    }, worker);
    assert.strictEqual(rest.statusCode, 201);
    const stored = await makeRequest("GET", weekPath, null, worker);
    assert.ok(stored.data.exceptions.some((item) => item.id === rest.data.exception.id));
    assert.strictEqual(await canBook(), false);
    assert.strictEqual(await canBook({ ...bookingData, scheduled_time: `${day}T09:00:00+07:00` }), true);
    const hiddenJobs = await makeRequest("GET", "/api/worker/jobs", null, worker);
    assert.ok(!hiddenJobs.data.jobs.some((job) => job.booking_id === broadcastId));
    assert.strictEqual((await makeRequest("POST", `/api/bookings/${broadcastId}/accept`, {}, worker)).statusCode, 403);
    assert.strictEqual((await makeRequest("POST", "/api/bookings", { ...bookingData, worker_id: workerId }, customer)).statusCode, 409);

    const deleteRest = `${calendarPath}?rest_id=${rest.data.exception.id}`;
    await makeRequest("DELETE", deleteRest, null, otherWorker);
    assert.strictEqual(await canBook(), false);
    assert.strictEqual((await makeRequest("DELETE", deleteRest, null, worker)).statusCode, 200);
    assert.ok(await canBook());
    const direct = await makeRequest("POST", "/api/bookings", { ...bookingData, worker_id: workerId }, customer);
    assert.strictEqual(direct.statusCode, 201);
    const events = await makeRequest("GET", weekPath, null, worker);
    const event = events.data.bookings.find((item) => item.id === direct.data.booking.booking_id);
    assert.strictEqual(event.address, bookingData.address);
    assert.strictEqual(event.end - event.start, 180 * 60000);
    assert.strictEqual((await makeRequest("POST", calendarPath, { date: day }, worker)).statusCode, 409);
    const directPath = `/api/bookings/${event.id}`;
    assert.strictEqual((await makeRequest("POST", `${directPath}/accept`, {}, worker)).statusCode, 200);
    assert.strictEqual((await makeRequest("POST", `${directPath}/start`, {}, worker)).statusCode, 200);
    const running = await makeRequest("GET", weekPath, null, worker);
    assert.strictEqual(running.data.bookings.find((item) => item.id === event.id).status, "in_progress");
    assert.strictEqual((await makeRequest("POST", `${directPath}/complete`, {}, worker)).statusCode, 200);

    const additional = await makeRequest("POST", "/api/bookings", { ...bookingData, worker_id: workerId }, customer);
    assert.strictEqual(additional.statusCode, 201);
    const cancelledId = additional.data.booking.booking_id;
    assert.strictEqual((await makeRequest("POST", `/api/bookings/${cancelledId}/cancel`, {}, customer)).statusCode, 200);
    const history = await makeRequest("GET", weekPath, null, worker);
    assert.strictEqual(history.data.bookings.find((item) => item.id === event.id).status, "completed");
    assert.strictEqual(history.data.bookings.find((item) => item.id === cancelledId).status, "cancelled");
    const allDay = await makeRequest("POST", calendarPath, { date: day }, worker);
    assert.strictEqual(allDay.statusCode, 201);
    assert.strictEqual(allDay.data.exception.start_time, "00:00");
    assert.strictEqual(allDay.data.exception.end_time, "24:00");
    assert.strictEqual(await canBook(), false);
    assert.strictEqual((await makeRequest("DELETE", `${calendarPath}?rest_id=${allDay.data.exception.id}`, null, worker)).statusCode, 200);
    assert.ok(await canBook());
  });

  test("INT-10 [DIRECT DISPATCH & OWNERSHIP]: Only assigned worker can accept; customer/worker IDs come from token", async () => {
    const future = mondayAtTenVietnam(21);
    const online = await makeRequest("PATCH", "/api/worker/online-gps", { is_available_online: true }, {
      Authorization: `Bearer ${prov1Token}`
    });
    assert.strictEqual(online.statusCode, 200);
    const createRes = await makeRequest(
      "POST",
      "/api/bookings",
      {
        customer_id: 99999,
        worker_id: prov1Profile.worker_id,
        service_id: 301,
        ward_id: "27403",
        address: "Direct Dispatch Ownership Test",
        scheduled_time: future,
        total_amount: 170000
      },
      { Authorization: `Bearer ${custToken}` }
    );
    assert.strictEqual(createRes.statusCode, 201);
    const created = createRes.data.booking;
    assert.strictEqual(created.customer_id, custProfile.customer_id);
    assert.strictEqual(String(created.worker_id), String(prov1Profile.worker_id));
    assert.strictEqual(created.dispatch_type, "direct");

    const crossCustomerCancel = await makeRequest(
      "POST",
      `/api/bookings/${created.booking_id}/cancel`,
      { user_id: custProfile.user_id },
      { Authorization: `Bearer ${otherCustToken}` }
    );
    assert.strictEqual(crossCustomerCancel.statusCode, 403);

    const wrongWorkerAccept = await makeRequest(
      "POST",
      `/api/bookings/${created.booking_id}/accept`,
      { worker_id: prov1Profile.worker_id },
      { Authorization: `Bearer ${prov2Token}` }
    );
    assert.strictEqual(wrongWorkerAccept.statusCode, 403);
    assert.strictEqual(wrongWorkerAccept.data.code, "NOT_ELIGIBLE_FOR_JOB");

    const accept = await makeRequest(
      "POST",
      `/api/bookings/${created.booking_id}/accept`,
      { worker_id: 99999, user_id: otherCustProfile.user_id },
      { Authorization: `Bearer ${prov1Token}` }
    );
    assert.strictEqual(accept.statusCode, 200);
    assert.strictEqual(String(accept.data.booking.worker_id), String(prov1Profile.worker_id));

    const start = await makeRequest(
      "POST",
      `/api/bookings/${created.booking_id}/start`,
      { worker_id: 99999, user_id: otherCustProfile.user_id },
      { Authorization: `Bearer ${prov1Token}` }
    );
    assert.strictEqual(start.statusCode, 200);
    assert.strictEqual(start.data.booking.status, "in_progress");

    const complete = await makeRequest(
      "POST",
      `/api/bookings/${created.booking_id}/complete`,
      { worker_id: 99999, user_id: otherCustProfile.user_id },
      { Authorization: `Bearer ${prov1Token}` }
    );
    assert.strictEqual(complete.statusCode, 200);
    assert.strictEqual(complete.data.booking.status, "completed");

    const missingBooking = await makeRequest(
      "POST",
      "/api/bookings/999999999/accept",
      {},
      { Authorization: `Bearer ${prov1Token}` }
    );
    assert.strictEqual(missingBooking.statusCode, 404);
  });

  test("INT-11 [SECURITY REGRESSION]: Banned login 403, cross-worker incidental 403, unauth pay/gps 401, internal ticket hidden", async () => {
    // 1. Unauthenticated payment and worker online-gps must return 401
    const unauthPay = await makeRequest("POST", "/api/bookings/1041/pay", {});
    assert.strictEqual(unauthPay.statusCode, 401);

    const unauthGps = await makeRequest("PATCH", "/api/worker/online-gps", {
      worker_id: prov1Profile.worker_id,
      is_available_online: false
    });
    assert.strictEqual(unauthGps.statusCode, 401);

    // 2. Cross-worker RPC update-incidental must return 403 (booking 1041 belongs to prov2=202)
    const crossInc = await makeRequest(
      "POST",
      "/api/rpc/update-incidental",
      { booking_id: 1041, total_incidental: 50000, notes: "unauthorized" },
      { Authorization: `Bearer ${prov1Token}` }
    );
    assert.strictEqual(crossInc.statusCode, 403);

    // 3. Unauthenticated GET /api/tickets/701/messages?role=admin must NOT expose internal notes
    await makeRequest(
      "POST",
      "/api/tickets/701/messages",
      { content: "Internal note regression test", visibility: "internal" },
      { Authorization: `Bearer ${adminToken}` }
    );
    const unauthTickets = await makeRequest("GET", "/api/tickets/701/messages?role=admin");
    assert.strictEqual(unauthTickets.statusCode, 401);
    assert.strictEqual(unauthTickets.data.messages, undefined);

    // 4. Banned user (is_active: false) login must be rejected with 403
    const targetCustUser = seed.users.find((u) => String(u.user_id) === String(custProfile.user_id));
    await makeRequest(
      "PATCH",
      `/api/admin/users/${targetCustUser.user_id}/toggle-active`,
      {},
      { Authorization: `Bearer ${adminToken}` }
    );
    const bannedLogin = await makeRequest("POST", "/api/auth/login", {
      identifier: targetCustUser.phone_number,
      password: targetCustUser.password || "123456"
    });
    assert.strictEqual(bannedLogin.statusCode, 403);
  });

  test("INT-12 [DEVOPS, CRASHLYTICS & ANALYTICS]: Environments, error deduplication/resolve, and analytics funnel", async () => {
    const devStatus = await makeRequest("GET", "/api/status");
    assert.strictEqual(devStatus.statusCode, 200);
    assert.strictEqual(devStatus.data.environment, "development");

    const stgStatus = await makeRequest("GET", "/api/status?mode=staging");
    assert.strictEqual(stgStatus.statusCode, 200);
    assert.strictEqual(stgStatus.data.environment, "staging");

    const prodStatus = await makeRequest("GET", "/api/status?mode=production");
    assert.strictEqual(prodStatus.statusCode, 200);
    assert.strictEqual(prodStatus.data.environment, "production");

    const pubCfg = await makeRequest("GET", "/api/config/public?mode=staging");
    assert.strictEqual(pubCfg.statusCode, 200);
    assert.strictEqual(pubCfg.data.environment, "staging");

    const err1 = await makeRequest("POST", "/api/monitoring/errors", {
      source: "frontend",
      severity: "error",
      message: "INT-12 Test Crash",
      screen: "1.2",
      user_role: "customer"
    });
    assert.strictEqual(err1.statusCode, 201);
    const errId = err1.data.error_log.error_id;

    const err2 = await makeRequest("POST", "/api/monitoring/errors", {
      source: "frontend",
      severity: "error",
      message: "INT-12 Test Crash",
      screen: "1.2",
      user_role: "customer"
    });
    assert.strictEqual(err2.statusCode, 201);
    assert.strictEqual(err2.data.error_log.error_id, errId);
    assert.strictEqual(err2.data.error_log.occurrences, 2);

    const unauthErrList = await makeRequest("GET", "/api/admin/monitoring/errors");
    assert.strictEqual(unauthErrList.statusCode, 401);

    const custErrList = await makeRequest("GET", "/api/admin/monitoring/errors", null, {
      Authorization: `Bearer ${custToken}`
    });
    assert.strictEqual(custErrList.statusCode, 403);

    const adminErrList = await makeRequest("GET", "/api/admin/monitoring/errors", null, {
      Authorization: `Bearer ${adminToken}`
    });
    assert.strictEqual(adminErrList.statusCode, 200);
    assert.ok(adminErrList.data.summary.total >= 1);

    const resolveRes = await makeRequest(
      "PATCH",
      `/api/admin/monitoring/errors/${encodeURIComponent(errId)}/resolve`,
      { status: "resolved" },
      { Authorization: `Bearer ${adminToken}` }
    );
    assert.strictEqual(resolveRes.statusCode, 200);
    assert.strictEqual(resolveRes.data.error_log.status, "resolved");

    const evtRes = await makeRequest("POST", "/api/analytics/events", {
      session_id: "sess-int-12",
      event_name: "booking_created",
      screen: "1.2",
      user_role: "customer"
    });
    assert.strictEqual(evtRes.statusCode, 201);

    const analyticsRes = await makeRequest("GET", "/api/admin/analytics/summary", null, {
      Authorization: `Bearer ${adminToken}`
    });
    assert.strictEqual(analyticsRes.statusCode, 200);
    assert.ok(analyticsRes.data.summary.total_events >= 1);
    assert.ok(Array.isArray(analyticsRes.data.summary.funnel));
  });
});
