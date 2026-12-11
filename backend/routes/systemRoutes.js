const zlib = require("zlib");
const { getAppEnvironment } = require("../config/env");
const { sendJson } = require("../utils/http");
const { fetchBootstrapData } = require("../db/bootstrap");
const { resetLocalDb } = require("../db/localStore");
const { reverseGeocode } = require("../services/geoService");
const { resolveAuthUserAsync, requireCurrentAccount } = require("../middleware/auth");
const { resolveActorContext } = require("../services/bookingService");
const { normalizeRole } = require("../utils/terminology");

function scopeBusinessBootstrap(data, authUser, isProd) {
  const userId = String(authUser.user_id);
  const account = (data.users || []).find((user) => String(user.user_id) === userId);
  if (!account || account.is_active === false || normalizeRole(account.role) !== "business") return null;

  const profile = (data.business_profiles || []).find((item) => String(item.user_id) === userId);
  const businessId = profile?.business_id == null ? null : String(profile.business_id);
  const owned = (row) => businessId !== null && String(row.business_id) === businessId;
  const staff = (data.worker_profiles || []).filter(owned);
  const services = (data.services || []).filter(row => owned(row) || (isProd && profile && row.business_id == null));
  const workerIds = new Set(staff.map((worker) => String(worker.worker_id)));
  const serviceIds = new Set(services.map((service) => String(service.service_id)));
  const staffUserIds = new Set(staff.map((worker) => String(worker.user_id)));
  const serviceOwners = new Map((data.services || []).map(row => [String(row.service_id), row.business_id]));
  const workerOwners = new Map((data.worker_profiles || []).map(row => [String(row.worker_id), row.business_id]));
  const bookings = (data.bookings || []).filter(booking => {
    const owner = booking.business_id ?? serviceOwners.get(String(booking.service_id)) ?? workerOwners.get(String(booking.worker_id));
    return owner != null && businessId === String(owner);
  });
  const bookingIds = new Set(bookings.map((booking) => String(booking.booking_id)));
  const ownRows = (rows = []) => rows.filter((row) => String(row.user_id) === userId);
  const tickets = ownRows(data.support_tickets);
  const ticketIds = new Set(tickets.map((ticket) => String(ticket.ticket_id)));

  return {
    province: data.province || data.provinces || [],
    ward: data.ward || data.wards || [],
    service_categories: data.service_categories || [],
    users: (data.users || [])
      .filter((user) => String(user.user_id) === userId || staffUserIds.has(String(user.user_id)))
      .map(({ user_id, full_name, phone_number, role, is_active, worker_lock_business_id }) =>
        ({ user_id, full_name, phone_number, role, is_active,
          can_business_unlock: staffUserIds.has(String(user_id)) && (isProd ||
            (businessId !== null && worker_lock_business_id != null && String(worker_lock_business_id) === businessId)) })),
    business_profiles: profile ? [profile] : [],
    worker_profiles: staff,
    services,
    worker_areas: (data.worker_areas || []).filter((row) => workerIds.has(String(row.worker_id))),
    worker_services: (data.worker_services || []).filter((row) =>
      workerIds.has(String(row.worker_id)) && serviceIds.has(String(row.service_id))),
    bookings,
    booking_status_history: (data.booking_status_history || []).filter((row) =>
      bookingIds.has(String(row.booking_id))),
    notifications: ownRows(data.notifications),
    support_tickets: tickets,
    ticket_messages: (data.ticket_messages || []).filter((row) =>
      ticketIds.has(String(row.ticket_id)) && row.visibility !== "internal"),
  };
}

