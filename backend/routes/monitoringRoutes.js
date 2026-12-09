const crypto = require("crypto");
const { getAppEnvironment } = require("../config/env");
const { parseBody, sendJson } = require("../utils/http");
const { requireAuthAsync } = require("../middleware/auth");
const { saveLocalDb } = require("../db/localStore");
const { logAudit } = require("../services/auditService");

// In-memory runtime fallback if Production Mode Supabase hasn't run monitoring_analytics_migration.sql yet
const runtimeErrors = [];
const runtimeEvents = [];
const MAX_RUNTIME_ITEMS = 500;

function computeFingerprint(source, message, screen) {
  return `${source || "frontend"}:${String(message || "unknown").slice(0, 120)}:${screen || "global"}`;
}

function buildErrorSummary(errors, totalSessions) {
  const list = Array.isArray(errors) ? errors : [];
  const open = list.filter((e) => e.status !== "resolved").length;
  const resolved = list.filter((e) => e.status === "resolved").length;
  const fatal = list.filter((e) => e.severity === "fatal" || e.severity === "error").length;
  const byEnvironment = {};
  const bySource = {};
  list.forEach((e) => {
    const env = e.environment || "development";
    const src = e.source || "frontend";
    byEnvironment[env] = (byEnvironment[env] || 0) + 1;
    bySource[src] = (bySource[src] || 0) + 1;
  });
  const sessions = Math.max(1, totalSessions || 1);
  const openOccurrences = list
    .filter((e) => e.status !== "resolved")
    .reduce((sum, e) => sum + Number(e.occurrences || 1), 0);
  const crashFreeRate = Math.max(0, Math.min(100, Number((((sessions - Math.min(sessions, openOccurrences)) / sessions) * 100).toFixed(1))));

  return {
    total: list.length,
    open,
    resolved,
    fatal,
    crash_free_rate: crashFreeRate,
    by_environment: byEnvironment,
    by_source: bySource
  };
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

  const pageViewCount = Math.max(funnelSessions.page_view.size, eventCounts.page_view || 0);
  const funnel = [
    { step: "page_view", label: "Truy cập trang", count: funnelSessions.page_view.size || eventCounts.page_view || 0 },
    { step: "booking_wizard_start", label: "Mở đặt lịch (1.2)", count: funnelSessions.booking_wizard_start.size || eventCounts.booking_wizard_start || 0 },
    { step: "booking_created", label: "Tạo đơn thành công", count: funnelSessions.booking_created.size || eventCounts.booking_created || 0 },
    { step: "payment_confirmed", label: "Thanh toán VietQR", count: funnelSessions.payment_confirmed.size || eventCounts.payment_confirmed || 0 }
  ].map((item) => ({
    ...item,
    rate: pageViewCount > 0 ? Number(((item.count / pageViewCount) * 100).toFixed(1)) : 0
  }));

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
  const environment = payload.environment || getAppEnvironment(req, searchParams);
  const source = payload.source === "backend" ? "backend" : "frontend";
  const severity = ["fatal", "error", "warning", "info"].includes(payload.severity) ? payload.severity : "error";
  const message = String(payload.message || "Unknown runtime error").trim().slice(0, 500);
  const stack = payload.stack ? String(payload.stack).slice(0, 4000) : null;
  const screen = payload.screen ? String(payload.screen).slice(0, 40) : null;
  const url = payload.url ? String(payload.url).slice(0, 300) : null;
  const fingerprint = computeFingerprint(source, message, screen);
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
    sendJson(res, 201, { ok: true, error_log: entry });
    return true;
  }

  // GET /api/admin/monitoring/errors — Dashboard Crashlytics cho Admin
  if (method === "GET" && pathname === "/api/admin/monitoring/errors") {
    const adminUser = await requireAuthAsync(req, res, client, ["admin"]);
    if (!adminUser) return true;

    let errors = [];
    let totalSessions = 1;
    if (isProd && client) {
      try {
        const [{ data: errRows, error: errQ }, { data: evtRows }] = await Promise.all([
          client.from("error_logs").select("*").order("last_seen_at", { ascending: false }).limit(100),
          client.from("analytics_events").select("session_id").limit(500)
        ]);
        if (!errQ && Array.isArray(errRows)) {
          errors = errRows;
          totalSessions = new Set((evtRows || []).map((e) => e.session_id).filter(Boolean)).size || 1;
        } else {
          errors = runtimeErrors;
          totalSessions = new Set(runtimeEvents.map((e) => e.session_id).filter(Boolean)).size || 1;
        }
      } catch (_) {
        errors = runtimeErrors;
      }
    } else {
      errors = [...((db && db.error_logs) || [])].sort((a, b) =>
        String(b.last_seen_at || "").localeCompare(String(a.last_seen_at || ""))
      );
      totalSessions = new Set(((db && db.analytics_events) || []).map((e) => e.session_id).filter(Boolean)).size || 1;
    }

    sendJson(res, 200, {
      ok: true,
      summary: buildErrorSummary(errors, totalSessions),
      errors
    });
    return true;
  }

  // PATCH /api/admin/monitoring/errors/:id/resolve — Đánh dấu đã xử lý / mở lại lỗi
  const resolveMatch = pathname.match(/^\/api\/admin\/monitoring\/errors\/([^/]+)\/resolve$/);
  if (method === "PATCH" && resolveMatch) {
    const adminUser = await requireAuthAsync(req, res, client, ["admin"]);
    if (!adminUser) return true;

    const errorId = decodeURIComponent(resolveMatch[1]);
    const body = await parseBody(req);
    const nextStatus = body.status === "open" ? "open" : "resolved";
    const nowIso = new Date().toISOString();

    if (isProd && client) {
      try {
        const { data: upd, error: updErr } = await client
          .from("error_logs")
          .update({
            status: nextStatus,
            resolved_by: nextStatus === "resolved" ? adminUser.user_id : null,
            resolved_at: nextStatus === "resolved" ? nowIso : null
          })
          .eq("error_id", errorId)
          .select()
          .maybeSingle();
        if (!updErr && upd) {
          await logAudit(null, {
            actor_id: adminUser.user_id,
            action: nextStatus === "resolved" ? "RESOLVE_ERROR" : "REOPEN_ERROR",
            target_entity: "error_logs",
            target_id: errorId,
            details: { status: nextStatus },
            isProd: true,
            client
          });
          sendJson(res, 200, { ok: true, error_log: upd });
          return true;
        }
      } catch (_) {}
    }

    const list = db ? (db.error_logs || []) : runtimeErrors;
    const item = list.find((e) => String(e.error_id) === String(errorId));
    if (!item) {
      sendJson(res, 404, { ok: false, error: "Không tìm thấy bản ghi lỗi." });
      return true;
    }
    item.status = nextStatus;
    item.resolved_by = nextStatus === "resolved" ? adminUser.user_id : null;
    item.resolved_at = nextStatus === "resolved" ? nowIso : null;
    if (db) {
      logAudit(db, {
        actor_id: adminUser.user_id,
        action: nextStatus === "resolved" ? "RESOLVE_ERROR" : "REOPEN_ERROR",
        target_entity: "error_logs",
        target_id: errorId,
        details: { status: nextStatus },
        isProd: false
      });
      saveLocalDb(db);
    }
    sendJson(res, 200, { ok: true, error_log: item });
    return true;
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
      runtimeEvents.unshift(newEvent);
      if (runtimeEvents.length > MAX_RUNTIME_ITEMS) runtimeEvents.pop();
      sendJson(res, 201, { ok: true, event: newEvent });
      return true;
    }

    const list = (db.analytics_events ??= []);
    list.unshift(newEvent);
    if (list.length > MAX_RUNTIME_ITEMS) list.length = MAX_RUNTIME_ITEMS;
    saveLocalDb(db);
    sendJson(res, 201, { ok: true, event: newEvent });
    return true;
  }

  // GET /api/admin/analytics/summary — Dashboard Analytics cho Admin
  if (method === "GET" && pathname === "/api/admin/analytics/summary") {
    const adminUser = await requireAuthAsync(req, res, client, ["admin"]);
    if (!adminUser) return true;

    let events = [];
    if (isProd && client) {
      try {
        const { data, error } = await client
          .from("analytics_events")
          .select("*")
          .order("created_at", { ascending: false })
          .limit(500);
        events = !error && Array.isArray(data) ? data : runtimeEvents;
      } catch (_) {
        events = runtimeEvents;
      }
    } else {
      events = (db && db.analytics_events) || [];
    }

    sendJson(res, 200, {
      ok: true,
      summary: buildAnalyticsSummary(events)
    });
    return true;
  }

  return false;
}

module.exports = {
  handleMonitoringRoutes,
  recordErrorLog
};
