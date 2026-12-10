const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const customerSource = fs.readFileSync(path.join(__dirname, "../public/js/portals/customer.js"), "utf8");
const start = customerSource.indexOf("export async function submitNewBooking() {");
const end = customerSource.indexOf("\n// 1.3: Theo dõi đơn hàng trực tiếp", start);
if (start < 0 || end < 0) throw new Error("Could not locate submitNewBooking in public/js/portals/customer.js");
const handlerSource = customerSource.slice(start, end).replace(/^export /, "");

function createHarness({ mode = "broadcast", missing = null, response } = {}) {
  const scheduled = new Date(Date.now() + 3 * 86400000);
  const scheduledLocal = new Date(scheduled.getTime() - scheduled.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  const fields = {
    wizScheduledTime: { value: scheduledLocal, focus() {} },
    wizWardSelect: { value: "27403" },
    wizAddress: { value: "21 Đường Hoa Mai" },
    wizNotes: { value: "Gọi trước khi đến" },
    wizLat: { value: "10.77" },
    wizLng: { value: "106.70" },
    wizWorkerSelect: { value: mode === "direct" ? "201" : "", disabled: false, focus() {} },
  };
  if (missing) fields[missing].value = "";
  const db = {
    services: [{ service_id: 301, is_active: true, price: 180000, pricing_type: "fixed" }],
    worker_public_profiles: [{ worker_id: 201 }],
    worker_services: [{ worker_id: 201, service_id: 301 }],
    bookings: [],
    booking_status_history: [],
  };
  const state = {
    activeUserId: "customer-user-1", activeCustomerId: 101, selectedServiceId: 301,
    selectedWorkerId: mode === "direct" ? 201 : null,
    wizardWorkerMode: mode, bookingHours: 3, currentScreen: "1.2",
    wizardDraft: { notes: "" }, selectedBookingId: null,
  };
  const events = [];
  const button = { disabled: false, innerHTML: "Place booking", textContent: "", setAttribute(k, v) { this[k] = v; }, removeAttribute(k) { delete this[k]; } };
  const status = { textContent: "", dataset: {} };
  const document = {
    getElementById: (id) => fields[id] || (id === "bookingSubmitStatus" ? status : null),
    querySelector: (selector) => selector === ".v3-wiz-submit-btn" ? button : null,
  };
  const deps = {
    window: { GDX_DB: db }, state, document,
    getActiveCustomerProfile: () => ({ customer_id: 101, latitude: 10.77, longitude: 106.70 }),
    updateBookingSubmitStatus: (message, type) => { status.textContent = message; status.dataset.status = type; },
    refreshBookingWorkerOptions: () => events.push({ type: "refresh-workers" }),
    setAccessibleError: () => {}, showToast: (message, options) => events.push({ type: options?.error ? "error" : "toast", message }),
    switchPortal: (...args) => events.push({ type: "portal", args }),
    go: (...args) => events.push({ type: "go", args }),
    newBookingAction: () => "new-booking:customer-user-1",
    isActionPending: () => false,
    withPendingAction: async (_key, _message, callback) => callback(),
    apiRequest: async (url, options) => {
      const payload = JSON.parse(options.body);
      events.push({ type: "request", url, payload });
      if (typeof response === "function") return response(payload);
      if (response !== undefined) return response;
      const id = mode === "direct" ? "a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a91" : 91;
      return { ok: true, booking: {
        booking_id: id, customer_id: payload.customer_id, service_id: payload.service_id,
        worker_id: payload.worker_id, dispatch_type: mode, scheduled_time: payload.scheduled_time,
        address: payload.address, ward_id: payload.ward_id, total_amount: payload.total_amount, status: "pending",
      }, history: { booking_id: id, new_status: "pending" } };
    },
  };
  const load = new Function(...Object.keys(deps), `${handlerSource}\nreturn submitNewBooking;`);
  return { submit: load(...Object.values(deps)), state, fields, db, events, button, status };
}

test("Customer booking broadcast sends matching wizard data and tracks only server confirmation", async () => {
  const h = createHarness();
  await h.submit();
  const request = h.events.find((event) => event.type === "request");
  assert.ok(request);
  assert.equal(request.url, "/api/bookings");
  assert.deepEqual(request.payload, {
    customer_id: 101, worker_id: null, service_id: 301,
    scheduled_time: new Date(h.fields.wizScheduledTime.value).toISOString(),
    total_amount: 180000, address: "21 Đường Hoa Mai", ward_id: "27403",
    latitude: 10.77, longitude: 106.7, notes: "Gọi trước khi đến", changed_by: "customer-user-1",
  });
  assert.equal(h.db.bookings[0].booking_id, 91);
  assert.deepEqual(h.db.booking_status_history[0], { booking_id: 91, new_status: "pending" });
  assert.ok(h.events.some((event) => event.type === "go" && event.args[0] === "1.3"));
});

test("Customer booking direct mode sends selected worker and matching server response", async () => {
  const h = createHarness({ mode: "direct" });
  await h.submit();
  const request = h.events.find((event) => event.type === "request");
  assert.equal(request.payload.worker_id, "201");
  assert.equal(h.db.bookings[0].dispatch_type, "direct");
  assert.ok(h.events.some((event) => event.type === "go" && event.args[0] === "1.3"));
});

test("Customer booking accepts the server-authoritative customer ID for the requested ward", async () => {
  const h = createHarness({
    response: (payload) => ({
      ok: true,
      booking: { booking_id: 92, ...payload, customer_id: 202, ward_id: Number(payload.ward_id), dispatch_type: "broadcast" },
      history: { booking_id: 92, new_status: "pending" },
    }),
  });
  await h.submit();
  assert.equal(h.db.bookings[0].customer_id, 202);
  assert.equal(h.db.bookings[0].ward_id, 27403);
  assert.ok(h.events.some((event) => event.type === "go" && event.args[0] === "1.3"));
});

test("Customer booking missing required values does not call API", async () => {
  for (const field of ["wizAddress", "wizWardSelect", "wizScheduledTime"]) {
    const h = createHarness({ missing: field });
    await h.submit();
    assert.equal(h.events.some((event) => event.type === "request"), false, `${field} should be required`);
    assert.equal(h.db.bookings.length, 0);
    assert.equal(h.events.some((event) => event.type === "go" && event.args[0] === "1.3"), false);
  }
});

test("Customer booking direct mode rejects a worker that is not in the eligible service list", async () => {
  const h = createHarness({ mode: "direct" });
  h.state.selectedWorkerId = 999;
  await h.submit();
  assert.equal(h.events.some((event) => event.type === "request"), false);
  assert.equal(h.db.bookings.length, 0);
  assert.equal(h.status.dataset.status, "error");
});

test("Customer booking reloads the worker list when the selected worker becomes unavailable", async () => {
  const h = createHarness({ mode: "direct", response: { ok: false, code: "WORKER_UNAVAILABLE", error: "Worker unavailable" } });
  await h.submit();
  assert.equal(h.state.selectedWorkerId, null);
  assert.ok(h.events.some((event) => event.type === "refresh-workers"));
  assert.equal(h.db.bookings.length, 0);
});

test("Customer booking API error, timeout, invalid ID, or mismatched server data stays in wizard without fake booking", async () => {
  const cases = [
    { response: { ok: false, error: "API unavailable" } },
    { response: () => { throw new Error("request timeout"); } },
    { response: { ok: true, booking: { booking_id: "", status: "pending" } } },
    { response: (payload) => ({ ok: true, booking: { booking_id: 92, ...payload, dispatch_type: "direct" } }) },
    { response: (payload) => ({ ok: true, booking: { booking_id: 92, ...payload, dispatch_type: "broadcast", ward_id: "27404" } }) },
  ];
  for (const scenario of cases) {
    const h = createHarness(scenario);
    const originalAddress = h.fields.wizAddress.value;
    await h.submit();
    assert.equal(h.db.bookings.length, 0);
    assert.equal(h.db.booking_status_history.length, 0);
    assert.equal(h.state.selectedBookingId, null);
    assert.equal(h.events.some((event) => event.type === "go" && event.args[0] === "1.3"), false);
    assert.equal(h.fields.wizAddress.value, originalAddress);
    assert.equal(h.status.dataset.status, "error");
    assert.equal(h.button.disabled, false);
  }
});






