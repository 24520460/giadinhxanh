const crypto = require("crypto");
const { parseBody, sendJson } = require("../utils/http");
const { isValidPhoneVN, isValidEmail, validateNonNegativeAmount } = require("../utils/validators");
const { requireAuthAsync } = require("../middleware/auth");
const { saveLocalDb, computeWorkerPublicProfiles } = require("../db/localStore");
const { dispatchNotification, logAudit } = require("../services/auditService");
const { provisionBusinessStaff } = require("../services/businessStaff");

function stripPassword(user) {
  if (!user || typeof user !== "object") return user;
  const { password: _pw, ...safe } = user;
  return safe;
}

function resolveBusinessForUser(db, user, requestedBusinessId = null) {
  const businesses = (db && db.business_profiles) || [];
  if (requestedBusinessId) {
    const byCid = businesses.find((c) => String(c.business_id) === String(requestedBusinessId));
    if (byCid && (user.role === "admin" || String(byCid.user_id) === String(user.user_id))) {
      return byCid;
    }
  }
  return businesses.find((c) => String(c.user_id) === String(user.user_id)) || null;
}

async function resolveBusinessSupabase(client, user, requestedBusinessId = null) {
  if (requestedBusinessId) {
    const { data: byCid } = await client
      .from("business_profiles")
      .select("*")
      .eq("business_id", requestedBusinessId)
      .maybeSingle();
    if (byCid && (user.role === "admin" || String(byCid.user_id) === String(user.user_id))) {
      return byCid;
    }
  }
  const { data: own } = await client
    .from("business_profiles")
    .select("*")
    .eq("user_id", user.user_id)
    .maybeSingle();
  return own || null;
}

