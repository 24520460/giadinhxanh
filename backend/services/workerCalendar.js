const { sendJson, parseBody } = require("../utils/http");
const { saveLocalDb } = require("../db/localStore");
const { isBroadcastBooking } = require("./dispatchService");
const {
  BOOKED_STATUSES, DAY_MS, DEFAULT_WORKING_HOURS, bookingWindow, isCalendarDate, overlaps, restWindow, vietnamDay, vietnamDayStart
} = require("./workerAvailability");

const calendarStatuses = [...BOOKED_STATUSES, "completed", "cancelled", "auto_cancelled"];
const timePattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

async function readBookings({ db, client, isProd }, workerId, start, end, statuses) {
  if (isProd) {
    const result = await client.from("bookings")
      .select("booking_id, service_id, scheduled_time, status, address, dispatch_type, notes, worker_id, services(title, estimated_duration)")
      .eq("worker_id", workerId)
      .gte("scheduled_time", new Date(start - DAY_MS).toISOString())
      .lt("scheduled_time", new Date(end).toISOString());
    if (result.error) throw result.error;
    return result.data.filter((row) => statuses.includes(row.status));
  }
  return (db.bookings || []).filter((row) => {
    const time = Date.parse(row.scheduled_time);
    return String(row.worker_id) === String(workerId) && statuses.includes(row.status) &&
      time >= start - DAY_MS && time < end;
  }).map((row) => ({
    ...row, services: (db.services || []).find((service) => String(service.service_id) === String(row.service_id))
  }));
}

async function readCalendar(ctx, workerId) {
  const { searchParams, res, client, isProd, db } = ctx;
  const week = searchParams.get("week") || "";
  if (!isCalendarDate(week)) {
    sendJson(res, 400, { ok: false, error: "Ngày bắt đầu tuần không hợp lệ." });
    return;
  }
  const start = vietnamDayStart(week);
  const end = start + 7 * DAY_MS;
  const matchingWorker = (row) => String(row.worker_id) === String(workerId);
  const [weekly, exceptions, bookings] = await Promise.all([
    isProd ? client.from("availability_schedules").select("*").eq("worker_id", workerId)
      : { data: (db.availability_schedules || []).filter(matchingWorker) },
    isProd ? client.from("availability_exceptions").select("*").eq("worker_id", workerId)
      .gte("exception_date", week).lt("exception_date", vietnamDay(end))
      : { data: (db.availability_exceptions || []).filter((row) => matchingWorker(row) &&
        row.exception_date >= week && row.exception_date < vietnamDay(end)) },
    readBookings(ctx, workerId, start, end, calendarStatuses)
  ]);
  if (weekly.error || exceptions.error) throw weekly.error || exceptions.error;

  const events = bookings
    .filter((row) => row.status !== "pending" || !isBroadcastBooking(row))
    .map((row) => ({
      ...bookingWindow(row, row.services), id: row.booking_id, status: row.status,
      service: row.services?.title || "Dịch vụ", address: row.address
    }))
    .filter((event) => overlaps(event, { start, end }));
  sendJson(res, 200, {
    ok: true, weekly: weekly.data, exceptions: exceptions.data, bookings: events,
    default_hours: DEFAULT_WORKING_HOURS
  });
}

async function saveRest(ctx, workerId) {
  const { req, res, client, isProd, db } = ctx;
  const body = await parseBody(req);
  const day = String(body.date || "");
  const start = body.start_time;
  const end = body.end_time;
  const allDay = start == null && end == null;
  if (!isCalendarDate(day) || (!allDay && (typeof start !== "string" || typeof end !== "string" ||
    !timePattern.test(start) || !timePattern.test(end) || end <= start))) {
    sendJson(res, 400, { ok: false, error: "Chọn ngày và giờ nghỉ hợp lệ. Giờ kết thúc phải sau giờ bắt đầu." });
    return;
  }
  const row = {
    worker_id: workerId, exception_date: day, start_time: allDay ? "00:00" : start,
    end_time: allDay ? "24:00" : end, reason: String(body.reason || "").trim().slice(0, 250)
  };
  const window = restWindow(row);
  if (window.end <= Date.now()) {
    sendJson(res, 400, { ok: false, error: "Khung giờ nghỉ đã qua." });
    return;
  }
  const bookings = await readBookings(ctx, workerId, window.start, window.end, BOOKED_STATUSES);
  if (bookings.some((booking) => (booking.status !== "pending" || !isBroadcastBooking(booking)) &&
    overlaps(window, bookingWindow(booking, booking.services)))) {
    sendJson(res, 409, { ok: false, error: "Khung giờ nghỉ trùng với đơn đã có trên lịch." });
    return;
  }
  const existing = isProd
    ? await client.from("availability_exceptions").select("*").eq("worker_id", workerId).eq("exception_date", day)
    : { data: (db.availability_exceptions || []).filter((rest) =>
      String(rest.worker_id) === String(workerId) && rest.exception_date === day) };
  if (existing.error) throw existing.error;
  const duplicate = existing.data.find((rest) => {
    const previous = restWindow(rest);
    return rest.is_available !== true && previous.start === window.start && previous.end === window.end;
  });
  if (duplicate) {
    sendJson(res, 200, { ok: true, exception: duplicate });
    return;
  }
  if (isProd) {
    // Some deployments store only breaks. Schemas with is_available default it to false.
    const { data, error } = await client.from("availability_exceptions").insert(row).select().single();
    if (error) throw error;
    sendJson(res, 201, { ok: true, exception: data });
    return;
  }
  db.availability_exceptions ||= [];
  const id = Math.max(0, ...db.availability_exceptions.map((rest) => Number(rest.id) || 0)) + 1;
  db.availability_exceptions.push({ ...row, id, is_available: false, created_at: new Date().toISOString() });
  saveLocalDb(db);
  sendJson(res, 201, { ok: true, exception: db.availability_exceptions.at(-1) });
}

async function removeRest({ res, searchParams, isProd, client, db }, workerId) {
  const id = searchParams.get("rest_id");
  if (!id || !/^(?:[1-9]\d*|[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})$/i.test(id)) {
    sendJson(res, 400, { ok: false, error: "Thiếu mã khung giờ nghỉ." });
    return;
  }
  if (isProd) {
    const breaks = client.from("availability_exceptions");
    const existing = await breaks.select("*").eq("worker_id", workerId).eq("id", id).maybeSingle();
    if (existing.error) throw existing.error;
    if (existing.data && existing.data.is_available !== true) {
      const removal = breaks.delete().eq("worker_id", workerId).eq("id", id);
      if (existing.data.is_available === false) removal.eq("is_available", false);
      const { error } = await removal;
      if (error) throw error;
    }
  } else {
    db.availability_exceptions = (db.availability_exceptions || []).filter((rest) =>
      String(rest.id) !== id || String(rest.worker_id) !== String(workerId) || rest.is_available === true);
    saveLocalDb(db);
  }
  sendJson(res, 200, { ok: true });
}

async function handleWorkerCalendar(ctx, workerId) {
  try {
    if (ctx.method === "GET") await readCalendar(ctx, workerId);
    if (ctx.method === "POST") await saveRest(ctx, workerId);
    if (ctx.method === "DELETE") await removeRest(ctx, workerId);
  } catch (error) {
    console.error("[worker-calendar]", error.message);
    sendJson(ctx.res, 500, { ok: false, error: "Không thể cập nhật lịch lúc này. Vui lòng thử lại." });
  }
}

module.exports = { handleWorkerCalendar };
