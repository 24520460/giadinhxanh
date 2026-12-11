const { randomUUID } = require("node:crypto");
const { commitLocalDb, ensureLocalDb } = require("../db/localStore");
const { requireCurrentAccount } = require("../middleware/auth");
const { parseBody } = require("../utils/http");
const { isValidEmail, isValidPhoneVN, isUuid } = require("../utils/validators");
const { normalizeRole } = require("../utils/terminology");
const { readRecord, respond } = require("./adminPersistence");
const { createAuditRow, recordRemoteFollowup } = require("./auditService");
const { provisionBusinessStaff } = require("./businessStaff");
const { makeWorkerCredential } = require("./localWorkerCredentials");

const same = (a, b) => a != null && b != null && String(a) === String(b);
const validId = value => (Number.isSafeInteger(value) && value > 0) ||
  (typeof value === "string" && (isUuid(value) || /^[1-9]\d*$/.test(value)));
const idsOf = (list, key) => (list || []).map(row => row[key]);

function fail(ctx, status, code, error) {
  return respond(ctx, status, { code, error });
}

function readError(ctx) {
  return fail(ctx, 500, "DB_ERROR", "Không thể xác minh dữ liệu nhân viên.");
}

function conflict(ctx) {
  return fail(ctx, 409, "CONFLICT", "Dữ liệu nhân viên vừa thay đổi. Vui lòng tải lại rồi thử lại.");
}

function invalid(ctx, error) {
  return fail(ctx, 400, "INVALID_INPUT", error);
}

function denied(ctx) {
  return fail(ctx, 403, "FORBIDDEN", "Tài khoản không có quyền quản lý nhân viên của doanh nghiệp này.");
}

function linkedRows(rows, workerId) {
  return (rows || []).filter(row => same(row.worker_id, workerId));
}

function saveStaff(ctx, changed, audit) {
  if (ensureLocalDb() !== ctx.db) return conflict(ctx);
  const auditRows = [createAuditRow(ctx.db, audit), ...(ctx.db.audit_logs || [])];
  try {
    commitLocalDb(ctx.db, { ...changed, audit_logs: auditRows });
    return false;
  } catch {
    return fail(ctx, 500, "DB_ERROR", "Không thể lưu thay đổi nhân viên. Dữ liệu trước đó được giữ lại.");
  }
}

function normalizeSelection(input, check) {
  if (!Array.isArray(input) || input.some(value => !check(value))) return null;
  return [...new Set(input.map(String))];
}

function companyWard(db, wardId) {
  return (db.ward || db.wards || []).find(row => same(row.ward_id, wardId) && row.active !== false);
}

async function verifySelections(ctx, body, business, existingServices = []) {
  const hasServices = Object.hasOwn(body, "service_ids");
  const hasWards = Object.hasOwn(body, "ward_ids");
  const services = hasServices ? normalizeSelection(body.service_ids, validId) : [];
  const wards = hasWards ? normalizeSelection(body.ward_ids, id =>
    (typeof id === "string" || Number.isSafeInteger(id)) && /^\d{1,8}$/.test(String(id))) : [];
  if (!services || !wards) {
    invalid(ctx, "Danh sách dịch vụ hoặc khu vực không hợp lệ.");
    return null;
  }
  const serviceIds = [];
  for (const id of services) {
    const { data: service, error } = await readRecord(ctx, "services", "service_id", id);
    if (error) {
      readError(ctx);
      return null;
    }
    if (!service) {
      fail(ctx, 404, "SERVICE_NOT_FOUND", "Không tìm thấy dịch vụ đã chọn.");
      return null;
    }
    if (!same(service.business_id, business.business_id) && !(ctx.isProd && service.business_id == null)) {
      denied(ctx);
      return null;
    }
    if (service.is_active !== true && !existingServices.some(existing => same(existing, id))) {
      fail(ctx, 409, "SERVICE_INACTIVE", "Không thể phân công mới dịch vụ đã ngừng hoạt động.");
      return null;
    }
    serviceIds.push(service.service_id);
  }
  for (const id of wards) {
    if (ctx.isProd) {
      const { data, error } = await readRecord(ctx, "wards", "ward_id", id);
      if (error) {
        readError(ctx);
        return null;
      }
      if (data && data.active !== false) continue;
    } else if (companyWard(ctx.db, id)) continue;
    invalid(ctx, "Khu vực hoạt động đã chọn không hợp lệ.");
    return null;
  }
  return { serviceIds, wardIds: wards, hasServices, hasWards };
}

