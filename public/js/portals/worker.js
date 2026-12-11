import { apiRequest, apiRequestWithResponse, applyWorkerProfile, requestBootstrap } from "../core/api.js";
import { calcDistanceKm, escapeHtml, formatCccd, formatDateTime, formatMoney, formatTimer, getServiceImage, paymentBadge, shortCode } from "../core/formatters.js";
import { go, renderWorkerHeader } from "../core/router.js";
import { getCurrentWorkerProfile, getWorkerCoordinates, isCurrentWorkerSession, sameId, state } from "../core/state.js";
import { closeModal, openModal } from "../shared/modal.js";
import { Icons, announcePending, isActionPending, isCurrentForm, restoreRequestFocus, setAccessibleError, showRequestError, showToast, updateWorkerOnlineWidget, withPendingAction } from "../shared/ui-utils.js";
import { mountWorkerCalendar } from "./worker-calendar.js";
import { buildWorkerAreaCatalog, workerAreaMatches, workerAreaSearchTerms } from "./worker-areas.js";

const onlineGpsAction = "worker-online-gps";
const workerConfigAction = () => `worker-config:${state.activeWorkerId}`;
const incidentalAction = (bookingId) => `incidental-cost:${bookingId}`;
const incidentAction = (bookingId) => `worker-incident:${bookingId}`;
const submittedLocalForms = new WeakSet();


const workerForms = new WeakMap();

function getWorkerSession(profile) {
  return {
    user: state.currentUser,
    token: state.authToken,
    isProduction: state.isProduction,
    workerId: profile.worker_id,
  };
}

function matchesWorkerSession(session) {
  return isCurrentWorkerSession(session) &&
    String(getCurrentWorkerProfile()?.worker_id) === String(session.workerId);
}

function reportWorkerRequestError(form, message) {
  const error = form?.querySelector("[data-worker-error]");
  const dialog = form?.closest("dialog");
  if (error && form.isConnected && (!dialog || dialog.open)) {
    error.textContent = message;
    error.hidden = false;
  } else {
    showToast(message);
  }
}

function renderWorkerRequestControls() {
  renderWorkerHeader();
  const busy = isCurrentWorkerSession(state.workerRequest);
  for (const form of document.querySelectorAll("[data-worker-request-form]")) {
    const disabled = busy || !matchesWorkerSession(workerForms.get(form)?.session);
    for (const control of form.querySelectorAll('fieldset, button[type="submit"], [data-worker-sync-retry]')) {
      control.disabled = disabled;
    }
    form.setAttribute("aria-busy", String(busy));
    form.querySelector("[data-worker-pending]").hidden = !busy;
  }
}

async function runWorkerRequest(form, run) {
  if (isCurrentWorkerSession(state.workerRequest)) return;
  const profile = getCurrentWorkerProfile();
  if (!profile || (form && (!form.isConnected || !matchesWorkerSession(workerForms.get(form)?.session)))) {
    reportWorkerRequestError(form, "Cần đăng nhập bằng tài khoản có hồ sơ đối tác để lưu thay đổi.");
    return;
  }

  const session = getWorkerSession(profile);
  state.workerRequest = session;
  const error = form?.querySelector("[data-worker-error]");
  if (error) error.hidden = true;
  renderWorkerRequestControls();
  try {
    await run(session, profile);
  } catch (error) {
    if (matchesWorkerSession(session)) reportWorkerRequestError(form, error.message);
  } finally {
    if (state.workerRequest === session) {
      state.workerRequest = null;
      renderWorkerRequestControls();
    }
  }
}

function requireWorkerWriteSuccess({ response, data }, subject) {
  if (!response) throw new Error(`Không thể kết nối để lưu ${subject}. Vui lòng thử lại.`);
  if (!response.ok) throw new Error(data?.error || `Không thể lưu ${subject} (HTTP ${response.status}). Vui lòng thử lại.`);
  if (data?.ok !== true) throw new Error(`Máy chủ chưa xác nhận ${subject} đã lưu. Vui lòng thử lại.`);
  return data;
}

async function readWorkerBootstrap(session) {
  const { version, data } = await requestBootstrap();
  const profile = data?.ok === true && Array.isArray(data.db?.worker_profiles)
    ? getCurrentWorkerProfile(data.db.worker_profiles)
    : null;
  return {
    version,
    profile: String(profile?.worker_id) === String(session.workerId) ? profile : null,
    areas: data?.db?.worker_areas,
    mode: data?.mode,
  };
}

// --- COMPONENT 2.5: WORKER STATUS & GPS TOGGLE ---
function devicePosition() {
  if (!navigator.geolocation) {
    throw new Error("Trình duyệt của bạn không hỗ trợ định vị GPS.");
  }
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => resolve(coords),
      ({ code }) => {
        const messages = {
          1: "Bạn chưa cấp quyền định vị. Hãy cấp quyền GPS rồi thử lại.",
          2: "Không thể xác định vị trí hiện tại. Vui lòng thử lại.",
          3: "Đã hết thời gian lấy vị trí GPS. Vui lòng thử lại.",
        };
        reject(new Error(messages[code] || messages[2]));
      },
      { timeout: 10000, maximumAge: 0 },
    );
  });
}

function requireWorkerCoordinates(lat, lng) {
  const coordinates = getWorkerCoordinates(lat, lng);
  if (!coordinates) throw new Error("Vui lòng nhập tọa độ hợp lệ (vĩ độ từ -90 đến 90, kinh độ từ -180 đến 180).");
  return coordinates;
}

function confirmsWorkerChanges(profile, changes) {
  if (!profile) return false;
  if ("is_available_online" in changes && profile.is_available_online !== changes.is_available_online) return false;
  if (!("lattitude" in changes)) return true;
  const coordinates = getWorkerCoordinates(profile.lattitude, profile.longtitude);
  return coordinates?.lattitude === changes.lattitude && coordinates?.longtitude === changes.longtitude;
}

function saveWorkerPresence(getChanges, successMessage, form = null) {
  return runWorkerRequest(form, async (session, profile) => {
    const changes = await getChanges(profile);
    if (!matchesWorkerSession(session)) return;

    const profileVersionAtWrite = state.workerProfileVersion;
    const result = await apiRequestWithResponse("/api/worker/online-gps", {
      method: "PATCH",
      body: JSON.stringify({ worker_id: session.workerId, ...changes }),
    });
    if (!matchesWorkerSession(session)) return;
    const data = requireWorkerWriteSuccess(result, "trạng thái hoặc GPS");
    const saved = getCurrentWorkerProfile([data.worker_profile]);
    if (String(saved?.worker_id) !== String(session.workerId) || !confirmsWorkerChanges(saved, changes)) {
      throw new Error("Máy chủ chưa xác nhận trạng thái hoặc GPS đã lưu. Vui lòng thử lại.");
    }

    const sync = await readWorkerBootstrap(session);
    if (!matchesWorkerSession(session)) return;
    const synced = sync.profile;
    const readsFromSupabase = sync.mode === "supabase" && !session.isProduction;
    if (readsFromSupabase || !confirmsWorkerChanges(synced, changes)) {
      if (state.workerProfileVersion === profileVersionAtWrite) {
        applyWorkerProfile(saved, sync.version);
      }
      let message = "Đã lưu, nhưng chưa thể đọc lại hồ sơ từ máy chủ.";
      if (synced) message = "Đã lưu, nhưng dữ liệu tải lại từ máy chủ chưa khớp.";
      if (readsFromSupabase) message = "Đã lưu, nhưng dữ liệu đọc lại từ Supabase chưa khớp nguồn ghi cục bộ.";
      reportWorkerRequestError(form, message);
      return;
    }

    if (!applyWorkerProfile(synced, sync.version) && !confirmsWorkerChanges(getCurrentWorkerProfile(), changes)) {
      reportWorkerRequestError(form, "Đã có dữ liệu hồ sơ mới hơn kết quả vừa xác nhận từ máy chủ.");
      return;
    }
    if (form?.isConnected && document.getElementById("appModal")?.open) closeModal();
    showToast(successMessage);
  });
}

export function toggleWorkerOnline() {
  return saveWorkerPresence(
    (profile) => ({ is_available_online: profile.is_available_online !== true }),
    "Đã lưu trạng thái nhận việc.",
  );
}

export function refreshWorkerGPS() {
  return saveWorkerPresence(async () => {
    const { latitude, longitude } = await devicePosition();
    return requireWorkerCoordinates(latitude, longitude);
  }, "Đã lưu tọa độ GPS.");
}


// =====================================================================
// SCREEN RENDERERS: PHÂN HỆ 2 (WORKER PORTAL: 2.1 – 2.4)
// =====================================================================

// 2.1: Hòm thư nhận việc làm (Job Inbox & Dispatch Board)
let pendingJobBoardLoad;
let jobBoardPartner;
let jobBoardRefreshTimer;
const dismissedJobsByPartner = new Map();
const acceptingJobIds = new Set();

function getJobBoardUser() {
  if (state.currentUser || !state.authToken) return state.currentUser;
  if (!state.isProduction && state.viewMode === "dev" && state.userRole === "worker" && state.activeUserId) {
    return { user_id: state.activeUserId, role: "worker" };
  }
  try {
    // Bootstrap lúc khởi động có thể lỗi trước khi phiên được khôi phục.
    if (localStorage.getItem("gdx_auth_token") === state.authToken) {
      return JSON.parse(localStorage.getItem("gdx_auth_user"));
    }
  } catch (_) {}
  return null;
}

async function loadJobBoard(authToken) {
  if (
    !pendingJobBoardLoad ||
    pendingJobBoardLoad.authToken !== authToken ||
    pendingJobBoardLoad.isProduction !== state.isProduction
  ) {
    pendingJobBoardLoad = {
      authToken,
      isProduction: state.isProduction,
      response: requestBootstrap(),
    };
  }
  const load = pendingJobBoardLoad;
  const result = await load.response;
  if (pendingJobBoardLoad === load) pendingJobBoardLoad = null;
  return result;
}

function isBroadcastJob(booking) {
  return booking.dispatch_type !== "direct" && (
    booking.dispatch_type === "broadcast" ||
    booking.worker_id == null ||
    (typeof booking.notes === "string" && booking.notes.startsWith("[BROADCAST_POOL]"))
  );
}

function renderJobBoardMessage(list, title, { detail, loading, error, retry } = {}) {
  list.setAttribute("aria-busy", String(Boolean(loading)));
  list.innerHTML = `
    <div class="empty-state-card">
      <div role="${error ? "alert" : "status"}">
        <strong>${escapeHtml(title)}</strong>
        ${detail ? `<p class="field-hint">${escapeHtml(detail)}</p>` : ""}
      </div>
      ${retry ? '<button type="button" class="v3-job-accept-btn">Tải lại</button>' : ""}
    </div>`;
  if (retry) list.querySelector("button").addEventListener("click", () => go("2.1"));
}

