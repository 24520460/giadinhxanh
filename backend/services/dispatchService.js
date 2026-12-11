const { BOOKED_STATUSES, bookingWindow, fitsWorkingHours, overlaps, vietnamDay } = require("./workerAvailability");

function isBroadcastBooking(booking) {
  if (booking?.dispatch_type === "direct") return false;
  return booking?.worker_id == null ||
    (booking?.status === "pending" && String(booking?.notes || "").includes("[BROADCAST_POOL]"));
}

function conflictsWithBooking(window, booking, active, service) {
  return String(active.booking_id) !== String(booking.booking_id) &&
    (active.status !== "pending" || !isBroadcastBooking(active)) &&
    overlaps(window, bookingWindow(active, service));
}

function hasLocalAvailability(db, workerId, booking) {
  const findService = (row) => (db.services || []).find((s) => String(s.service_id) === String(row.service_id));
  const window = bookingWindow(booking, findService(booking));
  const exceptions = (db.availability_exceptions || []).filter((row) =>
    String(row.worker_id) === String(workerId));
  const schedules = (db.availability_schedules || []).filter((row) => String(row.worker_id) === String(workerId));
  if (!fitsWorkingHours(window, schedules, exceptions)) return false;

  return !(db.bookings || []).some((row) =>
    String(row.worker_id) === String(workerId) && BOOKED_STATUSES.includes(row.status) &&
    conflictsWithBooking(window, booking, row, findService(row)));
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
    client.from("services").select("is_active, estimated_duration").eq("service_id", booking.service_id).maybeSingle()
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

  const window = bookingWindow(booking, service);
  if (!Number.isFinite(window.start)) return false;
  const [exceptions, schedules, activeBookings] = await Promise.all([
    client.from("availability_exceptions").select("*").eq("worker_id", workerId)
      .gte("exception_date", vietnamDay(window.start)).lte("exception_date", vietnamDay(window.end - 1)),
    client.from("availability_schedules").select("*").eq("worker_id", workerId),
    client.from("bookings").select("booking_id, scheduled_time, status, dispatch_type, worker_id, notes, services(estimated_duration)")
      .eq("worker_id", workerId).in("status", BOOKED_STATUSES).lt("scheduled_time", new Date(window.end).toISOString())
  ]);
  if (exceptions.error || schedules.error || activeBookings.error) return false;
  return fitsWorkingHours(window, schedules.data || [], exceptions.data || []) &&
    !(activeBookings.data || []).some((row) => conflictsWithBooking(window, booking, row, row.services));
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
