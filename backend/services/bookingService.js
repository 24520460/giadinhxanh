const { saveLocalDb, commitLocalDb } = require("../db/localStore");
const { createAuditRow, createNotification, dispatchNotification } = require("./auditService");
const { isLocalWorkerEligible } = require("./dispatchService");
const { parseBody, sendJson } = require("../utils/http");
const { authenticateWriteOrScopedRequest, requireAuthAsync, requireCurrentAccount } = require("../middleware/auth");
const { BOOKING_TRANSITIONS, isUuid, validateBookingStatusTransition } = require("../utils/validators");

const inFlightAcceptLocks = new Set();

function adminTransitionBlock(booking, status) {
  if (status === "auto_cancelled") return "Trạng thái hết hạn do hệ thống xử lý.";
  if (["confirmed", "in_progress", "completed"].includes(status) && booking.worker_id == null) {
    return "Đơn phải có Worker được phân công.";
  }
  if (["cancelled", "rejected"].includes(status) && booking.payment_status !== "unpaid" && booking.payment_status != null) {
    return "Cần xử lý thanh toán/hoàn tiền trước khi hủy hoặc từ chối đơn.";
  }
  return null;
}

function adminBookingActions(booking, useSupabase) {
  return {
    available: !useSupabase,
    transitions: useSupabase ? [] : (BOOKING_TRANSITIONS[booking.status] || []).map((status) => ({
      status, blocked_reason: adminTransitionBlock(booking, status)
    }))
  };
}

function completedNotice(userId, bookingId) {
  return {
    user_id: userId,
    title: "Đơn hàng đã hoàn thành!",
    body: `Đơn #${bookingId} đã được hoàn tất. Hãy dành 30 giây để đánh giá chất lượng thợ nhé!`,
    type: "booking_completed",
    link: `/bookings/${bookingId}/tracking`
  };
}

async function adjustAdminBookingStatus(ctx, bookingId) {
  const { req, res, isProd, db, client } = ctx;
  const admin = await requireAuthAsync(req, res, client, ["admin"]);
  if (!admin || !(await requireCurrentAccount(ctx, admin))) return true;
  const fail = (status, code, error) => { sendJson(res, status, { ok: false, code, error }); return true; };
  let body;
  try {
    body = await parseBody(req);
  } catch {
    return fail(400, "INVALID_INPUT", "Nội dung điều chỉnh đơn hàng không hợp lệ.");
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return fail(400, "INVALID_INPUT", "Nội dung điều chỉnh đơn hàng không hợp lệ.");
  }
  const legacy = bookingId == null;
  const rawId = legacy ? body.booking_id : bookingId;
  const id = typeof rawId === "string" || Number.isSafeInteger(rawId) ? String(rawId).trim() : "";
  if (!/^[1-9]\d*$/.test(id) && !isUuid(id)) return fail(400, "INVALID_INPUT", "Mã đơn hàng không hợp lệ.");
  if (["worker_id", "payment_status", "total_amount"].some(field => Object.hasOwn(body, field))) {
    return fail(503, "ADMIN_ADJUSTMENT_CONTRACT_REQUIRED",
      "Đổi Worker hoặc điều chỉnh tài chính cần quy trình được thống nhất trước khi lưu.");
  }
  const expectedStatus = body.expected_status;
  const newStatus = legacy ? body.new_status ?? body.status : body.new_status;
  const reason = typeof body?.reason === "string" ? body.reason.trim() : "";
  if (!reason || reason.length > 500 || typeof newStatus !== "string" || !Object.hasOwn(BOOKING_TRANSITIONS, newStatus) ||
    ((!legacy || expectedStatus !== undefined) &&
     (typeof expectedStatus !== "string" || !Object.hasOwn(BOOKING_TRANSITIONS, expectedStatus)))) {
    return fail(400, "INVALID_INPUT", "Cần trạng thái hợp lệ và lý do điều chỉnh từ 1 đến 500 ký tự.");
  }
  if (isProd || (client && isUuid(id))) {
    return fail(503, "ADMIN_TRANSITION_TRANSACTION_REQUIRED", "Kho dữ liệu này chưa hỗ trợ lưu đồng thời trạng thái, lịch sử và nhật ký kiểm toán.");
  }

  const index = db.bookings.findIndex((row) => String(row.booking_id) === id);
  const current = db.bookings[index];
  if (!current) return fail(404, "NOT_FOUND", "Không tìm thấy đơn hàng.");
  if (expectedStatus !== undefined && current.status !== expectedStatus) {
    return fail(409, "CONFLICT", "Trạng thái đã thay đổi. Vui lòng tải lại đơn hàng.");
  }
  const valid = validateBookingStatusTransition(current.status, newStatus, admin.role);
  if (!valid.ok) return fail(valid.statusCode, valid.code, valid.error);
  const blocked = adminTransitionBlock(current, newStatus);
  if (blocked) return fail(409, "TRANSITION_BLOCKED", blocked);
  if (newStatus === "confirmed" && !isLocalWorkerEligible(db, current, current.worker_id)) {
    return fail(409, "WORKER_UNAVAILABLE", "Worker chưa đủ điều kiện nhận đơn ở khung giờ đã đặt.");
  }
  const now = new Date().toISOString();
  const booking = { ...current, status: newStatus, updated_at: now };
  const history = db.booking_status_history || [];
  const entry = {
    history_id: history.reduce((max, row) => typeof row.history_id === "number" ? Math.max(max, row.history_id) : max, 0) + 1,
    booking_id: current.booking_id, previous_status: current.status, new_status: newStatus,
    changed_by: admin.user_id, reason, created_at: now
  };
  const audit = createAuditRow(db, {
    actor_id: admin.user_id, action: "ADMIN_ADJUST_BOOKING_STATUS", target_entity: "bookings",
    target_id: current.booking_id, details: { old_status: current.status, new_status: newStatus }, reason
  });
  const customer = newStatus === "completed" && (db.customer_profiles || []).find(
    (profile) => String(profile.customer_id) === String(current.customer_id)
  );
  const changes = {
    bookings: db.bookings.map((row, i) => i === index ? booking : row),
    booking_status_history: [entry, ...history],
    audit_logs: [audit, ...(db.audit_logs || [])]
  };
  if (customer?.user_id != null) {
    changes.notifications = [createNotification(db, completedNotice(customer.user_id, id)), ...(db.notifications || [])];
  }
  try {
    commitLocalDb(db, changes);
  } catch {
    return fail(500, "DB_ERROR", "Không thể lưu điều chỉnh đơn hàng.");
  }
  sendJson(res, 200, { ok: true, booking: normalizeBookingRecord(booking), history_entry: entry });
  return true;
}

