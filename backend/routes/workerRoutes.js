const { parseBody, sendJson } = require("../utils/http");
const { normalizeId } = require("../utils/validators");
const { requireAuthAsync, requireCurrentAccount } = require("../middleware/auth");
const { resolveActorContext } = require("../services/bookingService");
const { saveLocalDb } = require("../db/localStore");

async function resolveTargetWorkerId(authUser, bodyWorkerId, { isProd, db, client, res }) {
  if (authUser.role === "worker") {
    const actor = await resolveActorContext(authUser, { useSupabase: isProd, db, client });
    if (!actor || !actor.workerId) {
      sendJson(res, 403, { ok: false, code: "PROFILE_NOT_FOUND", error: "Tài khoản đối tác chưa có hồ sơ hành nghề." });
      return null;
    }
    return actor.workerId;
  }
  return normalizeId(bodyWorkerId) || 201;
}

async function handleWorkerRoutes(ctx) {
  const { req, res, method, pathname, isProd, db, client } = ctx;

  if (method === "GET" && pathname === "/api/worker/assigned-services") {
    const actor = await requireAuthAsync(req, res, client, ["worker"]);
    if (!actor || !(await requireCurrentAccount(ctx, actor))) return true;
    const profile = await resolveActorContext(actor, { useSupabase: isProd, db, client });
    if (profile?.workerId == null) {
      sendJson(res, 404, { ok: false, code: "PROFILE_NOT_FOUND", error: "Không tìm thấy hồ sơ Worker." });
      return true;
    }
    let services;
    if (isProd) {
      const links = await client.from("worker_services").select("service_id").eq("worker_id", profile.workerId);
      const ids = (links.data || []).map(row => row.service_id);
      const result = !links.error && ids.length
        ? await client.from("services").select("service_id, title, is_active, image_url, estimated_duration").in("service_id", ids)
        : { data: [] };
      if (links.error || result.error) {
        sendJson(res, 500, { ok: false, code: "DB_ERROR", error: "Không thể tải dịch vụ được phân công." });
        return true;
      }
      services = result.data || [];
    } else {
      const assigned = new Set((db.worker_services || []).filter(row => String(row.worker_id) === String(profile.workerId))
        .map(row => String(row.service_id)));
      services = (db.services || []).filter(row => assigned.has(String(row.service_id)))
        .map(({ service_id, title, is_active, image_url, estimated_duration }) =>
          ({ service_id, title, is_active, image_url, estimated_duration }));
    }
    sendJson(res, 200, { ok: true, worker_id: profile.workerId, services });
    return true;
  }

  if (method === "PATCH" && pathname === "/api/worker/online-gps") {
    const authUser = await requireAuthAsync(req, res, client, ["worker", "admin"]);
    if (!authUser) return true;
    if (authUser.role === "worker" && !(await requireCurrentAccount(ctx, authUser))) return true;

    const body = await parseBody(req);
    const workerId = await resolveTargetWorkerId(authUser, body.worker_id, { isProd, db, client, res });
    if (!workerId) return true;

    if (isProd) {
      if (!client) {
        sendJson(res, 503, { ok: false, error: "Không có kết nối Supabase ở Production Mode." });
        return true;
      }
      const updates = { updated_at: new Date().toISOString() };
      if (typeof body.is_available_online === "boolean") updates.is_available_online = body.is_available_online;
      if (body.lattitude !== undefined) updates.lattitude = Number(body.lattitude);
      if (body.longtitude !== undefined) updates.longtitude = Number(body.longtitude);
      const { data: pp, error: err } = await client
        .from("worker_profiles")
        .update(updates)
        .eq("worker_id", workerId)
        .select()
        .single();
      if (err) {
        sendJson(res, 500, { ok: false, error: err.message });
        return true;
      }
      sendJson(res, 200, { ok: true, worker_profile: pp });
      return true;
    }

    const pp = db.worker_profiles.find((p) => String(p.worker_id) === String(workerId));
    if (!pp) {
      sendJson(res, 404, { ok: false, error: "Không tìm thấy hồ sơ thợ." });
      return true;
    }
    if (typeof body.is_available_online === "boolean") pp.is_available_online = body.is_available_online;
    if (body.lattitude !== undefined) pp.lattitude = Number(body.lattitude);
    if (body.longtitude !== undefined) pp.longtitude = Number(body.longtitude);
    pp.updated_at = new Date().toISOString();
    saveLocalDb(db);
    sendJson(res, 200, { ok: true, worker_profile: pp });
    return true;
  }

  if (method === "PUT" && pathname === "/api/worker/capabilities") {
    const authUser = await requireAuthAsync(req, res, client, ["worker", "admin"]);
    if (!authUser) return true;
    if (authUser.role === "worker" && !(await requireCurrentAccount(ctx, authUser))) return true;

    const body = await parseBody(req);
    const workerId = await resolveTargetWorkerId(authUser, body.worker_id, { isProd, db, client, res });
    if (!workerId) return true;

    if (Array.isArray(body.service_ids)) {
      sendJson(res, 403, {
        ok: false,
        error: "Quyền gán/quản lý dịch vụ thuộc về Công ty chủ quản. Thợ không thể tự đăng ký dịch vụ."
      });
      return true;
    }

    if (isProd) {
      if (!client) {
        sendJson(res, 503, { ok: false, error: "Không có kết nối Supabase ở Production Mode." });
        return true;
      }
      const profileUpdates = { updated_at: new Date().toISOString() };
      if (body.info !== undefined) profileUpdates.info = String(body.info).trim();
      if (body.avatar_url !== undefined) profileUpdates.avatar_url = String(body.avatar_url).trim();
      const { data: pp, error: ppErr } = await client
        .from("worker_profiles")
        .update(profileUpdates)
        .eq("worker_id", workerId)
        .select()
        .maybeSingle();
      if (ppErr) {
        sendJson(res, 500, { ok: false, error: ppErr.message });
        return true;
      }
      if (!pp) {
        sendJson(res, 404, { ok: false, error: "Không tìm thấy hồ sơ thợ." });
        return true;
      }
      if (Array.isArray(body.ward_ids)) {
        await client.from("worker_areas").delete().eq("worker_id", workerId);
        const pAreas = body.ward_ids.map((wid) => ({ worker_id: workerId, ward_id: String(wid) }));
        if (pAreas.length > 0) await client.from("worker_areas").insert(pAreas);
      }
      sendJson(res, 200, { ok: true, worker_profile: pp, message: "Đã cập nhật hồ sơ thợ vào Supabase." });
      return true;
    }

    const pp = db.worker_profiles.find((p) => String(p.worker_id) === String(workerId));
    if (!pp) {
      sendJson(res, 404, { ok: false, error: "Không tìm thấy hồ sơ thợ." });
      return true;
    }
    if (body.info !== undefined) pp.info = String(body.info).trim();
    if (body.avatar_url !== undefined) pp.avatar_url = String(body.avatar_url).trim();
    pp.updated_at = new Date().toISOString();

    if (Array.isArray(body.ward_ids)) {
      db.worker_areas = db.worker_areas.filter((pa) => String(pa.worker_id) !== String(workerId));
      body.ward_ids.forEach((wid, idx) => {
        db.worker_areas.push({ area_id: Date.now() + idx, worker_id: workerId, ward_id: String(wid) });
      });
    }
    saveLocalDb(db);
    sendJson(res, 200, { ok: true, worker_profile: pp });
    return true;
  }

  return false;
}

module.exports = handleWorkerRoutes;
