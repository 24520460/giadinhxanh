const crypto = require("crypto");
const { getAppEnvironment } = require("../config/env");
const { parseBody, sendJson } = require("../utils/http");
const { requireAuthAsync, requireCurrentAccount } = require("../middleware/auth");
const { saveLocalDb } = require("../db/localStore");
const { respond, readRecord, saveChange } = require("../services/adminPersistence");

// In-memory runtime fallback if Production Mode Supabase hasn't run monitoring_analytics_migration.sql yet
const runtimeErrors = [];
const MAX_RUNTIME_ITEMS = 500;

function computeFingerprint(source, message, screen) {
  return `${source || "frontend"}:${String(message || "unknown").slice(0, 120)}:${screen || "global"}`;
}

function recordKind(row) {
  if (/^(err|evt)-seed-/.test(row.error_id || row.event_id || "")) return "fixture";
  if (row.metadata?.demo === true) return "demo";
  if (row.metadata?.simulated === true) return "simulated";
  return "collected";
}

function telemetryUnavailable(res, error) {
  const status = ["42P01", "PGRST205"].includes(error?.code) ? 503 : 500;
  sendJson(res, status, { ok: false, error: "Không thể đọc dữ liệu giám sát từ máy chủ." });
  return true;
}

function buildErrorSummary(list) {
  const open = list.filter((entry) => entry.status !== "resolved").length;
  const fatal = list.filter((entry) => ["fatal", "error"].includes(entry.severity)).length;
  const byEnvironment = Object.create(null);
  const bySource = Object.create(null);
  for (const entry of list) {
    const environment = entry.environment || "development";
    const source = entry.source || "frontend";
    byEnvironment[environment] = (byEnvironment[environment] || 0) + 1;
    bySource[source] = (bySource[source] || 0) + 1;
  }
  return { total: list.length, open, resolved: list.length - open, fatal,
    by_environment: byEnvironment, by_source: bySource, crash_free_rate: null };
}

function buildAnalyticsSummary(events) {
  const list = Array.isArray(events) ? events : [];
  const sessions = new Set();
  const users = new Set();
  const eventCounts = {};
  const screenCounts = {};
  const roleCounts = {};
  const envCounts = {};

  const funnelSessions = {
    page_view: new Set(),
    booking_wizard_start: new Set(),
    booking_created: new Set(),
    payment_confirmed: new Set()
  };

  list.forEach((ev) => {
    if (ev.session_id) sessions.add(ev.session_id);
    if (ev.user_id) users.add(String(ev.user_id));
    const name = ev.event_name || "unknown";
    const scr = ev.screen || "unknown";
    const role = ev.user_role || "guest";
    const env = ev.environment || "development";

    eventCounts[name] = (eventCounts[name] || 0) + 1;
    screenCounts[scr] = (screenCounts[scr] || 0) + 1;
    roleCounts[role] = (roleCounts[role] || 0) + 1;
    envCounts[env] = (envCounts[env] || 0) + 1;

    if (funnelSessions[name] && ev.session_id) {
      funnelSessions[name].add(ev.session_id);
    }
  });

  const topScreens = Object.entries(screenCounts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([screen, count]) => ({ screen, count }));

  const topEvents = Object.entries(eventCounts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([event_name, count]) => ({ event_name, count }));

  const pageViewCount = funnelSessions.page_view.size;
  let reached = funnelSessions.page_view;
  const funnel = [
    ["page_view", "Truy cập trang"], ["booking_wizard_start", "Mở đặt lịch"],
    ["booking_created", "Tạo đơn thành công"], ["payment_confirmed", "Thanh toán VietQR"]
  ].map(([step, label]) => {
    reached = new Set([...reached].filter(session => funnelSessions[step].has(session)));
    const count = reached.size;
    return { step, label, count, rate: pageViewCount ? Number((count / pageViewCount * 100).toFixed(1)) : 0 };
  });

  const recentEvents = [...list]
    .sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")))
    .slice(0, 20);

  return {
    total_events: list.length,
    unique_sessions: sessions.size,
    active_users: users.size,
    funnel,
    top_screens: topScreens,
    top_events: topEvents,
    by_role: roleCounts,
    by_environment: envCounts,
    recent_events: recentEvents
  };
}

