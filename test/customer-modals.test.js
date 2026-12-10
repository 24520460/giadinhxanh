const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const source = fs.readFileSync(path.join(__dirname, "../public/js/portals/customer-modals.js"), "utf8")
  .replace(/^import .*;\s*$/gm, "")
  .replace(/\bexport function\b/g, "function");
const customerSource = fs.readFileSync(path.join(__dirname, "../public/js/portals/customer.js"), "utf8");
const eligibilitySource = customerSource.match(/export (function canReviewBooking\([\s\S]*?\n\})/)[1];

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

function harness(apiReply) {
  const booking = { booking_id: 91, customer_id: 7, provider_id: 8, status: "completed", payment_status: "unpaid", total_amount: 1000, total_incidental: 200 };
  const db = { bookings: [booking], reviews: [], booking_status_history: [] };
  const state = { activeUserId: "a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11", activeCustomerId: "7", currentScreen: "1.3", activeModal: "1.8", reviewRating: 5 };
  const notices = [];
  const calls = [];
  const pending = new Map();
  const button = { disabled: false, attrs: {}, dataset: { pendingAction: "invoice-payment:91" }, setAttribute(k, v) { this.attrs[k] = v; }, removeAttribute(k) { delete this.attrs[k]; } };
  const feedback = { textContent: "", isConnected: true, setAttribute() {}, removeAttribute() {} };
  const dialog = { open: true };
  const form = {
    isConnected: true,
    reason: { value: "Changed plans" },
    comment: { value: "Great service" },
    closest: () => dialog,
    querySelector: () => feedback,
  };
  const document = {
    activeElement: button,
    getElementById(id) {
      if (id === "checkoutPayButton") return button;
      if (id === "appModal") return dialog;
      return null;
    },
    querySelectorAll(selector) { return selector === "button[data-pending-action]" ? [button] : []; },
  };
  const deps = {
    apiRequest: async (...args) => { calls.push(args); return typeof apiReply === "function" ? apiReply(...args) : apiReply; },
    state,
    window: { GDX_DB: db },
    document,
    withPendingAction: async (key, _message, submit) => {
      if (pending.has(key)) return;
      pending.set(key, true);
      button.disabled = true;
      button.setAttribute("aria-busy", "true");
      try { return await submit(); }
      finally { pending.delete(key); button.disabled = false; button.removeAttribute("aria-busy"); }
    },
    isCurrentForm: () => true,
    setAccessibleError: (region, message) => { if (region) region.textContent = message; },
    showRequestError: (region, message) => { notices.push({ type: "error", message }); if (region) region.textContent = message; },
    showToast: (message, options) => notices.push({ type: options?.error ? "error" : "success", message }),
    closeModal: () => { dialog.open = false; },
    go: (...args) => notices.push({ type: "navigate", args }),
    formatMoney: (amount) => String(amount),
  };
  const load = new Function(...Object.keys(deps), `${eligibilitySource}\n${source}\nreturn { confirmBookingPayment, executeQrPaymentSuccess, renderModal_1_9, submitBookingReview, confirmCancelBooking };`);
  return { ...load(...Object.values(deps)), booking, db, state, notices, calls, button, feedback, dialog, form };
}

const paidReply = { ok: true, payment_status: "paid", paid_at: "2026-12-09T10:00:00.000Z", transaction_id: "TX-91", booking: { booking_id: 91, payment_status: "paid", updated_at: "server-time" } };
const reviewReply = { ok: true, review: { review_id: 501, booking_id: 91, rating: 5, comment: "Great service" } };
const cancelledReply = { ok: true, booking: { booking_id: 91, status: "cancelled", updated_at: "server-time" } };

test("Review form and submission reject unfinished, cancelled, and missing bookings", async () => {
  const h = harness(reviewReply);
  for (const status of ["pending", "confirmed", "in_progress", "cancelled", "auto_cancelled", "rejected"]) {
    h.booking.status = status;
    const modal = {};
    h.renderModal_1_9(modal, { bookingId: "91" });
    assert.doesNotMatch(modal.innerHTML, /<form/);
    await h.submitBookingReview("91", h.form);
  }
  h.booking.status = "completed";
  const modal = {};
  h.renderModal_1_9(modal, { bookingId: 92 });
  assert.doesNotMatch(modal.innerHTML, /<form/);
  assert.equal(h.calls.length, 0);
  assert.equal(h.db.reviews.length, 0);
});

