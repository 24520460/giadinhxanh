const { randomUUID } = require("node:crypto");
const { parseBody } = require("../utils/http");
const { requireAuthAsync, requireCurrentAccount } = require("../middleware/auth");
const { isUuid } = require("../utils/validators");
const { commitLocalDb } = require("../db/localStore");
const { createNotification } = require("./auditService");
const { respond, readRecord, saveChange } = require("./adminPersistence");

const STATUSES = ["open", "in_progress", "waiting_customer", "resolved", "closed"];
const PRIORITIES = ["low", "medium", "high", "urgent"];
const same = (a, b) => a != null && b != null && String(a) === String(b);

async function ownsTicketBooking(ctx, actor, booking) {
  if (actor.role === "admin") return { allowed: true };
  const key = `${actor.role}_id`;
  const { data: profile, error } = await readRecord(ctx, `${actor.role}_profiles`, "user_id", actor.user_id);
  if (error) return { error };
  if (actor.role !== "business" || booking.business_id != null) {
    return { allowed: same(profile?.[key], booking[key]) };
  }
  // Match the Business bootstrap rule for bookings created before business_id was stored.
  const service = await readRecord(ctx, "services", "service_id", booking.service_id);
  if (service.error) return { error: service.error };
  if (service.data?.business_id != null) return { allowed: same(profile?.[key], service.data.business_id) };
  const worker = await readRecord(ctx, "worker_profiles", "worker_id", booking.worker_id);
  return worker.error ? { error: worker.error } : { allowed: same(profile?.[key], worker.data?.business_id) };
}

async function createSupportTicket(ctx) {
  const { req, res, isProd, client, db } = ctx;
  const actor = await requireAuthAsync(req, res, client, ["customer", "worker", "business", "admin"]);
  if (!actor || !(await requireCurrentAccount(ctx, actor))) return true;

  let body;
  try { body = await parseBody(req); } catch {
    return respond(ctx, 400, { code: "INVALID_INPUT", error: "Nội dung phiếu hỗ trợ không hợp lệ." });
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return respond(ctx, 400, { code: "INVALID_INPUT", error: "Nội dung phiếu hỗ trợ không hợp lệ." });
  }
  if (body.user_id != null && !same(body.user_id, actor.user_id)) {
    return respond(ctx, 403, { code: "FORBIDDEN", error: "Chỉ có thể gửi phiếu bằng tài khoản đang đăng nhập." });
  }
  const subject = typeof body.subject === "string" ? body.subject.trim() : "";
  const priority = body.priority ?? "medium";
  if (!subject || subject.length > 240 || !PRIORITIES.includes(priority) ||
      (body.description != null && typeof body.description !== "string") ||
      (body.image_url != null && typeof body.image_url !== "string")) {
    return respond(ctx, 400, { code: "INVALID_INPUT", error: "Tiêu đề, mô tả, ảnh hoặc mức ưu tiên không hợp lệ." });
  }

  let bookingId = null;
  if (body.booking_id != null && body.booking_id !== "") {
    const id = typeof body.booking_id === "string" || Number.isSafeInteger(body.booking_id) ? String(body.booking_id).trim() : "";
    if (!/^[1-9]\d*$/.test(id) && !isUuid(id)) {
      return respond(ctx, 400, { code: "INVALID_INPUT", error: "Mã đơn hàng không hợp lệ." });
    }
    const { data: booking, error } = await readRecord(ctx, "bookings", "booking_id", id);
    if (error) return respond(ctx, 500, { code: "DB_ERROR", error: "Không thể kiểm tra đơn hàng." });
    if (!booking) return respond(ctx, 404, { code: "NOT_FOUND", error: "Không tìm thấy đơn hàng liên quan." });
    const ownership = await ownsTicketBooking(ctx, actor, booking);
    if (ownership.error) return respond(ctx, 500, { code: "DB_ERROR", error: "Không thể kiểm tra quyền với đơn hàng." });
    if (!ownership.allowed) return respond(ctx, 403, { code: "FORBIDDEN", error: "Bạn không có quyền liên kết với đơn hàng này." });
    bookingId = booking.booking_id;
  }

  const values = {
    user_id: actor.user_id, booking_id: bookingId, subject, description: (body.description || "").trim(),
    image_url: body.image_url?.trim() || null, status: "open", priority
  };
  if (isProd) {
    const { data, error } = await client.from("support_tickets").insert([values]).select().single();
    if (error || !data) return respond(ctx, 500, { code: "DB_ERROR", error: "Không thể lưu phiếu hỗ trợ." });
    return respond(ctx, 201, { ticket: data });
  }
  const nextId = db.support_tickets.reduce((max, row) => {
    const id = Number(row.ticket_id);
    return Number.isSafeInteger(id) ? Math.max(max, id) : max;
  }, 700) + 1;
  const now = new Date().toISOString();
  const ticket = { ticket_id: nextId, ...values, created_at: now, updated_at: now };
  try {
    commitLocalDb(db, { support_tickets: [ticket, ...db.support_tickets] });
  } catch {
    return respond(ctx, 500, { code: "DB_ERROR", error: "Không thể lưu phiếu hỗ trợ." });
  }
  return respond(ctx, 201, { ticket });
}

async function readThread(ctx, ticket, admin) {
  const { isProd, client, db } = ctx;
  if (isProd) {
    let query = client.from("ticket_messages").select("*").eq("ticket_id", ticket.ticket_id);
    if (!admin) query = query.eq("visibility", "public");
    return query.order("created_at", { ascending: true });
  }
  const data = (db.ticket_messages || []).filter(row =>
    same(row.ticket_id, ticket.ticket_id) && (admin || row.visibility === "public" || row.visibility == null)
  ).sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  return { data };
}

