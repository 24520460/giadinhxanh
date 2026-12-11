import { apiRequest } from "../core/api.js";
import { escapeHtml, shortCode } from "../core/formatters.js";

const dayMs = 86400000;
const minuteMs = 60000;
const weekdays = ["Thứ Hai", "Thứ Ba", "Thứ Tư", "Thứ Năm", "Thứ Sáu", "Thứ Bảy", "Chủ nhật"];
const bookingStatuses = {
  pending: "Chờ xác nhận",
  confirmed: "Đã xác nhận",
  in_progress: "Đang trong ca",
  completed: "Đã hoàn thành",
  cancelled: "Đã hủy",
  auto_cancelled: "Đã tự hủy"
};
const isCancelled = (booking) => booking.status === "cancelled" || booking.status === "auto_cancelled";
const dateKey = (time) => new Date(time).toISOString().slice(0, 10);
const localDate = (time) => dateKey(time + 7 * 3600000);
const localMidnight = (day) => Date.parse(`${day}T00:00:00+07:00`);
const shortDate = (day) => day.slice(5).split("-").reverse().join("/");
const minutes = (time) => {
  const [hour, minute] = time.split(":").map(Number);
  return hour * 60 + minute;
};
const clock = (minute) => `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;

function renderWeek(week, data) {
  const defaultStart = minutes(data.default_hours?.start_time || "07:00");
  const defaultEnd = minutes(data.default_hours?.end_time || "22:00");
  const days = weekdays.map((label, index) => {
    const day = dateKey(week + index * dayMs);
    const start = localMidnight(day);
    const events = data.bookings.filter((booking) => !isCancelled(booking) && booking.start < start + dayMs && booking.end > start).map((booking) => ({
      kind: "booking", start: Math.max(0, Math.floor((booking.start - start) / minuteMs)),
      end: Math.min(1440, Math.ceil((booking.end - start) / minuteMs)), booking
    }));
    const rest = data.exceptions.filter((item) => item.exception_date === day && item.is_available !== true).map((item) => ({
      kind: "rest", start: item.start_time ? minutes(item.start_time) : 0,
      end: item.end_time ? minutes(item.end_time) : 1440, item
    }));
    const shifts = data.weekly.filter((item) => Number(item.day_of_week) === (index + 1) % 7).map((item) => ({
      kind: "work", start: minutes(item.start_time), end: minutes(item.end_time)
    }));
    if (!data.weekly.length) shifts.push({ kind: "work", start: defaultStart, end: defaultEnd });
    const cancelled = data.bookings.filter((booking) =>
      isCancelled(booking) && booking.start >= start && booking.start < start + dayMs);
    return { day, label, start, cancelled, events: [...shifts, ...rest, ...events] };
  });
  const ranges = days.flatMap(({ events }) =>
    events.filter((event) => event.kind !== "rest" || event.start !== 0 || event.end !== 1440));
  const first = Math.floor(Math.min(defaultStart, ...ranges.map((event) => event.start)) / 60) * 60;
  const last = Math.ceil(Math.max(defaultEnd, ...ranges.map((event) => event.end)) / 60) * 60;
  const height = (last - first) / 60 * 58;
  const times = Array.from({ length: (last - first) / 60 }, (_, index) =>
    `<span style="--hour:${index}">${clock(first + index * 60)}</span>`).join("");

  const eventMarkup = ({ kind, start, end, booking, item }, day) => {
    const top = (Math.max(first, start) - first) / (last - first) * 100;
    const size = (Math.min(last, end) - Math.max(first, start)) / (last - first) * 100;
    if (size <= 0) return "";
    const range = `${clock(start)}–${clock(end)}`;
    const style = `style="--event-top:${top}%;--event-size:${size}%"`;
    if (kind === "booking") {
      const label = bookingStatuses[booking.status] || "Đã đặt";
      return `<button type="button" class="worker-week-event is-booking" ${style} data-week-booking="${escapeHtml(booking.id)}"
          title="${escapeHtml(`${label} · ${range} · ${booking.service}`)}">
        <strong>${label}</strong><span>${escapeHtml(booking.service)}</span><span>${range} · #${escapeHtml(shortCode(booking.id))}</span></button>`;
    }
    if (kind === "rest") {
      const allDay = start === 0 && end === 1440;
      const title = allDay ? "Nghỉ cả ngày" : "Nghỉ";
      const label = item.reason ? `${title} · ${item.reason}` : title;
      return `<button type="button" class="worker-week-event is-rest" ${style} data-week-rest="${escapeHtml(item.id)}"
          title="${escapeHtml(allDay ? label : `${range} · ${label}`)}"><strong>${title}</strong>${allDay ? "" : `<span>${range}</span>`}</button>`;
    }
    const startAt = Math.max(first, start);
    return `<button type="button" class="worker-week-event is-work" ${style}
      data-week-work="${day}" data-start="${startAt}" data-end="${Math.min(last, end)}"
      aria-label="Có thể nhận việc ngày ${shortDate(day)} ${range}. Chọn để đánh dấu nghỉ."><strong>Có thể nhận việc</strong><span>${range}</span></button>`;
  };

  return `<div class="worker-week-grid" style="--week-height:${height}px">
    <div class="worker-week-axis"><div class="worker-week-heading">Giờ</div><div class="worker-week-track">${times}</div></div>
    ${days.map(({ day, label, start, cancelled, events }) => `<section class="worker-week-day" aria-label="${label} ${shortDate(day)}">
      <div class="worker-week-heading${day === localDate(Date.now()) ? " is-today" : ""}">
        <strong>${label}</strong><span>${shortDate(day)}</span></div>
      <div class="worker-week-track">${events.map((event) => eventMarkup(event, day)).join("")}</div>
      ${cancelled.length ? `<div class="worker-week-cancellations" aria-label="Đơn đã hủy">
        ${cancelled.map((booking) => `<button type="button" data-week-booking="${escapeHtml(booking.id)}">
          <strong>${bookingStatuses[booking.status]} · ${clock(Math.floor((booking.start - start) / minuteMs))}</strong>
          <span>${escapeHtml(booking.service)} · #${escapeHtml(shortCode(booking.id))}</span>
        </button>`).join("")}
      </div>` : ""}
    </section>`).join("")}
  </div>`;
}

