const crypto = require("crypto");
const { loadEnvConfig } = require("../config/env");
const { sendJson } = require("../utils/http");
const { normalizeRole } = require("../utils/terminology");

function base64UrlEncode(input) {
  return Buffer.from(input)
    .toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

function base64UrlDecode(str) {
  const pad = str.length % 4 === 0 ? "" : "=".repeat(4 - (str.length % 4));
  const normalized = str.replace(/-/g, "+").replace(/_/g, "/") + pad;
  return Buffer.from(normalized, "base64").toString("utf8");
}

/**
 * Ký token phiên dạng JWT-lite (HMAC-SHA256).
 */
function signAuthToken(user, ttlSeconds = 7 * 24 * 3600) {
  const { authSecret } = loadEnvConfig();
  const role = normalizeRole(user.role) || "customer";
  const header = base64UrlEncode(JSON.stringify({ alg: "HS256", typ: "GDX" }));
  const payload = base64UrlEncode(
    JSON.stringify({
      sub: String(user.user_id),
      role: String(role),
      full_name: String(user.full_name || ""),
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + ttlSeconds
    })
  );
  const sig = crypto
    .createHmac("sha256", authSecret)
    .update(`${header}.${payload}`)
    .digest("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
  return `${header}.${payload}.${sig}`;
}

function verifyAuthToken(token) {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [header, payload, sig] = parts;
  const { authSecret } = loadEnvConfig();
  const expectedSig = crypto
    .createHmac("sha256", authSecret)
    .update(`${header}.${payload}`)
    .digest("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const decoded = JSON.parse(base64UrlDecode(payload));
    if (!decoded.exp || decoded.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return {
      user_id: decoded.sub,
      role: normalizeRole(decoded.role),
      full_name: decoded.full_name
    };
  } catch {
    return null;
  }
}

function extractTokenFromRequest(req) {
  const authHeader = req.headers["authorization"] || "";
  if (authHeader.startsWith("Bearer ")) {
    return authHeader.slice(7).trim();
  }
  const alt = req.headers["x-gdx-token"];
  if (typeof alt === "string" && alt.trim()) {
    return alt.trim();
  }
  return null;
}

function resolveAuthUser(req) {
  const token = extractTokenFromRequest(req);
  if (!token) return null;
  return verifyAuthToken(token);
}

/**
 * Xác thực token: ưu tiên GDX session token, sau đó fallback sang Supabase Auth JWT.
 */
async function resolveAuthUserAsync(req, client) {
  const token = extractTokenFromRequest(req);
  if (!token) return null;

  const localUser = verifyAuthToken(token);
  if (localUser) return localUser;

  if (client && client.auth && typeof client.auth.getUser === "function") {
    try {
      const { data, error } = await client.auth.getUser(token);
      if (error || !data || !data.user) return null;

      const supaUser = data.user;
      const { data: profile } = await client
        .from("users")
        .select("user_id, role, full_name, is_active")
        .eq("user_id", supaUser.id)
        .maybeSingle();

      if (profile && profile.is_active === false) return null;
      return {
        user_id: supaUser.id,
        role: normalizeRole(profile?.role || supaUser.user_metadata?.role) || "customer",
        full_name: (profile && profile.full_name) || (supaUser.user_metadata && supaUser.user_metadata.full_name) || ""
      };
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Bắt buộc xác thực và (tùy chọn) kiểm tra vai trò (RBAC).
 */
function requireAuth(req, res, allowedRoles = null) {
  const user = resolveAuthUser(req);
  if (!user) {
    sendJson(res, 401, {
      ok: false,
      code: "UNAUTHORIZED",
      error: "Yêu cầu xác thực (Bearer Token) để thực hiện thao tác này."
    });
    return null;
  }
  if (Array.isArray(allowedRoles) && allowedRoles.length > 0 && !allowedRoles.includes(user.role)) {
    sendJson(res, 403, {
      ok: false,
      code: "FORBIDDEN",
      error: `Không đủ quyền truy cập. Yêu cầu vai trò: ${allowedRoles.join(", ")}.`
    });
    return null;
  }
  return user;
}

/**
 * Bắt buộc xác thực async (hỗ trợ cả GDX token và Supabase JWT) + kiểm tra vai trò.
 */
async function requireAuthAsync(req, res, client, allowedRoles = null) {
  const user = await resolveAuthUserAsync(req, client);
  if (!user) {
    sendJson(res, 401, {
      ok: false,
      code: "UNAUTHORIZED",
      error: "Yêu cầu xác thực hợp lệ (Bearer Token) để thực hiện thao tác này."
    });
    return null;
  }
  if (Array.isArray(allowedRoles) && allowedRoles.length > 0 && !allowedRoles.includes(user.role)) {
    sendJson(res, 403, {
      ok: false,
      code: "FORBIDDEN",
      error: `Không đủ quyền truy cập. Yêu cầu vai trò: ${allowedRoles.join(", ")}.`
    });
    return null;
  }
  return user;
}

/**
 * Xác thực bắt buộc cho các thao tác ghi / scoped trên mọi môi trường.
 */
async function authenticateWriteOrScopedRequest(req, res, { client, allowedRoles = null } = {}) {
  const user = await requireAuthAsync(req, res, client, allowedRoles);
  if (!user) return { halted: true, user: null };
  return { halted: false, user };
}

async function requireCurrentAccount({ res, isProd, client, db }, authUser) {
  let account;
  if (isProd) {
    if (!client) {
      sendJson(res, 503, { ok: false, code: "SERVICE_UNAVAILABLE", error: "Không thể xác minh tài khoản lúc này." });
      return false;
    }
    const result = await client.from("users").select("user_id, role, is_active")
      .eq("user_id", authUser.user_id).maybeSingle();
    if (result.error) {
      sendJson(res, 500, { ok: false, code: "DB_ERROR", error: "Không thể xác minh trạng thái tài khoản." });
      return false;
    }
    account = result.data;
  } else {
    account = (db?.users || []).find((user) => String(user.user_id) === String(authUser.user_id));
  }
  if (!account || normalizeRole(account.role) !== authUser.role || account.is_active === false) {
    sendJson(res, 403, { ok: false, code: "ACCOUNT_DISABLED", error: "Tài khoản không còn quyền thực hiện thao tác này." });
    return false;
  }
  return true;
}

module.exports = {
  signAuthToken,
  verifyAuthToken,
  extractTokenFromRequest,
  resolveAuthUser,
  resolveAuthUserAsync,
  requireAuth,
  requireAuthAsync,
  requireCurrentAccount,
  authenticateWriteOrScopedRequest
};
