const { commitLocalDb, ensureLocalDb } = require("../db/localStore");
const { requireCurrentAccount } = require("../middleware/auth");
const { parseBody } = require("../utils/http");
const { isUuid } = require("../utils/validators");
const { createAuditRow, recordRemoteFollowup } = require("./auditService");
const { readRecord, respond } = require("./adminPersistence");

const same = (a, b) => a != null && b != null && String(a) === String(b);
const validId = value => (Number.isSafeInteger(value) && value > 0) ||
  (typeof value === "string" && (/^[1-9]\d*$/.test(value) || isUuid(value)));
const isNumber = value => typeof value === "number" ||
  (typeof value === "string" && /^\d+(?:\.\d+)?$/.test(value.trim()));
const isEnabledCategory = row => row && row.status !== false;
const bad = (ctx, error) => respond(ctx, 400, { code: "INVALID_INPUT", error });
const forbidden = ctx => respond(ctx, 403, { code: "FORBIDDEN", error: "Bạn không có quyền quản lý dịch vụ này." });
const conflict = ctx => respond(ctx, 409, { code: "CONFLICT", error: "Dịch vụ vừa thay đổi. Vui lòng tải lại và kiểm tra dữ liệu." });
const dbError = ctx => respond(ctx, 500, { code: "DB_ERROR", error: "Không thể đọc hoặc lưu dịch vụ." });