async function handleSystemRoutes(ctx) {
  const { req, res, method, pathname, searchParams, isProd, db, client, config } = ctx;
  const environment = getAppEnvironment(req, searchParams);

  if (method === "GET" && pathname === "/api/config/public") {
    sendJson(res, 200, {
      ok: true,
      environment,
      isProduction: isProd,
      commitSha: config.commitSha || null,
      gaMeasurementId: config.gaMeasurementId || null,
      sentryEnabled: Boolean(config.sentryDsn)
    });
    return true;
  }

  if (method === "GET" && pathname === "/api/status") {
    let supabaseReachable = false;
    let supabaseMessage = "";

    if (client) {
      try {
        let testRes = await client.from("provinces").select("provinceId").limit(1);
        if (testRes.error) {
          testRes = await client.from("province").select("provinceId").limit(1);
        }
        const pingErr = testRes.error;
        if (!pingErr) {
          supabaseReachable = true;
          supabaseMessage = isProd
            ? "Đang chạy chế độ Production Mode (Zero Mock Data) — Kết nối trực tiếp Supabase PostgreSQL."
            : "Đã kết nối trực tiếp tới Supabase PostgreSQL qua @supabase/supabase-js.";
        } else {
          supabaseMessage = `Đã nhận khóa từ .env.local nhưng truy vấn bảng 'provinces'/'province' trả về: ${pingErr.message}`;
        }
      } catch (err) {
        supabaseMessage = `Lỗi kết nối tới Supabase: ${err.message}`;
      }
    } else {
      supabaseMessage = isProd
        ? "Production Mode yêu cầu cấu hình Supabase hợp lệ trong .env.local. Đã ngắt hoàn toàn nạp dữ liệu mẫu."
        : "Đang vận hành trên Persistent Local SQL Store (backend/data/local-db.json).";
    }

    const tableCounts = {};
    if (isProd && supabaseReachable) {
      try {
        const [pRes, wRes, uRes, bRes, rRes] = await Promise.all([
          client.from("provinces").select("provinceId", { count: "exact", head: true }),
          client.from("wards").select("ward_id", { count: "exact", head: true }),
          client.from("users").select("user_id", { count: "exact", head: true }),
          client.from("bookings").select("booking_id", { count: "exact", head: true }),
          client.from("reviews").select("review_id", { count: "exact", head: true })
        ]);
        tableCounts.province = pRes.count ?? (pRes.error ? 0 : 34);
        tableCounts.ward = wRes.count ?? (wRes.error ? 0 : 3321);
        tableCounts.users = uRes.count || 0;
        tableCounts.bookings = bRes.count || 0;
        tableCounts.reviews = rRes.count || 0;
      } catch (_) {}
    } else if (db) {
      tableCounts.province = (db.province || []).length;
      tableCounts.ward = (db.ward || []).length;
      tableCounts.users = (db.users || []).length;
      tableCounts.customer_profiles = (db.customer_profiles || []).length;
      tableCounts.worker_profiles = (db.worker_profiles || []).length;
      tableCounts.service_categories = (db.service_categories || []).length;
      tableCounts.services = (db.services || []).length;
      tableCounts.bookings = (db.bookings || []).length;
      tableCounts.reviews = (db.reviews || []).length;
      tableCounts.support_tickets = (db.support_tickets || []).length;
      tableCounts.customer_addresses = (db.customer_addresses || []).length;
      tableCounts.ticket_messages = (db.ticket_messages || []).length;
      tableCounts.notifications = (db.notifications || []).length;
      tableCounts.audit_logs = (db.audit_logs || []).length;
      tableCounts.ai_conversations = (db.ai_conversations || []).length;
      tableCounts.ai_messages = (db.ai_messages || []).length;
    }

    sendJson(res, 200, {
      ok: true,
      mode: isProd ? "production" : supabaseReachable ? "supabase" : "local_sql_store",
      environment,
      isProduction: isProd,
      commitSha: config.commitSha || null,
      telemetry: {
        sentryEnabled: Boolean(config.sentryDsn),
        gaEnabled: Boolean(config.gaMeasurementId),
        gaMeasurementId: config.gaMeasurementId || null
      },
      envFile: ".env.local",
      hasSupabaseUrl: Boolean(config.supabaseUrl),
      hasAnonKey: Boolean(config.supabaseAnonKey),
      hasServiceRoleKey: Boolean(config.supabaseServiceKey),
      supabaseUrlPreview: config.supabaseUrl
        ? config.supabaseUrl.replace(/^(https?:\/\/[^.]+)\..*$/, "$1.supabase.co")
        : null,
      supabaseReachable,
      message: supabaseMessage,
      tableCounts
    });
    return true;
  }

  if (method === "GET" && pathname === "/api/bootstrap") {
    const authUser = await resolveAuthUserAsync(req, client);
    const scope = searchParams.get("scope");
    const isBusiness = authUser?.role === "business";
    const isAdmin = authUser?.role === "admin";
    if (["business", "admin"].includes(scope) && authUser?.role !== scope) {
      const roleLabel = scope === "admin" ? "Admin" : "doanh nghiệp";
      sendJson(res, authUser ? 403 : 401, { ok: false, error: `Yêu cầu phiên đăng nhập ${roleLabel}.` });
      return true;
    }

    if (isAdmin && !(await requireCurrentAccount(ctx, authUser))) return true;
    const boot = await fetchBootstrapData(isProd, {
      includeAllServices: isBusiness || isAdmin,
      includeAllCategories: isBusiness || isAdmin,
      paginateBusinessData: isBusiness
    });
    if (isProd && !boot.ok) {
      if (isBusiness) {
        sendJson(res, 503, { ok: false, isProduction: true, error: "Không thể tải dữ liệu doanh nghiệp." });
        return true;
      }
      sendJson(res, 503, boot);
      return true;
    }
    if (isBusiness) {
      boot.data = scopeBusinessBootstrap(boot.data, authUser, isProd);
      if (!boot.data) {
        sendJson(res, 403, { ok: false, error: "Tài khoản doanh nghiệp không có quyền truy cập." });
        return true;
      }
    } else if (isProd && boot.data) {
      // Bootstrap contains public catalog data, never an unscoped dump of customer records.
      const actor = authUser
        ? await resolveActorContext(authUser, { useSupabase: true, db: null, client })
        : null;
      const data = boot.data;
      const bookings = Array.isArray(data.bookings) ? data.bookings : [];
      if (isAdmin) {
        // Admins are authorized to inspect all operational records.
      } else if (authUser?.role === "customer" && actor?.customerId) {
        data.bookings = bookings.filter((b) => String(b.customer_id) === String(actor.customerId));
      } else if (authUser?.role === "worker" && actor?.workerId) {
        data.bookings = bookings.filter((b) => String(b.worker_id) === String(actor.workerId));
      } else {
        data.bookings = [];
      }
      const bookingIds = new Set(data.bookings.map((b) => String(b.booking_id)));
      data.booking_status_history = (data.booking_status_history || []).filter((h) => bookingIds.has(String(h.booking_id)));
      const userId = authUser ? String(authUser.user_id) : null;
      const customerId = actor?.customerId == null ? null : String(actor.customerId);
      const staff = authUser?.role === "business" && actor?.businessId
        ? (data.worker_profiles || []).filter((profile) => String(profile.business_id) === String(actor.businessId))
        : null;
      const staffUserIds = new Set((staff || []).map((profile) => String(profile.user_id)));
      if (!isAdmin) {
        const users = data.users || [];
        data.users = users.filter((u) => String(u.user_id) === userId);
        for (const { user_id, full_name, phone_number, role, is_active } of users) {
          if (staffUserIds.has(String(user_id))) data.users.push({ user_id, full_name, phone_number, role, is_active });
        }
      }
      data.customer_profiles = isAdmin ? (data.customer_profiles || []) : userId ? (data.customer_profiles || []).filter((p) => String(p.user_id) === userId) : [];
      data.worker_profiles = isAdmin ? (data.worker_profiles || []) : staff || (data.worker_profiles || []).filter((p) => String(p.user_id) === userId);
      data.business_profiles = isAdmin ? (data.business_profiles || []) : userId ? (data.business_profiles || []).filter((p) => String(p.user_id) === userId) : [];
      data.favorites = isAdmin ? (data.favorites || []) : customerId ? (data.favorites || []).filter((f) => String(f.customer_id) === customerId) : [];
      data.customer_addresses = isAdmin ? (data.customer_addresses || []) : customerId ? (data.customer_addresses || []).filter((a) => String(a.customer_id) === customerId) : [];
      data.notifications = isAdmin ? (data.notifications || []) : userId ? (data.notifications || []).filter((n) => String(n.user_id) === userId) : [];
      data.support_tickets = isAdmin ? (data.support_tickets || []) : userId ? (data.support_tickets || []).filter((t) => String(t.user_id) === userId) : [];
      const ticketIds = new Set(data.support_tickets.map((t) => String(t.ticket_id)));
      data.ticket_messages = ticketIds.size ? (data.ticket_messages || []).filter((m) => ticketIds.has(String(m.ticket_id))) : [];
      data.audit_logs = isAdmin ? (data.audit_logs || []) : [];
      data.ai_conversations = userId ? (data.ai_conversations || []).filter((c) => String(c.user_id) === userId) : [];
      const conversationIds = new Set(data.ai_conversations.map((c) => String(c.conversation_id)));
      data.ai_messages = conversationIds.size ? (data.ai_messages || []).filter((m) => conversationIds.has(String(m.conversation_id))) : [];
    }
    if (!isAdmin && boot.data) {
      boot.data.reviews = (boot.data.reviews || []).filter((row) => row.status !== "hidden");
      boot.data.ticket_messages = (boot.data.ticket_messages || []).filter(
        (row) => row.visibility == null || row.visibility === "public"
      );
    }
    const payloadJson = JSON.stringify({
      ok: true,
      ...(isBusiness || isAdmin ? { scope: authUser.role } : {}),
      mode: boot.mode,
      isProduction: isProd,
      connected: boot.connected,
      db: boot.data
    });
    const acceptEncoding = String(req?.headers?.["accept-encoding"] || "");
    if (acceptEncoding.includes("gzip") && payloadJson.length > 4096) {
      const gz = zlib.gzipSync(payloadJson);
      res.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Encoding": "gzip",
        "Vary": "Accept-Encoding",
        "Cache-Control": "no-store"
      });
      res.end(gz);
      return true;
    }
    res.writeHead(200, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    });
    res.end(payloadJson);
    return true;
  }

  if (method === "POST" && pathname === "/api/supabase/reset-local") {
    if (isProd) {
      sendJson(res, 403, {
        ok: false,
        error: "Không thể reset dữ liệu mẫu ở chế độ Production Mode (Zero Mock Data)."
      });
      return true;
    }
    const fresh = resetLocalDb();
    sendJson(res, 200, {
      ok: true,
      message: "Đã khôi phục dữ liệu mẫu gốc từ db-mock.js vào local-db.json.",
      tableCounts: {
        users: fresh.users.length,
        bookings: fresh.bookings.length,
        services: fresh.services.length
      }
    });
    return true;
  }

  if (method === "GET" && pathname === "/api/geo/reverse") {
    const rawLat = searchParams.get("lat");
    const rawLng = searchParams.get("lng");

    if (!rawLat || !rawLng) {
      sendJson(res, 400, { ok: false, error: "Vĩ độ (lat) và kinh độ (lng) không được để trống." });
      return true;
    }

    const lat = Number(rawLat);
    const lng = Number(rawLng);
    if (isNaN(lat) || isNaN(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      sendJson(res, 400, { ok: false, error: "Vĩ độ (lat) và kinh độ (lng) không hợp lệ." });
      return true;
    }

    const result = await reverseGeocode(lat, lng);
    sendJson(res, 200, result);
    return true;
  }

  return false;
}

module.exports = handleSystemRoutes;