async function postMessage(ctx, ticket, actor, body) {
  const content = typeof body?.content === "string" ? body.content.trim() : "";
  const visibility = body?.visibility ?? "public";
  if (!content || content.length > 5000 || !["public", "internal"].includes(visibility)) {
    return respond(ctx, 400, { error: "Nội dung phản hồi hoặc chế độ hiển thị không hợp lệ." });
  }
  if (visibility === "internal" && actor.role !== "admin") {
    return respond(ctx, 403, { error: "Chỉ Admin được gửi ghi chú nội bộ." });
  }
  const { client, db, isProd } = ctx;
  const now = new Date().toISOString();
  const message = { message_id: randomUUID(), ticket_id: ticket.ticket_id, sender_id: actor.user_id,
    sender_role: actor.role, content, visibility, created_at: now };
  const notice = actor.role === "admin" && visibility === "public" && ticket.user_id != null ? createNotification(db, {
    isProd, user_id: ticket.user_id, title: "Phản hồi mới cho phiếu hỗ trợ",
    body: content.slice(0, 80), type: "ticket_reply", link: "/support"
  }) : null;
  if (isProd) {
    const { data, error } = await client.from("ticket_messages").insert([message]).select().single();
    if (error || !data) return respond(ctx, 500, { error: "Không thể lưu phản hồi." });
    const { error: updateError } = await client.from("support_tickets").update({ updated_at: now }).eq("ticket_id", ticket.ticket_id);
    const notificationError = notice && (await client.from("notifications").insert([notice])).error;
    if (updateError || notificationError) {
      return respond(ctx, 500, {
        write_applied: true, message: data, code: "TICKET_FOLLOWUP_FAILED",
        error: "Đã lưu tin nhắn nhưng chưa cập nhật đủ thông tin của phiếu hỗ trợ."
      });
    }
    return respond(ctx, 201, { message: data });
  }
  const changes = {
    ticket_messages: [...(db.ticket_messages || []), message],
    support_tickets: db.support_tickets.map(row => same(row.ticket_id, ticket.ticket_id) ? { ...row, updated_at: now } : row)
  };
  if (notice) changes.notifications = [notice, ...(db.notifications || [])];
  try {
    commitLocalDb(db, changes);
  } catch {
    return respond(ctx, 500, { error: "Không thể lưu phản hồi." });
  }
  return respond(ctx, 201, { message });
}

async function updateStatus(ctx, ticket, actor, body) {
  const { status: nextStatus, priority, expected_status: expectedStatus, expected_priority: expectedPriority } = body || {};
  if ((nextStatus === undefined && priority === undefined) ||
      (nextStatus !== undefined && !STATUSES.includes(nextStatus)) ||
      (priority !== undefined && !PRIORITIES.includes(priority))) {
    return respond(ctx, 400, { error: "Trạng thái hoặc mức độ ưu tiên không hợp lệ." });
  }
  if ((expectedStatus !== undefined && expectedStatus !== ticket.status) ||
      (expectedPriority !== undefined && expectedPriority !== ticket.priority)) {
    return respond(ctx, 409, { code: "CONFLICT", error: "Phiếu đã thay đổi. Vui lòng tải lại." });
  }
  const changes = {
    status: nextStatus ?? ticket.status, priority: priority ?? ticket.priority, updated_at: new Date().toISOString()
  };
  const { status, data, ...failure } = await saveChange(ctx, {
    table: "support_tickets", key: "ticket_id", current: ticket, previous: ticket.updated_at, precondition: "updated_at", changes,
    audit: {
      actor_id: actor.user_id, action: "UPDATE_TICKET_STATUS", target_entity: "support_tickets", target_id: ticket.ticket_id,
      details: { old_status: ticket.status, old_priority: ticket.priority, status: changes.status, priority: changes.priority }
    }
  });
  return respond(ctx, status, data ? { ticket: data } : failure);
}

async function handleTicketThread(ctx) {
  const { pathname, method, req, res, client } = ctx;
  const match = /^\/api\/tickets\/([^/]+)\/(messages|status)$/.exec(pathname);
  if (!match) return false;
  const [,, part] = match;
  if (part === "status" ? method !== "PATCH" : !["GET", "POST"].includes(method)) return false;
  const actor = await requireAuthAsync(req, res, client, part === "status" ? ["admin"] : null);
  if (!actor || !(await requireCurrentAccount(ctx, actor))) return true;
  const { data: ticket, error } = await readRecord(ctx, "support_tickets", "ticket_id", match[1]);
  if (error) return respond(ctx, 500, { error: "Không thể đọc phiếu hỗ trợ." });
  if (!ticket) return respond(ctx, 404, { error: "Không tìm thấy phiếu hỗ trợ." });
  const admin = actor.role === "admin";
  if (!admin && !same(actor.user_id, ticket.user_id)) {
    return respond(ctx, 403, { error: "Bạn không có quyền xem phiếu hỗ trợ này." });
  }
  if (method === "GET") {
    const { data, error: readError } = await readThread(ctx, ticket, admin);
    return readError
      ? respond(ctx, 500, { error: "Không thể đọc nội dung trao đổi." })
      : respond(ctx, 200, { ticket, messages: data || [] });
  }
  let body;
  try {
    body = await parseBody(req);
  } catch {
    return respond(ctx, 400, { error: "Nội dung request không hợp lệ." });
  }
  if (part === "status") return updateStatus(ctx, ticket, actor, body);
  return postMessage(ctx, ticket, actor, body);
}

module.exports = { createSupportTicket, handleTicketThread };
