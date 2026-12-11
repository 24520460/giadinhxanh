const crypto = require("crypto");
const { saveLocalDb } = require("../db/localStore");

function createNotification(db, { user_id, title, body, type, link, isProd }) {
  return {
    notification_id: isProd
      ? crypto.randomUUID()
      : Math.max(900, ...(db?.notifications || []).map((n) => (typeof n.notification_id === "number" ? n.notification_id : 0))) + 1,
    user_id: String(user_id),
    title: String(title || "Thông báo"),
    body: String(body || ""),
    type: String(type || "system"),
    link: link || null,
    is_read: false,
    created_at: new Date().toISOString()
  };
}

async function dispatchNotification(db, options) {
  const { isProd, client, persist = true } = options;
  const notif = createNotification(db, options);

  if (isProd && client) {
    try {
      await client.from("notifications").insert([notif]);
    } catch (e) {
      console.warn("[dispatchNotification Prod Warning]", e.message);
    }
  } else if (db) {
    if (!Array.isArray(db.notifications)) db.notifications = [];
    db.notifications.unshift(notif);
    if (persist) saveLocalDb(db);
  }
  return notif;
}

function createAuditRow(db, { actor_id, action, target_entity, target_id, details, reason, isProd }) {
  return {
    log_id: isProd
      ? crypto.randomUUID()
      : Math.max(9000, ...(db?.audit_logs || []).map((a) => (typeof a.log_id === "number" ? a.log_id : 0))) + 1,
    actor_id: actor_id || "system",
    action: String(action),
    target_entity: String(target_entity),
    target_id: target_id == null ? null : String(target_id),
    details: typeof details === "object" ? JSON.stringify(details) : String(details || ""),
    ...(reason ? { reason } : {}),
    created_at: new Date().toISOString()
  };
}

async function logAudit(db, options) {
  const { isProd, client, strict = false } = options;
  const logRow = createAuditRow(db, options);
  if (isProd) {
    try {
      if (!client) throw new Error("Audit client unavailable");
      const result = await client.from("audit_logs").insert([logRow]);
      if (result?.error) throw result.error;
    } catch (e) {
      if (strict) throw e;
      console.warn("[logAudit Prod Warning]", e.message);
    }
  } else if (db) {
    if (!Array.isArray(db.audit_logs)) db.audit_logs = [];
    db.audit_logs.unshift(logRow);
    saveLocalDb(db);
  }
  return logRow;
}

async function recordRemoteFollowup(client, audit, notice) {
  const sendNotice = async () => {
    if (!notice) return;
    const { error } = await client.from("notifications").insert([createNotification(null, { ...notice, isProd: true })]);
    if (error) throw error;
  };
  const [auditResult, noticeResult] = await Promise.allSettled([
    logAudit(null, { ...audit, isProd: true, client, strict: true }),
    sendNotice()
  ]);
  const auditFailed = auditResult.status === "rejected";
  const noticeFailed = noticeResult.status === "rejected";
  if (!auditFailed && !noticeFailed) return null;
  const pending = [auditFailed && "nhật ký kiểm toán", noticeFailed && "thông báo"].filter(Boolean).join(" và ");
  return {
    status: 500,
    code: auditFailed ? "AUDIT_WRITE_FAILED" : "NOTIFICATION_WRITE_FAILED",
    write_applied: true,
    audit_status: auditFailed ? "failed" : "recorded",
    notification_status: noticeFailed ? "failed" : notice ? "recorded" : "not_requested",
    error: `Đã lưu thay đổi nhưng chưa ghi được ${pending}.`
  };
}

module.exports = {
  createAuditRow,
  createNotification,
  dispatchNotification,
  logAudit,
  recordRemoteFollowup
};
