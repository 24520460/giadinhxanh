const { parseBody, sendJson } = require("../utils/http");
const { requireAuthAsync, requireCurrentAccount } = require("../middleware/auth");
const { saveLocalDb } = require("../db/localStore");
const { handleBusinessStaff } = require("../services/businessStaffService");
const { handleBusinessCatalog } = require("../services/businessCatalogService");

function stripPassword(user) {
  if (!user || typeof user !== "object") return user;
  const { password: _pw, ...safe } = user;
  return safe;
}

async function handleBusinessRoutes(ctx) {
  const { req, res, method, pathname, isProd, db, client } = ctx;

  // POST /api/onboarding/business — Thiết lập / Đăng ký hồ sơ Công ty (0.3 mới)
  if (method === "POST" && pathname === "/api/onboarding/business") {
    const body = await parseBody(req);
    const userId = body.user_id;
    const businessName = String(body.business_name || "").trim();
    const taxCode = String(body.tax_code || "").trim();
    const address = String(body.address || "").trim();
    const wardId = String(body.ward_id || "27403").trim();
    const phone = String(body.phone_number || "").trim();
    const description = String(body.description || "").trim();

    if (!userId || !businessName || !taxCode || !address) {
      sendJson(res, 400, {
        ok: false,
        error: "Vui lòng nhập đầy đủ Tên công ty, Mã số thuế/GPKD và Địa chỉ trụ sở."
      });
      return true;
    }

    if (isProd && client) {
      const { data: dup } = await client
        .from("business_profiles")
        .select("business_id, user_id")
        .eq("tax_code", taxCode)
        .maybeSingle();
      if (dup && String(dup.user_id) !== String(userId)) {
        sendJson(res, 409, { ok: false, error: "Mã số thuế đã được đăng ký bởi một công ty khác." });
        return true;
      }
      const { data: comp, error } = await client
        .from("business_profiles")
        .upsert([
          {
            user_id: userId,
            business_name: businessName,
            tax_code: taxCode,
            address,
            ward_id: wardId,
            phone_number: phone,
            description,
            logo_url: body.logo_url || "/assets/cleaning-livingroom.jpg",
            verification_status: "pending",
            updated_at: new Date().toISOString()
          }
        ])
        .select()
        .single();
      if (error) {
        sendJson(res, 500, { ok: false, error: error.message });
        return true;
      }
      sendJson(res, 200, { ok: true, business_profile: comp });
      return true;
    }

    if (!Array.isArray(db.business_profiles)) db.business_profiles = [];
    const dup = db.business_profiles.find(
      (c) => c.tax_code === taxCode && String(c.user_id) !== String(userId)
    );
    if (dup) {
      sendJson(res, 409, { ok: false, error: "Mã số thuế đã được đăng ký bởi một công ty khác." });
      return true;
    }

    let comp = db.business_profiles.find((c) => String(c.user_id) === String(userId));
    const nowIso = new Date().toISOString();
    if (comp) {
      comp.business_name = businessName;
      comp.tax_code = taxCode;
      comp.address = address;
      comp.ward_id = wardId;
      if (phone) comp.phone_number = phone;
      comp.description = description;
      if (body.logo_url) comp.logo_url = String(body.logo_url);
      comp.verification_status = "pending";
      comp.updated_at = nowIso;
    } else {
      const nextCid = Math.max(500, ...db.business_profiles.map((c) => Number(c.business_id) || 0)) + 1;
      comp = {
        business_id: nextCid,
        user_id: userId,
        business_name: businessName,
        tax_code: taxCode,
        address,
        ward_id: wardId,
        phone_number: phone || "0280000000",
        description,
        logo_url: body.logo_url || "/assets/cleaning-livingroom.jpg",
        verification_status: "pending",
        created_at: nowIso,
        updated_at: nowIso
      };
      db.business_profiles.push(comp);
    }

    const u = (db.users || []).find((x) => String(x.user_id) === String(userId));
    if (u) {
      u.full_name = businessName;
      u.updated_at = nowIso;
    }
    saveLocalDb(db);
    sendJson(res, 200, { ok: true, business_profile: comp, user: stripPassword(u) });
    return true;
  }

  if (!pathname.startsWith("/api/business/")) {
    return false;
  }

  const businessUser = await requireAuthAsync(req, res, client, ["business", "admin"]);
  if (!businessUser) return true;
  if (businessUser.role === "business" && !(await requireCurrentAccount(ctx, businessUser))) return true;

  if (isProd && !client) {
    sendJson(res, 503, { ok: false, error: "Không có kết nối Supabase ở Production Mode." });
    return true;
  }

  if (await handleBusinessStaff(ctx, businessUser)) return true;

  return handleBusinessCatalog(ctx, businessUser);
}

module.exports = handleBusinessRoutes;