function validateWorker(body) {
  const text = key => typeof body[key] === "string" ? body[key].trim() : "";
  const fullName = text("full_name");
  const phone = text("phone_number");
  const email = text("email").toLowerCase();
  const card = text("id_card_number");
  const info = text("info");
  const password = typeof body.password === "string" ? body.password.trim() : "";
  if (!fullName || fullName.length > 160) return { error: "Họ và tên nhân viên là bắt buộc." };
  if (!isValidPhoneVN(phone)) return { error: "Số điện thoại nhân viên không hợp lệ." };
  if ((body.email != null && typeof body.email !== "string") || (email && (email.length > 254 || !isValidEmail(email)))) {
    return { error: "Email nhân viên không đúng định dạng." };
  }
  if (!/^\d{12}$/.test(card)) return { error: "Số CCCD cần đủ 12 chữ số." };
  if (password.trim().length < 6 || password.length > 128) return { error: "Mật khẩu cần từ 6 đến 128 ký tự." };
  if (info.length > 2000 || (body.info != null && typeof body.info !== "string")) return { error: "Mô tả chuyên môn không hợp lệ." };
  return { fullName, phone, email, card, password, info };
}

function localDuplicate(db, { phone, email, card }) {
  if (db.users.some(user => user.phone_number === phone)) return "Số điện thoại đã tồn tại.";
  if (email && db.users.some(user => String(user.email || "").trim().toLowerCase() === email)) return "Email đã tồn tại.";
  if (db.worker_profiles.some(worker => String(worker.id_card_number || "").trim() === card)) return "Số CCCD đã tồn tại.";
  return null;
}

function canStillManage(db, actor, business) {
  if (ensureLocalDb() !== db) return false;
  const user = db.users.find(row => same(row.user_id, actor.user_id));
  if (!user || user.is_active === false || normalizeRole(user.role) !== actor.role) return false;
  const current = db.business_profiles.find(row => same(row.business_id, business.business_id));
  return Boolean(current && (actor.role === "admin" ||
    (current.verification_status === "verified" && same(current.user_id, actor.user_id))));
}

function selectionStillAvailable(db, business, selection, retained = []) {
  return selection.serviceIds.every(id => db.services.some(service => same(service.service_id, id) &&
      same(service.business_id, business.business_id) &&
      (service.is_active === true || retained.some(previous => same(previous, id))))) &&
    selection.wardIds.every(id => companyWard(db, id));
}