function renderAvailableJob(booking, service, ward, worker) {
  const isBroadcast = isBroadcastJob(booking);
  const coordinates = [worker.lattitude, worker.longtitude, booking.latitude, booking.longitude].map(Number);
  const distance = isBroadcast && coordinates.every((value) => Number.isFinite(value) && value !== 0)
    ? ` &middot; Cách ${calcDistanceKm(...coordinates)} km`
    : "";
  const title = service?.title || (booking.service_id == null ? "Dịch vụ" : `Dịch vụ #${booking.service_id}`);
  const duration = Number(service?.estimated_duration);
  const address = [booking.address, ward?.name].filter(Boolean).join(", ");
  const id = escapeHtml(String(booking.booking_id));

  return `
    <article class="v3-job-card">
      <img src="${escapeHtml(getServiceImage(service))}" alt="${escapeHtml(title)}" class="v3-job-thumb">
      <div class="v3-job-main">
        <span class="v3-job-badge ${isBroadcast ? "is-broadcast" : "is-direct"}">
          ${isBroadcast ? `&#9889; Đơn khu vực${distance}` : "&#9733; Khách chỉ định đích danh"}
        </span>
        <h2 class="v3-job-title">${escapeHtml(title)}${duration > 0 ? ` (~${duration} phút)` : ""}</h2>
        <div class="v3-job-meta">
          Chờ nhận &middot; <span class="num">${escapeHtml(formatDateTime(booking.scheduled_time))}</span>${address ? ` &middot; ${escapeHtml(address)}` : ""}
        </div>
      </div>
      <div class="v3-job-right">
        <div class="v3-job-price num">${booking.total_amount == null ? "—" : formatMoney(booking.total_amount)}</div>
        <div class="v3-job-actions">
          <button type="button" class="v3-job-skip-btn" data-job-action="dismiss" data-booking-id="${id}">Bỏ qua</button>
          <button type="button" class="v3-job-accept-btn" data-job-action="accept" data-booking-id="${id}">Nhận việc ngay &rarr;</button>
        </div>
      </div>
    </article>`;
}

function renderJobList(list, jobs, db, wards, worker) {
  list.setAttribute("aria-busy", "false");
  list.innerHTML = jobs.map((booking) => {
    const service = db.services.find((entry) => String(entry.service_id) === String(booking.service_id));
    const ward = wards.find((entry) => String(entry.ward_id) === String(booking.ward_id));
    return renderAvailableJob(booking, service, ward, worker);
  }).join("");
  const jobsById = new Map(jobs.map((booking) => [String(booking.booking_id), booking]));
  list.querySelectorAll("[data-job-action]").forEach((button) => {
    const booking = jobsById.get(button.dataset.bookingId);
    if (!booking?.booking_id) return;
    if (acceptingJobIds.has(button.dataset.bookingId)) setJobActionBusy(button, true);
    button.addEventListener("click", () => {
      if (button.dataset.jobAction === "dismiss") dismissJob(booking.booking_id);
      else acceptJob(booking.booking_id);
    });
  });
  return jobsById;
}

function rememberJobForExistingActions(booking) {
  // Các màn và thao tác hiện có tra đơn qua bộ nhớ dùng chung.
  const bookings = window.GDX_DB.bookings;
  const existing = bookings.find((item) => String(item.booking_id) === String(booking.booking_id));
  if (existing) return existing.booking_id;
  bookings.push({ ...booking });
  return booking.booking_id;
}

function setJobActionBusy(button, busy) {
  button.disabled = busy;
  if (button.dataset.jobAction === "accept") {
    button.setAttribute("aria-busy", String(busy));
    button.textContent = busy ? "Đang nhận việc…" : "Nhận việc ngay →";
  }
}

function setBookingAcceptanceBusy(bookingId, busy) {
  document.querySelectorAll(".v3-jobs-list [data-job-action]").forEach((button) => {
    if (button.dataset.bookingId === bookingId) setJobActionBusy(button, busy);
  });
}

export async function renderScreen_2_1(container) {
  if (jobBoardRefreshTimer) clearInterval(jobBoardRefreshTimer);
  jobBoardRefreshTimer = null;
  jobBoardPartner = null;
  container.innerHTML = `
    <div class="v3-jobs-page">
      <div class="v3-jobs-header">
        <h1 class="v3-jobs-title">Việc làm mới quanh khu vực của bạn</h1>
      </div>
      <div class="v3-jobs-list"></div>
    </div>`;
  const page = container.firstElementChild;
  const list = page.querySelector(".v3-jobs-list");
  const user = getJobBoardUser();
  const { authToken, isProduction } = state;
  if (!authToken || user?.role !== "worker" || !user.user_id) {
    renderJobBoardMessage(list, "Vui lòng đăng nhập bằng tài khoản Đối tác để xem việc chờ nhận.");
    return;
  }

  renderJobBoardMessage(list, "Đang tải việc chờ nhận…", { loading: true });
  const { version, data: result } = await loadJobBoard(authToken);
  const currentUser = getJobBoardUser();
  if (
    container.firstElementChild !== page ||
    state.currentScreen !== "2.1" ||
    state.authToken !== authToken ||
    state.isProduction !== isProduction ||
    currentUser?.role !== "worker" ||
    String(currentUser.user_id) !== String(user.user_id)
  ) return;

  const db = result?.db;
  if (
    !result?.ok ||
    !Array.isArray(db?.bookings) ||
    !Array.isArray(db.worker_profiles) ||
    !Array.isArray(db.services)
  ) {
    renderJobBoardMessage(list, "Không thể tải danh sách việc chờ nhận.", {
      detail: result?.error || "Vui lòng tải lại để thử kết nối với máy chủ.",
      error: true,
      retry: true,
    });
    return;
  }

  const worker = db.worker_profiles.find((profile) => String(profile.user_id) === String(user.user_id));
  if (!worker?.worker_id) {
    renderJobBoardMessage(list, "Không tìm thấy hồ sơ Đối tác cho tài khoản này.", { error: true, retry: true });
    return;
  }

  state.currentUser ??= user;
  state.activeUserId = user.user_id;
  state.activeWorkerId = worker.worker_id;
  const ownedProfile = getCurrentWorkerProfile([worker]);
  if (ownedProfile) applyWorkerProfile(ownedProfile, version);
  const displayedProfile = getCurrentWorkerProfile() ?? worker;
  const jobsResult = await apiRequest("/api/worker/jobs", { cache: "no-store" });
  const currentUserAfterJobsLoad = getJobBoardUser();
  if (container.firstElementChild !== page || state.currentScreen !== "2.1" ||
    state.authToken !== authToken || currentUserAfterJobsLoad?.role !== "worker" ||
    String(currentUserAfterJobsLoad.user_id) !== String(user.user_id)) return;
  if (jobsResult?.ok !== true || !Array.isArray(jobsResult.jobs)) {
    renderJobBoardMessage(list, "Không thể tải danh sách việc chờ nhận.", {
      detail: jobsResult?.error || "Hãy tải lại để thử kết nối với máy chủ.", error: true, retry: true,
    });
    return;
  }

  const isOnline = displayedProfile.is_available_online;
  updateWorkerOnlineWidget(isOnline);
  page.querySelector(".v3-jobs-header").insertAdjacentHTML("beforeend", `
    <button type="button" id="workerJobStatus" class="v3-jobs-status-pill ${isOnline ? "is-online" : "is-offline"}" onclick="GDXApp.openModal('2.5')" style="border:none; cursor:pointer;" title="Cập nhật trạng thái nhận việc & GPS">
      <span class="v3-jobs-status-dot" aria-hidden="true"></span>
      <span>${isOnline ? "Đang bật nhận việc" : "Đang tạm nghỉ"}</span>
    </button>`);
  renderWorkerHeader();

  const workerId = String(worker.worker_id);
  const activeJob = db.bookings.find(
    (booking) => String(booking.worker_id) === workerId &&
      (booking.status === "in_progress" || booking.status === "confirmed"),
  );
  if (activeJob) {
    list.insertAdjacentHTML("beforebegin", `
      <div class="active-booking-banner" style="border-radius:16px;">
        <div class="active-booking-banner-info">
          <span class="status-dot is-online"></span>
          <div>
            <strong>Ca làm hiện tại: Đơn #${escapeHtml(shortCode(activeJob.booking_id))} (${activeJob.status === "in_progress" ? "Đang thực hiện" : "Đã xác nhận"})</strong>
            <div class="field-hint">${escapeHtml(activeJob.address)} &middot; <strong class="num">${activeJob.total_amount == null ? "—" : formatMoney(activeJob.total_amount)}</strong></div>
          </div>
        </div>
        <button type="button" class="v3-job-accept-btn" style="height:38px;">
          Mở ca đang làm &rarr;
        </button>
      </div>`);
    page.querySelector(".active-booking-banner button").addEventListener("click", () => {
      go("2.2", { bookingId: rememberJobForExistingActions(activeJob) });
    });
  }

  const excludedIds = new Set(state.expiredJobIds.map(String));
  const dismissedIds = dismissedJobsByPartner.get(String(user.user_id));
  const wardId = state.jobBoardFilter.wardId;
  const wards = Array.isArray(db.wards) && db.wards.length ? db.wards : db.ward ?? [];
  const filterAndSortJobs = (jobs) => (jobs || []).filter((booking) => {
    if (!booking || booking.booking_id == null) return false;
    const id = String(booking.booking_id);
    return booking.status === "pending" &&
      (wardId === "all" || String(booking.ward_id) === String(wardId)) &&
      !excludedIds.has(id) && !dismissedIds?.has(id);
  }).sort((a, b) => {
    const distance = (booking) => Number(calcDistanceKm(
      Number(displayedProfile.lattitude), Number(displayedProfile.longtitude),
      Number(booking.latitude), Number(booking.longitude),
    )) || Number.POSITIVE_INFINITY;
    return distance(a) - distance(b);
  });
  let availableJobs = filterAndSortJobs(jobsResult.jobs);
  const jobsById = new Map(availableJobs.map((booking) => [String(booking.booking_id), booking]));
  jobBoardPartner = { authToken, userId: user.user_id, workerId: worker.worker_id, jobsById };

  if (!availableJobs.length) {
    renderJobBoardMessage(list, "Hiện chưa có việc mới quanh khu vực của bạn", {
      detail: "Đơn khu vực và đơn chỉ định cho bạn sẽ hiển thị tại đây khi có việc chờ nhận.",
      retry: true,
    });
  } else {
    renderJobList(list, availableJobs, db, wards, displayedProfile);
  }
  const refreshSession = { authToken, userId: user.user_id, workerId: worker.worker_id };
  const isCurrentBoard = () => container.firstElementChild === page &&
    state.currentScreen === "2.1" && state.isProduction === isProduction &&
    isCurrentJobBoardPartner(refreshSession);
  const refreshTimer = setInterval(async () => {
    if (!isCurrentBoard()) {
      clearInterval(refreshTimer);
      if (jobBoardRefreshTimer === refreshTimer) jobBoardRefreshTimer = null;
      return;
    }
    const refreshed = await apiRequest("/api/worker/jobs", { cache: "no-store" });
    if (!isCurrentBoard() || refreshed?.ok !== true || !Array.isArray(refreshed.jobs)) return;
    availableJobs = filterAndSortJobs(refreshed.jobs);
    jobBoardPartner = { ...refreshSession, jobsById: new Map(availableJobs.map((booking) => [String(booking.booking_id), booking])) };
    if (availableJobs.length) renderJobList(list, availableJobs, db, wards, displayedProfile);
    else renderJobBoardMessage(list, "Hiện chưa có việc mới phù hợp quanh bạn", {
      detail: "Đơn sẽ tự xuất hiện khi có khách đặt lịch phù hợp.", retry: true,
    });
  }, 15000);
  jobBoardRefreshTimer = refreshTimer;
}

export function setJobBoardWard(wardId) {
  state.jobBoardFilter.wardId = wardId;
  go("2.1");
}

export function setInboxTab(tab) {
  state.inboxTab = tab;
  go("2.1");
}

export function dismissJob(bookingId) {
  const user = state.currentUser;
  if (user?.role !== "worker" || !user.user_id) return;
  const userId = String(user.user_id);
  if (!dismissedJobsByPartner.has(userId)) dismissedJobsByPartner.set(userId, new Set());
  dismissedJobsByPartner.get(userId).add(String(bookingId));
  showToast(`Đã tạm ẩn đơn #${bookingId} khỏi hộp thư.`);
  go("2.1");
}

