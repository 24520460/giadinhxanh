const crypto = require("crypto");
const { parseBody, sendJson } = require("../utils/http");
const { normalizeId } = require("../utils/validators");
const { requireAuthAsync, resolveAuthUserAsync } = require("../middleware/auth");
const { saveLocalDb, recomputeWorkerRating } = require("../db/localStore");
const { resolveActorContext } = require("../services/bookingService");
const { createSupportTicket, handleTicketThread } = require("../services/ticketThreadService");

async function requireReviewableBooking(ctx, actor, bookingId) {
  const { res, isProd, db, client } = ctx;
  const { customerId } = await resolveActorContext(actor, { useSupabase: isProd, db, client });
  const booking = isProd
    ? (await client.from("bookings").select("customer_id, worker_id, status")
        .eq("booking_id", bookingId).eq("customer_id", customerId).maybeSingle()).data
    : db.bookings.find((b) => String(b.booking_id) === String(bookingId) && String(b.customer_id) === String(customerId));

  if (!booking) {
    sendJson(res, 404, { ok: false, error: "Không tìm thấy lịch hẹn của bạn." });
    return null;
  }
  if (booking.status !== "completed" || booking.worker_id == null) {
    sendJson(res, 409, { ok: false, error: "Chỉ có thể đánh giá thợ sau khi lịch hẹn hoàn thành." });
    return null;
  }
  return booking;
}