async function createWorker(ctx, actor, business, body) {
  const values = validateWorker(body);
  if (values.error) return invalid(ctx, values.error);
  const selection = await verifySelections(ctx, body, business);
  if (!selection) return true;
  if (ctx.isProd) return createRemoteWorker(ctx, actor, business, values, selection);
  const { db } = ctx;
  const priorDuplicate = localDuplicate(db, values);
  if (priorDuplicate) return fail(ctx, 409, "DUPLICATE_WORKER", priorDuplicate);
  const userId = randomUUID();
  let credential;
  try {
    credential = await makeWorkerCredential(userId, values.password);
  } catch {
    return fail(ctx, 500, "CREDENTIAL_ERROR", "Không thể khởi tạo thông tin đăng nhập cho nhân viên.");
  }

  // Verify the records again after deriving the credential outside the commit.
  const confirmed = await verifySelections(ctx, body, business);
  if (!confirmed) return true;
  if (!canStillManage(db, actor, business)) return denied(ctx);
  if (!selectionStillAvailable(db, business, confirmed)) return conflict(ctx);
  const duplicate = localDuplicate(db, values);
  if (duplicate) return fail(ctx, 409, "DUPLICATE_WORKER", duplicate);
  const now = new Date().toISOString();
  const workerId = randomUUID();
  const currentBusiness = db.business_profiles.find(row => same(row.business_id, business.business_id));
  const defaultWard = companyWard(db, currentBusiness.ward_id);
  const wardIds = confirmed.hasWards ? confirmed.wardIds : defaultWard ? [String(defaultWard.ward_id)] : [];
  const user = {
    user_id: userId, role: "worker", full_name: values.fullName, phone_number: values.phone,
    email: values.email || null, is_active: true, local_managed_worker: true, created_at: now, updated_at: now
  };
  const worker = {
    worker_id: workerId, user_id: userId, business_id: business.business_id,
    verification_status: "pending", is_available_online: false, id_card_number: values.card,
    info: values.info, avatar_url: null, average_rating: 0, total_reviews: 0, created_at: now, updated_at: now
  };
  const changed = {
    users: [...db.users, user],
    worker_profiles: [...db.worker_profiles, worker],
    local_worker_credentials: [...(db.local_worker_credentials || []), credential],
    worker_services: [...(db.worker_services || []), ...confirmed.serviceIds.map(id => ({ id_pro_ser: randomUUID(), worker_id: workerId, service_id: id }))],
    worker_areas: [...(db.worker_areas || []), ...wardIds.map(id => ({ area_id: randomUUID(), worker_id: workerId, ward_id: id }))]
  };
  if (saveStaff(ctx, changed, {
    actor_id: actor.user_id, action: "BUSINESS_CREATE_WORKER", target_entity: "worker_profiles",
    target_id: workerId, details: { business_id: business.business_id, verification_status: "pending" }
  })) return true;
  return respond(ctx, 201, {
    user: { user_id: userId, role: user.role, full_name: user.full_name, phone_number: user.phone_number, is_active: true },
    worker_profile: worker, service_ids: confirmed.serviceIds, ward_ids: wardIds
  });
}

async function setActive(ctx, actor, business, worker, body) {
  const requested = body.is_active;
  const expected = body.expected_is_active;
  if ((requested !== undefined && typeof requested !== "boolean") ||
      (expected !== undefined && typeof expected !== "boolean")) return invalid(ctx, "Trạng thái tài khoản không hợp lệ.");
  if (ctx.isProd) return setRemoteActive(ctx, actor, business, worker, requested, expected);
  if (!canStillManage(ctx.db, actor, business)) return denied(ctx);
  const { db } = ctx;
  const user = db.users.find(row => same(row.user_id, worker.user_id));
  if (!user || normalizeRole(user.role) !== "worker" || typeof user.is_active !== "boolean") {
    return fail(ctx, 409, "WORKER_ACCOUNT_MISSING", "Hồ sơ nhân viên chưa có tài khoản Worker hợp lệ.");
  }
  if (expected !== undefined && expected !== user.is_active) return conflict(ctx);
  const next = requested ?? !user.is_active;
  if (next && !user.is_active && actor.role === "business" && !same(user.worker_lock_business_id, business.business_id)) {
    return fail(ctx, 403, "WORKER_LOCKED_BY_ADMIN", "Yêu cầu quản trị viên mở khóa tài khoản này.");
  }
  if (next === user.is_active) return respond(ctx, 200, { is_active: next, worker_profile: worker });
  const now = new Date().toISOString();
  const saved = { ...worker, ...(next ? {} : { is_available_online: false }), updated_at: now };
  const changed = {
    users: db.users.map(row => row === user ? {
      ...user, is_active: next, worker_lock_business_id: !next && actor.role === "business" ? business.business_id : null,
      updated_at: now
    } : row),
    worker_profiles: db.worker_profiles.map(row => row === worker ? saved : row)
  };
  if (saveStaff(ctx, changed, {
    actor_id: actor.user_id, action: next ? "BUSINESS_UNBAN_WORKER" : "BUSINESS_BAN_WORKER",
    target_entity: "worker_profiles", target_id: worker.worker_id,
    details: { business_id: business.business_id, old_is_active: user.is_active, is_active: next }
  })) return true;
  return respond(ctx, 200, { is_active: next, worker_profile: saved });
}

