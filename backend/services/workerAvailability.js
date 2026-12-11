const DAY_MS = 86400000;
const BOOKED_STATUSES = ["pending", "confirmed", "in_progress"];
const DEFAULT_WORKING_HOURS = { start_time: "07:00", end_time: "22:00" };

function vietnamDayStart(day) {
  return Date.parse(`${day}T00:00:00+07:00`);
}

function vietnamDay(time) {
  return new Date(time + 7 * 3600000).toISOString().slice(0, 10);
}

function isCalendarDate(day) {
  const time = vietnamDayStart(day);
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(time) && vietnamDay(time) === day;
}

function calendarTime(day, time) {
  return Date.parse(`${day}T${time.length === 5 ? time + ":00" : time}+07:00`);
}

function serviceMinutes(service) {
  const minutes = Number(service?.estimated_duration ?? service?.duration_minutes);
  return Number.isFinite(minutes) && minutes > 0 ? minutes : 120;
}

function bookingWindow(booking, service) {
  const start = Date.parse(booking.scheduled_time);
  return { start, end: start + serviceMinutes(service) * 60000 };
}

function restWindow(row) {
  const midnight = vietnamDayStart(row.exception_date);
  return {
    start: row.start_time ? calendarTime(row.exception_date, row.start_time) : midnight,
    end: row.end_time ? calendarTime(row.exception_date, row.end_time) : midnight + DAY_MS
  };
}

function overlaps(a, b) {
  return a.start < b.end && b.start < a.end;
}

function fitsWorkingHours(window, schedules, exceptions) {
  if (!Number.isFinite(window.start)) return false;
  if (exceptions.some((row) => row.is_available !== true && overlaps(window, restWindow(row)))) return false;
  if (!schedules.length) {
    const day = vietnamDay(window.start);
    return window.start >= calendarTime(day, DEFAULT_WORKING_HOURS.start_time) &&
      window.end <= calendarTime(day, DEFAULT_WORKING_HOURS.end_time);
  }

  for (let time = window.start; time < window.end;) {
    const day = vietnamDay(time);
    const midnight = vietnamDayStart(day);
    const dayEnd = Math.min(window.end, midnight + DAY_MS);
    const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
    const shifts = schedules.filter((row) => Number(row.day_of_week) === weekday)
      .map((row) => ({ start: calendarTime(day, row.start_time), end: calendarTime(day, row.end_time) }))
      .sort((a, b) => a.start - b.start);
    let availableUntil = time;
    for (const shift of shifts) {
      if (shift.start <= availableUntil) availableUntil = Math.max(availableUntil, shift.end);
    }
    if (availableUntil < dayEnd) return false;
    time = dayEnd;
  }
  return true;
}

module.exports = {
  BOOKED_STATUSES, DAY_MS, DEFAULT_WORKING_HOURS, bookingWindow, fitsWorkingHours, isCalendarDate,
  overlaps, restWindow, serviceMinutes, vietnamDay, vietnamDayStart
};