export function simulateJobExpired(bookingId) {
  if (!state.expiredJobIds) state.expiredJobIds = [];
  if (!state.expiredJobIds.includes(bookingId))
    state.expiredJobIds.push(bookingId);
  const db = window.GDX_DB;
  const bk = (db.bookings || []).find((b) => b.booking_id === bookingId);
  if (bk) {
    bk.status = "confirmed";
    bk.worker_id = 202; // Nguyen Van Tuan took it
  }
  showToast(
    `Mô phỏng: Đơn #${bookingId} vừa được đối tác Nguyễn Văn Tuấn nhận trước! Đơn đã chuyển sang tab Expired.`,
  );
  state.inboxTab = "expired";
  go("2.1");
}

function isCurrentJobBoardPartner(partner) {
  return partner && state.authToken === partner.authToken &&
    state.currentUser?.role === "worker" &&
    String(state.currentUser.user_id) === String(partner.userId) &&
    String(state.activeWorkerId) === String(partner.workerId);
}

export async function acceptJob(bookingId) {
  const id = String(bookingId ?? "").trim();
  if (!id || acceptingJobIds.has(id)) return;

  const partner = jobBoardPartner;
  if (!isCurrentJobBoardPartner(partner)) {
    showToast("Vui lòng đăng nhập và tải danh sách việc bằng tài khoản Đối tác để nhận đơn.", { error: true });
    return;
  }
  if (state.currentScreen !== "2.1" || !partner.jobsById.has(id)) {
    showToast("Đơn này không khả dụng trong danh sách việc của bạn.", { error: true });
    return;
  }

  const trigger = document.activeElement;
  acceptingJobIds.add(id);
  setBookingAcceptanceBusy(id, true);
  const clearAnnouncement = announcePending("Đang nhận việc…");
  try {
    const result = await apiRequest(`/api/bookings/${encodeURIComponent(id)}/accept`, {
      method: "POST",
      body: JSON.stringify({ worker_id: partner.workerId, user_id: partner.userId }),
    });

    if (!isCurrentJobBoardPartner(partner)) return;

    // The booking route includes expired: true in every HTTP 409 response.
    if (result?.expired === true) {
      showToast("Đơn này không còn khả dụng. Danh sách việc sẽ được tải lại.", { error: true });
      if (state.currentScreen === "2.1") {
        pendingJobBoardLoad = null;
        go("2.1", state.currentRouteParams, { skipHistory: true });
      }
      return;
    }

    if (result?.ok !== true) {
      showToast(result?.error || "Không thể nhận đơn lúc này. Vui lòng thử lại.", { error: true });
      return;
    }

    const booking = result.booking;
    if (
      booking?.status !== "confirmed" ||
      String(booking.booking_id) !== id ||
      String(booking.worker_id) !== String(partner.workerId)
    ) {
      showToast("Máy chủ chưa xác nhận đơn này cho tài khoản Đối tác của bạn.", { error: true });
      return;
    }

    const bookings = window.GDX_DB.bookings;
    const index = bookings.findIndex((item) => String(item.booking_id) === id);
    if (index === -1) bookings.unshift(booking);
    else bookings[index] = booking;

    showToast(`Đã nhận đơn #${booking.booking_id} thành công!`);
    if (state.currentScreen === "2.1") {
      state.selectedBookingId = booking.booking_id;
      go("2.2", { bookingId: booking.booking_id });
    }
  } finally {
    clearAnnouncement();
    acceptingJobIds.delete(id);
    setBookingAcceptanceBusy(id, false);
    if (trigger?.dataset.jobAction === "accept" && trigger.dataset.bookingId === id) {
      restoreRequestFocus(trigger);
    }
  }
}

// 2.2: Ca làm việc hiện tại (Live Timer)
let currentShiftView;
const pendingShiftRequests = new Map();
const shiftStatusLabels = {
  pending: "Chờ nhận",
  confirmed: "Đã nhận ca",
  in_progress: "Ca đang thực hiện",
  completed: "Đã hoàn thành",
  cancelled: "Đã hủy",
  auto_cancelled: "Đã hết hạn",
};

function isVisibleShift(view) {
  return view && currentShiftView === view && state.currentScreen === "2.2" &&
    view.container.contains(view.card);
}

function isOwnedShift(view, status) {
  return isVisibleShift(view) && isCurrentJobBoardPartner(view.partner) &&
    view.booking?.status === status &&
    String(view.booking.worker_id) === String(view.partner.workerId);
}

function syncShiftBooking(booking) {
  const bookings = window.GDX_DB.bookings;
  const index = bookings.findIndex((item) => String(item.booking_id) === String(booking.booking_id));
  if (index === -1) bookings.unshift(booking);
  else bookings[index] = booking;
}

function renderShiftMessage(view, message, { loading = false, retry = false } = {}) {
  view.card.innerHTML = `
    <p class="v3-shift-summary" role="${loading ? "status" : "alert"}">${escapeHtml(message)}</p>
    ${loading ? "" : `<div class="v3-shift-dock">
      <button type="button" class="v3-shift-btn-muted" data-shift-back>Quay lại danh sách việc</button>
      ${retry ? '<button type="button" class="v3-shift-btn-primary" data-shift-retry>Tải lại</button>' : ""}
    </div>`}`;
  view.card.querySelector("[data-shift-back]")?.addEventListener("click", () => go("2.1"));
  view.card.querySelector("[data-shift-retry]")?.addEventListener("click", () => {
    renderScreen_2_2(view.container, { bookingId: view.id });
  });
}

function shiftEventTime(history, id, status) {
  return (history || []).reduce((latest, item) => {
    if (String(item.booking_id) !== id || item.new_status !== status) return latest;
    const time = Date.parse(item.created_at || item.changed_at);
    return Number.isFinite(time) ? Math.max(latest, time) : latest;
  }, 0);
}

function stopShiftTimer() {
  if (state.liveTimerInterval !== null) clearInterval(state.liveTimerInterval);
  state.liveTimerInterval = null;
}

function updateShiftTimerDisplay(view) {
  const seconds = state.liveTimerSeconds;
  const estimate = Number(view.service?.estimated_duration) * 60;
  const progress = estimate > 0 ? Math.min(100, Math.round((seconds / estimate) * 100)) : 0;
  view.card.querySelector("#liveShiftTimerDisplay").textContent = formatTimer(seconds);
  view.card.querySelector(".v3-shift-pct").textContent = estimate > 0 ? `Đã làm ${progress}% ca` : "";
  view.card.querySelector("[data-shift-progress]").setAttribute("stroke-dashoffset", 603.19 * (1 - progress / 100));

  const isRunning = state.liveTimerInterval !== null;
  const toggle = view.card.querySelector("[data-shift-timer]");
  if (toggle) toggle.setAttribute("aria-pressed", String(isRunning));
  view.card.querySelector("[data-shift-timer-status]").textContent =
    view.booking.status === "in_progress" ? (isRunning ? "Đồng hồ đang chạy" : "Đồng hồ đang tạm dừng") : "";
}

function runShiftTimer(view) {
  stopShiftTimer();
  const startedAt = Date.now() - state.liveTimerSeconds * 1000;
  state.liveTimerInterval = setInterval(() => {
    if (!isOwnedShift(view, "in_progress")) {
      stopShiftTimer();
      return;
    }
    state.liveTimerSeconds = Math.max(0, Math.floor((Date.now() - startedAt) / 1000));
    updateShiftTimerDisplay(view);
  }, 1000);
  updateShiftTimerDisplay(view);
}

function getShiftCompletionButton(id) {
  const dialog = document.getElementById("appModal");
  const button = dialog?.open ? dialog.querySelector("[data-shift-complete-id]") : null;
  return button?.dataset.shiftCompleteId === id ? button : null;
}

function setShiftControlsBusy(view) {
  const busy = pendingShiftRequests.has(view.id);
  view.card.querySelectorAll("[data-shift-action], [data-shift-timer]").forEach((button) => {
    button.disabled = busy;
    if (button.dataset.shiftAction === "start") {
      button.setAttribute("aria-busy", String(busy));
      button.textContent = busy ? "Đang bắt đầu..." : "Bắt đầu làm việc →";
    }
  });
  const confirm = getShiftCompletionButton(view.id);
  if (confirm) {
    confirm.disabled = busy;
    confirm.setAttribute("aria-busy", String(busy));
    confirm.textContent = busy ? "Đang hoàn thành..." : "Xác nhận hoàn thành ca làm →";
  }
}

function setShiftActionError(view, action, message) {
  const alert = action === "complete" && getShiftCompletionButton(view.id)
    ? document.getElementById("appModal").querySelector("[data-shift-completion-error]")
    : view.card.querySelector("[data-shift-error]");
  if (alert) {
    alert.textContent = message;
  } else if (message) {
    showToast(message, { error: true });
  }
}

