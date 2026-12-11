const { commitLocalDb } = require("../db/localStore");
const { sendJson } = require("../utils/http");
const { createAuditRow, createNotification, recordRemoteFollowup } = require("./auditService");

function respond(ctx, status, payload) {
  sendJson(ctx.res, status, { ok: status >= 200 && status < 300, ...payload });
  return true;
}

async function readRecord(ctx, table, key, id) {
  if (id == null) return {};
  if (ctx.isProd) {
    return ctx.client.from(table).select("*").eq(key, id).maybeSingle();
  }
  return { data: (ctx.db[table] || []).find((row) => String(row[key]) === String(id)) };
}

async function saveChange(ctx, change) {
  const { table, key, current, changes, precondition, audit, notice } = change;
  if (ctx.isProd) {
    const { data, error } = await ctx.client.from(table).update(changes)
      .eq(key, current[key]).eq(precondition, current[precondition]).select().maybeSingle();
    if (error) return { status: 500, code: "DB_ERROR", error: "Không thể lưu thay đổi." };
    if (!data) return { status: 409, code: "CONFLICT", error: "Dữ liệu đã thay đổi. Vui lòng tải lại." };
    const failure = await recordRemoteFollowup(ctx.client, audit, notice);
    return failure || { status: 200, data };
  }
  const data = { ...current, ...changes };
  const { db } = ctx;
  if (!db[table].includes(current) || current[precondition] !== change.previous) {
    return { status: 409, code: "CONFLICT", error: "Dữ liệu đã thay đổi. Vui lòng tải lại." };
  }
  const snapshot = {
    [table]: db[table].map((row) => row === current ? data : row),
    audit_logs: [createAuditRow(db, audit), ...(db.audit_logs || [])]
  };
  if (change.localChanges) Object.assign(snapshot, change.localChanges(snapshot));
  if (notice) snapshot.notifications = [createNotification(db, notice), ...(db.notifications || [])];
  try {
    commitLocalDb(db, snapshot);
  } catch {
    return { status: 500, code: "DB_ERROR", error: "Không thể lưu thay đổi." };
  }
  return { status: 200, data };
}

module.exports = { respond, readRecord, saveChange };