async function handleBusinessRoutes(ctx) {
  const { req, res, method, pathname, isProd, db, client, config } = ctx;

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

  if (isProd && !client) {
    sendJson(res, 503, { ok: false, error: "Không có kết nối Supabase ở Production Mode." });
    return true;
  }

  // POST /api/business/workers — Business thêm hồ sơ nhân viên (Worker)
  if (method === "POST" && pathname === "/api/business/workers") {
    const body = await parseBody(req);
    const fullName = String(body.full_name || "").trim();
    const phone = String(body.phone_number || "").trim();
    const email = String(body.email || "").trim().toLowerCase();
    const idCard = String(body.id_card_number || "").trim();
    const password = String(body.password || (isProd ? "" : "123456")).trim();
    const info = String(body.info || "").trim();
    const avatarUrl = String(body.avatar_url || "/assets/worker-lan.jpg").trim();
    const serviceIds = Array.isArray(body.service_ids) ? [...new Set(body.service_ids.map(String))] : [];
    const wardIds = Array.isArray(body.ward_ids) ? [...new Set(body.ward_ids.map(String))] : [];

    if (!fullName || !phone || !idCard) {
      sendJson(res, 400, { ok: false, error: "Họ tên, Số điện thoại và Số CCCD của nhân viên là bắt buộc." });
      return true;
    }
    if (!isValidPhoneVN(phone)) {
      sendJson(res, 400, { ok: false, error: "Số điện thoại nhân viên không hợp lệ (10–11 số, bắt đầu bằng 0)." });
      return true;
    }
    if (email && !isValidEmail(email)) {
      sendJson(res, 400, { ok: false, error: "Email nhân viên không đúng định dạng." });
      return true;
    }
    if (password.length < 6) {
      sendJson(res, 400, { ok: false, error: "Mật khẩu tối thiểu 6 ký tự." });
      return true;
    }

    if (isProd) {
      const comp = await resolveBusinessSupabase(client, businessUser, body.business_id);
      if (!comp) {
        sendJson(res, 403, { ok: false, error: "Không tìm thấy hồ sơ Công ty hợp lệ cho tài khoản này." });
        return true;
      }
      if (comp.verification_status !== "verified" && businessUser.role !== "admin") {
        sendJson(res, 403, { ok: false, error: "Công ty chưa được Admin xác minh nên chưa thể thêm nhân viên." });
        return true;
      }
      if (!config?.supabaseServiceKey || !client.auth?.admin) {
        sendJson(res, 503, { ok: false, error: "Máy chủ chưa được cấu hình để tạo tài khoản nhân viên." });
        return true;
      }
      const [phoneCheck, identityCheck] = await Promise.all([
        client.from("users").select("user_id, full_name, phone_number, role, is_active").eq("phone_number", phone).maybeSingle(),
        client.from("worker_profiles").select("*").eq("id_card_number", idCard).maybeSingle()
      ]);
      if (phoneCheck.error || identityCheck.error) {
        sendJson(res, 500, { ok: false, error: "Không thể kiểm tra số điện thoại và CCCD. Vui lòng thử lại." });
        return true;
      }
      const dupPhone = phoneCheck.data;
      const dupCccd = identityCheck.data;
      let existing;
      if (dupPhone || dupCccd) {
        // Older versions could save a staff profile without its login identity.
        if (dupPhone?.role === "worker" && dupCccd?.user_id === dupPhone.user_id &&
          String(dupCccd.business_id) === String(comp.business_id)) {
          const account = await client.auth.admin.getUserById(dupPhone.user_id);
          if (account.error?.status === 404) existing = { user: dupPhone, profile: dupCccd };
          else if (account.error) {
            sendJson(res, 503, { ok: false, error: "Không thể kiểm tra tài khoản nhân viên hiện có." });
            return true;
          }
        }
        if (!existing) {
          sendJson(res, 409, {
            ok: false,
            error: dupPhone ? "Số điện thoại đã tồn tại trong hệ thống." : "Số CCCD đã tồn tại trong hồ sơ nhân viên khác."
          });
          return true;
        }
      }
      const nowIso = new Date().toISOString();
      const user = {
        full_name: fullName,
        phone_number: phone,
        role: "worker",
        is_active: true,
        created_at: nowIso,
        updated_at: nowIso
      };
      const profile = {
        business_id: comp.business_id,
        info: info || `Nhân viên kỹ thuật thuộc ${comp.business_name}`,
        id_card_number: idCard,
        avatar_url: avatarUrl,
        verification_status: "verified",
        average_rating: 5.0,
        total_reviews: 0,
        lattitude: 10.7412,
        longtitude: 106.7021,
        is_available_online: true,
        created_at: nowIso,
        updated_at: nowIso
      };
      const targetWards = wardIds.length ? wardIds : comp.ward_id ? [String(comp.ward_id)] : [];
      const created = await provisionBusinessStaff(client, {
        user, profile, email: email || `${phone}@giadinhxanh.vn`, password, serviceIds,
        wardIds: targetWards, existing
      });
      if (created.error) {
        sendJson(res, created.status, { ok: false, error: created.error });
        return true;
      }
      const workerId = created.workerProfile.worker_id;
      await logAudit(null, {
        actor_id: businessUser.user_id,
        action: existing ? "BUSINESS_RESTORE_WORKER_LOGIN" : "BUSINESS_CREATE_WORKER",
        target_entity: "worker_profiles",
        target_id: workerId,
        details: { business_id: comp.business_id, full_name: fullName },
        isProd: true,
        client
      });
      sendJson(res, created.status, {
        ok: true, user: stripPassword(created.user), worker_profile: created.workerProfile,
        ...(existing ? { restored_login: true } : { service_ids: serviceIds })
      });
      return true;
    }

    const comp = resolveBusinessForUser(db, businessUser, body.business_id);
    if (!comp) {
      sendJson(res, 403, { ok: false, error: "Không tìm thấy hồ sơ Công ty hợp lệ cho tài khoản này." });
      return true;
    }
    if (comp.verification_status !== "verified" && businessUser.role !== "admin") {
      sendJson(res, 403, { ok: false, error: "Công ty chưa được Admin xác minh nên chưa thể thêm nhân viên." });
      return true;
    }

    if ((db.users || []).some((u) => u.phone_number === phone)) {
      sendJson(res, 409, { ok: false, error: "Số điện thoại đã tồn tại trong hệ thống." });
      return true;
    }
    if ((db.worker_profiles || []).some((p) => p.id_card_number === idCard)) {
      sendJson(res, 409, { ok: false, error: "Số CCCD đã tồn tại trong hồ sơ nhân viên khác." });
      return true;
    }

    const nowIso = new Date().toISOString();
    const newUserId = crypto.randomUUID();
    const newUser = {
      user_id: newUserId,
      full_name: fullName,
      phone_number: phone,
      email: email || `${phone}@giadinhxanh.vn`,
      password,
      role: "worker",
      is_active: true,
      created_at: nowIso,
      updated_at: nowIso
    };
    db.users.push(newUser);

    const nextProvId = Math.max(200, ...(db.worker_profiles || []).map((p) => Number(p.worker_id) || 0)) + 1;
    const newProv = {
      worker_id: nextProvId,
      user_id: newUserId,
      business_id: comp.business_id,
      info: info || `Nhân viên kỹ thuật thuộc ${comp.business_name}`,
      id_card_number: idCard,
      avatar_url: avatarUrl,
      verification_status: "verified",
      average_rating: 5.0,
      total_reviews: 0,
      lattitude: 10.7412,
      longtitude: 106.7021,
      is_available_online: true,
      created_at: nowIso,
      updated_at: nowIso
    };
    db.worker_profiles.push(newProv);

    if (!Array.isArray(db.worker_services)) db.worker_services = [];
    serviceIds.forEach((sid, idx) => {
      db.worker_services.push({
        id_pro_ser: Date.now() + idx,
        worker_id: nextProvId,
        service_id: isNaN(Number(sid)) ? sid : Number(sid)
      });
    });

    if (!Array.isArray(db.worker_areas)) db.worker_areas = [];
    const targetWards = wardIds.length ? wardIds : comp.ward_id ? [String(comp.ward_id)] : [];
    targetWards.forEach((wid, idx) => {
      db.worker_areas.push({
        area_id: Date.now() + 100 + idx,
        worker_id: nextProvId,
        ward_id: String(wid)
      });
    });

    db.worker_public_profiles = computeWorkerPublicProfiles(db);
    logAudit(db, {
      actor_id: businessUser.user_id,
      action: "BUSINESS_CREATE_WORKER",
      target_entity: "worker_profiles",
      target_id: nextProvId,
      details: { business_id: comp.business_id, full_name: fullName },
      isProd: false
    });
    saveLocalDb(db);

    sendJson(res, 201, { ok: true, user: stripPassword(newUser), worker_profile: newProv, service_ids: serviceIds });
    return true;
  }

  // PATCH /api/business/workers/:id/toggle-ban — Business Ban / Mở ban nhân viên
  const provBanMatch = pathname.match(/^\/api\/business\/workers\/([^/]+)\/toggle-ban$/);
  if (method === "PATCH" && provBanMatch) {
    const rawProvId = provBanMatch[1];
    const workerId = isNaN(Number(rawProvId)) ? rawProvId : Number(rawProvId);
    const body = await parseBody(req);

    if (isProd) {
      const comp = await resolveBusinessSupabase(client, businessUser, body.business_id);
      if (!comp && businessUser.role !== "admin") {
        sendJson(res, 403, { ok: false, error: "Không tìm thấy hồ sơ Công ty hợp lệ." });
        return true;
      }
      const { data: pp } = await client.from("worker_profiles").select("*").eq("worker_id", workerId).maybeSingle();
      if (!pp) {
        sendJson(res, 404, { ok: false, error: "Không tìm thấy hồ sơ nhân viên." });
        return true;
      }
      if (businessUser.role !== "admin" && String(pp.business_id) !== String(comp.business_id)) {
        sendJson(res, 403, { ok: false, error: "Bạn không có quyền khóa/mở khóa nhân viên của công ty khác." });
        return true;
      }
      const { data: u } = await client.from("users").select("is_active").eq("user_id", pp.user_id).maybeSingle();
      const nextActive = u ? !u.is_active : pp.verification_status === "banned";
      if (u) {
        await client.from("users").update({ is_active: nextActive, updated_at: new Date().toISOString() }).eq("user_id", pp.user_id);
      }
      const { data: updProv, error: updErr } = await client
        .from("worker_profiles")
        .update({
          verification_status: nextActive ? "verified" : "banned",
          ...(nextActive ? {} : { is_available_online: false }),
          updated_at: new Date().toISOString()
        })
        .eq("worker_id", workerId)
        .select()
        .single();
      if (updErr) {
        sendJson(res, 500, { ok: false, error: updErr.message });
        return true;
      }
      await logAudit(null, {
        actor_id: businessUser.user_id,
        action: nextActive ? "BUSINESS_UNBAN_WORKER" : "BUSINESS_BAN_WORKER",
        target_entity: "worker_profiles",
        target_id: workerId,
        details: { business_id: pp.business_id, is_active: nextActive },
        isProd: true,
        client
      });
      sendJson(res, 200, { ok: true, is_active: nextActive, worker_profile: updProv });
      return true;
    }

    const comp = resolveBusinessForUser(db, businessUser, body.business_id);
    if (!comp && businessUser.role !== "admin") {
      sendJson(res, 403, { ok: false, error: "Không tìm thấy hồ sơ Công ty hợp lệ." });
      return true;
    }

    const pp = (db.worker_profiles || []).find((p) => Number(p.worker_id) === workerId);
    if (!pp) {
      sendJson(res, 404, { ok: false, error: "Không tìm thấy hồ sơ nhân viên." });
      return true;
    }
    if (businessUser.role !== "admin" && String(pp.business_id) !== String(comp.business_id)) {
      sendJson(res, 403, { ok: false, error: "Bạn không có quyền khóa/mở khóa nhân viên của công ty khác." });
      return true;
    }

    const u = (db.users || []).find((x) => String(x.user_id) === String(pp.user_id));
    const nextActive = u ? !u.is_active : pp.verification_status === "banned";
    if (u) {
      u.is_active = nextActive;
      u.updated_at = new Date().toISOString();
    }
    pp.verification_status = nextActive ? "verified" : "banned";
    if (!nextActive) pp.is_available_online = false;
    pp.updated_at = new Date().toISOString();

    db.worker_public_profiles = computeWorkerPublicProfiles(db);
    logAudit(db, {
      actor_id: businessUser.user_id,
      action: nextActive ? "BUSINESS_UNBAN_WORKER" : "BUSINESS_BAN_WORKER",
      target_entity: "worker_profiles",
      target_id: workerId,
      details: { business_id: pp.business_id, is_active: nextActive },
      isProd: false
    });
    saveLocalDb(db);
    sendJson(res, 200, { ok: true, is_active: nextActive, worker_profile: pp });
    return true;
  }

  // PUT /api/business/workers/:id/services — Business gán dịch vụ & khu vực cho nhân viên
  const provSvcMatch = pathname.match(/^\/api\/business\/workers\/([^/]+)\/services$/);
  if (method === "PUT" && provSvcMatch) {
    const rawProvId = provSvcMatch[1];
    const workerId = isNaN(Number(rawProvId)) ? rawProvId : Number(rawProvId);
    const body = await parseBody(req);

    if (isProd) {
      const comp = await resolveBusinessSupabase(client, businessUser, body.business_id);
      const { data: pp } = await client.from("worker_profiles").select("*").eq("worker_id", workerId).maybeSingle();
      if (!pp) {
        sendJson(res, 404, { ok: false, error: "Không tìm thấy nhân viên." });
        return true;
      }
      if (businessUser.role !== "admin" && (!comp || String(pp.business_id) !== String(comp.business_id))) {
        sendJson(res, 403, { ok: false, error: "Không có quyền cập nhật nhân viên của công ty khác." });
        return true;
      }
      if (Array.isArray(body.service_ids)) {
        await client.from("worker_services").delete().eq("worker_id", workerId);
        if (body.service_ids.length > 0) {
          await client.from("worker_services").insert(body.service_ids.map((sid) => ({ worker_id: workerId, service_id: sid })));
        }
      }
      if (Array.isArray(body.ward_ids)) {
        await client.from("worker_areas").delete().eq("worker_id", workerId);
        if (body.ward_ids.length > 0) {
          await client.from("worker_areas").insert(body.ward_ids.map((wid) => ({ worker_id: workerId, ward_id: String(wid) })));
        }
      }
      sendJson(res, 200, { ok: true, worker_profile: pp });
      return true;
    }

    const comp = resolveBusinessForUser(db, businessUser, body.business_id);
    const pp = (db.worker_profiles || []).find((p) => Number(p.worker_id) === workerId);
    if (!pp) {
      sendJson(res, 404, { ok: false, error: "Không tìm thấy nhân viên." });
      return true;
    }
    if (businessUser.role !== "admin" && (!comp || String(pp.business_id) !== String(comp.business_id))) {
      sendJson(res, 403, { ok: false, error: "Không có quyền cập nhật nhân viên của công ty khác." });
      return true;
    }
    if (Array.isArray(body.service_ids)) {
      db.worker_services = (db.worker_services || []).filter((ps) => Number(ps.worker_id) !== workerId);
      body.service_ids.forEach((sid, idx) => {
        db.worker_services.push({
          id_pro_ser: Date.now() + idx,
          worker_id: workerId,
          service_id: isNaN(Number(sid)) ? sid : Number(sid)
        });
      });
    }
    if (Array.isArray(body.ward_ids)) {
      db.worker_areas = (db.worker_areas || []).filter((pa) => Number(pa.worker_id) !== workerId);
      body.ward_ids.forEach((wid, idx) => {
        db.worker_areas.push({
          area_id: Date.now() + 200 + idx,
          worker_id: workerId,
          ward_id: String(wid)
        });
      });
    }
    saveLocalDb(db);
    sendJson(res, 200, { ok: true, worker_profile: pp });
    return true;
  }

  // POST /api/business/services — Business tạo dịch vụ mới
  if (method === "POST" && pathname === "/api/business/services") {
    const body = await parseBody(req);
    const title = String(body.title || "").trim();
    if (!title) {
      sendJson(res, 400, { ok: false, error: "Tên dịch vụ là bắt buộc." });
      return true;
    }
    const priceCheck = validateNonNegativeAmount(body.price ?? 100000, "Đơn giá dịch vụ");
    if (!priceCheck.ok) {
      sendJson(res, 400, { ok: false, error: priceCheck.error });
      return true;
    }

    if (isProd) {
      const comp = await resolveBusinessSupabase(client, businessUser, body.business_id);
      if (!comp) {
        sendJson(res, 403, { ok: false, error: "Không tìm thấy hồ sơ Công ty hợp lệ." });
        return true;
      }
      const nowIso = new Date().toISOString();
      const { data: created, error: insErr } = await client
        .from("services")
        .insert([
          {
            category_id: Number(body.category_id) || 1,
            business_id: comp.business_id,
            title,
            description: String(body.description || "").trim(),
            price: priceCheck.value,
            pricing_type: body.pricing_type === "fixed" ? "fixed" : "hourly",
            estimated_duration: Number(body.estimated_duration || body.duration_minutes) || 120,
            is_active: true,
            image_url: String(body.image_url || "/assets/cleaning-livingroom.jpg"),
            created_at: nowIso,
            updated_at: nowIso
          }
        ])
        .select()
        .single();
      if (insErr) {
        sendJson(res, 500, { ok: false, error: insErr.message });
        return true;
      }
      await logAudit(null, {
        actor_id: businessUser.user_id,
        action: "BUSINESS_CREATE_SERVICE",
        target_entity: "services",
        target_id: created.service_id,
        details: { business_id: comp.business_id, title },
        isProd: true,
        client
      });
      sendJson(res, 201, { ok: true, service: created });
      return true;
    }

    const comp = resolveBusinessForUser(db, businessUser, body.business_id);
    if (!comp) {
      sendJson(res, 403, { ok: false, error: "Không tìm thấy hồ sơ Công ty hợp lệ." });
      return true;
    }

    const nextId = Math.max(300, ...(db.services || []).map((s) => Number(s.service_id) || 0)) + 1;
    const nowIso = new Date().toISOString();
    const newSvc = {
      service_id: nextId,
      category_id: Number(body.category_id) || 1,
      business_id: comp.business_id,
      title,
      description: String(body.description || "").trim(),
      price: priceCheck.value,
      pricing_type: body.pricing_type === "fixed" ? "fixed" : "hourly",
      estimated_duration: Number(body.estimated_duration || body.duration_minutes) || 120,
      is_active: true,
      image_url: String(body.image_url || "/assets/cleaning-livingroom.jpg"),
      created_at: nowIso,
      updated_at: nowIso
    };
    db.services.push(newSvc);
    logAudit(db, {
      actor_id: businessUser.user_id,
      action: "BUSINESS_CREATE_SERVICE",
      target_entity: "services",
      target_id: nextId,
      details: { business_id: comp.business_id, title },
      isProd: false
    });
    saveLocalDb(db);
    sendJson(res, 201, { ok: true, service: newSvc });
    return true;
  }

  // PUT /api/business/services/:id & PATCH /api/business/services/:id/toggle
  const svcToggleMatch = pathname.match(/^\/api\/business\/services\/([^/]+)\/toggle$/);
  if ((method === "PATCH" || method === "POST") && svcToggleMatch) {
    const rawSvcId = svcToggleMatch[1];
    const svcId = isNaN(Number(rawSvcId)) ? rawSvcId : Number(rawSvcId);
    const body = await parseBody(req);

    if (isProd) {
      const comp = await resolveBusinessSupabase(client, businessUser, body.business_id);
      const { data: svc } = await client.from("services").select("*").eq("service_id", svcId).maybeSingle();
      if (!svc) {
        sendJson(res, 404, { ok: false, error: "Không tìm thấy dịch vụ." });
        return true;
      }
      if (businessUser.role !== "admin" && (!comp || String(svc.business_id) !== String(comp.business_id))) {
        sendJson(res, 403, { ok: false, error: "Bạn không có quyền chỉnh dịch vụ của công ty khác." });
        return true;
      }
      const nextActive = !svc.is_active;
      const { data: upd, error: updErr } = await client
        .from("services")
        .update({ is_active: nextActive, updated_at: new Date().toISOString() })
        .eq("service_id", svcId)
        .select()
        .single();
      if (updErr) {
        sendJson(res, 500, { ok: false, error: updErr.message });
        return true;
      }
      sendJson(res, 200, { ok: true, is_active: nextActive, service: upd });
      return true;
    }

    const comp = resolveBusinessForUser(db, businessUser, body.business_id);
    const svc = (db.services || []).find((s) => Number(s.service_id) === svcId);
    if (!svc) {
      sendJson(res, 404, { ok: false, error: "Không tìm thấy dịch vụ." });
      return true;
    }
    if (businessUser.role !== "admin" && (!comp || String(svc.business_id) !== String(comp.business_id))) {
      sendJson(res, 403, { ok: false, error: "Bạn không có quyền chỉnh dịch vụ của công ty khác." });
      return true;
    }
    svc.is_active = !svc.is_active;
    svc.updated_at = new Date().toISOString();
    saveLocalDb(db);
    sendJson(res, 200, { ok: true, is_active: svc.is_active, service: svc });
    return true;
  }

  const svcEditMatch = pathname.match(/^\/api\/business\/services\/([^/]+)$/);
  if (method === "PUT" && svcEditMatch) {
    const rawSvcId = svcEditMatch[1];
    const svcId = isNaN(Number(rawSvcId)) ? rawSvcId : Number(rawSvcId);
    const body = await parseBody(req);

    if (isProd) {
      const comp = await resolveBusinessSupabase(client, businessUser, body.business_id);
      const { data: svc } = await client.from("services").select("*").eq("service_id", svcId).maybeSingle();
      if (!svc) {
        sendJson(res, 404, { ok: false, error: "Không tìm thấy dịch vụ." });
        return true;
      }
      if (businessUser.role !== "admin" && (!comp || String(svc.business_id) !== String(comp.business_id))) {
        sendJson(res, 403, { ok: false, error: "Bạn không có quyền chỉnh dịch vụ của công ty khác." });
        return true;
      }
      const updates = { updated_at: new Date().toISOString() };
      if (body.title) updates.title = String(body.title).trim();
      if (body.description !== undefined) updates.description = String(body.description).trim();
      if (body.price !== undefined) {
        const pCheck = validateNonNegativeAmount(body.price, "Đơn giá");
        if (!pCheck.ok) {
          sendJson(res, 400, { ok: false, error: pCheck.error });
          return true;
        }
        updates.price = pCheck.value;
      }
      if (body.category_id) updates.category_id = Number(body.category_id);
      if (body.pricing_type) updates.pricing_type = body.pricing_type === "fixed" ? "fixed" : "hourly";
      if (body.estimated_duration || body.duration_minutes) {
        updates.estimated_duration = Number(body.estimated_duration || body.duration_minutes);
      }
      const { data: upd, error: updErr } = await client
        .from("services")
        .update(updates)
        .eq("service_id", svcId)
        .select()
        .single();
      if (updErr) {
        sendJson(res, 500, { ok: false, error: updErr.message });
        return true;
      }
      sendJson(res, 200, { ok: true, service: upd });
      return true;
    }

    const comp = resolveBusinessForUser(db, businessUser, body.business_id);
    const svc = (db.services || []).find((s) => Number(s.service_id) === svcId);
    if (!svc) {
      sendJson(res, 404, { ok: false, error: "Không tìm thấy dịch vụ." });
      return true;
    }
    if (businessUser.role !== "admin" && (!comp || String(svc.business_id) !== String(comp.business_id))) {
      sendJson(res, 403, { ok: false, error: "Bạn không có quyền chỉnh dịch vụ của công ty khác." });
      return true;
    }
    if (body.title) svc.title = String(body.title).trim();
    if (body.description !== undefined) svc.description = String(body.description).trim();
    if (body.price !== undefined) {
      const pCheck = validateNonNegativeAmount(body.price, "Đơn giá");
      if (!pCheck.ok) {
        sendJson(res, 400, { ok: false, error: pCheck.error });
        return true;
      }
      svc.price = pCheck.value;
    }
    if (body.category_id) svc.category_id = Number(body.category_id);
    if (body.pricing_type) svc.pricing_type = body.pricing_type === "fixed" ? "fixed" : "hourly";
    if (body.estimated_duration) svc.estimated_duration = Number(body.estimated_duration);
    svc.updated_at = new Date().toISOString();
    saveLocalDb(db);
    sendJson(res, 200, { ok: true, service: svc });
    return true;
  }

  return false;
}

module.exports = handleBusinessRoutes;