function renderShiftDetails(view) {
  const { booking, service, customer } = view;
  const running = booking.status === "in_progress";
  const canStart = booking.status === "confirmed";
  const summary = [service?.title, customer ? `KH: ${customer}` : "", booking.address].filter(Boolean).join(" · ");
  const ring = `
      <svg class="v3-shift-ring-svg" width="220" height="220" viewBox="0 0 220 220" aria-hidden="true">
        <circle cx="110" cy="110" r="96" fill="none" stroke="#E2E8F0" stroke-width="10"></circle>
        <circle cx="110" cy="110" r="96" fill="none" stroke="#1B3B2B" stroke-width="10"
          stroke-linecap="round" stroke-dasharray="603.19" data-shift-progress
          transform="rotate(-90 110 110)"></circle>
      </svg>
      <div class="v3-shift-ring-center">
        <div class="v3-shift-timer num" id="liveShiftTimerDisplay"></div>
        <div class="v3-shift-pct"></div>
      </div>`;
  view.card.innerHTML = `
      <div class="v3-shift-status-pill ${booking.status === "completed" ? "is-done" : ""}">
        <span class="v3-shift-status-dot" aria-hidden="true"></span>
        <span>${shiftStatusLabels[booking.status] || "Trạng thái chưa xác định"} &middot; #${escapeHtml(shortCode(booking.booking_id))}</span>
      </div>
      ${running ? `<button type="button" class="v3-shift-ring-wrap" data-shift-timer
        aria-label="Chạy đồng hồ ca làm" aria-pressed="${state.liveTimerInterval !== null}" style="border:0; background:none; padding:0;">${ring}</button>`
        : `<div class="v3-shift-ring-wrap" style="cursor:default;">${ring}</div>`}
      ${summary ? `<div class="v3-shift-summary">${escapeHtml(summary)}</div>` : ""}
      ${running || canStart ? `<div class="v3-shift-dock">
        ${typeof booking.booking_id === "number" ? `
          <button type="button" class="v3-shift-btn-muted" data-shift-action="2.7">Kê khai vật tư</button>
          <button type="button" class="v3-shift-btn-danger" data-shift-action="2.9">Báo cáo sự cố</button>` : ""}
        ${canStart ? '<button type="button" class="v3-shift-btn-primary" data-shift-action="start">Bắt đầu làm việc &rarr;</button>'
          : '<button type="button" class="v3-shift-btn-primary" data-shift-action="2.8">Hoàn thành &amp; Nghiệm thu &rarr;</button>'}
      </div>` : '<button type="button" class="v3-shift-btn-muted" data-shift-back>Quay lại danh sách việc</button>'}
      <p class="v3-shift-summary accessible-error" role="alert" data-shift-error></p>
      <div class="v3-shift-sub-meta">
        <span>Thu nhập dự kiến <strong class="num">${booking.total_amount == null ? "—" : formatMoney(booking.total_amount)}</strong></span>
        <span data-shift-timer-status></span>
      </div>`;
  view.card.querySelector("[data-shift-timer]")?.addEventListener("click", toggleShiftTimer);
  view.card.querySelector("[data-shift-back]")?.addEventListener("click", () => go("2.1"));
  view.card.querySelectorAll("[data-shift-action]").forEach((button) => {
    button.addEventListener("click", () => {
      const action = button.dataset.shiftAction;
      if (action === "start") startShiftWork(booking.booking_id);
      else openModal(action, { bookingId: booking.booking_id });
    });
  });
  updateShiftTimerDisplay(view);
  setShiftControlsBusy(view);
}

export async function renderScreen_2_2(container, params = {}) {
  stopShiftTimer();
  state.liveTimerSeconds = 0;
  container.innerHTML = '<div class="v3-shift-wrap"><div class="v3-shift-card"></div></div>';
  const id = String(params.bookingId ?? "").trim();
  const view = { id, container, card: container.querySelector(".v3-shift-card") };
  currentShiftView = view;
  if (!id) {
    renderShiftMessage(view, "Bạn chưa chọn ca làm. Hãy chọn một ca từ danh sách việc.");
    return;
  }
  const user = getJobBoardUser();
  const { authToken, isProduction } = state;
  if (!authToken || user?.role !== "worker" || !user.user_id) {
    renderShiftMessage(view, "Vui lòng đăng nhập bằng tài khoản Đối tác để xem ca làm.");
    return;
  }

  renderShiftMessage(view, "Đang tải ca làm việc...", { loading: true });
  const pending = pendingShiftRequests.get(id);
  if (pending) {
    await pending;
    if (!isVisibleShift(view) || state.authToken !== authToken || state.isProduction !== isProduction) return;
  }
  const { version, data: result } = pending
    ? await requestBootstrap()
    : await loadJobBoard(authToken);
  const currentUser = getJobBoardUser();
  if (!isVisibleShift(view) || state.authToken !== authToken || state.isProduction !== isProduction ||
    currentUser?.role !== "worker" || String(currentUser.user_id) !== String(user.user_id)) return;

  const db = result?.db;
  if (result?.ok !== true || !Array.isArray(db?.bookings) || !Array.isArray(db.worker_profiles)) {
    renderShiftMessage(view, result?.error || "Không thể tải ca làm từ máy chủ.", { retry: true });
    return;
  }
  const worker = db.worker_profiles.find((profile) => String(profile.user_id) === String(user.user_id));
  const booking = db.bookings.find((item) => String(item.booking_id) === id);
  if (!worker?.worker_id || !booking || String(booking.worker_id) !== String(worker.worker_id)) {
    renderShiftMessage(view, "Không tìm thấy ca làm trong các đơn của bạn.");
    return;
  }

  state.currentUser ??= user;
  state.activeUserId = user.user_id;
  state.activeWorkerId = worker.worker_id;
  const ownedProfile = getCurrentWorkerProfile([worker]);
  if (ownedProfile) applyWorkerProfile(ownedProfile, version);
  renderWorkerHeader();
  view.partner = { authToken, userId: user.user_id, workerId: worker.worker_id };
  view.booking = booking;
  view.service = (db.services || []).find((item) => String(item.service_id) === String(booking.service_id));
  const customer = (db.customer_profiles || []).find((item) => String(item.customer_id) === String(booking.customer_id));
  view.customer = customer && (db.users || []).find((item) => String(item.user_id) === String(customer.user_id))?.full_name;

  syncShiftBooking(booking);
  const startedAt = shiftEventTime(db.booking_status_history, id, "in_progress");
  const endedAt = booking.status === "completed"
    ? shiftEventTime(db.booking_status_history, id, "completed")
    : Date.now();
  if (startedAt && endedAt && (booking.status === "in_progress" || booking.status === "completed")) {
    state.liveTimerSeconds = Math.max(0, Math.floor((endedAt - startedAt) / 1000));
  }
  renderShiftDetails(view);
  if (booking.status === "in_progress") runShiftTimer(view);
}

export function toggleShiftTimer() {
  const view = currentShiftView;
  if (!isOwnedShift(view, "in_progress") || pendingShiftRequests.has(view.id)) return;
  if (state.liveTimerInterval !== null) {
    stopShiftTimer();
    updateShiftTimerDisplay(view);
    showToast("Đã tạm dừng đồng hồ ca làm");
  } else {
    runShiftTimer(view);
    showToast("Đang tính giờ ca làm việc");
  }
}

async function submitShiftAction(bookingId, action, fromStatus, toStatus) {
  const id = String(bookingId ?? "").trim();
  const view = currentShiftView;
  if (!isOwnedShift(view, fromStatus) || view.id !== id) {
    showToast("Ca làm này không khả dụng cho thao tác đã chọn.", { error: true });
    return;
  }
  if (pendingShiftRequests.has(id)) return;

  const trigger = document.activeElement;
  setShiftActionError(view, action, "");
  const request = apiRequest(`/api/bookings/${encodeURIComponent(id)}/${action}`, {
    method: "POST",
    body: JSON.stringify({ user_id: view.partner.userId }),
  });
  pendingShiftRequests.set(id, request);
  setShiftControlsBusy(view);
  const clearAnnouncement = announcePending(action === "start" ? "Đang bắt đầu ca làm…" : "Đang hoàn thành ca làm…");
  try {
    const result = await request;
    if (!isCurrentJobBoardPartner(view.partner)) return;

    const booking = result?.booking;
    const valid = result?.ok === true && booking?.status === toStatus &&
      String(booking.booking_id) === id &&
      String(booking.worker_id) === String(view.partner.workerId);
    if (!valid) {
      const message = result?.ok === true
        ? "Phản hồi của máy chủ chưa xác nhận đúng ca làm và trạng thái yêu cầu."
        : result?.error || "Không thể cập nhật ca làm. Vui lòng thử lại.";
      if (isVisibleShift(view)) setShiftActionError(view, action, message);
      return;
    }

    syncShiftBooking(booking);
    if (!isVisibleShift(view)) return;
    view.booking = booking;
    if (action === "start") {
      const startedAt = Date.parse(booking.updated_at);
      state.liveTimerSeconds = Number.isFinite(startedAt)
        ? Math.max(0, Math.floor((Date.now() - startedAt) / 1000))
        : 0;
      renderShiftDetails(view);
      runShiftTimer(view);
      showToast(`Đã bắt đầu thực hiện ca làm #${shortCode(booking.booking_id)}`);
    } else {
      stopShiftTimer();
      if (getShiftCompletionButton(id)) closeModal();
      showToast(`Đã hoàn tất nghiệm thu đơn #${shortCode(booking.booking_id)}!`);
      go("2.3");
    }
  } finally {
    clearAnnouncement();
    pendingShiftRequests.delete(id);
    if (isVisibleShift(view)) setShiftControlsBusy(view);
    if ((action === "start" && trigger?.dataset.shiftAction === "start" && view.card.contains(trigger)) ||
        (action === "complete" && trigger?.dataset.shiftCompleteId === id)) {
      restoreRequestFocus(trigger);
    }
  }
}

export function startShiftWork(bookingId) {
  return submitShiftAction(bookingId, "start", "confirmed", "in_progress");
}

// Lịch làm việc của thợ
const workerScheduleWriteUnavailable = "Mở Lịch & khu vực hoạt động để đánh dấu giờ nghỉ.";
const workerWeekdays = ["Chủ nhật", "Thứ Hai", "Thứ Ba", "Thứ Tư", "Thứ Năm", "Thứ Sáu", "Thứ Bảy"];