async function checkRetryableFailure(run, get, expectedError) {
  const h = harness({ ok: false, error: expectedError });
  await run(h);
  assert.equal(h.notices.some((n) => n.type === "success"), false);
  assert.ok(h.notices.some((n) => n.type === "error"));
  assert.equal(h.dialog.open, true, "failure keeps the form/modal open");
  get(h);
}

describe("Customer booking mutations wait for confirmed API data", () => {
  test("invoice payment applies server data only after success; failure and duplicate stay safe", async () => {
    const h = harness(paidReply);
    await h.confirmBookingPayment(91, "CASH");
    assert.equal(h.booking.payment_status, "paid");
    assert.equal(h.booking.updated_at, "server-time");
    assert.ok(h.notices.some((n) => n.type === "success"));

    await checkRetryableFailure((x) => x.confirmBookingPayment(91, "CASH"), (x) => assert.equal(x.booking.payment_status, "unpaid"), "payment unavailable");

    const gate = deferred();
    const busy = harness(() => gate.promise);
    const first = busy.confirmBookingPayment(91, "CASH");
    assert.equal(busy.button.disabled, true);
    assert.equal(busy.button.attrs["aria-busy"], "true");
    await busy.confirmBookingPayment(91, "CASH");
    assert.equal(busy.calls.length, 1, "duplicate submit is ignored while request is pending");
    gate.resolve(paidReply);
    await first;
    assert.equal(busy.button.disabled, false);
  });

  test("QR payment updates booking and history only after success; failure is retryable", async () => {
    const h = harness(paidReply);
    await h.executeQrPaymentSuccess(91);
    assert.equal(h.booking.payment_status, "paid");
    assert.equal(h.booking.updated_at, "server-time");
    assert.equal(h.db.booking_status_history.length, 1);
    assert.ok(h.notices.some((n) => n.type === "success"));

    await checkRetryableFailure((x) => x.executeQrPaymentSuccess(91), (x) => {
      assert.equal(x.booking.payment_status, "unpaid");
      assert.equal(x.db.booking_status_history.length, 0);
    }, "payment unavailable");
  });

  test("review is added only after API success; failure preserves form and prevents duplicate submit", async () => {
    const h = harness(reviewReply);
    await h.submitBookingReview(91, h.form);
    assert.deepEqual(h.db.reviews, [reviewReply.review]);
    assert.ok(h.notices.some((n) => n.type === "success"));

    await checkRetryableFailure((x) => x.submitBookingReview(91, x.form), (x) => assert.equal(x.db.reviews.length, 0), "review unavailable");

    const gate = deferred();
    const busy = harness(() => gate.promise);
    const first = busy.submitBookingReview(91, busy.form);
    assert.equal(busy.button.disabled, true);
    await busy.submitBookingReview(91, busy.form);
    assert.equal(busy.calls.length, 1);
    gate.resolve(reviewReply);
    await first;
  });

  test("booking cancellation changes status/history only after API success and blocks duplicate submit", async () => {
    const h = harness(cancelledReply);
    await h.confirmCancelBooking(91, h.form);
    assert.equal(h.booking.status, "cancelled");
    assert.equal(h.booking.updated_at, "server-time");
    assert.equal(h.db.booking_status_history.length, 1);
    assert.ok(h.notices.some((n) => n.type === "success"));

    await checkRetryableFailure((x) => x.confirmCancelBooking(91, x.form), (x) => {
      assert.equal(x.booking.status, "completed");
      assert.equal(x.db.booking_status_history.length, 0);
    }, "cancel unavailable");

    const gate = deferred();
    const busy = harness(() => gate.promise);
    const first = busy.confirmCancelBooking(91, busy.form);
    assert.equal(busy.button.disabled, true);
    await busy.confirmCancelBooking(91, busy.form);
    assert.equal(busy.calls.length, 1);
    gate.resolve(cancelledReply);
    await first;
  });
});

