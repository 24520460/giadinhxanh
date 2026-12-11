const { randomUUID } = require("node:crypto");
const { commitLocalDb } = require("../db/localStore");
const { createAuditRow } = require("./auditService");
const { respond, readRecord, saveChange } = require("./adminPersistence");

const same = (a, b) => a != null && b != null && String(a) === String(b);
const bad = (ctx, error) => respond(ctx, 400, { code: "INVALID_INPUT", error });
const find = (rows, key, id) => rows.find((row) => same(row[key], id));

function isId(value) {
  return (typeof value === "string" && /^(?:[0-9]+|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i.test(value)) ||
    (Number.isSafeInteger(value) && value >= 0);
}

function slugFor(text) {
  return text.toLowerCase().normalize("NFD").replace(/\p{Diacritic}/gu, "").replace(/đ/g, "d")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

function dbError(ctx, error) {
  return error?.code === "23505"
    ? respond(ctx, 409, { code: "DUPLICATE", error: "Đã tồn tại dữ liệu trùng." })
    : respond(ctx, 500, { code: "DB_ERROR", error: "Không thể đọc hoặc lưu danh mục dịch vụ." });
}

async function insert(ctx, table, key, fields) {
  if (ctx.isProd) {
    return ctx.client.from(table).insert([fields]).select().single();
  }
  const data = { [key]: randomUUID(), ...fields };
  try {
    commitLocalDb(ctx.db, { [table]: [...(ctx.db[table] || []), data] });
    return { data };
  } catch (error) {
    return { error };
  }
}

function categoryCycle(categories, currentId, parentId) {
  const visited = new Set(currentId == null ? [] : [String(currentId)]);
  let ancestor = parentId;
  while (ancestor != null) {
    const id = String(ancestor);
    if (visited.has(id)) return true;
    visited.add(id);
    ancestor = find(categories, "category_id", id)?.parent_id;
  }
  return false;
}

async function saveCategory(ctx, admin, id, body) {
  const name = typeof body?.category_name === "string" ? body.category_name.trim() : "";
  const slug = slugFor(name);
  if (!name || name.length > 160 || !slug || (body.description != null && typeof body.description !== "string") ||
      (body.status !== undefined && typeof body.status !== "boolean") ||
      (body.parent_id != null && !isId(body.parent_id))) {
    return bad(ctx, "Tên, trạng thái hoặc danh mục cha không hợp lệ.");
  }
  const table = "service_categories", key = "category_id";
  const remote = ctx.isProd ? await ctx.client.from(table).select("*") : { data: ctx.db[table] || [] };
  if (remote.error) return dbError(ctx, remote.error);
  const rows = remote.data;
  const current = id == null ? null : find(rows, key, id);
  if (id != null && !current) return respond(ctx, 404, { error: "Không tìm thấy danh mục." });
  const parent = body.parent_id === undefined ? current?.parent_id ?? null : body.parent_id;
  if (parent != null && !find(rows, key, parent)) return bad(ctx, "Danh mục cha không tồn tại.");
  if (categoryCycle(rows, id, parent)) return bad(ctx, "Danh mục cha tạo thành vòng lặp.");
  if (rows.some(row => !same(row[key], id) && (row.slug === slug || slugFor(row.category_name || row.name || "") === slug))) {
    return respond(ctx, 409, { code: "DUPLICATE_CATEGORY", error: "Tên danh mục đã tồn tại." });
  }
  if (current && ctx.isProd && (current.parent_id != null || parent != null) && !same(current.parent_id, parent)) {
    return respond(ctx, 503, { code: "CATEGORY_TRANSACTION_REQUIRED", error: "Đổi danh mục cha cần giao dịch kiểm tra cây danh mục." });
  }
  const changes = {
    category_name: name, slug, description: body.description?.trim() ?? current?.description ?? "",
    status: body.status ?? current?.status ?? true, parent_id: parent,
    updated_at: new Date().toISOString(),
    ...(!ctx.isProd ? { name } : {})
  };
  if (!current) {
    const { data, error } = await insert(ctx, table, key, changes);
    return error || !data ? dbError(ctx, error) : respond(ctx, 201, { category: data });
  }
  const { status, data, ...failure } = await saveChange(ctx, {
    table, key, current, changes, precondition: "updated_at", previous: current.updated_at,
    audit: { actor_id: admin.user_id, action: "UPDATE_CATEGORY", target_entity: table, target_id: id }
  });
  return respond(ctx, status, data ? { category: data } : failure);
}

function validNumber(value) {
  return (typeof value === "number" || (typeof value === "string" && value.trim() !== "")) &&
    Number.isFinite(Number(value));
}

async function saveService(ctx, admin, id, body) {
  const title = typeof body?.title === "string" ? body.title.trim() : "";
  const duration = body?.estimated_duration ?? body?.duration_minutes ?? 120;
  const pricingType = body?.pricing_type ?? "hourly";
  if (!title || title.length > 200 || !isId(body.category_id) || !validNumber(body.price) ||
      Number(body.price) < 0 || Number(body.price) >= 1e12 || !validNumber(duration) ||
      !Number.isSafeInteger(Number(duration)) || Number(duration) <= 0 || Number(duration) > 2147483647 ||
      !["fixed", "hourly"].includes(pricingType) || (body.description != null && typeof body.description !== "string") ||
      (body.image_url != null && typeof body.image_url !== "string")) {
    return bad(ctx, "Tên, danh mục, giá hoặc thời lượng dịch vụ không hợp lệ.");
  }
  const table = "services", key = "service_id";
  const { data: category, error: categoryError } = await readRecord(ctx, "service_categories", "category_id", body.category_id);
  if (categoryError) return dbError(ctx, categoryError);
  if (!category) return bad(ctx, "Danh mục dịch vụ không tồn tại.");
  const record = id == null ? {} : await readRecord(ctx, table, key, id);
  if (record.error) return dbError(ctx, record.error);
  const current = record.data;
  if (id != null && !current) return respond(ctx, 404, { error: "Không tìm thấy dịch vụ." });
  if (current?.business_id != null) return rejectBusinessService(ctx);
  const changes = {
    title, description: body.description?.trim() ?? current?.description ?? "", category_id: category.category_id,
    price: Number(Number(body.price).toFixed(2)), duration_minutes: Number(duration), estimated_duration: Number(duration),
    pricing_type: pricingType, updated_at: new Date().toISOString()
  };
  if (!current) {
    const { data, error } = await insert(ctx, table, key, { ...changes, image_url: body.image_url ?? null, is_active: true });
    return error || !data ? dbError(ctx, error) : respond(ctx, 201, { service: data });
  }
  const { status, data, ...failure } = await saveChange(ctx, {
    table, key, current, changes, precondition: "updated_at", previous: current.updated_at,
    audit: { actor_id: admin.user_id, action: "UPDATE_SERVICE", target_entity: table, target_id: id }
  });
  return respond(ctx, status, data ? { service: data } : failure);
}

function rejectBusinessService(ctx) {
  return respond(ctx, 403, { code: "BUSINESS_SERVICE", error: "Dịch vụ này được quản lý trong phân hệ Business." });
}

async function changeServiceAvailability(ctx, admin, id, body, remove) {
  const table = "services", key = "service_id";
  const { data: service, error } = await readRecord(ctx, table, key, id);
  if (error) return dbError(ctx, error);
  if (!service) return respond(ctx, 404, { error: "Không tìm thấy dịch vụ." });
  if (remove) {
    if (service.business_id != null) return rejectBusinessService(ctx);
    if (ctx.isProd) {
      return respond(ctx, 503, { code: "SERVICE_DELETE_TRANSACTION_REQUIRED", error: "Hãy ẩn dịch vụ. Xóa cần giao dịch bảo vệ liên kết." });
    }
    const dependency = ["bookings", "worker_services", "service_workers", "service_images", "service_categories_map", "favorites"]
      .find(name => (ctx.db[name] || []).some(row => same(row[key], id)));
    if (dependency) {
      return respond(ctx, 409, {
        code: dependency === "bookings" ? "SERVICE_HAS_BOOKINGS" : "SERVICE_HAS_REFERENCES",
        error: "Dịch vụ đang có liên kết. Có thể ẩn dịch vụ để ngừng cung cấp."
      });
    }
    const audit = createAuditRow(ctx.db, {
      actor_id: admin.user_id, action: "DELETE_SERVICE", target_entity: table, target_id: id
    });
    try {
      commitLocalDb(ctx.db, { [table]: ctx.db[table].filter(row => !same(row[key], id)), audit_logs: [audit, ...(ctx.db.audit_logs || [])] });
      return respond(ctx, 200, { service_id: service.service_id });
    } catch (writeError) {
      return dbError(ctx, writeError);
    }
  }
  const { expected_is_active: expected, is_active: requested } = body || {};
  if ((expected !== undefined && typeof expected !== "boolean") || (requested !== undefined && typeof requested !== "boolean")) {
    return bad(ctx, "Trạng thái dịch vụ không hợp lệ.");
  }
  if (expected !== undefined && expected !== service.is_active) {
    return respond(ctx, 409, { code: "CONFLICT", error: "Trạng thái dịch vụ đã thay đổi. Vui lòng tải lại." });
  }
  const active = requested ?? !service.is_active;
  const { status, data, ...failure } = await saveChange(ctx, {
    table, key, current: service, previous: service.is_active, precondition: "is_active",
    changes: { is_active: active, updated_at: new Date().toISOString() },
    audit: { actor_id: admin.user_id, action: active ? "ACTIVATE_SERVICE" : "DEACTIVATE_SERVICE", target_entity: table,
      target_id: id, details: { old_is_active: service.is_active, new_is_active: active } }
  });
  return respond(ctx, status, data ? { is_active: data.is_active, service: data } : failure);
}

module.exports = { saveCategory, saveService, changeServiceAvailability };
