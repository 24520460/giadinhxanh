const { parseBody, sendJson } = require("../utils/http");
const { requireAuthAsync, requireCurrentAccount } = require("../middleware/auth");
const { reviewKyc, setBusinessActive } = require("../services/adminKycService");
const { saveCategory, saveService, changeServiceAvailability } = require("../services/adminCatalogService");
const { toggleUser, moderateReview } = require("../services/adminModerationService");

async function readAuditLogs({ res, isProd, client, db }) {
  const { data, error } = isProd
    ? await client.from("audit_logs").select("*").order("created_at", { ascending: false }).limit(100)
    : { data: db.audit_logs };
  if (error) sendJson(res, 500, { ok: false, error: "Không thể tải nhật ký quản trị." });
  else sendJson(res, 200, { ok: true, audit_logs: data || [] });
  return true;
}

const adminRoutes = [
  ["PATCH", /^\/api\/admin\/kyc\/([^/]+)$/, (ctx, admin, id, body) => reviewKyc(ctx, admin, "worker", id, body), true],
  ["PATCH", /^\/api\/admin\/businesses\/([^/]+)\/verify$/, (ctx, admin, id, body) => reviewKyc(ctx, admin, "business", id, body), true],
  ["PATCH", /^\/api\/admin\/businesses\/([^/]+)\/toggle-active$/, setBusinessActive, true],
  ["GET", /^\/api\/admin\/audit-logs$/, readAuditLogs],
  ["PATCH", /^\/api\/admin\/users\/([^/]+)\/toggle-active$/, toggleUser],
  ["PATCH", /^\/api\/admin\/reviews\/([^/]+)\/moderate$/, moderateReview],
  ["DELETE", /^\/api\/admin\/reviews\/([^/]+)$/, (ctx, admin, id, body) => moderateReview(ctx, admin, id, body, true)],
  ["POST", /^\/api\/admin\/categories$/, saveCategory],
  ["PATCH", /^\/api\/admin\/categories\/([^/]+)$/, saveCategory],
  ["POST", /^\/api\/admin\/services$/, saveService],
  ["PATCH", /^\/api\/admin\/services\/([^/]+)$/, saveService],
  ["PATCH", /^\/api\/admin\/services\/([^/]+)\/toggle$/, changeServiceAvailability],
  ["POST", /^\/api\/admin\/services\/([^/]+)\/toggle$/, changeServiceAvailability],
  ["DELETE", /^\/api\/admin\/services\/([^/]+)$/, (ctx, admin, id, body) => changeServiceAvailability(ctx, admin, id, body, true)]
];

async function handleAdminRoutes(ctx) {
  const { req, res, method, pathname, client } = ctx;
  for (const [verb, pattern, handler, validatesAccount] of adminRoutes) {
    if (method !== verb) continue;
    const match = pattern.exec(pathname);
    if (!match) continue;
    const admin = await requireAuthAsync(req, res, client, ["admin"]);
    if (!admin || (!validatesAccount && !(await requireCurrentAccount(ctx, admin)))) return true;
    let body;
    try {
      if (method !== "GET") body = await parseBody(req);
    } catch {
      sendJson(res, 400, { ok: false, code: "INVALID_INPUT", error: "Nội dung request không hợp lệ." });
      return true;
    }
    return handler(ctx, admin, match[1], body);
  }
  return false;
}

module.exports = handleAdminRoutes;