function renderWorkerScheduleList(workerId, kind) {
  const records = state.workerAvailability[kind];
  if (!records) return '<p class="field-hint" role="status">Chưa tải được lịch từ máy chủ.</p>';

  const ownRecords = records.filter((record) => String(record?.worker_id) === String(workerId));
  if (ownRecords.length === 0) {
    const text = kind === "weekly" ? "Chưa có lịch làm việc định kỳ." : "Chưa có lịch nghỉ phép.";
    return `<p class="field-hint">${text}</p>`;
  }

  if (kind === "weekly") {
    return ownRecords.map((schedule) => `
      <div class="slip-row">
        <strong>${escapeHtml(workerWeekdays[schedule.day_of_week])}</strong>
        <span class="slip-dots"></span>
        <span class="badge badge-positive num">${escapeHtml(schedule.start_time)} – ${escapeHtml(schedule.end_time)}</span>
      </div>`).join("");
  }

  return ownRecords.map((exception) => `
    <div class="panel-subtle">
      <div style="display:flex; justify-content:space-between;">
        <strong class="num">Ngày ${escapeHtml(exception.exception_date)}</strong>
        <span class="badge badge-warning">${escapeHtml(exception.start_time)} – ${escapeHtml(exception.end_time)}</span>
      </div>
      ${exception.reason ? `<p class="field-hint">${escapeHtml(exception.reason)}</p>` : ""}
    </div>`).join("");
}

export function renderScreen_2_3(container) {
  const prov = getCurrentWorkerProfile();
  if (!prov) {
    container.innerHTML = `
      <div class="v3-wallet-page">
        <h1 class="v3-wallet-title">Thu nhập</h1>
        <p class="panel" role="status">Cần đăng nhập bằng tài khoản có hồ sơ đối tác để xem thu nhập.</p>
      </div>`;
    return;
  }

  const db = window.GDX_DB;
  const workerId = String(prov.worker_id);
  const completedPaid = (db.bookings || []).filter(
    (b) =>
      String(b.worker_id) === workerId &&
      b.status === "completed" &&
      b.payment_status === "paid",
  );
  const totalEarned = completedPaid.reduce(
    (acc, b) => acc + b.total_amount + b.total_incidental,
    0,
  );
  const myReviews = (db.reviews || []).filter(
    (r) => String(r.worker_id) === workerId,
  );

  const miniBarsHtml = `
  <div class="v3-kpi-bars" aria-hidden="true">
    <span style="height:10px;"></span>
    <span style="height:16px;"></span>
    <span style="height:22px;"></span>
    <span style="height:28px;"></span>
    <span class="is-peak" style="height:36px;"></span>
  </div>
`;

  container.innerHTML = `
  <div class="v3-wallet-page">
    <div class="v3-wallet-header">
      <h1 class="v3-wallet-title">Thu nhập</h1>
    </div>

    <div class="v3-kpi-grid-3">
      <div class="v3-kpi-card">
        <div>
          <div class="v3-kpi-label">Số dư khả dụng</div>
          <div class="v3-kpi-value num">${formatMoney(totalEarned)}</div>
          <div class="v3-kpi-sub">Rút tiền tức thì</div>
        </div>
        ${miniBarsHtml}
      </div>

      <div class="v3-kpi-card">
        <div>
          <div class="v3-kpi-label">Thu nhập tuần này</div>
          <div class="v3-kpi-value num">${formatMoney(totalEarned)}</div>
          <div class="v3-kpi-sub">+22% so với tuần trước</div>
        </div>
        ${miniBarsHtml}
      </div>

      <div class="v3-kpi-card">
        <div>
          <div class="v3-kpi-label">Tổng ca hoàn thành</div>
          <div class="v3-kpi-value num">${completedPaid.length} ca</div>
          <div class="v3-kpi-sub">&#9733; ${prov.average_rating || "4.95"} đánh giá</div>
        </div>
        ${miniBarsHtml}
      </div>
    </div>

    <div class="form-stack">
      <div class="panel form-stack">
        <h2 class="panel-title">Lịch sử thu nhập các ca đã hoàn tất</h2>
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Mã đơn</th>
                <th>Dịch vụ thực hiện</th>
                <th>Ngày hẹn</th>
                <th class="num">Tổng thu</th>
                <th>Thanh toán</th>
              </tr>
            </thead>
            <tbody>
              ${completedPaid
                .map((b) => {
                  const s = db.services.find(
                    (x) => x.service_id === b.service_id,
                  );
                  return `
                  <tr>
                    <td class="num"><strong>#${shortCode(b.booking_id)}</strong></td>
                    <td>${s ? s.title : ""}</td>
                    <td class="num">${formatDateTime(b.scheduled_time)}</td>
                    <td class="num"><strong>${formatMoney(b.total_amount + b.total_incidental)}</strong></td>
                    <td>${paymentBadge(b.payment_status)}</td>
                  </tr>`;
                })
                .join("")}
            </tbody>
          </table>
        </div>
      </div>

      <div class="panel form-stack">
        <h2 class="panel-title">Nhận xét của khách hàng dành cho bạn (${myReviews.length})</h2>
        ${myReviews
          .map(
            (r) => `
          <div class="panel-subtle" style="display:flex; justify-content:space-between; gap:12px;">
            <div>
              ${Icons.starRow(r.rating)}
              <div style="margin-top:4px; font-size:13.5px;">"${r.comment}"</div>
            </div>
            <span class="field-hint num">Đơn #${shortCode(r.booking_id)}</span>
          </div>`,
          )
          .join("")}
      </div>
    </div>

  </div>
`;
}

// 2.4: Lịch & Khu vực hoạt động
function workerAreas(areas, workerId) {
  return areas.filter((area) => String(area.worker_id) === String(workerId));
}

function workerAreaLabel(wardIds) {
  if (wardIds.length === 0) return "Chưa đăng ký khu vực nhận việc";
  const wards = window.GDX_DB.ward || [];
  const names = wardIds.slice(0, 2).map((id) => {
    const ward = wards.find((item) => String(item.ward_id) === id);
    return ward?.name?.replace("Phường ", "P. ") || id;
  });
  return wardIds.length > names.length
    ? `${names.join(", ")} và ${wardIds.length - names.length} khu vực khác`
    : names.join(", ");
}

function renderAssignedServiceCards(services) {
  return services.map(service => `<article class="v3-skill-card">
    <div class="v3-skill-card-media">
      <img src="${escapeHtml(getServiceImage(service))}" alt="">
      <span class="v3-skill-status-pill">${service.is_active === true ? "Đang hoạt động" : "Đã ngừng hoạt động"}</span>
    </div>
    <div class="v3-skill-card-title">${escapeHtml(service.title)}</div>
  </article>`).join("") || '<div class="panel" style="padding:28px;border-radius:18px;">Chưa có dịch vụ nào được Công ty phân công.</div>';
}

export function refreshWorkerAssignedServices(button) {
  const profile = getCurrentWorkerProfile();
  const page = button?.closest(".v3-skills-page");
  if (!profile || !page || !button.isConnected) return;
  const session = getWorkerSession(profile);
  const version = state.authSessionVersion;
  const status = page.querySelector("[data-worker-services-status]");
  return withPendingAction(`worker-assigned-services:${version}`, "Đang tải dịch vụ…", async () => {
    setAccessibleError(status, "");
    const { response, data } = await apiRequestWithResponse("/api/worker/assigned-services", { cache: "no-store" });
    if (!matchesWorkerSession(session) || state.authSessionVersion !== version || state.currentScreen !== "2.4") return;
    const grid = document.querySelector("#mainViewport [data-worker-assigned-services]");
    if (!grid) return;
    const feedback = grid.closest(".v3-skills-page").querySelector("[data-worker-services-status]");
    if (!response?.ok || data?.ok !== true || String(data.worker_id) !== String(session.workerId) || !Array.isArray(data.services)) {
      if (grid.querySelector("[data-worker-services-loading]")) grid.replaceChildren();
      showRequestError(feedback, data?.error || "Không thể tải lại danh sách dịch vụ được phân công.");
      return;
    }
    state.workerAssignedServices = { workerId: session.workerId, services: data.services };
    grid.innerHTML = renderAssignedServiceCards(data.services);
  });
}


let activeWorkerAreaMap = null;

function mountWorkerAreaLeafletMap(container, prov, areaLabel) {
  if (activeWorkerAreaMap) {
    try {
      activeWorkerAreaMap.remove();
    } catch (_) {
      // ignore cleanup error
    }
    activeWorkerAreaMap = null;
  }
  const mapEl = container.querySelector("#v3WorkerAreaLeafletMap");
  if (!mapEl || typeof window.L === "undefined") return;

  const lat = Number(prov && prov.lattitude) || 10.731;
  const lng = Number(prov && prov.longtitude) || 106.721;
  const map = window.L.map(mapEl, {
    center: [lat, lng],
    zoom: 14,
    zoomControl: false,
    scrollWheelZoom: true,
  });
  window.L.control.zoom({ position: "bottomright", zoomInTitle: "Phóng to", zoomOutTitle: "Thu nhỏ" }).addTo(map);
  window.L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>',
  }).addTo(map);

  window.L.circle([lat, lng], {
    radius: 1500,
    color: "#1F7A5C",
    weight: 2,
    fillColor: "#1F7A5C",
    fillOpacity: 0.14,
  }).addTo(map);

  const areaIcon = window.L.divIcon({
    className: "custom-map-pin",
    html: `<div class="pin-marker-wrapper"><div class="pin-pulse"></div><div class="pin-svg-icon"><svg width="32" height="40" viewBox="0 0 34 42" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M17 0C7.61 0 0 7.61 0 17C0 29.75 17 42 17 42C17 42 34 29.75 34 17C34 7.61 26.39 0 17 0Z" fill="#1B4332"/><circle cx="17" cy="17" r="7.5" fill="#FFFFFF"/><circle cx="17" cy="17" r="4.5" fill="#1F7A5C"/></svg></div></div>`,
    iconSize: [32, 40],
    iconAnchor: [16, 40],
    popupAnchor: [0, -38],
  });
  window.L.marker([lat, lng], { icon: areaIcon })
    .addTo(map)
    .bindPopup(`<strong>Khu vực hoạt động</strong><br/>${escapeHtml(areaLabel || "")}`);

  activeWorkerAreaMap = map;
  setTimeout(() => {
    try {
      activeWorkerAreaMap?.invalidateSize();
    } catch (_) {
      // ignore
    }
  }, 150);
}

