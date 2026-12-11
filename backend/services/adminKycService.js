const { requireCurrentAccount } = require("../middleware/auth");
const { normalizeRole } = require("../utils/terminology");
const { respond, readRecord, saveChange } = require("./adminPersistence");

const VERIFICATION_STATUSES = new Set(["pending", "verified", "rejected", "banned"]);

async function reviewKyc(ctx, admin, kind, id, body) {
  if (!(await requireCurrentAccount(ctx, admin))) return true;
  const { verification_status: next, expected_status: expected, reason: input } = body || {};
  const reason = typeof input === "string" ? input.trim() : "";
  if (!VERIFICATION_STATUSES.has(next) || (expected !== undefined && !VERIFICATION_STATUSES.has(expected)) ||
    (input != null && typeof input !== "string") || reason.length > 500) {
    return respond(ctx, 400, { code: "INVALID_INPUT", error: "Trạng thái KYC hoặc lý do không hợp lệ." });
  }
  const key = `${kind}_id`;
  const table = `${kind}_profiles`;
  const field = `${kind}_profile`;
  const { data: profile, error } = await readRecord(ctx, table, key, id);
  if (error) return respond(ctx, 500, { code: "DB_ERROR", error: "Không thể đọc hồ sơ KYC." });
  if (!profile) return respond(ctx, 404, { code: "NOT_FOUND", error: "Không tìm thấy hồ sơ KYC đã chọn." });
  const previous = profile.verification_status;
  if (expected !== undefined && expected !== previous) {
    return respond(ctx, 409, { code: "CONFLICT", error: "Trạng thái KYC đã thay đổi. Vui lòng tải lại." });
  }
  if (previous === next) return respond(ctx, 200, { [field]: profile });

  const business = kind === "business";
  const { status, data, ...failure } = await saveChange(ctx, {
    table, key, current: profile, previous, precondition: "verification_status",
    changes: { verification_status: next, updated_at: new Date().toISOString() },
    audit: {
      actor_id: admin.user_id, action: business ? "VERIFY_BUSINESS" : "UPDATE_KYC_STATUS",
      target_entity: table, target_id: profile[key], details: { old_status: previous, new_status: next }, reason
    },
    notice: profile.user_id == null ? null : {
      user_id: profile.user_id,
      title: next === "verified" ? "Hồ sơ đối tác đã được phê duyệt!" : "Cập nhật hồ sơ đối tác",
      body: `Trạng thái xét duyệt hồ sơ: ${next}`,
      type: business ? "business_kyc_update" : "kyc_update",
      link: business ? "/business/dashboard" : "/worker/profile"
    }
  });
  return respond(ctx, status, data ? { [field]: data } : failure);
}

async function setBusinessActive(ctx, admin, id, body) {
  if (!(await requireCurrentAccount(ctx, admin))) return true;
  const { is_active: requested, expected_is_active: expected } = body || {};
  if ((requested !== undefined && typeof requested !== "boolean") ||
    (expected !== undefined && typeof expected !== "boolean")) {
    return respond(ctx, 400, { code: "INVALID_INPUT", error: "Trạng thái tài khoản không hợp lệ." });
  }
  const { data: business, error } = await readRecord(ctx, "business_profiles", "business_id", id);
  if (error) return respond(ctx, 500, { code: "DB_ERROR", error: "Không thể đọc hồ sơ Công ty." });
  if (!business) return respond(ctx, 404, { code: "NOT_FOUND", error: "Không tìm thấy hồ sơ Công ty." });
  const { data: owner, error: ownerError } = await readRecord(ctx, "users", "user_id", business.user_id);
  if (ownerError) return respond(ctx, 500, { code: "DB_ERROR", error: "Không thể đọc tài khoản liên kết." });
  if (!owner || normalizeRole(owner.role) !== "business" || typeof owner.is_active !== "boolean") {
    return respond(ctx, 409, { code: "INVALID_BUSINESS_OWNER", error: "Công ty thiếu tài khoản Business hợp lệ." });
  }
  const previous = owner.is_active;
  if (expected !== undefined && expected !== previous) {
    return respond(ctx, 409, { code: "CONFLICT", error: "Trạng thái tài khoản đã thay đổi. Vui lòng tải lại." });
  }
  const next = requested ?? !previous;
  if (next === previous) return respond(ctx, 200, { is_active: next, business_profile: business });
  const { status, data, ...failure } = await saveChange(ctx, {
    table: "users", key: "user_id", current: owner, previous, precondition: "is_active",
    changes: { is_active: next, updated_at: new Date().toISOString() },
    audit: {
      actor_id: admin.user_id, action: next ? "UNBAN_BUSINESS" : "BAN_BUSINESS",
      target_entity: "business_profiles", target_id: business.business_id,
      details: { old_is_active: previous, new_is_active: next }
    }
  });
  return respond(ctx, status, data ? { is_active: data.is_active, business_profile: business } : failure);
}

module.exports = { reviewKyc, setBusinessActive };