function normalizeBookingRecord(bk) {
  if (!bk || typeof bk !== "object") return bk;
  const workerId = bk.worker_id ?? null;
  const dispatchType =
    bk.dispatch_type ||
    (workerId == null || (bk.status === "pending" && String(bk.notes || "").includes("[BROADCAST_POOL]"))
      ? "broadcast"
      : "direct");
  return {
    ...bk,
    worker_id: workerId,
    dispatch_type: dispatchType,
    total_incidental: Number(bk.total_incidental || 0),
    payment_status: bk.payment_status || "unpaid"
  };
}

async function resolveActorContext(authUser, { useSupabase = false, db = null, client = null } = {}) {
  if (!authUser) return null;
  const uid = String(authUser.user_id || "").trim();
  const role = String(authUser.role || "customer");
  let customerId = null;
  let workerId = null;
  let businessId = null;

  if (useSupabase && client) {
    const [{ data: cp }, { data: pp }, { data: comp }] = await Promise.all([
      client.from("customer_profiles").select("customer_id, user_id").eq("user_id", uid).maybeSingle(),
      client
        .from("worker_profiles")
        .select("worker_id, user_id, business_id, verification_status")
        .eq("user_id", uid)
        .maybeSingle(),
      client.from("business_profiles").select("business_id, user_id").eq("user_id", uid).maybeSingle()
    ]);
    customerId = cp ? cp.customer_id : null;
    workerId = pp ? pp.worker_id : null;
    businessId = comp ? comp.business_id : pp ? pp.business_id : null;
  } else if (db) {
    const cp = (db.customer_profiles || []).find((c) => String(c.user_id) === uid);
    const pp = (db.worker_profiles || []).find((p) => String(p.user_id) === uid);
    const comp = (db.business_profiles || []).find((c) => String(c.user_id) === uid);
    customerId = cp ? cp.customer_id : null;
    workerId = pp ? pp.worker_id : null;
    businessId = comp ? comp.business_id : pp ? pp.business_id : null;
  }

  return {
    userId: authUser.user_id,
    role,
    customerId,
    workerId,
    businessId
  };
}