export function renderScreen_2_4(container) {
  const prov = getCurrentWorkerProfile();
  if (!prov || !state.workerAreasLoaded) {
    const message = prov
      ? "Chưa tải được khu vực nhận việc từ máy chủ. Vui lòng tải lại trang để thử lại."
      : "Cần đăng nhập bằng tài khoản có hồ sơ đối tác để chỉnh sửa cấu hình.";
    container.innerHTML = `
      <div class="v3-skills-page">
        <h1 class="v3-skills-title">Lịch &amp; khu vực hoạt động</h1>
        <p class="panel" role="status">${message}</p>
      </div>`;
    return;
  }

  const db = window.GDX_DB;
  const myWardIds = workerAreas(db.worker_areas, prov.worker_id).map((area) => String(area.ward_id));
  const comp = (db.business_profiles || []).find(
    (c) => String(c.business_id) === String(prov.business_id),
  );
  const refreshed = state.workerAssignedServices;
  const assignedServices = refreshed && String(refreshed.workerId) === String(prov.worker_id)
    ? refreshed.services
    : null;

  const catalogWards = db.wards || db.ward || [];
  const provinces = db.provinces || db.province || [];
  const wards = [...catalogWards];
  for (const wardId of new Set(myWardIds)) {
    if (!wards.some((ward) => String(ward.ward_id) === wardId)) {
      wards.push({ ward_id: wardId, name: wardId });
    }
  }
  const areaCatalog = buildWorkerAreaCatalog(provinces, wards);

  container.innerHTML = `
  <div class="v3-skills-page">
    <div class="v3-skills-header">
      <h1 class="v3-skills-title">Lịch &amp; khu vực hoạt động</h1>
    </div>
    <div class="v3-seg-tabs worker-settings-tabs" role="group" aria-label="Thiết lập nhận việc">
      <button type="button" class="v3-seg-tab is-active" data-worker-settings-tab="calendar" aria-controls="workerCalendar" aria-pressed="true">Lịch tuần</button>
      <button type="button" class="v3-seg-tab" data-worker-settings-tab="areas" aria-controls="workerAreasPanel" aria-pressed="false">Khu vực hoạt động</button>
    </div>

    <section class="panel worker-calendar" id="workerCalendar">
      <div class="worker-calendar-toolbar">
        <h2 class="panel-title" data-week-range></h2>
        <div class="worker-calendar-actions">
          <button type="button" class="btn btn-secondary btn-sm" data-week-move="-1">Tuần trước</button>
          <button type="button" class="btn btn-secondary btn-sm" data-week-move="current">Tuần này</button>
          <button type="button" class="btn btn-secondary btn-sm" data-week-move="1">Tuần sau</button>
          <button type="button" class="btn btn-primary btn-sm" data-week-add-rest disabled>Đánh dấu nghỉ</button>
        </div>
      </div>
      <ul class="worker-week-legend">
        <li class="is-work">Có thể nhận việc</li><li class="is-booking">Có đơn</li><li class="is-rest">Nghỉ</li><li>Ngoài ca</li>
      </ul>
      <p class="field-hint" data-week-status role="status"></p>
      <p class="field-hint" data-week-feedback role="status"></p>
      <form class="panel-subtle form-stack" data-week-rest-form hidden>
        <fieldset class="worker-calendar-rest-fields">
          <label>Ngày nghỉ<input type="date" name="date" class="input" required></label>
          <label>Từ giờ<input type="time" name="start_time" class="input" value="08:00" required></label>
          <label>Đến giờ<input type="time" name="end_time" class="input" value="12:00" required></label>
          <label class="worker-all-day"><input type="checkbox" name="allDay"> Nghỉ cả ngày</label>
          <label>Lý do (không bắt buộc)<input name="reason" class="input" maxlength="250"></label>
          <button type="submit" class="btn btn-primary btn-sm">Lưu giờ nghỉ</button>
        </fieldset>
      </form>
      <div class="panel-subtle worker-calendar-detail" data-week-detail hidden aria-live="polite"></div>
      <div class="worker-calendar-scroll" data-week-grid tabindex="0" aria-label="Bảng lịch theo tuần"></div>
    </section>

    <div id="workerAreasPanel" hidden>
    <div>
      <button type="button" class="btn btn-secondary btn-sm" data-worker-services-refresh data-pending-action="worker-assigned-services:${state.authSessionVersion}"
        onclick="GDXApp.refreshWorkerAssignedServices(this)">Làm mới dịch vụ phân công</button>
      <p role="alert" class="field-hint" data-worker-services-status></p>
    </div>
    <div class="v3-skills-layout">
      <!-- Left: Assigned Skill Cards Grid (Figma 2.4 1:1) -->
      <div class="v3-skill-grid" data-worker-assigned-services>${assignedServices ? renderAssignedServiceCards(assignedServices)
        : '<p class="field-hint" role="status" data-worker-services-loading>Đang tải dịch vụ phân công…</p>'}</div>

      <!-- Right: Sage-Green Area Radius Map Card (Figma 2.4 1:1) -->
      <div class="v3-area-map-card">
        <div class="v3-tracking-map-grid" aria-hidden="true"></div>
        <div id="v3WorkerAreaLeafletMap" class="v3-tracking-map-canvas" aria-label="Bản đồ khu vực hoạt động"></div>
        <div class="v3-track-map-pin">
          <span aria-hidden="true">&#128205;</span>
          <span id="workerConfigAreaLabel">${escapeHtml(workerAreaLabel(myWardIds))}</span>
        </div>
      </div>
    </div>

    <!-- Expandable Worker Bio & Ward Config Form -->
    <form id="v3WorkerConfigPanel" class="v3-skills-config-panel is-open form-stack" data-worker-request-form onsubmit="event.preventDefault(); GDXApp.saveWorkerConfig(this);">
      <div style="display:flex; align-items:center; gap:14px;">
        <img src="${escapeHtml(prov.avatar_url || "/assets/worker-lan.jpg")}" onerror="this.onerror=null; this.src='/assets/worker-lan.jpg';" alt="Avatar" class="worker-avatar-lg">
        <div>
          <h2 class="panel-title" style="margin:0;">Hồ sơ công khai &amp; Giới thiệu kinh nghiệm</h2>
          <div class="field-hint">
            Trạng thái: <strong style="color:var(--positive);">${escapeHtml(prov.verification_status)}</strong> &middot; CCCD: <span class="num">${formatCccd(prov.id_card_number)}</span>
            ${comp ? ` &middot; Công ty: <strong>${escapeHtml(comp.business_name)}</strong>` : ""}
          </div>
        </div>
      </div>

      <fieldset class="form-stack worker-config-fields">
        <div class="field-group">
          <label class="field-label" for="cfgProvInfo">Giới thiệu kinh nghiệm hiển thị với khách hàng</label>
          <textarea id="cfgProvInfo" name="info" class="textarea" rows="2">${escapeHtml(prov.info ?? "")}</textarea>
        </div>

        <div class="form-stack">
          <h2 class="panel-title">Chọn phường/xã nhận việc</h2>
          <div class="worker-area-filters">
            <label for="workerAreaSearch">Tìm theo tên
              <input id="workerAreaSearch" class="input" type="search" placeholder="Tỉnh, quận/huyện hoặc phường/xã">
            </label>
            <label for="workerAreaProvince">Tỉnh / Thành phố
              <select id="workerAreaProvince" class="input">
                <option value="">Tất cả tỉnh/thành</option>
                ${areaCatalog.provinces.map((province) => `<option value="${escapeHtml(province.id)}">${escapeHtml(province.name)}</option>`).join("")}
              </select>
            </label>
            <label for="workerAreaDistrict">Quận / Huyện trước sắp xếp
              <select id="workerAreaDistrict" class="input"></select>
            </label>
          </div>
          <label class="worker-all-day"><input type="checkbox" data-worker-selected-only> Chỉ hiện khu vực đã chọn</label>
          <p class="field-hint" data-worker-area-count aria-live="polite"></p>
          <div class="choice-grid-3" data-worker-ward-choices aria-label="Phường / Xã đăng ký hoạt động"></div>
          <button type="button" class="btn btn-secondary btn-sm" data-worker-more-areas hidden>Hiện thêm khu vực</button>
        </div>
      </fieldset>

      <p data-worker-pending role="status" hidden>Đang xử lý cấu hình…</p>
      <p data-worker-error role="alert" class="worker-config-error" hidden></p>
      <div class="worker-config-warning" data-worker-sync-warning hidden>
        <p role="status"></p>
        <button type="button" class="btn btn-secondary btn-sm" data-worker-sync-retry>Kiểm tra lại trên máy chủ</button>
      </div>

      <p id="workerConfigError" class="accessible-error" role="alert" data-validation-error></p>
      <div style="display:flex; justify-content:flex-end;">
        <button type="submit" class="v3-wallet-primary-btn" data-pending-action="${escapeHtml(workerConfigAction())}">Lưu thông tin &amp; khu vực nhận việc</button>
      </div>
    </form>

    </div>
  </div>
`;
  const form = container.querySelector("#v3WorkerConfigPanel");
  const formState = { session: getWorkerSession(prov), submittedConfig: null, selectedWards: new Set(myWardIds) };
  workerForms.set(form, formState);
  const provincePicker = form.querySelector("#workerAreaProvince");
  const districtPicker = form.querySelector("#workerAreaDistrict");
  const search = form.querySelector("#workerAreaSearch");
  const selectedOnly = form.querySelector("[data-worker-selected-only]");
  const wardChoices = form.querySelector("[data-worker-ward-choices]");
  const count = form.querySelector("[data-worker-area-count]");
  const showMore = form.querySelector("[data-worker-more-areas]");
  const pageSize = 120;
  let limit = pageSize;
  const forProvince = (place) => !provincePicker.value || place.provinceId === provincePicker.value;
  const renderDistricts = () => {
    const districts = [...new Set(areaCatalog.places.filter(forProvince).flatMap(({ districts }) => districts))]
      .sort((a, b) => a.localeCompare(b, "vi", { numeric: true }));
    districtPicker.innerHTML = `<option value="">${districts.length ? "Tất cả quận/huyện" : "Danh mục chưa có quận/huyện"}</option>` +
      districts.map((name) => `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`).join("");
    districtPicker.disabled = !districts.length;
  };
  const renderWards = () => {
    const terms = workerAreaSearchTerms(search.value);
    const visible = areaCatalog.places.filter((place) => forProvince(place) &&
      (!districtPicker.value || place.districts.includes(districtPicker.value)) &&
      (!selectedOnly.checked || formState.selectedWards.has(String(place.ward.ward_id))) &&
      workerAreaMatches(place, terms));
    count.textContent = `Đã chọn ${formState.selectedWards.size} phường/xã` +
      (visible.length > limit ? ` · Hiện ${limit} trên ${visible.length} kết quả` : ` · ${visible.length} kết quả`);
    showMore.hidden = visible.length <= limit;
    wardChoices.innerHTML = visible.slice(0, limit).map(({ ward, districts, province }) => `
      <label class="choice-card">
        <input type="checkbox" name="wardIds" value="${escapeHtml(ward.ward_id)}" ${formState.selectedWards.has(String(ward.ward_id)) ? "checked" : ""}>
        <span>${escapeHtml(ward.name)}<br><span class="field-hint">${escapeHtml([...districts, province].filter(Boolean).join(" · "))}</span></span>
      </label>`).join("") || '<p class="field-hint">Không có phường/xã phù hợp bộ lọc.</p>';
  };
  const resetResults = () => {
    limit = pageSize;
    renderWards();
  };
  provincePicker.addEventListener("change", () => { renderDistricts(); resetResults(); });
  districtPicker.addEventListener("change", resetResults);
  search.addEventListener("input", resetResults);
  selectedOnly.addEventListener("change", resetResults);
  showMore.addEventListener("click", () => { limit += pageSize; renderWards(); });
  wardChoices.addEventListener("change", ({ target }) => {
    if (target.name !== "wardIds") return;
    if (target.checked) formState.selectedWards.add(target.value);
    else formState.selectedWards.delete(target.value);
    count.textContent = `Đã chọn ${formState.selectedWards.size} phường/xã`;
  });
  renderDistricts();
  renderWards();
  const calendar = container.querySelector("#workerCalendar");
  const areasPanel = container.querySelector("#workerAreasPanel");
  const tabs = container.querySelectorAll("[data-worker-settings-tab]");
  tabs.forEach((tab) => tab.addEventListener("click", () => {
    const showCalendar = tab.dataset.workerSettingsTab === "calendar";
    calendar.hidden = !showCalendar;
    areasPanel.hidden = showCalendar;
    if (!showCalendar) activeWorkerAreaMap?.invalidateSize();
    tabs.forEach((item) => {
      item.classList.toggle("is-active", item === tab);
      item.setAttribute("aria-pressed", String(item === tab));
    });
  }));
  mountWorkerCalendar(calendar);
  form.querySelector("[data-worker-sync-retry]").addEventListener("click", () => {
    if (formState.submittedConfig) {
      return runWorkerRequest(form, (session) => verifyWorkerConfig(form, session, formState.submittedConfig));
    }
  });
  renderWorkerRequestControls();
  mountWorkerAreaLeafletMap(container, prov, workerAreaLabel(myWardIds));
  const refresh = container.querySelector("[data-worker-services-refresh]");
  queueMicrotask(() => refreshWorkerAssignedServices(refresh));
}

