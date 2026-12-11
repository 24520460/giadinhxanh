const { normalizeRole } = require("../utils/terminology");
const { recomputeWorkerRating } = require("../db/localStore");
const { respond, readRecord, saveChange } = require("./adminPersistence");

async function toggleUser(ctx, admin, userId, body) {
  const { is_active: requested, expected_is_active: expected } = body || {};
  if ((requested !== undefined && typeof requested !== "boolean") ||
      (expected !== undefined && typeof expected !== "boolean")) {
    return respond(ctx, 400, { error: "Trạng thái tài khoản không hợp lệ." });
  }
  const table = "users", key = "user_id";
  const { data: user, error } = await readRecord(ctx, table, key, userId);
  if (error) return respond(ctx, 500, { error: "Không thể đọc tài khoản." });
  if (!user) return respond(ctx, 404, { error: "Không tìm thấy tài khoản." });
  if (expected !== undefined && expected !== user.is_active) {
    return respond(ctx, 409, { code: "CONFLICT", error: "Trạng thái tài khoản đã thay đổi. Vui lòng tải lại." });
  }
  const active = requested ?? !user.is_active;
  const localWorker = !ctx.isProd && normalizeRole(user.role) === "worker";
  const takeOver = localWorker && !active && user.worker_lock_business_id != null;
  if (!active && String(admin.user_id) === String(user.user_id)) {
    return respond(ctx, 409, { code: "ADMIN_SELF_LOCK", error: "Không thể khóa tài khoản Admin đang sử dụng." });
  }
  if (!active && normalizeRole(user.role) === "admin") {
    if (ctx.isProd) return respond(ctx, 503, { code: "ADMIN_LOCK_TRANSACTION_REQUIRED", error: "Khóa Admin cần giao dịch bảo vệ tài khoản quản trị cuối cùng." });
    const otherActiveAdmin = ctx.db.users.some(row => row !== user && normalizeRole(row.role) === "admin" && row.is_active === true);
    if (!otherActiveAdmin) return respond(ctx, 409, { code: "LAST_ADMIN", error: "Cần giữ ít nhất một Admin hoạt động." });
  }
  if (active === user.is_active && !takeOver) return respond(ctx, 200, { user_id: user.user_id, is_active: active });
  const { status, data, ...failure } = await saveChange(ctx, {
    table, key, current: user, previous: user.is_active, precondition: "is_active",
    changes: { is_active: active, updated_at: new Date().toISOString(),
      ...(localWorker ? { worker_lock_business_id: null } : {}) },
    localChanges: localWorker && !active ? () => ({
      worker_profiles: (ctx.db.worker_profiles || []).map(worker => String(worker.user_id) === String(user.user_id)
        ? { ...worker, is_available_online: false } : worker)
    }) : undefined,
    audit: { actor_id: admin.user_id, action: active ? "ACTIVATE_USER" : "DEACTIVATE_USER", target_entity: table,
      target_id: userId, details: { old_is_active: user.is_active, new_is_active: active } }
  });
  return respond(ctx, status, data ? { user_id: data.user_id, is_active: data.is_active } : failure);
}

async function workerRating(ctx, workerId) {
  const { client } = ctx;
  const { data: rows, error } = await client.from("reviews").select("rating")
    .eq("worker_id", workerId).eq("status", "published");
  if (error) return false;
  const total = rows.length;
  const average = total ? Number((rows.reduce((sum, row) => sum + Number(row.rating), 0) / total).toFixed(2)) : 0;
  const { data, error: updateError } = await client.from("worker_profiles")
    .update({ average_rating: average, total_reviews: total }).eq("worker_id", workerId).select("worker_id").maybeSingle();
  return Boolean(data && !updateError);
}

async function moderateReview(ctx, admin, reviewId, body, remove) {
  const next = remove ? "hidden" : body?.status;
  const supplied = body?.moderation_reason;
  const reason = typeof supplied === "string" ? supplied.trim() : remove ? "Gỡ bởi Admin" : "";
  if (!["published", "hidden"].includes(next) || (supplied != null && typeof supplied !== "string") ||
      reason.length > 500 || (next === "hidden" && !reason)) {
    return respond(ctx, 400, { error: "Chọn trạng thái hợp lệ và nhập lý do khi ẩn đánh giá." });
  }
  const table = "reviews", key = "review_id";
  const { data: review, error } = await readRecord(ctx, table, key, reviewId);
  if (error) return respond(ctx, 500, { error: "Không thể đọc đánh giá." });
  if (!review) return respond(ctx, 404, { error: "Không tìm thấy đánh giá." });
  if (body?.expected_status !== undefined && body.expected_status !== review.status) {
    return respond(ctx, 409, { code: "CONFLICT", error: "Trạng thái đánh giá đã thay đổi. Vui lòng tải lại." });
  }
  let workerId = review.worker_id;
  if (workerId == null && review.booking_id != null) {
    const { data: booking, error: bookingError } = await readRecord(ctx, "bookings", "booking_id", review.booking_id);
    if (bookingError) return respond(ctx, 500, { error: "Không thể xác định Worker của đánh giá." });
    workerId = booking?.worker_id;
  }
  const { status, data, ...failure } = await saveChange(ctx, {
    table, key, current: review, previous: review.status, precondition: "status",
    changes: { status: next, moderation_reason: reason, updated_at: new Date().toISOString() },
    audit: { actor_id: admin.user_id, action: remove ? "REMOVE_REVIEW" : next === "hidden" ? "HIDE_REVIEW" : "UNHIDE_REVIEW",
      target_entity: table, target_id: reviewId, details: { old_status: review.status, new_status: next }, reason },
    localChanges: workerId == null ? undefined : (snapshot) => {
      const workerProfiles = (ctx.db.worker_profiles || []).map(profile =>
        String(profile.worker_id) === String(workerId) ? { ...profile } : profile);
      recomputeWorkerRating({ ...ctx.db, reviews: snapshot.reviews, worker_profiles: workerProfiles }, workerId);
      return { worker_profiles: workerProfiles };
    }
  });
  if (ctx.isProd && workerId != null && (data || failure.write_applied) && !(await workerRating(ctx, workerId))) {
    return respond(ctx, 500, {
      ...failure,
      code: "RATING_UPDATE_FAILED", write_applied: true,
      error: failure.audit_status === "failed"
        ? "Đã lưu kiểm duyệt nhưng chưa ghi nhật ký kiểm toán và chưa đồng bộ được điểm đánh giá Worker."
        : "Đã lưu kiểm duyệt nhưng chưa đồng bộ được điểm đánh giá Worker."
    });
  }
  return respond(ctx, status, data ? { review: data } : failure);
}

module.exports = { toggleUser, moderateReview };