async function transitionBookingLifecycle(
  ctx,
  { bookingId, newStatus, defaultReason, bodyReason, allowedRoles = ["customer", "worker", "admin"], fallbackActorId = null }
) {
  const { req, res, isProd, db, client } = ctx;
  const authResult = await authenticateWriteOrScopedRequest(req, res, { isProd, client, allowedRoles });
  if (authResult.halted) return true;
  const authUser = authResult.user;
  if (authUser?.role === "worker" && !(await requireCurrentAccount(ctx, authUser))) return true;

  if (bookingId === null || bookingId === undefined || String(bookingId).trim() === "") {
    sendJson(res, 400, { ok: false, code: "INVALID_INPUT", error: "Thiếu mã đơn hàng (booking_id)." });
    return true;
  }

  const useSupabase = Boolean(isProd || (client && isUuid(String(bookingId))));
  if (useSupabase && !client) {
    sendJson(res, 503, { ok: false, code: "SERVICE_UNAVAILABLE", error: "Không có kết nối Supabase." });
    return true;
  }

  let curBk = null;
  if (useSupabase) {
    const { data, error } = await client
      .from("bookings")
      .select("*")
      .eq("booking_id", bookingId)
      .maybeSingle();
    if (!error && data) curBk = data;
  } else {
    curBk = (db.bookings || []).find((b) => String(b.booking_id) === String(bookingId)) || null;
  }

  if (!curBk) {
    sendJson(res, 404, { ok: false, code: "NOT_FOUND", error: "Không tìm thấy đơn hàng." });
    return true;
  }

  if (authUser) {
    const actor = await resolveActorContext(authUser, { useSupabase, db, client });
    if (authUser.role === "customer") {
      if (!actor.customerId || String(curBk.customer_id) !== String(actor.customerId)) {
        sendJson(res, 403, { ok: false, code: "FORBIDDEN", error: "Bạn không sở hữu đơn hàng này." });
        return true;
      }
    } else if (authUser.role === "worker") {
      if (!actor.workerId || String(curBk.worker_id) !== String(actor.workerId)) {
        sendJson(res, 403, { ok: false, code: "FORBIDDEN", error: "Đơn hàng này không thuộc phân công của bạn." });
        return true;
      }
    }
  }

  const transCheck = validateBookingStatusTransition(curBk.status, newStatus, authUser ? authUser.role : null);
  if (!transCheck.ok) {
    sendJson(res, transCheck.statusCode, { ok: false, code: transCheck.code, error: transCheck.error });
    return true;
  }

  const nowIso = new Date().toISOString();
  const oldStatus = curBk.status;
  const reason = String(bodyReason || defaultReason || "Cập nhật trạng thái đơn hàng").trim();

  if (useSupabase) {
    const { data: updatedBk, error: updErr } = await client
      .from("bookings")
      .update({ status: newStatus, updated_at: nowIso })
      .eq("booking_id", bookingId)
      .eq("status", oldStatus)
      .select()
      .maybeSingle();

    if (updErr || !updatedBk) {
      sendJson(res, 409, {
        ok: false,
        code: "CONFLICT",
        error: updErr ? updErr.message : "Trạng thái đơn hàng vừa thay đổi, vui lòng tải lại."
      });
      return true;
    }

    let actorUuid =
      (authUser && isUuid(String(authUser.user_id)) && authUser.user_id) ||
      (isUuid(String(fallbackActorId || "")) && fallbackActorId) ||
      null;
    if (!actorUuid) {
      const { data: cp } = await client
        .from("customer_profiles")
        .select("user_id")
        .eq("customer_id", updatedBk.customer_id)
        .maybeSingle();
      actorUuid = cp ? cp.user_id : null;
    }

    let historyRow = null;
    if (actorUuid) {
      const { data: histData } = await client
        .from("booking_status_history")
        .insert([
          {
            booking_id: bookingId,
            previous_status: oldStatus,
            new_status: newStatus,
            changed_by: actorUuid,
            reason
          }
        ])
        .select()
        .maybeSingle();
      historyRow = histData || null;
    }

    if (newStatus === "completed") {
      const { data: cp } = await client
        .from("customer_profiles")
        .select("user_id")
        .eq("customer_id", updatedBk.customer_id)
        .maybeSingle();
      if (cp && cp.user_id) {
        await dispatchNotification(null, {
          ...completedNotice(cp.user_id, bookingId),
          isProd: true,
          client
        });
      }
    }

    sendJson(res, 200, { ok: true, booking: normalizeBookingRecord(updatedBk), history: historyRow });
    return true;
  }

  curBk.status = newStatus;
  curBk.updated_at = nowIso;
  if (!Array.isArray(db.booking_status_history)) db.booking_status_history = [];
  const nextHistoryId = Math.max(5000, ...db.booking_status_history.map((h) => h.history_id || 0)) + 1;
  const resolvedActor =
    (authUser && authUser.user_id) ||
    fallbackActorId ||
    (authUser && authUser.role === "worker" ? "b1eebc99-9c0b-4ef8-bb6d-6bb9bd380b21" : "a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11");
  const historyRow = {
    history_id: nextHistoryId,
    booking_id: curBk.booking_id,
    previous_status: oldStatus,
    new_status: newStatus,
    changed_by: resolvedActor,
    reason,
    created_at: nowIso
  };
  db.booking_status_history.unshift(historyRow);

  if (newStatus === "completed") {
    const cp = (db.customer_profiles || []).find((c) => String(c.customer_id) === String(curBk.customer_id));
    if (cp && cp.user_id) {
      dispatchNotification(db, {
        ...completedNotice(cp.user_id, curBk.booking_id),
        isProd: false
      });
    }
  }

  saveLocalDb(db);
  sendJson(res, 200, { ok: true, booking: normalizeBookingRecord(curBk), history: historyRow });
  return true;
}