function reportWorkerConfigWarning(form, message) {
  if (!form.isConnected) {
    showToast(message);
    return;
  }
  const warning = form.querySelector("[data-worker-sync-warning]");
  warning.querySelector("p").textContent = message;
  warning.hidden = false;
}

async function verifyWorkerConfig(form, session, submittedConfig) {
  const snapshot = await readWorkerBootstrap(session);
  if (!matchesWorkerSession(session)) return;

  if (!snapshot.profile || !Array.isArray(snapshot.areas)) {
    reportWorkerConfigWarning(form, "Máy chủ đã phản hồi yêu cầu lưu, nhưng chưa đọc lại được đầy đủ cấu hình.");
    return;
  }
  if (!session.isProduction && snapshot.mode === "supabase") {
    reportWorkerConfigWarning(form, "Yêu cầu ghi dùng Local Store, còn bootstrap đọc từ Supabase. Chưa thể xác nhận cấu hình đã lưu.");
    return;
  }

  const areas = workerAreas(snapshot.areas, session.workerId);
  const confirmedWardIds = new Set(areas.map((area) => String(area.ward_id)));
  const matchesAreas = confirmedWardIds.size === submittedConfig.ward_ids.length &&
    submittedConfig.ward_ids.every((id) => confirmedWardIds.has(id));
  if ((snapshot.profile.info ?? "") !== submittedConfig.info || !matchesAreas) {
    reportWorkerConfigWarning(form, "Máy chủ đã phản hồi yêu cầu lưu, nhưng mô tả hoặc khu vực đọc lại chưa khớp.");
    return;
  }

  if (snapshot.version < state.workerAreasVersion ||
    !applyWorkerProfile(snapshot.profile, snapshot.version)) {
    reportWorkerConfigWarning(form, "Đã có dữ liệu cấu hình mới hơn. Hãy kiểm tra lại trên máy chủ.");
    return;
  }
  const db = window.GDX_DB;
  db.worker_areas = db.worker_areas
    .filter((area) => String(area.worker_id) !== String(session.workerId))
    .concat(areas);
  state.workerAreasLoaded = true;
  state.workerAreasVersion = snapshot.version;

  workerForms.get(form).submittedConfig = null;
  if (form.isConnected) {
    form.querySelector("[data-worker-sync-warning]").hidden = true;
    if (form.elements.info.value.trim() === submittedConfig.info) {
      form.elements.info.value = snapshot.profile.info ?? "";
    }
    document.getElementById("workerConfigAreaLabel").textContent = workerAreaLabel([...confirmedWardIds]);
  } else if (state.currentScreen === "2.4") {
    go("2.4", state.currentRouteParams, { skipHistory: true });
  }
  showToast("Đã xác nhận thông tin mô tả và khu vực đã lưu.");
}

export function saveWorkerConfig(form) {
  return runWorkerRequest(form, async (session) => {
    const formState = workerForms.get(form);
    formState.submittedConfig = null;
    form.querySelector("[data-worker-sync-warning]").hidden = true;
    const info = form.elements.info.value.trim();
    const config = { worker_id: session.workerId, info, ward_ids: [...formState.selectedWards] };
    const result = await apiRequestWithResponse("/api/worker/capabilities", {
      method: "PUT",
      body: JSON.stringify(config),
    });
    if (!matchesWorkerSession(session)) return;
    requireWorkerWriteSuccess(result, "cấu hình");

    formState.submittedConfig = config;
    await verifyWorkerConfig(form, session, config);
  });
}


// 2.6: Kê khai Chi phí phát sinh
// 2.5: Thanh trạng thái Nhận việc & GPS
export function renderModal_2_5(el) {
  const profile = getCurrentWorkerProfile();
  const coordinates = getWorkerCoordinates(profile?.lattitude, profile?.longtitude);

  el.innerHTML = `
  <div class="modal-header">
    <div>
      <div class="modal-title">2.5. Thanh trạng thái Nhận việc &amp; GPS</div>
      <div class="field-hint">Bảng: worker_profiles (is_available_online, lattitude, longtitude)</div>
    </div>
    <button type="button" class="btn btn-ghost btn-sm" onclick="GDXApp.closeModal()" aria-label="Đóng cài đặt nhận việc và GPS">&times;</button>
  </div>
  ${profile ? `
  <form id="workerPresenceForm" data-worker-request-form onsubmit="event.preventDefault(); GDXApp.saveWorkerOnlineGps(this);">
    <fieldset class="modal-body form-stack worker-presence-fields">
      <label class="choice-card" style="padding:14px 16px;">
        <input type="checkbox" name="is_available_online" ${profile.is_available_online === true ? "checked" : ""}>
        <div>
          <div style="font-weight:700;">Bật nhận việc trực tuyến</div>
          <div class="field-hint">Cho phép hệ thống gửi đơn khu vực và đơn chỉ định mới về hòm thư của bạn</div>
        </div>
      </label>
      <div class="form-row-2">
        <div class="field-group">
          <label class="field-label" for="provGpsLat">Vĩ độ hiện tại (lattitude)</label>
          <input type="number" step="any" min="-90" max="90" id="provGpsLat" name="lattitude" class="input num" value="${coordinates?.lattitude ?? ""}" required>
        </div>
        <div class="field-group">
          <label class="field-label" for="provGpsLng">Kinh độ hiện tại (longtitude)</label>
          <input type="number" step="any" min="-180" max="180" id="provGpsLng" name="longtitude" class="input num" value="${coordinates?.longtitude ?? ""}" required>
        </div>
      </div>
      <span data-worker-pending role="status" hidden>Đang lưu và kiểm tra dữ liệu trên máy chủ…</span>
      <span data-worker-error role="alert" hidden></span>
    </fieldset>
    <div class="modal-footer">
      <button type="button" class="btn btn-secondary" onclick="GDXApp.closeModal()">Hủy</button>
      <button type="submit" class="btn btn-primary" data-pending-action="worker-online-gps">Lưu trạng thái &amp; GPS</button>
    </div>
  </form>` : `
  <div class="modal-body" role="status">Cần đăng nhập bằng tài khoản có hồ sơ đối tác để cập nhật trạng thái và GPS.</div>`}
`;
  if (profile) {
    workerForms.set(el.querySelector("form"), { session: getWorkerSession(profile) });
    renderWorkerRequestControls();
  }
}

function submitLocalFormOnce(form) {
  if (!isCurrentForm(form) || submittedLocalForms.has(form)) return false;
  submittedLocalForms.add(form);
  const button = form.querySelector('button[type="submit"]');
  if (button) button.disabled = true;
  return true;
}

export function saveWorkerOnlineGps(form) {
  return saveWorkerPresence(() => ({
    is_available_online: form.elements.is_available_online.checked,
    ...requireWorkerCoordinates(
      form.elements.lattitude.valueAsNumber,
      form.elements.longtitude.valueAsNumber,
    ),
  }), "Đã lưu trạng thái nhận việc và GPS.", form);
}

// 2.6: Xem lịch làm việc & lịch nghỉ phép
export function renderModal_2_6(el, params = {}) {
  const profile = getCurrentWorkerProfile();
  const showExceptions = params.tab === "exception";
  el.innerHTML = `
    <div class="modal-header">
      <h2 class="modal-title">Lịch làm việc &amp; lịch nghỉ phép</h2>
      <button type="button" class="btn btn-ghost btn-sm" onclick="GDXApp.closeModal()" aria-label="Đóng">&times;</button>
    </div>
    <div class="modal-body form-stack" id="workerScheduleModal">
      ${profile ? `
        <p class="field-hint" role="status">${workerScheduleWriteUnavailable}</p>
        <div class="v3-seg-tabs" role="group" aria-label="Loại lịch">
          <button type="button" class="v3-seg-tab ${showExceptions ? "" : "is-active"}" aria-pressed="${!showExceptions}" onclick="GDXApp.openModal('2.6', {tab: 'schedule'})">Lịch làm việc định kỳ</button>
          <button type="button" class="v3-seg-tab ${showExceptions ? "is-active" : ""}" aria-pressed="${showExceptions}" onclick="GDXApp.openModal('2.6', {tab: 'exception'})">Lịch nghỉ phép</button>
        </div>
        ${renderWorkerScheduleList(profile.worker_id, showExceptions ? "exceptions" : "weekly")}
      ` : '<p role="status">Cần đăng nhập bằng tài khoản có hồ sơ đối tác để xem lịch.</p>'}
    </div>`;
}

export function addWeeklySchedule() {
  showToast(workerScheduleWriteUnavailable);
}

export { addWeeklySchedule as addExceptionSchedule };

