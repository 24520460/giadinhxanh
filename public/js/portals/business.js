import { apiRequestWithResponse } from "../core/api.js";
import { escapeHtml, formatCccd, formatDateTime, formatMoney, inlineIdentifier, shortCode } from "../core/formatters.js";
import { go } from "../core/router.js";
import { canViewManagementPortal, getCurrentBusinessProfile, sameId, state } from "../core/state.js";
import { closeModal } from "../shared/modal.js";
import { Icons, applyPendingActions, isCurrentForm, setAccessibleError, showRequestError, showToast, withPendingAction } from "../shared/ui-utils.js";

// =====================================================================
// SCREEN RENDERERS: PHÂN HỆ 4 (BUSINESS PORTAL: 4.1 – 4.3)
// =====================================================================

export function getActiveBusinessProfile() {
  if (!canViewManagementPortal(4) || state.bootstrapScope !== "business") return null;
  return getCurrentBusinessProfile(window.GDX_DB.business_profiles || []);
}

function businessRows(rows, profile) {
  return profile ? (rows || []).filter((row) => sameId(row.business_id, profile.business_id)) : [];
}

function uniqueRows(rows, key) {
  return [...new Map(rows.filter(row => row[key] != null).map(row => [String(row[key]), row])).values()];
}

const bookingLabels = {
  pending: "Chờ xác nhận", confirmed: "Đã nhận việc", in_progress: "Đang thực hiện",
  completed: "Hoàn thành", cancelled: "Đã hủy", rejected: "Đã từ chối", auto_cancelled: "Hủy tự động"
};

function renderBusinessUnavailable(container, modal = false) {
  const status = state.bootstrapLoadStatus;
  const message = status === "loading"
    ? "Đang tải dữ liệu doanh nghiệp…"
    : status === "error"
      ? "Không thể tải dữ liệu doanh nghiệp. Vui lòng tải lại trang."
      : "Tài khoản này chưa có hồ sơ doanh nghiệp.";
  container.innerHTML = modal
    ? `<div class="modal-body"><p role="status">${message}</p><button type="button" class="btn btn-secondary" onclick="GDXApp.closeModal()">Đóng</button></div>`
    : `<div class="panel empty-state-card" role="status">${message}</div>`;
}

function staffServices(db, profile) {
  const owned = businessRows(db.services, profile);
  return state.isProduction && profile ? owned.concat((db.services || []).filter(service => service.business_id == null)) : owned;
}

function getSelectedBusinessServiceIds(form, profile) {
  const selected = new Set(Array.from(form.querySelectorAll('input[name="serviceIds"]:checked'), (field) => field.value));
  return staffServices(window.GDX_DB, profile)
    .filter((service) => selected.has(String(service.service_id)))
    .map((service) => service.service_id);
}