async function autoExpirePendingBookings(db, isProd, client, options = {}) {
  let count = 0;
  const cutoffTime = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

  if (isProd && client) {
    try {
      const { data: expiredBks } = await client
        .from("bookings")
        .select("*")
        .eq("status", "pending")
        .lt("created_at", cutoffTime);
      if (Array.isArray(expiredBks) && expiredBks.length > 0) {
        for (const bk of expiredBks) {
          await client
            .from("bookings")
            .update({ status: "auto_cancelled", updated_at: new Date().toISOString() })
            .eq("booking_id", bk.booking_id);
          await client.from("booking_status_history").insert([
            {
              booking_id: bk.booking_id,
              previous_status: "pending",
              new_status: "auto_cancelled",
              changed_by: null,
              reason: "Hệ thống tự động hủy sau 24 giờ không có thợ nhận (FR-BOOK-007)"
            }
          ]);
          const { data: cp } = await client
            .from("customer_profiles")
            .select("user_id")
            .eq("customer_id", bk.customer_id)
            .maybeSingle();
          if (cp && cp.user_id) {
            await dispatchNotification(null, {
              user_id: cp.user_id,
              title: "Đơn đặt lịch đã hết hạn",
              body: `Đơn #${bk.booking_id} đã tự động hủy do chưa có thợ nhận sau 24h. Quý khách vui lòng thử lại vào khung giờ khác.`,
              type: "booking_cancelled",
              link: "/bookings/tracking",
              isProd: true,
              client
            });
          }
          count++;
        }
      }
    } catch (e) {
      console.warn("[autoExpire Prod Error]", e.message);
    }
  } else if (db && Array.isArray(db.bookings)) {
    const expiredBks = db.bookings.filter((b) => b.status === "pending" && b.created_at && b.created_at < cutoffTime);
    for (const bk of expiredBks) {
      bk.status = "auto_cancelled";
      bk.updated_at = new Date().toISOString();
      if (!Array.isArray(db.booking_status_history)) db.booking_status_history = [];
      const nextHistoryId = Math.max(5000, ...db.booking_status_history.map((h) => h.history_id || 0)) + 1;
      db.booking_status_history.unshift({
        history_id: nextHistoryId,
        booking_id: bk.booking_id,
        previous_status: "pending",
        new_status: "auto_cancelled",
        changed_by: "system-cron",
        reason: "Hệ thống tự động hủy sau 24 giờ không có thợ nhận (FR-BOOK-007)",
        created_at: new Date().toISOString()
      });
      const cp = (db.customer_profiles || []).find((c) => Number(c.customer_id) === Number(bk.customer_id));
      if (cp && cp.user_id) {
        dispatchNotification(db, {
          user_id: cp.user_id,
          title: "Đơn đặt lịch đã hết hạn",
          body: `Đơn #${bk.booking_id} đã tự động hủy do chưa có thợ nhận sau 24h. Quý khách vui lòng thử lại vào khung giờ khác.`,
          type: "booking_cancelled",
          link: "/bookings/tracking",
          isProd: false,
          persist: options.persist !== false
        });
      }
      count++;
    }
    if (count > 0 && options.persist !== false) {
      saveLocalDb(db);
    }
  }
  return count;
}

module.exports = {
  adjustAdminBookingStatus,
  adminBookingActions,
  autoExpirePendingBookings,
  inFlightAcceptLocks,
  normalizeBookingRecord,
  resolveActorContext,
  transitionBookingLifecycle
};