export function mountWorkerCalendar(panel) {
  const currentDay = Date.parse(localDate(Date.now()) + "T00:00:00Z");
  const currentWeek = currentDay - ((new Date(currentDay).getUTCDay() + 6) % 7) * dayMs;
  let week = currentWeek;
  let latestRequest = 0;
  let snapshot;
  let saving = false;
  let viewingRest;
  const status = panel.querySelector("[data-week-status]");
  const grid = panel.querySelector("[data-week-grid]");
  const form = panel.querySelector("[data-week-rest-form]");
  const detail = panel.querySelector("[data-week-detail]");
  const restButton = panel.querySelector("[data-week-add-rest]");
  const feedback = panel.querySelector("[data-week-feedback]");

  async function load() {
    const request = ++latestRequest;
    const from = dateKey(week);
    const through = dateKey(week + 6 * dayMs);
    panel.querySelector("[data-week-range]").textContent = `${shortDate(from)} – ${shortDate(through)}/${through.slice(0, 4)}`;
    status.textContent = "Đang tải lịch tuần…";
    snapshot = null;
    restButton.disabled = true;
    grid.innerHTML = "";
    detail.hidden = true;
    form.hidden = true;
    form.elements.date.min = from;
    form.elements.date.max = through;
    form.elements.date.value = currentDay >= week && currentDay <= week + 6 * dayMs ? dateKey(currentDay) : from;
    const result = await apiRequest(`/api/worker/calendar?week=${from}`, { cache: "no-store" });
    if (request !== latestRequest || !panel.isConnected) return;
    if (!result?.ok) {
      status.textContent = result?.error || "Không tải được lịch tuần. Chọn Tuần này để thử lại.";
      return;
    }
    snapshot = result;
    status.textContent = "";
    restButton.disabled = false;
    grid.innerHTML = renderWeek(week, snapshot);
  }

  function showDetail(title, text, extra = "") {
    detail.innerHTML = `<strong>${escapeHtml(title)}</strong><p>${escapeHtml(text)}</p>${extra}`;
    detail.hidden = false;
    detail.scrollIntoView({ block: "nearest" });
  }

  async function save(options, query = "") {
    if (saving) return;
    saving = true;
    panel.querySelector("fieldset").disabled = true;
    feedback.textContent = "";
    try {
      const result = await apiRequest(`/api/worker/calendar${query}`, options);
      if (!result?.ok) {
        feedback.textContent = result?.error || "Chưa lưu được thay đổi. Vui lòng thử lại.";
        return;
      }
      await load();
      feedback.textContent = query ? "Đã bỏ khung giờ nghỉ." : "Đã lưu khung giờ nghỉ.";
    } finally {
      saving = false;
      panel.querySelector("fieldset").disabled = false;
    }
  }

  panel.addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (!button) return;
    if (button.dataset.weekMove !== undefined && !saving) {
      week = button.dataset.weekMove === "current" ? currentWeek : week + Number(button.dataset.weekMove) * 7 * dayMs;
      feedback.textContent = "";
      void load();
    } else if (button === restButton) {
      form.hidden = !form.hidden;
      detail.hidden = true;
      if (!form.hidden) form.elements.date.focus();
    } else if (button.dataset.weekWork) {
      const start = Number(button.dataset.start);
      const end = Number(button.dataset.end);
      const bounds = button.getBoundingClientRect();
      const fraction = event.detail ? Math.max(0, Math.min(1, (event.clientY - bounds.top) / bounds.height)) : 0;
      const from = Math.min(end - Math.min(15, end - start), Math.max(start, Math.floor((start + (end - start) * fraction) / 15) * 15));
      form.elements.date.value = button.dataset.weekWork;
      form.elements.start_time.value = clock(from);
      form.elements.end_time.value = clock(Math.min(end, from + 60, 1439));
      form.elements.allDay.checked = false;
      form.elements.start_time.disabled = false;
      form.elements.end_time.disabled = false;
      detail.hidden = true;
      form.hidden = false;
      form.elements.start_time.focus();
    } else if (button.dataset.weekBooking && snapshot) {
      const booking = snapshot.bookings.find((item) => String(item.id) === button.dataset.weekBooking);
      if (!booking) return;
      form.hidden = true;
      const day = localDate(booking.start);
      const start = Math.floor((booking.start - localMidnight(day)) / minuteMs);
      const endDay = localDate(booking.end);
      const end = Math.ceil((booking.end - localMidnight(endDay)) / minuteMs);
      showDetail(`${booking.service} · #${shortCode(booking.id)}`,
        [`${shortDate(day)} ${clock(start)} – ${endDay === day ? "" : shortDate(endDay) + " "}${clock(end)}`,
          bookingStatuses[booking.status], booking.address].filter(Boolean).join(" · "));
    } else if (button.dataset.weekRest && snapshot) {
      viewingRest = snapshot.exceptions.find((item) => String(item.id) === button.dataset.weekRest);
      if (!viewingRest) return;
      form.hidden = true;
      showDetail(`Nghỉ ngày ${shortDate(viewingRest.exception_date)}`, viewingRest.reason || "Đã chặn nhận việc trong khung giờ này.",
        '<button type="button" class="btn btn-secondary btn-sm" data-week-remove-rest>Bỏ khung giờ nghỉ</button>');
    } else if (button.hasAttribute("data-week-remove-rest") && viewingRest) {
      void save({ method: "DELETE" }, `?rest_id=${encodeURIComponent(viewingRest.id)}`);
    }
  });

  form.elements.allDay.addEventListener("change", () => {
    form.elements.start_time.disabled = form.elements.allDay.checked;
    form.elements.end_time.disabled = form.elements.allDay.checked;
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const fields = form.elements;
    void save({ method: "POST", body: JSON.stringify({
      date: fields.date.value, start_time: fields.allDay.checked ? null : fields.start_time.value,
      end_time: fields.allDay.checked ? null : fields.end_time.value, reason: fields.reason.value
    }) });
  });
  void load();
}