function supportsImage(value) {
  if (value == null || value === "") return true;
  if (typeof value !== "string" || value.length > 2048 || /[\s<>"'\\]/.test(value)) return false;
  if (/^\/(?!\/)/.test(value)) return true;
  try { return ["http:", "https:"].includes(new URL(value).protocol); } catch { return false; }
}

function validateDetails(body, current) {
  const changes = {};
  if (!current || Object.hasOwn(body, "title")) {
    const title = typeof body.title === "string" ? body.title.trim() : "";
    if (!title || title.length > 200) return { error: "Tên dịch vụ cần từ 1 đến 200 ký tự." };
    changes.title = title;
  }
  if (!current || Object.hasOwn(body, "category_id")) {
    if (!validId(body.category_id)) return { error: "Vui lòng chọn danh mục hợp lệ." };
    changes.category_id = body.category_id;
  }
  if (!current || Object.hasOwn(body, "price")) {
    if (!isNumber(body.price)) return { error: "Đơn giá phải là số." };
    const price = Number(body.price);
    const rounded = Number(price.toFixed(2));
    if (!Number.isFinite(price) || price < 0 || rounded >= 1e12 || rounded !== price) {
      return { error: "Đơn giá phải từ 0 đến 999.999.999.999,99 đồng và có tối đa hai chữ số thập phân." };
    }
    changes.price = price;
  }
  const hasDuration = Object.hasOwn(body, "estimated_duration") || Object.hasOwn(body, "duration_minutes");
  if (!current || hasDuration) {
    const input = Object.hasOwn(body, "estimated_duration") ? body.estimated_duration : body.duration_minutes;
    if (!isNumber(input)) return { error: "Thời lượng phải là số phút nguyên dương hợp lệ." };
    const duration = Number(input);
    if (!Number.isInteger(duration) || duration < 1 || duration > 2147483647 ||
        (Object.hasOwn(body, "duration_minutes") && (!isNumber(body.duration_minutes) || Number(body.duration_minutes) !== duration))) {
      return { error: "Thời lượng phải là số phút nguyên dương hợp lệ." };
    }
    changes.estimated_duration = duration;
    changes.duration_minutes = duration;
  }
  if (!current || Object.hasOwn(body, "pricing_type")) {
    if (!["fixed", "hourly"].includes(body.pricing_type)) return { error: "Cách tính giá phải là theo giờ hoặc trọn gói." };
    changes.pricing_type = body.pricing_type;
  }
  if (Object.hasOwn(body, "description")) {
    if (typeof body.description !== "string" || body.description.length > 4000) return { error: "Mô tả cần tối đa 4.000 ký tự." };
    changes.description = body.description.trim();
  }
  if (Object.hasOwn(body, "image_url")) {
    if (!supportsImage(body.image_url)) return { error: "Đường dẫn ảnh phải là URL HTTP(S) hoặc đường dẫn trong ứng dụng." };
    changes.image_url = body.image_url || null;
  }
  return { changes };
}

function updateTimestamp(current) {
  return new Date(Math.max(Date.now(), (Date.parse(current?.updated_at) || 0) + 1)).toISOString();
}

async function persist(ctx, actor, business, current, changes, action) {
  const { db, client, isProd } = ctx;
  const audit = { actor_id: actor.user_id, action, target_entity: "services",
    details: { business_id: business.business_id } };
  const timestamp = updateTimestamp(current);
  const updates = { ...changes, updated_at: timestamp };
  if (isProd) {
    const query = current
      ? client.from("services").update(updates).eq("service_id", current.service_id)
        .eq("business_id", business.business_id).eq("updated_at", current.updated_at).select().maybeSingle()
      : client.from("services").insert([{ ...updates, business_id: business.business_id, created_at: timestamp }]).select().single();
    const { data, error } = await query;
    if (error) return dbError(ctx);
    if (!data) return conflict(ctx);
    const failure = await recordRemoteFollowup(client, { ...audit, target_id: data.service_id });
    if (failure) {
      const { status, ...warning } = failure;
      return respond(ctx, status, { ...warning, service: data, is_active: data.is_active });
    }
    return respond(ctx, current ? 200 : 201, { service: data, is_active: data.is_active });
  }
  const user = db.users.find(row => same(row.user_id, actor.user_id) && row.is_active !== false && row.role === actor.role);
  const owner = db.business_profiles.find(row => same(row.business_id, business.business_id));
  if (ensureLocalDb() !== db || !user || !owner || (actor.role === "business" &&
      (!same(owner.user_id, actor.user_id) || owner.verification_status !== "verified"))) return forbidden(ctx);
  if (current && !db.services.includes(current)) return conflict(ctx);
  if (changes.category_id != null && !same(changes.category_id, current?.category_id) &&
      !isEnabledCategory(db.service_categories.find(row => same(row.category_id, changes.category_id)))) return conflict(ctx);
  const nextId = current ? null : db.services.reduce((max, row) => {
    const id = Number(row.service_id);
    return Number.isSafeInteger(id) ? Math.max(max, id) : max;
  }, 300) + 1;
  const data = current ? { ...current, ...updates } :
    { service_id: nextId, business_id: business.business_id, created_at: timestamp, ...updates };
  try {
    commitLocalDb(db, {
      services: current ? db.services.map(row => row === current ? data : row) : [...db.services, data],
      audit_logs: [createAuditRow(db, { ...audit, target_id: data.service_id }), ...(db.audit_logs || [])]
    });
  } catch {
    return dbError(ctx);
  }
  return respond(ctx, current ? 200 : 201, { service: data, is_active: data.is_active });
}

async function handleBusinessCatalog(ctx, actor) {
  const { method, pathname, req } = ctx;
  const create = method === "POST" && pathname === "/api/business/services";
  const match = /^\/api\/business\/services\/([^/]+)(\/toggle)?$/.exec(pathname);
  const toggle = match?.[2] && ["PATCH", "POST"].includes(method);
  if (!create && !toggle && !(match && !match[2] && method === "PUT")) return false;
  if (actor.role === "admin" && !(await requireCurrentAccount(ctx, actor))) return true;
  if (match && !validId(match[1])) return bad(ctx, "Mã dịch vụ không hợp lệ.");

  let body;
  try { body = await parseBody(req); } catch { return bad(ctx, "Nội dung yêu cầu không hợp lệ."); }
  if (!body || typeof body !== "object" || Array.isArray(body)) return bad(ctx, "Nội dung yêu cầu không hợp lệ.");
  if (Object.hasOwn(body, "service_id")) return bad(ctx, "Mã dịch vụ được quản lý bởi máy chủ.");
  const currentResult = create ? {} : await readRecord(ctx, "services", "service_id", match[1]);
  if (currentResult.error) return dbError(ctx);
  const current = currentResult.data;
  if (!create && !current) return respond(ctx, 404, { code: "SERVICE_NOT_FOUND", error: "Không tìm thấy dịch vụ." });
  const owner = actor.role === "business"
    ? await readRecord(ctx, "business_profiles", "user_id", actor.user_id)
    : await readRecord(ctx, "business_profiles", "business_id", current?.business_id ?? body.business_id);
  if (owner.error) return dbError(ctx);
  const business = owner.data;
  if (!business || (Object.hasOwn(body, "business_id") && !same(body.business_id, business.business_id)) ||
      (current && !same(current.business_id, business.business_id))) return forbidden(ctx);
  if (actor.role === "business" && business.verification_status !== "verified") {
    return respond(ctx, 403, { code: "BUSINESS_NOT_VERIFIED", error: "Doanh nghiệp cần được xác minh để quản lý dịch vụ." });
  }
  if (Object.hasOwn(body, "expected_updated_at")) {
    if (!current || (body.expected_updated_at != null && (typeof body.expected_updated_at !== "string" ||
        !Number.isFinite(Date.parse(body.expected_updated_at))))) return bad(ctx, "Thời điểm cập nhật dịch vụ không hợp lệ.");
    if ((body.expected_updated_at ?? null) !== (current.updated_at ?? null)) return conflict(ctx);
  }

  if (toggle) {
    const { is_active: requested, expected_is_active: expected } = body;
    if ((requested !== undefined && typeof requested !== "boolean") ||
        (expected !== undefined && typeof expected !== "boolean")) return bad(ctx, "Trạng thái dịch vụ không hợp lệ.");
    if (expected !== undefined && expected !== current.is_active) return conflict(ctx);
    const active = requested ?? !current.is_active;
    if (active === current.is_active) return respond(ctx, 200, { service: current, is_active: active });
    return persist(ctx, actor, business, current, { is_active: active },
      active ? "BUSINESS_ACTIVATE_SERVICE" : "BUSINESS_DEACTIVATE_SERVICE");
  }

  if ((current && Object.hasOwn(body, "is_active")) || (body.is_active !== undefined && typeof body.is_active !== "boolean")) {
    return bad(ctx, "Vui lòng dùng thao tác bật hoặc tắt để đổi trạng thái dịch vụ hiện có.");
  }
  const { changes, error } = validateDetails(body, current);
  if (error) return bad(ctx, error);
  if (changes.category_id != null && !same(changes.category_id, current?.category_id)) {
    const category = await readRecord(ctx, "service_categories", "category_id", changes.category_id);
    if (category.error) return dbError(ctx);
    if (!category.data) return respond(ctx, 404, { code: "CATEGORY_NOT_FOUND", error: "Không tìm thấy danh mục đã chọn." });
    if (!isEnabledCategory(category.data)) return respond(ctx, 409, { code: "CATEGORY_INACTIVE", error: "Danh mục đã ngừng hoạt động." });
    changes.category_id = category.data.category_id;
  } else if (current && same(changes.category_id, current.category_id)) delete changes.category_id;
  if (create) Object.assign(changes, { description: changes.description ?? "", is_active: body.is_active ?? true });
  if (!Object.keys(changes).length) return respond(ctx, 200, { service: current, is_active: current.is_active });
  return persist(ctx, actor, business, current, changes, create ? "BUSINESS_CREATE_SERVICE" : "BUSINESS_UPDATE_SERVICE");
}

module.exports = { handleBusinessCatalog };