// 2.7: Kê khai Chi phí phát sinh (Incidental Cost)
export function renderModal_2_7(el, params = {}) {
  const bookings = Array.isArray(window.GDX_DB?.bookings) ? window.GDX_DB.bookings : [];
  const targetId = params.bookingId ?? state.activeBookingId ?? 1042;
  const bk =
    bookings.find((b) => String(b.booking_id) === String(targetId)) || bookings[0];
  if (!bk) {
    el.innerHTML = `
      <div class="modal-header">
        <div class="modal-title">2.7. Kê khai Chi phí vật tư phát sinh</div>
        <button type="button" class="btn btn-ghost btn-sm" onclick="GDXApp.closeModal()" aria-label="Đóng kê khai vật tư">&times;</button>
      </div>
      <div class="modal-body"><p role="alert">Không tìm thấy đơn hàng để kê khai chi phí.</p></div>`;
    return;
  }
  el.innerHTML = `
  <div class="modal-header">
    <div>
      <div class="modal-title">2.7. Kê khai Chi phí vật tư phát sinh · Đơn #${shortCode(bk.booking_id)}</div>
      <div class="field-hint">Cập nhật bookings.total_incidental và giải trình incidental_Specify</div>
    </div>
    <button type="button" class="btn btn-ghost btn-sm" onclick="GDXApp.closeModal()" aria-label="Đóng kê khai vật tư">&times;</button>
  </div>
  <form onsubmit="event.preventDefault(); GDXApp.saveIncidentalCost('${escapeHtml(String(bk.booking_id))}', this);">
    <div class="modal-body form-stack">
      <div class="field-group">
        <label class="field-label" for="incAmount">Số tiền vật tư phát sinh (VNĐ - total_incidental &gt;= 0)</label>
        <input type="number" id="incAmount" name="total_incidental" class="input num" value="${bk.total_incidental || 30000}" min="0" step="5000" required data-validation-message="Nhập số tiền từ 0 đồng và theo bước 5.000 đồng.">
      </div>
      <div class="field-group">
        <label class="field-label" for="incSpec">Giải trình chi tiết hạng mục (incidental_Specify)</label>
        <textarea id="incSpec" name="incidental_Specify" class="textarea" rows="3" required>${bk.incidental_Specify || "Mua thêm 01 chai dung dịch tẩy cặn kính chuyên dụng theo sự đồng ý của chủ nhà"}</textarea>
      </div>
      <p id="workerIncidentalError" class="accessible-error" role="alert" data-validation-error></p>
    </div>
    <div class="modal-footer">
      <button type="button" class="btn btn-secondary" onclick="GDXApp.closeModal()">Hủy</button>
      <button type="submit" class="btn btn-primary" data-pending-action="${escapeHtml(incidentalAction(bk.booking_id))}">Lưu kê khai chi phí</button>
    </div>
  </form>
`;
}

export function saveIncidentalCost(bookingId, form) {
  if (!isCurrentForm(form)) return;
  return withPendingAction(incidentalAction(bookingId), "Đang lưu chi phí…", async () => {
    const feedback = form.querySelector("[data-validation-error]");
    setAccessibleError(feedback, "");
    const totalIncidental = Number(form.total_incidental.value);
    const incidentalSpecify = form.incidental_Specify.value;
    const res = await apiRequest(`/api/bookings/${encodeURIComponent(bookingId)}/incidental`, {
      method: "PATCH",
      body: JSON.stringify({
        total_incidental: totalIncidental,
        incidental_Specify: incidentalSpecify,
      }),
    });
    if (!res?.ok) {
      showRequestError(feedback, res?.error || "Không thể cập nhật chi phí vật tư phát sinh.");
      return;
    }
    const bk = (window.GDX_DB?.bookings || []).find((b) => String(b.booking_id) === String(bookingId));
    if (bk) {
      bk.total_incidental = res.booking?.total_incidental ?? totalIncidental;
      bk.total_amount = res.booking?.total_amount ?? bk.total_amount;
      bk.incidental_Specify = incidentalSpecify;
    }
    const showingForm = form.isConnected && form.closest("dialog")?.open;
    if (showingForm) closeModal();
    showToast("Đã cập nhật chi phí vật tư phát sinh!");
    if (showingForm) go(state.currentScreen, { bookingId });
  });
}

// 2.8: Nghiệm thu & Hoàn thành Ca làm
export function renderModal_2_8(el, params = {}) {
  const view = currentShiftView;
  const id = String(params.bookingId ?? "");
  if (!isOwnedShift(view, "in_progress") || view.id !== id) {
    el.innerHTML = `
      <div class="modal-header">
        <div class="modal-title">Nghiệm thu ca làm</div>
        <button type="button" class="btn btn-ghost btn-sm" onclick="GDXApp.closeModal()" aria-label="Đóng nghiệm thu ca làm">&times;</button>
      </div>
      <div class="modal-body"><p role="alert">Hãy mở ca đang thực hiện của bạn để nghiệm thu.</p></div>`;
    return;
  }

  const booking = view.booking;
  const incidental = Number(booking.total_incidental) || 0;
  const busy = pendingShiftRequests.has(id);
  el.innerHTML = `
    <div class="modal-header">
      <div class="modal-title">Nghiệm thu &amp; Hoàn thành Ca làm #${escapeHtml(shortCode(booking.booking_id))}</div>
      <button type="button" class="btn btn-ghost btn-sm" onclick="GDXApp.closeModal()" aria-label="Đóng nghiệm thu ca làm">&times;</button>
    </div>
    <div class="modal-body form-stack">
      <div class="panel-subtle form-stack" style="gap:8px;">
        <div class="slip-row">
          <span>Tiền công dịch vụ</span>
          <span class="slip-dots"></span>
          <strong class="num">${booking.total_amount == null ? "—" : formatMoney(Number(booking.total_amount) - incidental)}</strong>
        </div>
        <div class="slip-row">
          <span>Vật tư phát sinh</span>
          <span class="slip-dots"></span>
          <strong class="num">${formatMoney(incidental)}</strong>
        </div>
        <div class="slip-total">
          <strong>Tổng cộng nghiệm thu</strong>
          <span class="slip-total-price num">${booking.total_amount == null ? "—" : formatMoney(booking.total_amount)}</span>
        </div>
      </div>
      <p class="accessible-error" role="alert" data-shift-completion-error></p>
    </div>
    <div class="modal-footer">
      <button type="button" class="btn btn-secondary" onclick="GDXApp.closeModal()">Quay lại</button>
      <button type="button" class="btn btn-primary" data-shift-complete-id="${escapeHtml(id)}" aria-busy="${busy}" ${busy ? "disabled" : ""}>
        ${busy ? "Đang hoàn thành..." : "Xác nhận hoàn thành ca làm →"}
      </button>
    </div>`;
  el.querySelector("[data-shift-complete-id]").addEventListener("click", () => completeJobShift(booking.booking_id));
}

export function completeJobShift(bookingId) {
  return submitShiftAction(bookingId, "complete", "in_progress", "completed");
}

// 2.9: Báo cáo Sự cố / Hỗ trợ Đối tác (Drawer)
export function renderModal_2_9(el, params = {}) {
  const db = window.GDX_DB;
  const assigned = (db.bookings || []).filter(booking => sameId(booking.worker_id, state.activeWorkerId));
  const bk = params.bookingId == null ? assigned[0] : assigned.find(booking => sameId(booking.booking_id, params.bookingId));
  if (!bk) {
    el.innerHTML = `<div class="modal-body"><p role="status">Không tìm thấy đơn hàng được giao.</p>
      <button type="button" class="btn btn-secondary" onclick="GDXApp.closeModal()">Đóng</button></div>`;
    return;
  }

  el.innerHTML = `
  <div class="modal-header">
    <div>
      <div class="modal-title">2.9. Báo cáo Sự cố / Hỗ trợ Đối tác</div>
      <div class="field-hint">Bảng: support_tickets, bookings · Gửi khẩn cấp tới bộ phận điều phối</div>
    </div>
    <button type="button" class="btn btn-ghost btn-sm" onclick="GDXApp.closeModal()" aria-label="Đóng báo cáo sự cố">&times;</button>
  </div>
  <form onsubmit="event.preventDefault(); GDXApp.submitWorkerIncident(this);">
    <div class="modal-body form-stack">
      <div class="field-group">
        <label class="field-label" for="provIncBooking">Mã ca làm liên quan</label>
        <input type="text" id="provIncBooking" class="input num" value="#${shortCode(bk.booking_id)}" readonly>
        <input type="hidden" name="booking_id" value="${escapeHtml(bk.booking_id)}">
      </div>
      <div class="field-group">
        <label class="field-label" for="provIncSubject">Loại sự cố</label>
        <select id="provIncSubject" name="subject" class="select">
          <option value="Không liên lạc được với khách hàng">Không liên lạc được với khách hàng</option>
          <option value="Địa chỉ không chính xác / Khó tiếp cận">Địa chỉ không chính xác / Khó tiếp cận</option>
          <option value="Khách yêu cầu thay đổi phạm vi công việc">Khách yêu cầu thay đổi phạm vi công việc</option>
          <option value="Sự cố an toàn / Hỏng hóc thiết bị">Sự cố an toàn / Hỏng hóc thiết bị</option>
        </select>
      </div>
      <div class="field-group">
        <label class="field-label" for="provIncDesc">Mô tả chi tiết sự cố</label>
        <textarea id="provIncDesc" name="description" class="textarea" rows="4" placeholder="Mô tả tình huống cần điều phối viên hỗ trợ..." required></textarea>
        <p id="workerIncidentError" class="accessible-error" role="alert" data-validation-error></p>
      </div>
    </div>
    <div class="modal-footer">
      <button type="button" class="btn btn-secondary" onclick="GDXApp.closeModal()">Hủy</button>
      <button type="submit" class="btn btn-danger" data-pending-action="${escapeHtml(incidentAction(bk.booking_id))}">Gửi báo cáo sự cố</button>
    </div>
  </form>
`;
}

export function submitWorkerIncident(form) {
  if (!isCurrentForm(form) || !state.authToken) return;
  const { authToken, authSessionVersion } = state;
  return withPendingAction(incidentAction(form.booking_id.value), "Đang gửi báo cáo sự cố…", async () => {
    const feedback = form.querySelector("[data-validation-error]");
    setAccessibleError(feedback, "");
    const payload = {
      booking_id: form.booking_id.value,
      subject: form.subject.value,
      description: form.description.value,
    };
    const res = await apiRequest("/api/support-tickets", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    if (state.authToken !== authToken || state.authSessionVersion !== authSessionVersion) return;
    if (!res?.ok || !res.ticket) {
      showRequestError(feedback, res?.error || "Không thể gửi báo cáo sự cố. Vui lòng thử lại.");
      return;
    }
    (window.GDX_DB.support_tickets ??= []).unshift(res.ticket);
    if (form.isConnected && form.closest("dialog")?.open) closeModal();
    showToast("Đã gửi báo cáo sự cố tới bộ phận điều phối!");
  });
}

