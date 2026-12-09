function isBroadcastBooking(booking) {
  return booking?.provider_id == null ||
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

function hasLocalAvailability(db, providerId, booking) {
  const date = new Date(booking.scheduled_time);
  if (!Number.isFinite(date.getTime())) return false;
  const slot = getVietnamSlot(date);
  const exceptions = (db.availability_exceptions || []).filter((row) =>
    String(row.provider_id) === String(providerId) && row.exception_date === slot.date);
  if (exceptions.some((row) => row.is_available !== true &&
    (!row.start_time || !row.end_time || (slot.time >= row.start_time && slot.time < row.end_time)))) return false;

  const schedules = (db.availability_schedules || []).filter((row) => String(row.provider_id) === String(providerId));
  if (schedules.length && !schedules.some((row) => Number(row.day_of_week) === slot.day && slot.time >= row.start_time && slot.time < row.end_time)) return false;

  return !(db.bookings || []).some((row) => {
    if (String(row.provider_id) !== String(providerId) || !["confirmed", "in_progress"].includes(row.status)) return false;
    const activeTime = new Date(row.scheduled_time).getTime();
    return Number.isFinite(activeTime) && Math.abs(activeTime - date.getTime()) < 2 * 60 * 60 * 1000;
  });
}

function isLocalProviderEligible(db, booking, providerId) {
  if (!isBroadcastBooking(booking)) return String(booking.provider_id) === String(providerId);
  const provider = (db.provider_profiles || []).find((row) => String(row.provider_id) === String(providerId));
  if (!provider || provider.is_available_online !== true || provider.verification_status !== "verified") return false;
  const user = (db.users || []).find((row) => String(row.user_id) === String(provider.user_id));
  if (!user || user.is_active === false) return false;
  const company = (db.company_profiles || []).find((row) => String(row.company_id) === String(provider.company_id));
  if (company && company.verification_status !== "verified") return false;
  if (!(db.provider_services || []).some((row) =>
    String(row.provider_id) === String(providerId) && String(row.service_id) === String(booking.service_id))) return false;
  if (!(db.provider_areas || []).some((row) =>
    String(row.provider_id) === String(providerId) && String(row.ward_id) === String(booking.ward_id))) return false;
  return hasLocalAvailability(db, providerId, booking);
}

async function isSupabaseProviderEligible(client, booking, providerId) {
  if (!isBroadcastBooking(booking)) return String(booking.provider_id) === String(providerId);
  const [{ data: provider }, { data: capability }, { data: area }] = await Promise.all([
    client.from("provider_profiles").select("provider_id, user_id, company_id, verification_status, is_available_online").eq("provider_id", providerId).maybeSingle(),
    client.from("provider_services").select("provider_id").eq("provider_id", providerId).eq("service_id", booking.service_id).maybeSingle(),
    client.from("provider_areas").select("provider_id").eq("provider_id", providerId).eq("ward_id", booking.ward_id).maybeSingle()
  ]);
  if (!provider || provider.is_available_online !== true || provider.verification_status !== "verified" || !capability || !area) return false;

  const [{ data: user }, { data: company }] = await Promise.all([
    client.from("users").select("is_active").eq("user_id", provider.user_id).maybeSingle(),
    provider.company_id == null ? Promise.resolve({ data: null }) : client.from("company_profiles").select("verification_status").eq("company_id", provider.company_id).maybeSingle()
  ]);
  if (user?.is_active === false || (provider.company_id != null && company && company.verification_status !== "verified")) return false;

  const scheduled = new Date(booking.scheduled_time);
  if (!Number.isFinite(scheduled.getTime())) return false;
  const slot = getVietnamSlot(scheduled);
  const [{ data: exceptions }, { data: schedules }, { data: activeBookings }] = await Promise.all([
    client.from("availability_exceptions").select("*").eq("provider_id", providerId).eq("exception_date", slot.date),
    client.from("availability_schedules").select("*").eq("provider_id", providerId),
    client.from("bookings").select("scheduled_time").eq("provider_id", providerId).in("status", ["confirmed", "in_progress"])
  ]);
  if ((exceptions || []).some((row) => row.is_available !== true &&
    (!row.start_time || !row.end_time || (slot.time >= row.start_time && slot.time < row.end_time)))) return false;
  if (schedules?.length && !schedules.some((row) => Number(row.day_of_week) === slot.day && slot.time >= row.start_time && slot.time < row.end_time)) return false;
  return !(activeBookings || []).some((row) => {
    const activeTime = new Date(row.scheduled_time).getTime();
    return Number.isFinite(activeTime) && Math.abs(activeTime - scheduled.getTime()) < 2 * 60 * 60 * 1000;
  });
}

async function isProviderEligibleForBooking({ db, client, isProd, booking, providerId }) {
  if (isProd) return Boolean(client && await isSupabaseProviderEligible(client, booking, providerId));
  return Boolean(db && isLocalProviderEligible(db, booking, providerId));
}

function getLocalEligibleProviders(db, booking) {
  return (db.provider_profiles || [])
    .filter((provider) => isLocalProviderEligible(db, booking, provider.provider_id))
    .map((provider) => provider.provider_id);
}

async function getSupabaseEligibleProviders(client, booking) {
  const { data: profiles } = await client.from("provider_profiles")
    .select("provider_id").eq("verification_status", "verified").eq("is_available_online", true);
  const eligible = [];
  for (const provider of profiles || []) {
    if (await isSupabaseProviderEligible(client, booking, provider.provider_id)) eligible.push(provider.provider_id);
  }
  return eligible;
}

module.exports = { getLocalEligibleProviders, getSupabaseEligibleProviders, isBroadcastBooking, isProviderEligibleForBooking };