async function recordErrorLog(ctx, payload) {
  const { req, searchParams, isProd, db, client } = ctx;
  const environment = getAppEnvironment(req, searchParams);
  const source = payload.source === "backend" ? "backend" : "frontend";
  const severity = ["fatal", "error", "warning", "info"].includes(payload.severity) ? payload.severity : "error";
  const message = String(payload.message || "Unknown runtime error").trim().slice(0, 500);
  const stack = payload.stack ? String(payload.stack).slice(0, 4000) : null;
  const screen = payload.screen ? String(payload.screen).slice(0, 40) : null;
  const url = payload.url ? String(payload.url).slice(0, 300) : null;
  const kind = recordKind(payload);
  const baseFingerprint = computeFingerprint(source, message, screen);
  const fingerprint = kind === "collected" ? baseFingerprint : `${kind}:${baseFingerprint}`;
  const nowIso = new Date().toISOString();

  if (isProd && client) {
    try {
      const { data: existing, error: selErr } = await client
        .from("error_logs")
        .select("*")
        .eq("fingerprint", fingerprint)
        .eq("environment", environment)
        .eq("status", "open")
        .maybeSingle();

      if (!selErr && existing) {
        const { data: updated, error: updErr } = await client
          .from("error_logs")
          .update({
            occurrences: Number(existing.occurrences || 1) + 1,
            last_seen_at: nowIso,
            stack: stack || existing.stack
          })
          .eq("error_id", existing.error_id)
          .select()
          .single();
        if (!updErr && updated) return updated;
      }

      if (!selErr) {
        const row = {
          error_id: `err-${crypto.randomUUID().slice(0, 12)}`,
          fingerprint,
          environment,
          source,
          severity,
          message,
          stack,
          screen,
          url,
          user_id: payload.user_id || null,
          user_role: payload.user_role || "guest",
          user_agent: payload.user_agent || null,
          occurrences: 1,
          status: "open",
          resolved_by: null,
          resolved_at: null,
          metadata: payload.metadata || {},
          first_seen_at: nowIso,
          last_seen_at: nowIso,
          created_at: nowIso
        };
        const { data: inserted, error: insErr } = await client.from("error_logs").insert([row]).select().single();
        if (!insErr && inserted) return inserted;
      }
    } catch (_) {}
  }

  const targetList = db ? (db.error_logs ??= []) : runtimeErrors;
  const existing = targetList.find(
    (e) => e.fingerprint === fingerprint && e.environment === environment && e.status !== "resolved"
  );
  if (existing) {
    existing.occurrences = Number(existing.occurrences || 1) + 1;
    existing.last_seen_at = nowIso;
    if (stack) existing.stack = stack;
    if (db) saveLocalDb(db);
    return existing;
  }

  const newEntry = {
    error_id: `err-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    fingerprint,
    environment,
    source,
    severity,
    message,
    stack,
    screen,
    url,
    user_id: payload.user_id || null,
    user_role: payload.user_role || "guest",
    user_agent: payload.user_agent || null,
    occurrences: 1,
    status: "open",
    resolved_by: null,
    resolved_at: null,
    metadata: payload.metadata || {},
    first_seen_at: nowIso,
    last_seen_at: nowIso,
    created_at: nowIso
  };
  targetList.unshift(newEntry);
  if (!db && targetList.length > MAX_RUNTIME_ITEMS) targetList.pop();
  if (db) saveLocalDb(db);
  return newEntry;
}

async function handleMonitoringRoutes(ctx) {
  const { req, res, method, pathname, isProd, db, client } = ctx;

  // POST /api/monitoring/errors — Thu thập lỗi Crashlytics từ Frontend/Client
  if (method === "POST" && pathname === "/api/monitoring/errors") {
    const body = await parseBody(req);
    if (!body || !String(body.message || "").trim()) {
      sendJson(res, 400, { ok: false, error: "Thiếu thông tin message lỗi." });
      return true;
    }
    if (recordKind({ metadata: body.metadata }) !== "collected") {
      if (isProd || ctx.config?.appEnv === "production") {
        return respond(ctx, 403, { error: "Mô phỏng lỗi chỉ có trong môi trường kiểm thử." });
      }
      const admin = await requireAuthAsync(req, res, client, ["admin"]);
      if (!admin || !(await requireCurrentAccount(ctx, admin))) return true;
    }
    if (isProd && !client) return respond(ctx, 503, { error: "Không thể lưu dữ liệu giám sát." });
    const entry = await recordErrorLog(ctx, {
      source: body.source || "frontend",
      severity: body.severity || "error",
      message: body.message,
      stack: body.stack,
      screen: body.screen,
      url: body.url,
      user_id: body.user_id,
      user_role: body.user_role,
      user_agent: body.user_agent || req.headers["user-agent"],
      metadata: body.metadata
    });
    sendJson(res, 201, { ok: true, source: runtimeErrors.includes(entry) ? "runtime" : isProd ? "supabase" : "local_store", error_log: entry });
    return true;
  }

  if (method === "GET" && pathname === "/api/admin/monitoring/errors") {
    const admin = await requireAuthAsync(req, res, client, ["admin"]);
    if (!admin || !(await requireCurrentAccount(ctx, admin))) return true;
    const { data, error } = isProd
      ? await client.from("error_logs").select("*").eq("environment", "production").order("last_seen_at", { ascending: false }).limit(100)
      : { data: db.error_logs || [] };
    if (error) return telemetryUnavailable(res, error);
    const errors = [...data].sort((a, b) => String(b.last_seen_at).localeCompare(String(a.last_seen_at)))
      .map(row => ({ ...row, record_kind: recordKind(row) }))
      .filter(row => !isProd || row.record_kind === "collected");
    sendJson(res, 200, { ok: true, source: isProd ? "supabase" : "local_store", errors,
      summary: buildErrorSummary(errors.filter(row => row.record_kind === "collected")) });
    return true;
  }

  const resolveMatch = pathname.match(/^\/api\/admin\/monitoring\/errors\/([^/]+)\/resolve$/);
  if (method === "PATCH" && resolveMatch) {
    const admin = await requireAuthAsync(req, res, client, ["admin"]);
    if (!admin || !(await requireCurrentAccount(ctx, admin))) return true;
    let body;
    try {
      body = await parseBody(req);
    } catch {
      return respond(ctx, 400, { error: "Nội dung request không hợp lệ." });
    }
    const next = body?.status;
    if (!["resolved", "open"].includes(next)) {
      return respond(ctx, 400, { error: "Trạng thái xử lý lỗi không hợp lệ." });
    }
    const { data: item, error } = await readRecord(ctx, "error_logs", "error_id", resolveMatch[1]);
    if (error) return telemetryUnavailable(res, error);
    if (!item || (isProd && (recordKind(item) !== "collected" || item.environment !== "production"))) {
      return respond(ctx, 404, { error: "Không tìm thấy bản ghi lỗi." });
    }
    if (body.expected_status !== undefined && body.expected_status !== item.status) {
      return respond(ctx, 409, { code: "CONFLICT", error: "Trạng thái lỗi đã thay đổi. Vui lòng làm mới." });
    }
    const resolved = next === "resolved";
    const { status, data, ...failure } = await saveChange(ctx, {
      table: "error_logs", key: "error_id", current: item, previous: item.status, precondition: "status",
      changes: { status: next, resolved_by: resolved ? admin.user_id : null, resolved_at: resolved ? new Date().toISOString() : null },
      audit: {
        actor_id: admin.user_id, action: resolved ? "RESOLVE_ERROR" : "REOPEN_ERROR", target_entity: "error_logs",
        target_id: item.error_id, details: { old_status: item.status, status: next }
      }
    });
    return respond(ctx, status, data ? { error_log: data } : failure);
  }

  // POST /api/analytics/events — Ghi nhận sự kiện hành vi người dùng
  if (method === "POST" && pathname === "/api/analytics/events") {
    const body = await parseBody(req);
    const eventName = String(body.event_name || "").trim();
    if (!eventName) {
      sendJson(res, 400, { ok: false, error: "event_name là bắt buộc." });
      return true;
    }

    const environment = getAppEnvironment(req, ctx.searchParams);
    const nowIso = new Date().toISOString();
    const newEvent = {
      event_id: `evt-${crypto.randomUUID ? crypto.randomUUID().slice(0, 12) : Date.now()}`,
      session_id: String(body.session_id || `sess-${Date.now()}`).slice(0, 80),
      user_id: body.user_id || null,
      user_role: String(body.user_role || "guest").slice(0, 24),
      environment,
      event_name: eventName.slice(0, 64),
      screen: body.screen ? String(body.screen).slice(0, 40) : null,
      path: body.path ? String(body.path).slice(0, 200) : null,
      metadata: body.metadata && typeof body.metadata === "object" ? body.metadata : {},
      created_at: nowIso
    };
    if ((isProd || ctx.config?.appEnv === "production") && recordKind(newEvent) !== "collected") {
      return respond(ctx, 403, { error: "Sự kiện mô phỏng chỉ có trong môi trường kiểm thử." });
    }
    if (isProd && !client) return respond(ctx, 503, { error: "Không thể lưu sự kiện Analytics." });

    if (isProd && client) {
      try {
        const { data: inserted, error: insErr } = await client
          .from("analytics_events")
          .insert([newEvent])
          .select()
          .single();
        if (!insErr && inserted) {
          sendJson(res, 201, { ok: true, event: inserted });
          return true;
        }
      } catch (_) {}
      return respond(ctx, 503, { error: "Không thể lưu sự kiện Analytics." });
    }

    const list = (db.analytics_events ??= []);
    list.unshift(newEvent);
    if (list.length > MAX_RUNTIME_ITEMS) list.length = MAX_RUNTIME_ITEMS;
    saveLocalDb(db);
    sendJson(res, 201, { ok: true, event: newEvent });
    return true;
  }

  if (method === "GET" && pathname === "/api/admin/analytics/summary") {
    const admin = await requireAuthAsync(req, res, client, ["admin"]);
    if (!admin || !(await requireCurrentAccount(ctx, admin))) return true;
    const { data, error } = isProd
      ? await client.from("analytics_events").select("*").eq("environment", "production").order("created_at", { ascending: false }).limit(500)
      : { data: db.analytics_events || [] };
    if (error) return telemetryUnavailable(res, error);
    const events = data.filter(event => recordKind(event) === "collected");
    sendJson(res, 200, { ok: true, source: isProd ? "supabase" : "local_store", excluded_records: data.length - events.length,
      summary: buildAnalyticsSummary(events) });
    return true;
  }

  return false;
}

module.exports = {
  handleMonitoringRoutes,
  recordErrorLog
};
