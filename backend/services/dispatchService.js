function isBroadcastBooking(booking) {
  if (booking?.dispatch_type === "direct") return false;
  return booking?.worker_id == null ||
    (booking?.status === "pending" && String(booking?.notes || "").includes("[BROADCAST_POOL]"));
}

function getVietnamSlot(date) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Ho_Chi_Minh", weekday: "short", year: "numeric", month: "2-digit",
    day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23"
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return {
    date: `${values.year}-${values.month}-${values.day}`,
    day: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(values.weekday),
    time: `${values.hour}:${values.minute}`
  };
}

function hasLocalAvailability(db, workerId, booking) {
  const date = new Date(booking.scheduled_time);
  if (!Number.isFinite(date.getTime())) return false;
  const slot = getVietnamSlot(date);
  const exceptions = (db.availability_exceptions || []).filter((row) =>
    String(row.worker_id) === String(workerId) && row.exception_date === slot.date);
  if (exceptions.some((row) => row.is_available !== true &&
    (!row.start_time || !row.end_time || (slot.time >= row.start_time && slot.time < row.end_time)))) return false;

  const schedules = (db.availability_schedules || []).filter((row) => String(row.worker_id) === String(workerId));
  if (schedules.length && !schedules.some((row) => Number(row.day_of_week) === slot.day && slot.time >= row.start_time && slot.time < row.end_time)) return false;

  return !(db.bookings || []).some((row) => {
    if (String(row.worker_id) !== String(workerId) || !["confirmed", "in_progress"].includes(row.status)) return false;
    const activeTime = new Date(row.scheduled_time).getTime();
    return Number.isFinite(activeTime) && Math.abs(activeTime - date.getTime()) < 2 * 60 * 60 * 1000;
  });
}

function isLocalWorkerEligible(db, booking, workerId) {
  if (booking.worker_id != null && String(booking.worker_id) !== String(workerId)) return false;
  const service = (db.services || []).find(row => String(row.service_id) === String(booking.service_id));
  if (!service || service.is_active !== true) return false;
  const worker = (db.worker_profiles || []).find((row) => String(row.worker_id) === String(workerId));
  if (!worker || worker.is_available_online !== true || worker.verification_status !== "verified") return false;
  const user = (db.users || []).find((row) => String(row.user_id) === String(worker.user_id));
  if (!user || user.is_active === false) return false;
  const business = (db.business_profiles || []).find((row) => String(row.business_id) === String(worker.business_id));
  if (worker.business_id != null) {
    const account = business && (db.users || []).find((row) => String(row.user_id) === String(business.user_id));
    if (business?.verification_status !== "verified" || account?.is_active !== true) return false;
  }
  if (!(db.worker_services || []).some((row) =>
    String(row.worker_id) === String(workerId) && String(row.service_id) === String(booking.service_id))) return false;
  if (!(db.worker_areas || []).some((row) =>
    String(row.worker_id) === String(workerId) && String(row.ward_id) === String(booking.ward_id))) return false;
  return hasLocalAvailability(db, workerId, booking);
}

async function isSupabaseWorkerEligible(client, booking, workerId) {
  if (booking.worker_id != null && String(booking.worker_id) !== String(workerId)) return false;
  const [{ data: worker }, { data: capability }, { data: area }, { data: service, error: serviceError }] = await Promise.all([
    client.from("worker_profiles").select("worker_id, user_id, business_id, verification_status, is_available_online").eq("worker_id", workerId).maybeSingle(),
    client.from("worker_services").select("worker_id").eq("worker_id", workerId).eq("service_id", booking.service_id).maybeSingle(),
    client.from("worker_areas").select("worker_id").eq("worker_id", workerId).eq("ward_id", booking.ward_id).maybeSingle(),
    client.from("services").select("is_active").eq("service_id", booking.service_id).maybeSingle()
  ]);
  if (serviceError || service?.is_active !== true || !worker || worker.is_available_online !== true ||
      worker.verification_status !== "verified" || !capability || !area) return false;

  const [{ data: user }, { data: business }] = await Promise.all([
    client.from("users").select("is_active").eq("user_id", worker.user_id).maybeSingle(),
    worker.business_id == null ? Promise.resolve({ data: null }) : client.from("business_profiles").select("verification_status, user_id").eq("business_id", worker.business_id).maybeSingle()
  ]);
  if (!user || user.is_active === false || (worker.business_id != null && business?.verification_status !== "verified")) return false;
  if (business) {
    const { data: account, error } = await client.from("users").select("is_active").eq("user_id", business.user_id).maybeSingle();
    if (error || account?.is_active !== true) return false;
  }

  const scheduled = new Date(booking.scheduled_time);
  if (!Number.isFinite(scheduled.getTime())) return false;
  const slot = getVietnamSlot(scheduled);
  const [{ data: exceptions }, { data: schedules }, { data: activeBookings }] = await Promise.all([
    client.from("availability_exceptions").select("*").eq("worker_id", workerId).eq("exception_date", slot.date),
    client.from("availability_schedules").select("*").eq("worker_id", workerId),
    client.from("bookings").select("scheduled_time").eq("worker_id", workerId).in("status", ["confirmed", "in_progress"])
  ]);
  if ((exceptions || []).some((row) => row.is_available !== true &&
    (!row.start_time || !row.end_time || (slot.time >= row.start_time && slot.time < row.end_time)))) return false;
  if (schedules?.length && !schedules.some((row) => Number(row.day_of_week) === slot.day && slot.time >= row.start_time && slot.time < row.end_time)) return false;
  return !(activeBookings || []).some((row) => {
    const activeTime = new Date(row.scheduled_time).getTime();
    return Number.isFinite(activeTime) && Math.abs(activeTime - scheduled.getTime()) < 2 * 60 * 60 * 1000;
  });
}

async function isWorkerEligibleForBooking({ db, client, isProd, booking, workerId }) {
  if (isProd) return Boolean(client && await isSupabaseWorkerEligible(client, booking, workerId));
  return Boolean(db && isLocalWorkerEligible(db, booking, workerId));
}

function getLocalEligibleWorkers(db, booking) {
  return (db.worker_profiles || [])
    .filter((worker) => isLocalWorkerEligible(db, booking, worker.worker_id))
    .map((worker) => worker.worker_id);
}

async function getSupabaseEligibleWorkers(client, booking) {
  const byWard = client.from("worker_areas").select("worker_id").eq("ward_id", booking.ward_id);
  const byService = client.from("worker_services").select("worker_id").eq("service_id", booking.service_id);
  const [{ data: areas }, { data: skills }] = await Promise.all([byWard, byService]);
  const skilled = new Set((skills || []).map((row) => String(row.worker_id)));
  const candidates = (areas || []).map((row) => row.worker_id).filter((id) => skilled.has(String(id)));
  const eligible = [];
  for (const id of candidates) {
    if (await isSupabaseWorkerEligible(client, booking, id)) eligible.push(id);
  }
  return eligible;
}

module.exports = { getLocalEligibleWorkers, getSupabaseEligibleWorkers, isBroadcastBooking, isLocalWorkerEligible, isWorkerEligibleForBooking };