// 4.1: Tổng quan Công ty Đối tác & Đơn hàng
export function renderScreen_4_1(container) {
  const db = window.GDX_DB;
  const comp = getActiveBusinessProfile();
  if (!comp || state.bootstrapLoadStatus !== "loaded") return renderBusinessUnavailable(container);
  const myStaff = uniqueRows(businessRows(db.worker_profiles, comp), "worker_id");
  const activeStaff = myStaff.filter(worker => lookupWorkerUser(db, worker)?.is_active === true);
  const onlineStaff = activeStaff.filter(worker => worker.is_available_online === true).length;
  const verifiedStaff = myStaff.filter(worker => worker.verification_status === "verified").length;
  const myServices = uniqueRows(businessRows(db.services, comp), "service_id");
  const activeServices = myServices.filter(service => service.is_active === true).length;
  const myBookings = uniqueRows(db.bookings || [], "booking_id");
  const settled = myBookings.filter(booking => booking.status === "completed" && booking.payment_status === "paid");
  const revenue = settled.some(booking => booking.total_amount == null || !Number.isFinite(Number(booking.total_amount)))
    ? null
    : settled.reduce((sum, booking) => sum + Math.round(Number(booking.total_amount) * 100), 0) / 100;
  const statusCounts = new Map();
  for (const booking of myBookings) {
    const label = Object.hasOwn(bookingLabels, booking.status) ? bookingLabels[booking.status] : "Trạng thái khác";
    statusCounts.set(label, (statusCounts.get(label) || 0) + 1);
  }

  const getBookingPill = (status) => {
    switch (status) {
      case "in_progress":
        return { cls: "is-progress", dot: "●", text: "Đang thực hiện" };
      case "confirmed":
        return { cls: "is-progress", dot: "●", text: "Đã nhận việc" };
      case "pending":
        return { cls: "is-pending", dot: "●", text: "Chờ xác nhận" };
      case "completed":
        return { cls: "is-completed", dot: "✓", text: "Hoàn thành" };
      case "cancelled":
        return { cls: "is-cancelled", dot: "✕", text: "Đã hủy" };
      case "rejected":
      case "auto_cancelled":
        return { cls: "is-cancelled", dot: "✕", text: bookingLabels[status] };
      default:
        return { cls: "is-pending", dot: "●", text: "Trạng thái khác" };
    }
  };

  container.innerHTML = `
  <div class="v3-admin-page">
    <div class="v3-svc-admin-header">
      <div>
        <h1 class="v3-admin-title">${escapeHtml(comp.business_name)}</h1>
        <div class="field-hint num" style="margin-top:4px;">
          MST: <strong>${escapeHtml(comp.tax_code)}</strong> &middot; ${escapeHtml(comp.address || "")} &middot;
          <span style="color:var(--color-primary); font-weight:700;">${comp.verification_status === "verified" ? "&#10003; Đã xác minh" : escapeHtml(comp.verification_status)}</span>
        </div>
        <p class="field-hint">${state.isDemoSession ? "Phiên demo" : state.isProduction ? "Dữ liệu Supabase" : "Dữ liệu Local Store"}</p>
      </div>
      <div class="v3-svc-admin-actions">
        <button type="button" class="v3-svc-admin-btn-light" onclick="GDXApp.go('4.2')">Nhân viên (${myStaff.length})</button>
        <button type="button" class="v3-svc-admin-btn-dark" onclick="GDXApp.go('4.3')">Dịch vụ (${myServices.length})</button>
      </div>
    </div>

    <div class="v3-kpi-grid-4">
      <div class="v3-kpi-card is-clickable" onclick="GDXApp.go('4.2')">
        <div>
          <div class="v3-kpi-label">Nhân viên Thợ</div>
          <div class="v3-kpi-value num">${myStaff.length} người</div>
          <div class="v3-kpi-sub" data-staff-kpis>${activeStaff.length} hoạt động · ${onlineStaff} online</div>
          <div class="v3-kpi-sub" data-staff-verified>${verifiedStaff} đã xác minh KYC</div>
        </div>
      </div>

      <div class="v3-kpi-card is-clickable" onclick="GDXApp.go('4.3')">
        <div>
          <div class="v3-kpi-label">Dịch vụ Công ty</div>
          <div class="v3-kpi-value num">${myServices.length} gói</div>
          <div class="v3-kpi-sub" data-service-kpis>${activeServices} đang mở</div>
        </div>
      </div>

      <div class="v3-kpi-card">
        <div>
          <div class="v3-kpi-label">Đơn hàng tiếp nhận</div>
          <div class="v3-kpi-value num">${myBookings.length} đơn</div>
          <div class="v3-kpi-sub" data-business-booking-counts>${[...statusCounts].map(([label, count]) => `${label}: ${count}`).join(" · ")}</div>
        </div>
      </div>

      <div class="v3-kpi-card">
        <div>
          <div class="v3-kpi-label">Doanh thu ghi nhận</div>
          <div class="v3-kpi-value num" data-business-revenue>${revenue == null ? "Chưa có dữ liệu" : formatMoney(revenue)}</div>
          <div class="v3-kpi-sub">Đơn đã hoàn thành và đã thanh toán</div>
        </div>
      </div>
    </div>

    <section class="v3-admin-dispatch-panel">
      <div class="v3-admin-dispatch-head">
        <h2 class="v3-admin-dispatch-title">Đơn đặt lịch thuộc Công ty (${myBookings.length})</h2>
        <button type="button" class="btn btn-secondary btn-sm" data-pending-action="business-bookings:${state.authSessionVersion}"
          onclick="GDXApp.refreshBusinessBookings(this)">Cập nhật đơn hàng</button>
      </div>
      <p class="field-hint" role="status" data-business-booking-status></p>

      <div class="v3-dispatch-list">
        ${
          myBookings.length === 0
            ? `<div class="field-hint" style="text-align:center; padding:28px;">Chưa có đơn hàng nào thuộc Công ty.</div>`
            : myBookings
                .map((b) => {
                  const svc = (db.services || []).find(
                    (s) => sameId(s.service_id, b.service_id),
                  );
                  const prov = (db.worker_profiles || []).find(
                    (p) => sameId(p.worker_id, b.worker_id),
                  );
                  const provUser = prov
                    ? (db.users || []).find(
                        (u) => String(u.user_id) === String(prov.user_id),
                      )
                    : null;
                  const pill = getBookingPill(b.status);
                  return `
                <div class="v3-dispatch-row" style="grid-template-columns: 120px minmax(0, 1.5fr) 160px 130px;">
                  <div class="v3-dispatch-code num">#${shortCode(b.booking_id)}</div>
                  <div class="v3-dispatch-info">
                    <div class="v3-dispatch-svc">${escapeHtml(svc ? svc.title : `Dịch vụ #${b.service_id}`)}</div>
                    <div class="v3-dispatch-meta">
                      Thợ: ${escapeHtml(provUser ? provUser.full_name : b.worker_id ? `Thợ #${b.worker_id}` : "Chờ nhận")} &middot;
                      <span class="num">${formatDateTime(b.scheduled_time)}</span>
                    </div>
                  </div>
                  <div>
                    <span class="v3-booking-pill ${pill.cls}">
                      <span class="v3-booking-pill-icon" aria-hidden="true">${pill.dot}</span>
                      <span>${pill.text}</span>
                    </span>
                  </div>
                  <div class="v3-dispatch-amount num">${formatMoney(b.total_amount)}</div>
                </div>`;
                })
                .join("")
        }
      </div>
    </section>
  </div>
`;
}

// 4.2: Quản lý Nhân viên Thợ (Business Staff Management)
const staffFilters = {
  "": "Tất cả trạng thái", active: "Tài khoản hoạt động", locked: "Tài khoản đã khóa",
  online: "Đang online", offline: "Đang offline", pending: "KYC chờ duyệt", verified: "KYC đã xác minh",
  rejected: "KYC bị từ chối", banned: "KYC bị cấm"
};

const lookupWorkerUser = (db, worker) => (db.users || []).find(row => sameId(row.user_id, worker.user_id));

function businessStaffKey(workerId) {
  return `business-staff:${state.authSessionVersion}:${workerId ?? "create"}`;
}

function staffFeedback(key) {
  return `<p class="field-hint" role="alert" data-staff-error></p>
    <button type="button" class="btn btn-secondary btn-sm" data-staff-retry data-pending-action="${escapeHtml(key)}" hidden>Tải lại để xác nhận</button>`;
}