async function assignServices(ctx, actor, business, worker, body) {
  const { db } = ctx;
  const workerId = worker.worker_id;
  if (!Object.hasOwn(body, "service_ids") && !Object.hasOwn(body, "ward_ids")) {
    return invalid(ctx, "Cần danh sách dịch vụ hoặc khu vực để cập nhật.");
  }
  const expected = body.expected_service_ids === undefined ? undefined : normalizeSelection(body.expected_service_ids, validId);
  if (expected === null) return invalid(ctx, "Danh sách phân công hiện tại không hợp lệ.");
  const initial = ctx.isProd
    ? await ctx.client.from("worker_services").select("service_id").eq("worker_id", workerId)
    : { data: linkedRows(db.worker_services, workerId) };
  if (initial.error) return readError(ctx);
  const selection = await verifySelections(ctx, body, business, idsOf(initial.data, "service_id"));
  if (!selection) return true;
  if (ctx.isProd) return assignRemoteServices(ctx, actor, business, worker, selection, expected, initial.data);
  if (!canStillManage(db, actor, business) || !db.worker_profiles.includes(worker)) return conflict(ctx);
  const currentServices = linkedRows(db.worker_services, workerId);
  const managed = new Set(db.services.filter(row => same(row.business_id, business.business_id)).map(row => String(row.service_id)));
  const isManaged = row => managed.has(String(row.service_id));
  if (!selectionStillAvailable(db, business, selection, idsOf(currentServices, "service_id"))) return conflict(ctx);
  if (expected) {
    const current = new Set(idsOf(currentServices.filter(isManaged), "service_id").map(String));
    if (expected.length !== current.size || expected.some(id => !current.has(id))) return conflict(ctx);
  }
  const changed = {};
  if (selection.hasServices) {
    changed.worker_services = [...(db.worker_services || []).filter(row => !same(row.worker_id, workerId) || !isManaged(row)),
      ...selection.serviceIds.map(id => currentServices.find(row => same(row.service_id, id)) ||
        { id_pro_ser: randomUUID(), worker_id: workerId, service_id: id })];
  }
  if (selection.hasWards) {
    changed.worker_areas = [...(db.worker_areas || []).filter(row => !same(row.worker_id, workerId)),
      ...selection.wardIds.map(id => ({ area_id: randomUUID(), worker_id: workerId, ward_id: id }))];
  }
  if (saveStaff(ctx, changed, {
    actor_id: actor.user_id, action: "BUSINESS_ASSIGN_WORKER", target_entity: "worker_profiles",
    target_id: workerId, details: { business_id: business.business_id, ...changed.worker_services &&
      { service_ids: selection.serviceIds }, ...changed.worker_areas && { ward_ids: selection.wardIds } }
  })) return true;
  return respond(ctx, 200, {
    worker_profile: worker,
    service_ids: idsOf(linkedRows(db.worker_services, workerId).filter(isManaged), "service_id"),
    ward_ids: idsOf(linkedRows(db.worker_areas, workerId), "ward_id")
  });
}


function staffAudit(ctx, actor, business, workerId, action, details = {}) {
  return recordRemoteFollowup(ctx.client, {
    actor_id: actor.user_id, action, target_entity: "worker_profiles", target_id: workerId,
    details: { business_id: business.business_id, ...details }
  });
}

async function readRemoteAssignments(client, workerId) {
  const [services, wards] = await Promise.all([
    client.from("worker_services").select("service_id").eq("worker_id", workerId),
    client.from("worker_areas").select("ward_id").eq("worker_id", workerId)
  ]);
  if (services.error || wards.error) return null;
  return { service_ids: idsOf(services.data, "service_id"), ward_ids: idsOf(wards.data, "ward_id") };
}