async function handleCustomerRoutes(ctx) {
  const { req, res, method, pathname, searchParams, isProd, db, client } = ctx;

  // POST /api/reviews
  if (method === "POST" && pathname === "/api/reviews") {
    const actor = await requireAuthAsync(req, res, client, ["customer"]);
    if (!actor) return true;
    if (isProd && !client) {
      sendJson(res, 503, { ok: false, error: "Không có kết nối Supabase ở Production Mode." });
      return true;
    }
    const body = await parseBody(req);
    const bookingId = normalizeId(body.booking_id);
    const rating = Math.min(5, Math.max(1, Number(body.rating) || 5));
    const comment = String(body.comment || "").trim();
    const bk = await requireReviewableBooking(ctx, actor, bookingId);
    if (!bk) return true;
    const reviewData = {
      booking_id: bookingId,
      customer_id: bk.customer_id,
      worker_id: bk.worker_id,
      rating,
      comment: comment || "Khách hàng hài lòng với dịch vụ.",
    };

    if (isProd) {
      const { data: rev, error: revErr } = await client
        .from("reviews")
        .insert(reviewData)
        .select()
        .single();
      if (revErr) {
        if (revErr.code === "23505") {
          sendJson(res, 409, { ok: false, error: "Lịch hẹn này đã được đánh giá." });
        } else {
          sendJson(res, 500, { ok: false, error: revErr.message });
        }
        return true;
      }
      sendJson(res, 201, { ok: true, review: rev });
      return true;
    }

    if (db.reviews.some((review) => String(review.booking_id) === String(bookingId))) {
      sendJson(res, 409, { ok: false, error: "Lịch hẹn này đã được đánh giá." });
      return true;
    }
    const nextRevId = Math.max(800, ...db.reviews.map((r) => r.review_id || 0)) + 1;
    const rev = {
      review_id: nextRevId,
      ...reviewData,
      status: "published",
      created_at: new Date().toISOString()
    };
    db.reviews.unshift(rev);
    recomputeWorkerRating(db, bk.worker_id);
    saveLocalDb(db);
    sendJson(res, 201, { ok: true, review: rev });
    return true;
  }

  // PUT /api/reviews/:id
  const revPutMatch = pathname.match(/^\/api\/reviews\/([^/]+)$/);
  if (method === "PUT" && revPutMatch) {
    const actor = await requireAuthAsync(req, res, client, ["customer"]);
    if (!actor) return true;
    if (isProd && !client) {
      sendJson(res, 503, { ok: false, error: "Không có kết nối Supabase ở Production Mode." });
      return true;
    }
    const reviewId = Number(revPutMatch[1]);
    const body = await parseBody(req);
    const rating = Math.min(5, Math.max(1, Number(body.rating) || 5));
    const comment = String(body.comment || "").trim();
    const existing = isProd
      ? (await client.from("reviews").select("booking_id").eq("review_id", reviewId).maybeSingle()).data
      : db.reviews.find((review) => Number(review.review_id) === reviewId);
    if (!existing) {
      sendJson(res, 404, { ok: false, error: "Không tìm thấy đánh giá." });
      return true;
    }
    const bk = await requireReviewableBooking(ctx, actor, existing.booking_id);
    if (!bk) return true;

    if (isProd && client) {
      const { data: rev, error } = await client
        .from("reviews")
        .update({ rating, comment })
        .eq("review_id", reviewId)
        .eq("booking_id", existing.booking_id)
        .select()
        .single();
      if (error) {
        sendJson(res, 500, { ok: false, error: error.message });
        return true;
      }
      sendJson(res, 200, { ok: true, review: rev });
      return true;
    }

    const rev = existing;
    rev.rating = rating;
    rev.comment = comment;
    if (rev.worker_id) recomputeWorkerRating(db, rev.worker_id);
    saveLocalDb(db);
    sendJson(res, 200, { ok: true, review: rev });
    return true;
  }

  // POST /api/favorites/toggle
  if (method === "POST" && pathname === "/api/favorites/toggle") {
    const body = await parseBody(req);
    const customerId = normalizeId(body.customer_id) || 101;
    const serviceId = body.service_id ? normalizeId(body.service_id) : null;
    const workerId = body.worker_id ? normalizeId(body.worker_id) : null;

    if (!serviceId && !workerId) {
      sendJson(res, 400, { ok: false, error: "Cần truyền service_id hoặc worker_id để lưu yêu thích." });
      return true;
    }

    if (isProd) {
      if (!client) {
        sendJson(res, 503, { ok: false, error: "Không có kết nối Supabase ở Production Mode." });
        return true;
      }
      let query = client.from("favorites").select("favorite_id").eq("customer_id", customerId);
      if (serviceId) query = query.eq("service_id", serviceId);
      if (workerId) query = query.eq("worker_id", workerId);
      const { data: existing } = await query.maybeSingle();

      if (existing) {
        await client.from("favorites").delete().eq("favorite_id", existing.favorite_id);
        sendJson(res, 200, { ok: true, added: false, type: serviceId ? "service" : "worker" });
        return true;
      }
      const newRow = { customer_id: customerId };
      if (serviceId) newRow.service_id = serviceId;
      if (workerId) newRow.worker_id = workerId;
      await client.from("favorites").insert([newRow]);
      sendJson(res, 200, { ok: true, added: true, type: serviceId ? "service" : "worker" });
      return true;
    }

    let idx = -1;
    if (serviceId) {
      idx = db.favorites.findIndex(
        (f) => String(f.customer_id) === String(customerId) && String(f.service_id) === String(serviceId)
      );
    } else if (workerId) {
      idx = db.favorites.findIndex(
        (f) => String(f.customer_id) === String(customerId) && String(f.worker_id) === String(workerId)
      );
    }

    let added = false;
    if (idx >= 0) {
      db.favorites.splice(idx, 1);
    } else {
      db.favorites.push({
        favorite_id: Date.now(),
        customer_id: customerId,
        service_id: serviceId,
        worker_id: workerId,
        created_at: new Date().toISOString()
      });
      added = true;
    }
    saveLocalDb(db);
    sendJson(res, 200, { ok: true, added, type: serviceId ? "service" : "worker", favorites: db.favorites });
    return true;
  }

  // GET /api/favorites
  if (method === "GET" && pathname === "/api/favorites") {
    const customerId = normalizeId(searchParams.get("customer_id")) || 101;
    if (isProd && client) {
      const { data: favs } = await client.from("favorites").select("*").eq("customer_id", customerId);
      sendJson(res, 200, { ok: true, favorites: favs || [] });
      return true;
    }
    const favs = (db.favorites || []).filter((f) => String(f.customer_id) === String(customerId));
    const serviceIds = favs.filter((f) => f.service_id).map((f) => String(f.service_id));
    const workerIds = favs.filter((f) => f.worker_id).map((f) => String(f.worker_id));
    const services = (db.services || []).filter((s) => serviceIds.includes(String(s.service_id)));
    const workers = (db.worker_public_profiles || []).filter((p) => workerIds.includes(String(p.worker_id)));
    sendJson(res, 200, { ok: true, favorites: favs, services, workers });
    return true;
  }

  if (method === "POST" && pathname === "/api/support-tickets") return createSupportTicket(ctx);

  if (await handleTicketThread(ctx)) return true;

  // Sổ địa chỉ khách hàng
  if (method === "GET" && pathname === "/api/customer/addresses") {
    const customerId = normalizeId(searchParams.get("customer_id")) || 101;
    if (isProd && client) {
      const { data: addrs, error } = await client.from("customer_addresses").select("*").eq("customer_id", customerId);
      if (error) {
        sendJson(res, 500, { ok: false, error: error.message });
        return true;
      }
      sendJson(res, 200, { ok: true, addresses: addrs || [] });
      return true;
    }
    const addrs = (db.customer_addresses || []).filter((a) => String(a.customer_id) === String(customerId));
    sendJson(res, 200, { ok: true, addresses: addrs });
    return true;
  }

  if (method === "POST" && pathname === "/api/customer/addresses") {
    const body = await parseBody(req);
    const customerId = normalizeId(body.customer_id) || 101;
    const tag = String(body.tag || "Nhà riêng").trim();
    const streetAddress = String(body.street_address || "").trim();
    const wardId = String(body.ward_id || "27403");
    const isDefault = Boolean(body.is_default);

    if (!streetAddress) {
      sendJson(res, 400, { ok: false, error: "Địa chỉ đường/phố là bắt buộc." });
      return true;
    }

    const nowIso = new Date().toISOString();
    const nextId = isProd
      ? crypto.randomUUID()
      : Math.max(10, ...(db.customer_addresses || []).map((a) => (typeof a.address_id === "number" ? a.address_id : 0))) + 1;
    const newAddr = {
      address_id: nextId,
      customer_id: customerId,
      tag,
      street_address: streetAddress,
      ward_id: wardId,
      latitude: Number(body.latitude) || 10.728912,
      longitude: Number(body.longitude) || 106.712405,
      is_default: isDefault,
      created_at: nowIso
    };

    if (isProd && client) {
      if (isDefault) {
        await client.from("customer_addresses").update({ is_default: false }).eq("customer_id", customerId);
      }
      const { data: created, error } = await client.from("customer_addresses").insert([newAddr]).select().single();
      if (error) {
        sendJson(res, 500, { ok: false, error: error.message });
        return true;
      }
      sendJson(res, 201, { ok: true, address: created });
      return true;
    }

    if (!Array.isArray(db.customer_addresses)) db.customer_addresses = [];
    if (isDefault) {
      db.customer_addresses.forEach((a) => {
        if (String(a.customer_id) === String(customerId)) a.is_default = false;
      });
    }
    db.customer_addresses.push(newAddr);
    saveLocalDb(db);
    sendJson(res, 201, { ok: true, address: newAddr });
    return true;
  }

  const addrMatch = pathname.match(/^\/api\/customer\/addresses\/([^/]+)$/);
  if (method === "PUT" && addrMatch) {
    const addressId = addrMatch[1];
    const body = await parseBody(req);
    const isDefault = Boolean(body.is_default);

    if (isProd && client) {
      const { data: cur } = await client
        .from("customer_addresses")
        .select("customer_id")
        .eq("address_id", addressId)
        .single();
      if (isDefault && cur) {
        await client.from("customer_addresses").update({ is_default: false }).eq("customer_id", cur.customer_id);
      }
      const updates = {};
      if (body.tag) updates.tag = String(body.tag).trim();
      if (body.street_address) updates.street_address = String(body.street_address).trim();
      if (body.ward_id) updates.ward_id = String(body.ward_id);
      if (body.latitude) updates.latitude = Number(body.latitude);
      if (body.longitude) updates.longitude = Number(body.longitude);
      if (body.is_default !== undefined) updates.is_default = isDefault;
      const { data: upd, error } = await client
        .from("customer_addresses")
        .update(updates)
        .eq("address_id", addressId)
        .select()
        .single();
      if (error) {
        sendJson(res, 500, { ok: false, error: error.message });
        return true;
      }
      sendJson(res, 200, { ok: true, address: upd });
      return true;
    }

    const addr = (db.customer_addresses || []).find((a) => String(a.address_id) === String(addressId));
    if (!addr) {
      sendJson(res, 404, { ok: false, error: "Không tìm thấy địa chỉ." });
      return true;
    }
    if (isDefault) {
      (db.customer_addresses || []).forEach((a) => {
        if (String(a.customer_id) === String(addr.customer_id)) a.is_default = false;
      });
    }
    if (body.tag) addr.tag = String(body.tag).trim();
    if (body.street_address) addr.street_address = String(body.street_address).trim();
    if (body.ward_id) addr.ward_id = String(body.ward_id);
    if (body.latitude) addr.latitude = Number(body.latitude);
    if (body.longitude) addr.longitude = Number(body.longitude);
    if (body.is_default !== undefined) addr.is_default = isDefault;
    saveLocalDb(db);
    sendJson(res, 200, { ok: true, address: addr });
    return true;
  }

  if (method === "DELETE" && addrMatch) {
    const addressId = addrMatch[1];
    if (isProd && client) {
      const { error } = await client.from("customer_addresses").delete().eq("address_id", addressId);
      if (error) {
        sendJson(res, 500, { ok: false, error: error.message });
        return true;
      }
      sendJson(res, 200, { ok: true, message: "Đã xóa địa chỉ." });
      return true;
    }
    db.customer_addresses = (db.customer_addresses || []).filter((a) => String(a.address_id) !== String(addressId));
    saveLocalDb(db);
    sendJson(res, 200, { ok: true, message: "Đã xóa địa chỉ." });
    return true;
  }

  // Notifications
  if (method === "GET" && pathname === "/api/notifications") {
    const userId = searchParams.get("user_id");
    if (isProd && client) {
      let q = client.from("notifications").select("*").order("created_at", { ascending: false });
      if (userId) q = q.eq("user_id", userId);
      const { data: notifs, error } = await q;
      if (error) {
        sendJson(res, 500, { ok: false, error: error.message });
        return true;
      }
      sendJson(res, 200, { ok: true, notifications: notifs || [] });
      return true;
    }
    let notifs = db.notifications || [];
    if (userId) {
      notifs = notifs.filter((n) => String(n.user_id) === String(userId));
    }
    sendJson(res, 200, { ok: true, notifications: notifs });
    return true;
  }

  const notifReadMatch = pathname.match(/^\/api\/notifications\/([^/]+)\/read$/);
  if ((method === "POST" || method === "PATCH") && notifReadMatch) {
    const notifId = notifReadMatch[1];
    if (isProd && client) {
      await client.from("notifications").update({ is_read: true }).eq("notification_id", notifId);
      sendJson(res, 200, { ok: true, message: "Đã đánh dấu đã đọc" });
      return true;
    }
    const notif = (db.notifications || []).find((n) => String(n.notification_id) === String(notifId));
    if (notif) notif.is_read = true;
    saveLocalDb(db);
    sendJson(res, 200, { ok: true, message: "Đã đánh dấu đã đọc" });
    return true;
  }

  if (method === "POST" && pathname === "/api/notifications/read-all") {
    const body = await parseBody(req);
    const authUser = await resolveAuthUserAsync(req, client);
    const userId = (authUser && authUser.user_id) || body.user_id;
    if (!userId) {
      sendJson(res, 400, { ok: false, error: "user_id là bắt buộc để đánh dấu đã đọc thông báo." });
      return true;
    }
    if (isProd && client) {
      await client.from("notifications").update({ is_read: true }).eq("user_id", userId);
      sendJson(res, 200, { ok: true, message: "Đã đọc tất cả thông báo" });
      return true;
    }
    (db.notifications || []).forEach((n) => {
      if (String(n.user_id) === String(userId)) {
        n.is_read = true;
      }
    });
    saveLocalDb(db);
    sendJson(res, 200, { ok: true, message: "Đã đọc tất cả thông báo" });
    return true;
  }

  return false;
}

module.exports = handleCustomerRoutes;