function businessStaffRows(comp) {
  const db = window.GDX_DB;
  const ownServices = staffServices(db, comp);
  const query = state.businessStaffFilter.trim().toLowerCase();
  const filter = state.businessStaffStatus;
  const matching = businessRows(db.worker_profiles, comp).map(worker => {
    const user = lookupWorkerUser(db, worker);
    const active = user?.is_active === true;
    return { worker, user, active, online: active && worker.is_available_online === true };
  }).filter(({ worker, user, active, online }) => {
    if (filter === "active" && !active || filter === "locked" && user?.is_active !== false ||
        filter === "online" && !online || filter === "offline" && online) return false;
    if (["pending", "verified", "rejected", "banned"].includes(filter) && worker.verification_status !== filter) return false;
    return !query || [user?.full_name, user?.phone_number, worker.id_card_number, worker.worker_id]
      .some(value => String(value ?? "").toLowerCase().includes(query));
  });
  return { count: matching.length, markup: matching.map(({ worker, user, active, online }) => {
    const assigned = ownServices.filter(service => (db.worker_services || []).some(row =>
      sameId(row.worker_id, worker.worker_id) && sameId(row.service_id, service.service_id)));
    const id = inlineIdentifier(worker.worker_id);
    const key = businessStaffKey(worker.worker_id);
    const verified = comp.verification_status === "verified";
    const canToggle = verified && (active || user?.can_business_unlock === true);
    const kycLabel = { pending: "Chờ duyệt", verified: "Đã xác minh", rejected: "Bị từ chối", banned: "Bị cấm" };
    return `<article class="v3-kyc-row" data-staff-id="${escapeHtml(worker.worker_id)}">
      <img src="${escapeHtml(worker.avatar_url || "/assets/worker-lan.jpg")}" alt="" class="v3-kyc-avatar" style="object-fit:cover;">
      <div class="v3-kyc-info">
        <div class="v3-kyc-name">${escapeHtml(user?.full_name || `Nhân viên #${shortCode(worker.worker_id)}`)}</div>
        <div class="v3-kyc-meta">
          SĐT ${escapeHtml(user?.phone_number || "—")} · CCCD ${escapeHtml(formatCccd(worker.id_card_number))}
        </div>
        <div class="v3-kyc-meta">${assigned.length
          ? assigned.map(service => escapeHtml(service.title) + (service.is_active ? "" : " (ngừng hoạt động)")).join(", ")
          : "Chưa phân công dịch vụ"}</div>
      </div>
      <div>
        <span class="v3-booking-pill ${active ? "is-completed" : "is-cancelled"}">${active ? "Đang hoạt động" : user ? "Đã khóa" : "Thiếu tài khoản"}</span>
        <p class="field-hint">KYC ${escapeHtml(kycLabel[worker.verification_status] || "Chưa rõ")} · ${online ? "Online" : "Offline"}</p>
      </div>
      <form class="v3-kyc-actions">
        <button type="button" class="v3-kyc-btn-light" onclick="GDXApp.openModal('4.4', {workerId: ${id}})">Phân công</button>
        ${canToggle ? `<button type="button" class="${active ? "v3-kyc-btn-danger" : "v3-kyc-btn-primary"}" data-staff-write
          data-pending-action="${escapeHtml(key)}" onclick="GDXApp.businessToggleWorkerBan(${id}, this.form)">${active ? "Khóa" : "Mở khóa"}</button>` : ""}
        ${!active && user && !user.can_business_unlock ? '<span class="field-hint">Cần Admin mở khóa</span>' : ""}
        ${staffFeedback(key)}
      </form>
    </article>`;
  }).join("") || `<div class="panel empty-state-card" style="border-radius:20px;">${query || filter
    ? "Không tìm thấy nhân viên phù hợp." : "Doanh nghiệp chưa có nhân viên."}</div>` };
}

export function renderScreen_4_2(container) {
  const comp = getActiveBusinessProfile();
  if (!comp || state.bootstrapLoadStatus !== "loaded") return renderBusinessUnavailable(container);
  const rows = businessStaffRows(comp);
  container.innerHTML = `<div class="v3-kyc-page">
    <div class="v3-svc-admin-header">
      <h1 class="v3-kyc-title">Đội ngũ Nhân viên Thợ (<span data-staff-count>${rows.count}</span>)</h1>
      <div class="v3-svc-admin-actions">
        <input type="search" id="businessStaffSearchInput" class="v3-profile-input" style="height:42px; width:280px; background:var(--color-surface);"
          value="${escapeHtml(state.businessStaffFilter)}" placeholder="Tìm theo tên, SĐT, CCCD…" aria-label="Tìm nhân viên"
          oninput="GDXApp.setBusinessStaffFilter(this.value)">
        <select class="select" aria-label="Lọc trạng thái nhân viên" onchange="GDXApp.setBusinessStaffStatus(this.value)">
          ${Object.entries(staffFilters).map(([id, label]) => `<option value="${id}" ${state.businessStaffStatus === id ? "selected" : ""}>${label}</option>`).join("")}
        </select>
        <button type="button" class="v3-svc-admin-btn-dark" onclick="GDXApp.openModal('4.4')">+ Thêm nhân viên Thợ</button>
      </div>
    </div>
    ${comp.verification_status !== "verified" ? `<p class="field-hint">${staffUnavailableMessage()}</p>` : ""}
    <div class="v3-kyc-list" data-staff-list>${rows.markup}</div>
  </div>`;
}

function refreshStaffRows() {
  const list = document.querySelector("[data-staff-list]");
  const comp = getActiveBusinessProfile();
  if (!list || !comp) return;
  const rows = businessStaffRows(comp);
  list.innerHTML = rows.markup;
  document.querySelector("[data-staff-count]").textContent = rows.count;
  applyPendingActions(list);
}

export function setBusinessStaffFilter(val) {
  state.businessStaffFilter = val || "";
  refreshStaffRows();
}

export function setBusinessStaffStatus(val) {
  state.businessStaffStatus = Object.hasOwn(staffFilters, val) ? val : "";
  refreshStaffRows();
}

function staffUnavailableMessage() {
  return "Doanh nghiệp cần được xác minh để quản lý nhân viên.";
}

export function businessToggleWorkerBan(workerId, form) {
  const comp = getActiveBusinessProfile();
  const db = window.GDX_DB;
  const worker = businessRows(db.worker_profiles, comp).find(row => sameId(row.worker_id, workerId));
  const user = worker && lookupWorkerUser(db, worker);
  if (!user) return;
  const next = !user.is_active;
  return mutateBusinessStaff(form, {
    workerId, method: "PATCH", endpoint: `/api/business/workers/${encodeURIComponent(workerId)}/toggle-ban`,
    payload: { expected_is_active: user.is_active, is_active: next },
    verify: receipt => receipt.is_active === next,
    confirm: ({ user: fresh, worker: saved }) => fresh.is_active === next && (next || saved.is_available_online === false),
    message: next ? "Đã mở khóa tài khoản nhân viên." : "Đã khóa tài khoản nhân viên."
  });
}


// 4.3: Quản lý Dịch vụ và Bảng giá
function businessServiceKey(serviceId) {
  return `business-service:${state.authSessionVersion}:${serviceId ?? "create"}`;
}

function safeServiceImage(url) {
  return typeof url === "string" && /^(?:https?:\/\/|\/(?!\/))/i.test(url)
    ? escapeHtml(url) : "/assets/cleaning-livingroom.jpg";
}

function serviceErrorControls() {
  return `<p class="field-hint" role="alert" data-service-error></p>
    <button type="button" class="btn btn-secondary btn-sm" data-service-retry hidden>Thử đọc lại</button>`;
}

function serviceRowsMarkup(db, comp) {
  const services = uniqueRows(businessRows(db.services, comp), "service_id");
  const { query, category, activity } = state.businessServiceFilters;
  const filtered = services.filter(service => {
    const categoryRow = (db.service_categories || []).find(row => sameId(row.category_id, service.category_id));
    const text = [service.title, service.description, categoryRow?.category_name || categoryRow?.name].join(" ").toLowerCase();
    return text.includes(query.trim().toLowerCase()) && (!category || sameId(category, service.category_id)) &&
      (!activity || (service.is_active === true) === (activity === "active"));
  });
  if (!filtered.length) return `<p class="panel empty-state-card" role="status">${services.length
    ? "Không có dịch vụ khớp bộ lọc." : "Công ty chưa tạo dịch vụ nào."}</p>`;

  const canWrite = comp.verification_status === "verified";
  return filtered.map(service => {
    const category = (db.service_categories || []).find(row => sameId(row.category_id, service.category_id));
    const assigned = new Set((db.worker_services || []).filter(row => sameId(row.service_id, service.service_id))
      .map(row => String(row.worker_id))).size;
    const unit = service.pricing_type === "hourly" ? "/giờ" : "/lần";
    return `<article class="v3-svc-admin-row" data-service-id="${escapeHtml(service.service_id)}"
        style="grid-template-columns: 112px minmax(0, 1fr) auto auto;">
      <img src="${safeServiceImage(service.image_url)}" alt="" class="v3-svc-admin-thumb">
      <div class="v3-svc-admin-info">
        <div class="v3-svc-admin-name">${escapeHtml(service.title)}</div>
        <div class="v3-svc-admin-price num">
          ${formatMoney(service.price)}${unit} · ${escapeHtml(service.estimated_duration ?? service.duration_minutes)} phút
          · ${escapeHtml(category?.category_name || category?.name || "Chưa rõ danh mục")}
          · ${assigned} Worker
        </div>
        ${service.description ? `<p class="field-hint">${escapeHtml(service.description)}</p>` : ""}
      </div>
      <form onsubmit="event.preventDefault(); GDXApp.businessToggleService(${inlineIdentifier(service.service_id)}, this)">
        <button type="submit" class="v3-booking-pill ${service.is_active ? "is-completed" : "is-cancelled"}"
          aria-label="${service.is_active ? "Tắt dịch vụ" : "Bật dịch vụ"}" data-service-write
          data-pending-action="${businessServiceKey(service.service_id)}" ${canWrite ? "" : "disabled"}>
          ${service.is_active ? "Đang mở" : "Tạm ẩn"}
        </button>
        ${serviceErrorControls()}
      </form>
      <button type="button" class="v3-svc-admin-edit-btn" onclick="GDXApp.openModal('4.5', {serviceId: ${inlineIdentifier(service.service_id)}})">
        Chỉnh sửa
      </button>
    </article>`;
  }).join("");
}

export function renderScreen_4_3(container) {
  const db = window.GDX_DB;
  const comp = getActiveBusinessProfile();
  if (!comp || state.bootstrapLoadStatus !== "loaded") return renderBusinessUnavailable(container);
  const filters = state.businessServiceFilters;
  const categories = new Set(businessRows(db.services, comp).map(row => String(row.category_id)));
  container.innerHTML = `<div class="v3-svc-admin-page">
    <div class="v3-svc-admin-header">
      <h1 class="v3-svc-admin-title">Dịch vụ &amp; Bảng giá (${escapeHtml(comp.business_name)})</h1>
      <button type="button" class="v3-svc-admin-btn-dark" onclick="GDXApp.openModal('4.5')">+ Tạo dịch vụ mới</button>
    </div>
    <div class="v3-svc-admin-actions">
      <input type="search" class="input" aria-label="Tìm dịch vụ" placeholder="Tên hoặc mô tả dịch vụ"
        value="${escapeHtml(filters.query)}" oninput="GDXApp.setBusinessServiceFilter('query', this.value)">
      <select class="select" aria-label="Lọc danh mục" onchange="GDXApp.setBusinessServiceFilter('category', this.value)">
        <option value="">Mọi danh mục</option>
        ${(db.service_categories || []).filter(row => categories.has(String(row.category_id))).map(row =>
          `<option value="${escapeHtml(row.category_id)}" ${sameId(row.category_id, filters.category) ? "selected" : ""}>${escapeHtml(row.category_name || row.name)}</option>`
        ).join("")}
      </select>
      <select class="select" aria-label="Lọc trạng thái dịch vụ" onchange="GDXApp.setBusinessServiceFilter('activity', this.value)">
        <option value="">Mọi trạng thái</option>
        <option value="active" ${filters.activity === "active" ? "selected" : ""}>Đang mở</option>
        <option value="inactive" ${filters.activity === "inactive" ? "selected" : ""}>Tạm ẩn</option>
      </select>
    </div>
    ${comp.verification_status === "verified" ? "" : '<p class="field-hint">Doanh nghiệp cần được xác minh để quản lý dịch vụ.</p>'}
    <div class="v3-svc-admin-list" data-business-services>${serviceRowsMarkup(db, comp)}</div>
  </div>`;
}

export function setBusinessServiceFilter(name, value) {
  if (!Object.hasOwn(state.businessServiceFilters, name)) return;
  state.businessServiceFilters[name] = value;
  const list = document.querySelector("[data-business-services]");
  const comp = getActiveBusinessProfile();
  if (!list || !comp) return;
  list.innerHTML = serviceRowsMarkup(window.GDX_DB, comp);
  applyPendingActions(list);
}

export function businessToggleService(serviceId, form) {
  const service = businessRows(window.GDX_DB.services, getActiveBusinessProfile())
    .find(row => sameId(row.service_id, serviceId));
  if (!service) return;
  const is_active = !service.is_active;
  return mutateBusinessService(form, {
    id: serviceId,
    endpoint: `/api/business/services/${encodeURIComponent(serviceId)}/toggle`,
    method: "PATCH", payload: { is_active, expected_is_active: service.is_active, expected_updated_at: service.updated_at ?? null },
    verify: receipt => receipt.service.is_active === is_active,
    message: is_active ? "Đã mở bán dịch vụ." : "Đã tạm ẩn dịch vụ."
  });
}


// 4.4: Thêm nhân viên Thợ / Phân công dịch vụ (Business Modal)
function renderStaffServiceOptions(services, assigned = []) {
  return services.map(service => {
    const selected = assigned.some(id => sameId(id, service.service_id));
    return `<label class="choice-card">
      <input type="checkbox" name="serviceIds" value="${escapeHtml(service.service_id)}"
        ${selected ? "checked" : ""} ${!selected && service.is_active !== true ? "disabled" : ""}>
      <div><strong>${escapeHtml(service.title)}</strong>
        <div class="field-hint">${service.is_active === true ? formatMoney(service.price) : "Đã ngừng hoạt động"}</div>
      </div>
    </label>`;
  }).join("") || '<p class="field-hint">Doanh nghiệp chưa có dịch vụ để phân công.</p>';
}

function staffHeading(title) {
  return `<div class="modal-header"><h2 class="modal-title">${escapeHtml(title)}</h2>
    <button type="button" class="btn btn-ghost btn-sm" onclick="GDXApp.closeModal()" aria-label="Đóng">✕</button></div>`;
}

function staffFooter(key, submitText, canWrite) {
  return `<div class="modal-footer">
    <button type="button" class="btn btn-secondary" onclick="GDXApp.closeModal()">Hủy</button>
    <button type="submit" class="btn btn-primary" data-staff-write data-pending-action="${escapeHtml(key)}"
      ${canWrite ? "" : "disabled"}>${submitText}</button>
  </div>`;
}

export function renderModal_4_4(el, { workerId } = {}) {
  const db = window.GDX_DB;
  const comp = getActiveBusinessProfile();
  if (!comp || state.bootstrapLoadStatus !== "loaded") return renderBusinessUnavailable(el, true);
  const services = staffServices(db, comp);
  const key = businessStaffKey(workerId);
  const canWrite = comp.verification_status === "verified";
  const blocked = canWrite ? "" : `<p class="field-hint">${staffUnavailableMessage()}</p>`;
  if (workerId != null) {
    const worker = businessRows(db.worker_profiles, comp).find(row => sameId(row.worker_id, workerId));
    if (!worker) {
      el.innerHTML = `${staffHeading("Nhân viên")}<p class="modal-body" role="alert">Không tìm thấy nhân viên thuộc doanh nghiệp.</p>`;
      return;
    }
    const user = lookupWorkerUser(db, worker);
    const assigned = services.filter(service => (db.worker_services || []).some(row =>
      sameId(row.worker_id, workerId) && sameId(row.service_id, service.service_id))).map(row => row.service_id);
    el.innerHTML = `${staffHeading(`Phân công dịch vụ cho ${user?.full_name || shortCode(workerId)}`)}
      <form data-expected-services="${escapeHtml(JSON.stringify(assigned))}"
        onsubmit="event.preventDefault(); GDXApp.businessUpdateWorkerServices(${inlineIdentifier(workerId)}, this);">
        <div class="modal-body form-stack">
          ${blocked}
          <div class="choice-grid-2">${renderStaffServiceOptions(services, assigned)}</div>
          ${staffFeedback(key)}
        </div>
        ${staffFooter(key, "Lưu phân công dịch vụ", canWrite)}
      </form>`;
    return;
  }
  const ward = (db.ward || []).find(row => sameId(row.ward_id, comp.ward_id) && row.active !== false);
  el.innerHTML = `${staffHeading("Thêm nhân viên thợ")}
    <form onsubmit="event.preventDefault(); GDXApp.businessAddWorker(this);">
      <div class="modal-body form-stack">
        ${blocked}
        <div class="form-row-2">
          <div class="field-group">
            <label class="field-label" for="cpProvName">Họ và tên nhân viên</label>
            <input type="text" id="cpProvName" name="full_name" class="input" maxlength="160" autocomplete="name" required>
          </div>
          <div class="field-group">
            <label class="field-label" for="cpProvPhone">Số điện thoại đăng nhập</label>
            <input type="tel" id="cpProvPhone" name="phone_number" class="input" inputmode="numeric" autocomplete="tel" required>
          </div>
        </div>
        <div class="form-row-2">
          <div class="field-group">
            <label class="field-label" for="cpProvEmail">Email (tùy chọn)</label>
            <input type="email" id="cpProvEmail" name="email" class="input" maxlength="254" autocomplete="email">
          </div>
          <div class="field-group">
            <label class="field-label" for="cpProvPass">Mật khẩu khởi tạo</label>
            <div class="pw-input-wrap">
              <input type="password" id="cpProvPass" name="password" class="input" minlength="6" maxlength="128" autocomplete="new-password" required>
              <button type="button" class="btn-toggle-pw" onclick="GDXApp.togglePasswordVisibility('cpProvPass', this)" aria-label="Hiển thị mật khẩu">${Icons.eye()}</button>
            </div>
          </div>
        </div>
        <div class="field-group">
          <label class="field-label" for="cpProvCccd">Số CCCD</label>
          <input type="text" id="cpProvCccd" name="id_card_number" class="input" inputmode="numeric" pattern="[0-9]{12}" required>
        </div>
        <div class="field-group">
          <label class="field-label" for="cpProvInfo">Kinh nghiệm chuyên môn</label>
          <textarea id="cpProvInfo" name="info" class="textarea" rows="2" maxlength="2000"></textarea>
        </div>
        <div class="field-group">
          <p class="field-hint">Khu vực ban đầu · ${escapeHtml(ward?.name || "Chưa có khu vực")}</p>
          <span class="field-label">Phân công dịch vụ</span>
          <div class="choice-grid-2">${renderStaffServiceOptions(services)}</div>
        </div>
        ${staffFeedback(key)}
      </div>
      ${staffFooter(key, "Tạo hồ sơ thợ", canWrite)}
    </form>`;
}

function matchingIds(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b)) return false;
  const left = new Set(a.map(String));
  const right = new Set(b.map(String));
  return left.size === right.size && [...left].every(id => right.has(id));
}

function businessSession() {
  return { token: state.authToken, version: state.authSessionVersion, businessId: getActiveBusinessProfile()?.business_id };
}

function currentBusinessSession(session) {
  return state.authToken === session.token && state.authSessionVersion === session.version &&
    sameId(getActiveBusinessProfile()?.business_id, session.businessId);
}

async function readBusinessScope(session) {
  const { response, data } = await apiRequestWithResponse("/api/bootstrap?scope=business", { cache: "no-store" });
  const db = data?.db;
  const belongs = db?.business_profiles?.some(row => sameId(row.business_id, session.businessId));
  if (!response?.ok || data?.ok !== true || data.scope !== "business" || !belongs) {
    return { error: data?.error || "Không thể tải dữ liệu doanh nghiệp từ máy chủ." };
  }
  return { db };
}

export function refreshBusinessBookings(button) {
  const session = businessSession();
  const status = document.querySelector("[data-business-booking-status]");
  return withPendingAction(button.dataset.pendingAction, "Đang tải đơn hàng…", async () => {
    if (status) status.textContent = "";
    const { db, error } = await readBusinessScope(session);
    if (!currentBusinessSession(session)) return;
    if (!Array.isArray(db?.bookings)) {
      if (status?.isConnected) status.textContent = error || "Không thể tải dữ liệu đơn hàng.";
      return;
    }
    window.GDX_DB.bookings = db.bookings;
    if (state.currentScreen === "4.1") go("4.1");
  });
}

async function readStaffConfirmation(session, workerId) {
  const { db, error } = await readBusinessScope(session);
  if (error) return { error };
  const worker = db.worker_profiles?.find(row => sameId(row.worker_id, workerId) && sameId(row.business_id, session.businessId));
  const user = worker && lookupWorkerUser(db, worker);
  if (!user || !Array.isArray(db.worker_services) || !Array.isArray(db.worker_areas)) {
    return { error: "Chưa xác nhận được hồ sơ và phân công từ máy chủ." };
  }
  return { worker, user, links: db.worker_services.filter(row => sameId(row.worker_id, workerId)),
    areas: db.worker_areas.filter(row => sameId(row.worker_id, workerId)) };
}

function applyStaffConfirmation({ worker, user, links, areas }) {
  const db = window.GDX_DB;
  db.worker_profiles = [...db.worker_profiles.filter(row => !sameId(row.worker_id, worker.worker_id)), worker];
  db.users = [...db.users.filter(row => !sameId(row.user_id, user.user_id)), user];
  db.worker_services = [...db.worker_services.filter(row => !sameId(row.worker_id, worker.worker_id)), ...links];
  db.worker_areas = [...(db.worker_areas || []).filter(row => !sameId(row.worker_id, worker.worker_id)), ...areas];
  if (state.currentScreen === "4.2") refreshStaffRows();
  if (state.currentScreen === "4.1") go("4.1");
}

function mutateBusinessStaff(form, action) {
  return mutateBusinessResource(form, {
    ...action, key: businessStaffKey(action.workerId), controls: "staff",
    id: action.workerId, entity: "worker_profile", idKey: "worker_id",
    read: readStaffConfirmation, apply: applyStaffConfirmation,
    clearDraft: action.method === "POST" && (() => { form.elements.password.value = ""; })
  });
}

function mutateBusinessResource(form, action) {
  const session = businessSession();
  if (session.businessId == null || !session.token || !isCurrentForm(form) || form.dataset.businessConfirmation) return;
  const { key, controls } = action;
  const errorRegion = form.querySelector(`[data-${controls}-error]`);
  const retry = form.querySelector(`[data-${controls}-retry]`);
  const writeError = message => { if (isCurrentForm(form)) showRequestError(errorRegion, message); };
  return withPendingAction(key, "Đang xử lý…", async () => {
    setAccessibleError(errorRegion, "");
    const { response, data } = await apiRequestWithResponse(action.endpoint, {
      method: action.method, body: JSON.stringify(action.payload)
    });
    if (!currentBusinessSession(session)) return;
    const validWrite = response?.ok && data?.ok === true;
    if (!validWrite && data?.write_applied !== true) {
      writeError(data?.error || "Không thể lưu thay đổi.");
      return;
    }
    // The write was acknowledged, so retry may only read.
    form.dataset.businessConfirmation = "true";
    if (action.clearDraft) action.clearDraft();
    form.querySelectorAll(`[data-${controls}-write]`).forEach(button => { button.hidden = true; });
    const warning = !validWrite ? data.error || "Đã lưu thay đổi nhưng chưa hoàn tất các bước sau khi ghi." : "";
    const entity = data[action.entity];
    const id = entity?.[action.idKey];
    const valid = id != null && (action.id == null || sameId(action.id, id)) &&
      sameId(entity.business_id, session.businessId) && action.verify(data);
    const confirm = async () => {
      const result = valid ? await action.read(session, id)
        : { error: "Phản hồi lưu thiếu thông tin để đối chiếu. Vui lòng tải lại danh sách." };
      if (!currentBusinessSession(session)) return;
      if (result.error || !action.confirm(result, data)) {
        if (valid && isCurrentForm(form)) retry.hidden = false;
        writeError([warning, "Đã ghi nhưng chưa xác nhận được dữ liệu.",
          result.error || "Dữ liệu đọc lại chưa khớp."].filter(Boolean).join(" "));
        return;
      }
      const visible = isCurrentForm(form);
      retry.hidden = true;
      action.apply(result);
      if (visible && warning) {
        writeError(warning);
        if (!isCurrentForm(form)) showToast(warning, { error: true });
        return;
      }
      if (visible && action.close && isCurrentForm(form)) void closeModal();
      if (visible) showToast(action.message);
    };
    retry.onclick = () => withPendingAction(key, "Đang xác nhận…", confirm);
    await confirm();
  });
}

export function businessAddWorker(form) {
  const comp = getActiveBusinessProfile();
  if (!comp || !isCurrentForm(form)) return;
  const fields = form.elements;
  return mutateBusinessStaff(form, {
    method: "POST", endpoint: "/api/business/workers", close: true,
    payload: {
      full_name: fields.full_name.value.trim(), phone_number: fields.phone_number.value.trim(), email: fields.email.value.trim(),
      password: fields.password.value, id_card_number: fields.id_card_number.value.trim(), info: fields.info.value.trim(),
      service_ids: getSelectedBusinessServiceIds(form, comp)
    },
    verify: receipt => sameId(receipt.user?.user_id, receipt.worker_profile.user_id) &&
      Array.isArray(receipt.service_ids) && Array.isArray(receipt.ward_ids),
    confirm: ({ worker, user, links, areas }, receipt) => sameId(user.user_id, receipt.user.user_id) &&
      worker.verification_status === receipt.worker_profile.verification_status &&
      worker.is_available_online === receipt.worker_profile.is_available_online && user.is_active === receipt.user.is_active &&
      matchingIds(links.map(row => row.service_id), receipt.service_ids) &&
      matchingIds(areas.map(row => row.ward_id), receipt.ward_ids),
    message: state.isProduction ? "Đã lưu tài khoản nhân viên." : "Đã tạo nhân viên. Hồ sơ đang chờ Admin xét duyệt."
  });
}

export function businessUpdateWorkerServices(workerId, form) {
  const comp = getActiveBusinessProfile();
  if (!comp || !isCurrentForm(form)) return;
  const serviceIds = getSelectedBusinessServiceIds(form, comp);
  return mutateBusinessStaff(form, {
    workerId, method: "PUT", endpoint: `/api/business/workers/${encodeURIComponent(workerId)}/services`, close: true,
    payload: { expected_service_ids: JSON.parse(form.dataset.expectedServices), service_ids: serviceIds },
    verify: receipt => matchingIds(receipt.service_ids, serviceIds),
    confirm: ({ links }, receipt) => matchingIds(links.map(row => row.service_id), receipt.service_ids),
    message: "Đã lưu phân công dịch vụ."
  });
}


// 4.5: Thêm / Chỉnh sửa Dịch vụ Công ty (Business Modal)
export function renderModal_4_5(el, { serviceId } = {}) {
  const comp = getActiveBusinessProfile();
  if (!comp || state.bootstrapLoadStatus !== "loaded") return renderBusinessUnavailable(el, true);
  if (serviceId == null) return renderBusinessServiceForm(el, comp, window.GDX_DB.service_categories);
  const preview = businessRows(window.GDX_DB.services, comp).find(row => sameId(row.service_id, serviceId));
  if (!preview) return renderBusinessUnavailable(el, true);
  renderBusinessServiceForm(el, comp, window.GDX_DB.service_categories, preview);
  const form = el.querySelector("form");
  const markEditing = () => { form.dataset.serviceEditing = "true"; };
  form.addEventListener("input", markEditing, { once: true });
  form.addEventListener("submit", markEditing, { once: true });
  const session = businessSession();
  void readBusinessScope(session).then(({ db, error }) => {
    if (!currentBusinessSession(session) || !isCurrentForm(form) || form.dataset.serviceEditing) return;
    const editing = businessRows(db?.services, comp).find(row => sameId(row.service_id, serviceId));
    if (!editing) {
      setAccessibleError(form.querySelector("[data-service-error]"), error || "Không tìm thấy dịch vụ của doanh nghiệp.");
      return;
    }
    if (editing.updated_at === preview.updated_at && (editing.image_url || "") === (preview.image_url || "")) return;
    renderBusinessServiceForm(el, comp, db.service_categories, editing);
    applyPendingActions(el);
  });
}

function renderBusinessServiceForm(el, comp, categories = [], editing = null) {
  const serviceId = editing?.service_id;
  const canWrite = comp.verification_status === "verified";
  const options = categories.filter(row => row.status !== false || sameId(row.category_id, editing?.category_id));
  el.innerHTML = `${staffHeading(editing ? "Chỉnh sửa dịch vụ" : "Tạo dịch vụ mới")}
    <form data-service-version="${escapeHtml(editing?.updated_at || "")}"
      onsubmit="event.preventDefault(); GDXApp.businessSaveService(${inlineIdentifier(serviceId)}, this);">
      <div class="modal-body form-stack">
        <div class="field-group">
          <label class="field-label" for="cpSvcTitle">Tên gói dịch vụ</label>
          <input type="text" id="cpSvcTitle" name="title" class="input" value="${escapeHtml(editing?.title || "")}" maxlength="200" required>
        </div>
        <div class="form-row-2">
          <div class="field-group">
            <label class="field-label" for="cpSvcCat">Danh mục</label>
            <select id="cpSvcCat" name="category_id" class="select" required>
              <option value="">Chọn danh mục</option>
              ${options.map(row => `<option value="${escapeHtml(row.category_id)}"
                ${sameId(editing?.category_id, row.category_id) ? "selected" : ""}>${escapeHtml(row.category_name || row.name)}${row.status === false ? " (ngừng hoạt động)" : ""}</option>`).join("")}
            </select>
          </div>
          <div class="field-group">
            <label class="field-label" for="cpSvcType">Cách tính giá</label>
            <select id="cpSvcType" name="pricing_type" class="select" required>
              <option value="">Chọn cách tính</option>
              <option value="hourly" ${editing?.pricing_type === "hourly" ? "selected" : ""}>Theo giờ</option>
              <option value="fixed" ${editing?.pricing_type === "fixed" ? "selected" : ""}>Trọn gói</option>
            </select>
          </div>
        </div>
        <div class="form-row-2">
          <div class="field-group">
            <label class="field-label" for="cpSvcPrice">Đơn giá (VNĐ)</label>
            <input type="number" id="cpSvcPrice" name="price" class="input num" value="${escapeHtml(String(editing?.price ?? ""))}"
              min="0" max="999999999999.99" step="0.01" required>
          </div>
          <div class="field-group">
            <label class="field-label" for="cpSvcDur">Thời lượng ước tính (phút)</label>
            <input type="number" id="cpSvcDur" name="estimated_duration" class="input num"
              value="${escapeHtml(editing?.estimated_duration ?? editing?.duration_minutes ?? "")}" min="1" max="2147483647" step="1" required>
          </div>
        </div>
        <div class="field-group">
          <label class="field-label" for="cpSvcDesc">Mô tả chi tiết</label>
          <textarea id="cpSvcDesc" name="description" class="textarea" rows="2" maxlength="4000">${escapeHtml(editing?.description || "")}</textarea>
        </div>
        <div class="field-group">
          <label class="field-label" for="cpSvcImage">Đường dẫn ảnh</label>
          <input type="text" id="cpSvcImage" name="image_url" class="input" maxlength="2048" value="${escapeHtml(editing?.image_url || "")}">
        </div>
        ${editing ? "" : '<label><input type="checkbox" name="is_active" checked> Mở bán khi tạo</label>'}
        ${canWrite ? "" : '<p class="field-hint">Doanh nghiệp cần được xác minh để quản lý dịch vụ.</p>'}
        ${serviceErrorControls()}
      </div>
      <div class="modal-footer">
        <button type="button" class="btn btn-secondary" onclick="GDXApp.closeModal()">Hủy</button>
        <button type="submit" class="btn btn-primary" data-service-write
          data-pending-action="${businessServiceKey(serviceId)}" ${canWrite ? "" : "disabled"}>Lưu dịch vụ Công ty</button>
      </div>
    </form>`;
}

async function readBusinessService(session, serviceId) {
  const { db, error } = await readBusinessScope(session);
  if (error) return { error };
  const service = (db.services || []).find(row => sameId(row.service_id, serviceId) && sameId(row.business_id, session.businessId));
  return service ? { service } : { error: "Chưa xác nhận được dịch vụ từ máy chủ." };
}

function applyBusinessService({ service }) {
  const db = window.GDX_DB;
  const existing = db.services.some(row => sameId(row.service_id, service.service_id));
  db.services = existing
    ? db.services.map(row => sameId(row.service_id, service.service_id) ? service : row)
    : [...db.services, service];
  if (["4.1", "4.3"].includes(state.currentScreen)) go(state.currentScreen);
}

function mutateBusinessService(form, action) {
  return mutateBusinessResource(form, {
    ...action, key: businessServiceKey(action.id), controls: "service",
    entity: "service", idKey: "service_id", read: readBusinessService, apply: applyBusinessService,
    confirm: ({ service }, receipt) => service.updated_at === receipt.service.updated_at &&
      service.is_active === receipt.service.is_active
  });
}

export function businessSaveService(serviceId, form) {
  if (!isCurrentForm(form)) return;
  const fields = form.elements;
  const edit = serviceId != null;
  const payload = {
    title: fields.title.value.trim(), category_id: fields.category_id.value, pricing_type: fields.pricing_type.value,
    price: fields.price.value, estimated_duration: fields.estimated_duration.value, description: fields.description.value.trim()
  };
  if (fields.image_url.value !== fields.image_url.defaultValue) payload.image_url = fields.image_url.value.trim();
  if (edit) payload.expected_updated_at = form.dataset.serviceVersion || null;
  else payload.is_active = fields.is_active.checked;
  return mutateBusinessService(form, {
    id: serviceId, method: edit ? "PUT" : "POST", close: true,
    endpoint: edit ? `/api/business/services/${encodeURIComponent(serviceId)}` : "/api/business/services",
    payload, verify: ({ service }) => service.title === payload.title && sameId(service.category_id, payload.category_id) &&
      Number(service.price) === Number(payload.price) && Number(service.estimated_duration) === Number(payload.estimated_duration) &&
      service.pricing_type === payload.pricing_type && service.description === payload.description &&
      (edit || service.is_active === payload.is_active),
    message: "Đã lưu dịch vụ của Công ty."
  });
}