async function createRemoteWorker(ctx, actor, business, values, selection) {
  const { client, config } = ctx;
  if (!config?.supabaseServiceKey || !client.auth?.admin) {
    return fail(ctx, 503, "AUTH_UNAVAILABLE", "Máy chủ chưa được cấu hình để tạo tài khoản nhân viên.");
  }
  const [phoneCheck, identityCheck] = await Promise.all([
    client.from("users").select("user_id, full_name, phone_number, role, is_active").eq("phone_number", values.phone).maybeSingle(),
    client.from("worker_profiles").select("*").eq("id_card_number", values.card).maybeSingle()
  ]);
  if (phoneCheck.error || identityCheck.error) return readError(ctx);
  const priorUser = phoneCheck.data;
  const priorProfile = identityCheck.data;
  let existing;
  let currentAssignments;
  if (priorUser || priorProfile) {
    if (priorUser?.role === "worker" && priorProfile?.user_id === priorUser.user_id &&
        same(priorProfile.business_id, business.business_id)) {
      const account = await client.auth.admin.getUserById(priorUser.user_id);
      if (account.error?.status === 404) {
        existing = { user: priorUser, profile: priorProfile };
        currentAssignments = await readRemoteAssignments(client, priorProfile.worker_id);
        if (!currentAssignments) return readError(ctx);
      } else if (account.error) return readError(ctx);
    }
    if (!existing) return fail(ctx, 409, "DUPLICATE_WORKER",
      priorUser ? "Số điện thoại đã tồn tại trong hệ thống." : "Số CCCD đã tồn tại trong hồ sơ nhân viên khác.");
  }
  const wardIds = selection.hasWards ? selection.wardIds
    : business.ward_id ? [String(business.ward_id)] : [];
  const result = await provisionBusinessStaff(client, {
    user: { full_name: values.fullName, phone_number: values.phone, role: "worker", is_active: true },
    profile: {
      business_id: business.business_id, info: values.info, id_card_number: values.card,
      avatar_url: "/assets/worker-lan.jpg", verification_status: "verified", is_available_online: true,
      average_rating: 5, total_reviews: 0
    },
    email: values.email || values.phone + "@giadinhxanh.vn", password: values.password,
    serviceIds: selection.serviceIds, wardIds, existing
  });
  if (result.error) return fail(ctx, result.status, "STAFF_PROVISIONING_FAILED", result.error);
  const { status: followupStatus, ...warning } = await staffAudit(ctx, actor, business, result.workerProfile.worker_id,
    existing ? "BUSINESS_RESTORE_WORKER_LOGIN" : "BUSINESS_CREATE_WORKER") || {};
  return respond(ctx, followupStatus || result.status, {
    user: result.user, worker_profile: result.workerProfile, restored_login: Boolean(existing),
    ...(currentAssignments || { service_ids: selection.serviceIds, ward_ids: wardIds }), ...warning
  });
}

async function setRemoteActive(ctx, actor, business, worker, requested, expected) {
  const { client } = ctx;
  const account = await client.from("users").select("is_active, role").eq("user_id", worker.user_id).maybeSingle();
  if (account.error) return readError(ctx);
  if (account.data?.role !== "worker") return fail(ctx, 409, "WORKER_ACCOUNT_MISSING", "Hồ sơ chưa có tài khoản Worker hợp lệ.");
  const current = account.data.is_active;
  if (expected !== undefined && expected !== current) return conflict(ctx);
  const next = requested ?? !current;
  if (next === current) return respond(ctx, 200, { is_active: next, worker_profile: worker });
  const timestamp = new Date().toISOString();
  const changed = await client.from("users").update({ is_active: next, updated_at: timestamp })
    .eq("user_id", worker.user_id).eq("is_active", current).select("user_id").maybeSingle();
  if (changed.error) return readError(ctx);
  if (!changed.data) return conflict(ctx);
  let saved = worker;
  if (!next) {
    const result = await client.from("worker_profiles").update({ is_available_online: false, updated_at: timestamp })
      .eq("worker_id", worker.worker_id).eq("business_id", business.business_id).select().maybeSingle();
    if (result.error || !result.data) {
      const rollback = await client.from("users").update({ is_active: current, updated_at: new Date().toISOString() })
        .eq("user_id", worker.user_id).eq("updated_at", timestamp);
      if (rollback.error) console.error("[business-staff] Could not restore worker account state", rollback.error.code);
      return readError(ctx);
    }
    saved = result.data;
  }
  const { status: followupStatus, ...warning } = await staffAudit(ctx, actor, business, worker.worker_id,
    next ? "BUSINESS_UNBAN_WORKER" : "BUSINESS_BAN_WORKER", { old_is_active: current, is_active: next }) || {};
  return respond(ctx, followupStatus || 200, { is_active: next, worker_profile: saved, ...warning });
}

async function updateRemoteLinks(client, table, key, workerId, existing, desired) {
  const before = new Set(existing.map(String));
  const after = new Set(desired.map(String));
  const additions = desired.filter(id => !before.has(String(id)));
  const removals = existing.filter(id => !after.has(String(id)));
  if (additions.length) {
    const { error } = await client.from(table).upsert(additions.map(id => ({ worker_id: workerId, [key]: id })),
      { onConflict: "worker_id," + key, ignoreDuplicates: true });
    if (error) return error;
  }
  if (removals.length) {
    const { error } = await client.from(table).delete().eq("worker_id", workerId).in(key, removals);
    if (error) return error;
  }
  return null;
}

async function assignRemoteServices(ctx, actor, business, worker, selection, expected, links) {
  const { client } = ctx;
  const workerId = worker.worker_id;
  const existingIds = idsOf(links, "service_id");
  const { data: records, error } = existingIds.length
    ? await client.from("services").select("service_id, business_id").in("service_id", existingIds)
    : { data: [] };
  if (error) return readError(ctx);
  const managed = (records || []).filter(service =>
    service.business_id == null || same(service.business_id, business.business_id)).map(service => String(service.service_id));
  if (expected && (managed.length !== expected.length || expected.some(id => !managed.includes(String(id))))) return conflict(ctx);
  const current = await readRemoteAssignments(client, workerId);
  if (!current) return readError(ctx);
  if (selection.hasServices) {
    const failure = await updateRemoteLinks(client, "worker_services", "service_id", workerId, managed, selection.serviceIds);
    if (failure) return readError(ctx);
  }
  if (selection.hasWards) {
    const failure = await updateRemoteLinks(client, "worker_areas", "ward_id", workerId, current.ward_ids, selection.wardIds);
    if (failure) return readError(ctx);
  }
  const { status: followupStatus, ...warning } = await staffAudit(ctx, actor, business, workerId, "BUSINESS_ASSIGN_WORKER") || {};
  return respond(ctx, followupStatus || 200, {
    worker_profile: worker, service_ids: selection.hasServices ? selection.serviceIds : managed,
    ward_ids: selection.hasWards ? selection.wardIds : current.ward_ids, ...warning
  });
}

async function handleBusinessStaff(ctx, actor) {
  const { method, pathname, req } = ctx;
  const create = method === "POST" && pathname === "/api/business/workers";
  const match = /^\/api\/business\/workers\/([^/]+)\/(toggle-ban|services)$/.exec(pathname);
  if (!create && !(match && method === (match[2] === "toggle-ban" ? "PATCH" : "PUT"))) return false;
  if (actor.role === "admin" && !(await requireCurrentAccount(ctx, actor))) return true;

  let body;
  try { body = await parseBody(req); } catch { return invalid(ctx, "Nội dung request không hợp lệ."); }
  if (!body || typeof body !== "object" || Array.isArray(body)) return invalid(ctx, "Nội dung request không hợp lệ.");
  if (match && !validId(match[1])) return invalid(ctx, "Mã nhân viên không hợp lệ.");
  let worker;
  if (!create) {
    const result = await readRecord(ctx, "worker_profiles", "worker_id", match[1]);
    if (result.error) return readError(ctx);
    worker = result.data;
    if (!worker) return fail(ctx, 404, "WORKER_NOT_FOUND", "Không tìm thấy hồ sơ nhân viên.");
  }
  const owner = actor.role === "business"
    ? await readRecord(ctx, "business_profiles", "user_id", actor.user_id)
    : await readRecord(ctx, "business_profiles", "business_id", body.business_id ?? worker?.business_id);
  if (owner.error) return readError(ctx);
  const business = owner.data;
  if (!business || (body.business_id != null && !same(body.business_id, business.business_id)) ||
      (worker && !same(worker.business_id, business.business_id))) return denied(ctx);
  if (actor.role === "business" && business.verification_status !== "verified") {
    return fail(ctx, 403, "BUSINESS_NOT_VERIFIED", "Doanh nghiệp cần được xác minh để quản lý nhân viên.");
  }
  if (create) return createWorker(ctx, actor, business, body);
  return match[2] === "toggle-ban" ? setActive(ctx, actor, business, worker, body) : assignServices(ctx, actor, business, worker, body);
}

module.exports = { handleBusinessStaff };
