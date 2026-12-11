import { apiRequestWithResponse } from "../core/api.js";
import { formatDateTime, formatMoney, formatStatusLabel, inlineIdentifier, priorityBadge, shortCode, escapeHtml } from "../core/formatters.js";
import { go } from "../core/router.js";
import { canViewManagementPortal, sameId, state } from "../core/state.js";
import { closeModal, openModal } from "../shared/modal.js";
import { Icons, applyPendingActions, isCurrentForm, setAccessibleError, showRequestError, showToast, withPendingAction } from "../shared/ui-utils.js";

// =====================================================================
// SCREEN RENDERERS: PHÂN HỆ 3 (ADMIN PORTAL: 3.1 – 3.4)
// =====================================================================

// 3.1: Tổng quan Vận hành & Điều phối Đơn hàng
const dispatchStatuses = ["pending", "confirmed", "in_progress", "completed", "cancelled", "rejected", "auto_cancelled"];

function bookingParties(db, booking) {
  const customer = db.customer_profiles.find((row) => sameId(row.customer_id, booking.customer_id));
  const worker = db.worker_profiles.find((row) => sameId(row.worker_id, booking.worker_id));
  const businessId = booking.business_id;
  const business = db.business_profiles.find((row) => sameId(row.business_id, businessId));
  const service = db.services.find((row) => sameId(row.service_id, booking.service_id));
  const userName = (profile) => db.users.find((row) => sameId(row.user_id, profile?.user_id))?.full_name;
  return {
    customer: userName(customer) || (booking.customer_id != null ? `Khách #${booking.customer_id}` : "—"),
    worker: userName(worker) || (booking.worker_id != null ? `Thợ #${booking.worker_id}` : "Chưa gán thợ"),
    business: business?.business_name || (businessId != null ? `Công ty #${businessId}` : "—"),
    service: service?.title || (booking.service_id != null ? `Dịch vụ #${booking.service_id}` : "—")
  };
}

function dispatchSearchValue(value) {
  return String(value ?? "").toLocaleLowerCase("vi").normalize("NFD").replace(/\p{Diacritic}/gu, "").replace(/đ/g, "d").trim();
}

export function renderScreen_3_1(container) {
  if (state.bootstrapLoadStatus !== "loaded") {
    const failed = state.bootstrapLoadStatus === "error";
    container.innerHTML = `<div class="panel empty-state-card" role="${failed ? "alert" : "status"}">${failed ? "Không thể tải dữ liệu điều phối. Vui lòng tải lại trang." : "Đang tải dữ liệu điều phối…"}</div>`;
    return;
  }
  const db = window.GDX_DB;
  const bookings = db.bookings;
  const counts = new Map();
  for (const booking of bookings) counts.set(booking.status, (counts.get(booking.status) || 0) + 1);
  const totalRevenue = bookings.filter((row) => row.payment_status === "paid")
    .reduce((sum, row) => sum + Number(row.total_amount || 0), 0);
  const pendingKyc = [...db.worker_profiles, ...db.business_profiles].filter((row) => row.verification_status === "pending").length;
  const openTickets = db.support_tickets.filter((row) => !["resolved", "closed"].includes(row.status)).length;

  container.innerHTML = `
    <div class="v3-admin-page">
      <h1 class="v3-admin-title">Trung tâm Điều phối &amp; Vận hành</h1>
      <div class="v3-kpi-grid-4">
        <div class="v3-kpi-card"><div><div class="v3-kpi-label">Doanh thu đã thu</div><div class="v3-kpi-value num">${formatMoney(totalRevenue)}</div></div></div>
        <div class="v3-kpi-card"><div><div class="v3-kpi-label">Tổng đơn đặt lịch</div><div class="v3-kpi-value num">${bookings.length} đơn</div></div></div>
        <button type="button" class="v3-kpi-card is-clickable" onclick="GDXApp.go('3.3')"><span><span class="v3-kpi-label">Hồ sơ chờ KYC</span><span class="v3-kpi-value num" style="display:block">${pendingKyc} hồ sơ</span></span></button>
        <button type="button" class="v3-kpi-card is-clickable" onclick="GDXApp.go('3.4')"><span><span class="v3-kpi-label">Phiếu hỗ trợ mở</span><span class="v3-kpi-value num" style="display:block">${openTickets} phiếu</span></span></button>
      </div>
      <section class="v3-admin-dispatch-panel">
        <div class="v3-admin-dispatch-head" style="flex-wrap:wrap">
          <h2 class="v3-admin-dispatch-title">Điều phối lịch hẹn</h2>
          <input type="search" id="adminDispatchSearch" class="v3-profile-input" style="width:min(100%, 280px)" aria-label="Tìm đơn theo mã, khách, thợ, công ty hoặc dịch vụ" placeholder="Tìm đơn hàng" value="${escapeHtml(state.adminDispatchSearch)}" oninput="GDXApp.setAdminDispatchSearch(this)">
          <div class="v3-appointments-filters" style="flex-wrap:wrap">
            ${["all", ...dispatchStatuses].map((status) => {
              const active = state.adminDispatchFilter === status;
              const label = status === "all" ? "Tất cả" : formatStatusLabel(status);
              return `<button type="button" class="v3-appt-filter-pill ${active ? "is-active" : ""}" aria-pressed="${active}" onclick="GDXApp.setAdminDispatchFilter('${status}')">${escapeHtml(label)} (${status === "all" ? bookings.length : counts.get(status) || 0})</button>`;
            }).join("")}
          </div>
        </div>
        <div class="v3-dispatch-list">${renderAdminDispatchRows(db)}</div>
      </section>
    </div>`;
}

export function setAdminDispatchFilter(filter) {
  if (filter !== "all" && !dispatchStatuses.includes(filter)) return;
  state.adminDispatchFilter = filter;
  go("3.1");
}

function renderAdminDispatchRows(db) {
  const query = dispatchSearchValue(state.adminDispatchSearch);
  const rows = db.bookings.filter((booking) => state.adminDispatchFilter === "all" || booking.status === state.adminDispatchFilter)
    .map((booking) => ({ booking, parties: bookingParties(db, booking) }))
    .filter(({ booking, parties }) => !query || [booking.booking_id, shortCode(booking.booking_id), ...Object.values(parties)]
      .some((value) => dispatchSearchValue(value).includes(query)));
  return rows.map(({ booking, parties }) => {
    const statusClass = { confirmed: "is-progress", in_progress: "is-progress", completed: "is-completed", pending: "is-pending" }[booking.status] || "is-cancelled";
    return `<div class="v3-dispatch-row">
      <div class="v3-dispatch-code num" title="${escapeHtml(booking.booking_id)}">#${escapeHtml(shortCode(booking.booking_id))}</div>
      <div class="v3-dispatch-info">
        <div class="v3-dispatch-svc">${escapeHtml(parties.service)}</div>
        <div class="v3-dispatch-meta">KH ${escapeHtml(parties.customer)} &middot; Thợ ${escapeHtml(parties.worker)}</div>
      </div>
      <div><span class="v3-booking-pill ${statusClass}">${escapeHtml(formatStatusLabel(booking.status))}</span></div>
      <div class="v3-dispatch-amount num">${booking.total_amount == null ? "—" : formatMoney(booking.total_amount)}</div>
      <div><button type="button" class="v3-dispatch-audit-btn" onclick="GDXApp.openModal('3.5', {bookingId: ${inlineIdentifier(booking.booking_id)}})">Chi tiết &rarr;</button></div>
    </div>`;
  }).join("") || `<div class="field-hint" role="status" style="text-align:center; padding:28px;">${db.bookings.length ? "Không có đơn hàng phù hợp." : "Chưa có đơn hàng."}</div>`;
}

export function setAdminDispatchSearch(input) {
  const list = input.closest(".v3-admin-dispatch-panel")?.querySelector(".v3-dispatch-list");
  if (!list) return;
  state.adminDispatchSearch = input.value;
  list.innerHTML = renderAdminDispatchRows(window.GDX_DB);
}

// 3.2: Quản lý Danh mục Gốc & Giám sát Dịch vụ Công ty
function adminLoadMessage(label) {
  return state.bootstrapLoadStatus === "error"
    ? `<div class="panel empty-state-card" role="alert">Không thể tải ${label}. Vui lòng tải lại trang.</div>`
    : `<div class="panel empty-state-card" role="status">Đang tải ${label}…</div>`;
}

function categoryName(row) {
  return row?.category_name || row?.name || "—";
}

function catalogTree(categories, parentId = null, seen = new Set()) {
  const descendants = categories.filter((row) => {
    if (seen.has(String(row.category_id))) return false;
    if (parentId != null) return sameId(row.parent_id, parentId);
    return row.parent_id == null || !categories.some((candidate) => sameId(candidate.category_id, row.parent_id));
  });
  return descendants.map((row) => {
    seen.add(String(row.category_id));
    return `<div class="panel-subtle" style="padding:10px">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
        <strong>${escapeHtml(categoryName(row))}</strong>
        <span class="field-hint">${row.status === false ? "Đã ẩn" : "Đang dùng"}</span>
        <button type="button" class="btn btn-secondary btn-sm" data-edit-category="${escapeHtml(row.category_id)}"
          onclick="GDXApp.openModal('3.6', {categoryId: ${inlineIdentifier(row.category_id)}})">Sửa</button>
      </div>
      ${catalogTree(categories, row.category_id, seen)}
    </div>`;
  }).join("");
}

function managementKey(group, id = "new") {
  return `admin-${state.authSessionVersion}-${group}:${id ?? "new"}`;
}

function adminActionButton(key, label, onclick, style = "btn btn-secondary btn-sm") {
  return `<button type="button" class="${style}" data-admin-write data-pending-action="${escapeHtml(key)}" onclick="${onclick}">${label}</button>`;
}

function renderCatalogList(db) {
  const { catalogSearch, catalogCategory } = state.adminListFilters;
  const query = dispatchSearchValue(catalogSearch);
  return db.services.filter((service) => !catalogCategory || sameId(service.category_id, catalogCategory))
    .filter((service) => !query || [service.title, service.description].some((text) => dispatchSearchValue(text).includes(query)))
    .map((service) => {
      const id = inlineIdentifier(service.service_id);
      const key = managementKey("service", service.service_id);
      const category = db.service_categories.find(row => sameId(row.category_id, service.category_id));
      const business = db.business_profiles.find(row => sameId(row.business_id, service.business_id));
      const owner = service.business_id == null ? "Hệ thống" : business?.business_name || "Business";
      const unit = service.pricing_type === "hourly" ? "/giờ" : "/lần";
      return `<article class="v3-svc-admin-row">
        <img src="${escapeHtml(service.image_url || "/assets/service-cleaning.jpg")}" alt="" class="v3-svc-admin-thumb">
        <div class="v3-svc-admin-info">
          <div class="v3-svc-admin-name">${escapeHtml(service.title)}</div>
          <div class="v3-svc-admin-price num">${formatMoney(service.price)}${unit} · ${escapeHtml(service.estimated_duration ?? service.duration_minutes)} phút</div>
          <div class="field-hint">${escapeHtml(categoryName(category))} · ${escapeHtml(owner)} · ${service.is_active ? "Đang hiển thị" : "Đang ẩn"}</div>
        </div>
        <form class="v3-svc-admin-actions">
          ${adminActionButton(key, service.is_active ? "Ẩn dịch vụ" : "Hiện lại", `GDXApp.toggleAdminServiceActive(${id}, this.form)`, "v3-svc-admin-edit-btn")}
          ${service.business_id == null ? `
            <button type="button" class="v3-svc-admin-edit-btn" onclick="GDXApp.openModal('3.7', {serviceId: ${id}})">Chỉnh sửa</button>
            ${adminActionButton(key, "Xóa", `GDXApp.deleteAdminService(${id}, this.form)`, "v3-svc-admin-edit-btn")}` : ""}
          ${adminFeedback(key)}
        </form>
      </article>`;
    }).join("") || '<div class="panel empty-state-card">Không có dịch vụ phù hợp.</div>';
}

export function setAdminListFilter(name, input) {
  if (!(name in state.adminListFilters)) return;
  const list = input.closest("[data-admin-list-panel]")?.querySelector("[data-admin-list]");
  if (!list) return;
  state.adminListFilters[name] = input.value;
  const renderers = { "3.2": renderCatalogList, tickets: renderTicketList, users: renderUserList };
  const renderer = renderers[list.dataset.adminList];
  if (renderer) {
    list.innerHTML = renderer(window.GDX_DB);
    applyPendingActions(list);
  }
}

export function renderScreen_3_2(container) {
  if (state.bootstrapLoadStatus !== "loaded") {
    container.innerHTML = adminLoadMessage("danh mục dịch vụ");
    return;
  }
  const db = window.GDX_DB;
  const { catalogSearch, catalogCategory } = state.adminListFilters;
  container.innerHTML = `<div class="v3-svc-admin-page" data-admin-list-panel>
    <div class="v3-svc-admin-header">
      <h1 class="v3-svc-admin-title">Danh mục dịch vụ &amp; Cấu hình biểu giá</h1>
      <div class="v3-svc-admin-actions">
        <button type="button" class="v3-svc-admin-btn-light" onclick="GDXApp.openModal('3.6')">+ Thêm danh mục</button>
        <button type="button" class="v3-svc-admin-btn-dark" onclick="GDXApp.openModal('3.7')">+ Thêm dịch vụ</button>
      </div>
    </div>
    <div class="form-row-2">
      <input type="search" class="input" aria-label="Tìm dịch vụ" placeholder="Tìm dịch vụ" value="${escapeHtml(catalogSearch)}" oninput="GDXApp.setAdminListFilter('catalogSearch', this)">
      <select class="select" aria-label="Lọc danh mục" onchange="GDXApp.setAdminListFilter('catalogCategory', this)">
        <option value="">Mọi danh mục</option>
        ${db.service_categories.map(row => `<option value="${escapeHtml(row.category_id)}" ${sameId(row.category_id, catalogCategory) ? "selected" : ""}>${escapeHtml(categoryName(row))}</option>`).join("")}
      </select>
    </div>
    <div class="v3-svc-admin-list" data-admin-list="3.2">${renderCatalogList(db)}</div>
    <details class="panel">
      <summary>Cây danh mục (${db.service_categories.length})</summary>
      ${catalogTree(db.service_categories) || '<p class="field-hint">Chưa có danh mục.</p>'}
    </details>
  </div>`;
}

export function toggleServiceActive(serviceId, form) {
  return toggleAdminServiceActive(serviceId, form);
}

export function toggleAdminServiceActive(serviceId, form) {
  const service = window.GDX_DB.services.find(row => sameId(row.service_id, serviceId));
  if (!service) return;
  const active = !service.is_active;
  return saveAdminListRecord({
    table: "services", idField: "service_id", id: serviceId, receipt: "service",
    form, key: managementKey("service", serviceId), screen: "3.2",
    path: `/api/admin/services/${encodeURIComponent(serviceId)}/toggle`,
    payload: { expected_is_active: service.is_active, is_active: active }, matches: row => row.is_active === active,
    message: active ? "Đã hiện lại dịch vụ." : "Đã ẩn dịch vụ."
  });
}

export function deleteAdminService(serviceId, form) {
  const service = window.GDX_DB.services.find(row => sameId(row.service_id, serviceId));
  if (!service || form?.dataset.confirmOnly ||
      !window.confirm(`Xóa dịch vụ “${service.title}”? Dịch vụ có liên kết chỉ có thể ẩn.`)) return;
  return saveAdminListRecord({
    table: "services", idField: "service_id", id: serviceId, remove: true,
    form, key: managementKey("service", serviceId), screen: "3.2",
    method: "DELETE", path: `/api/admin/services/${encodeURIComponent(serviceId)}`,
    message: "Đã xóa dịch vụ."
  });
}


// 3.3: Xét duyệt Hồ sơ Công ty Đối tác (Business Verification)
export function renderScreen_3_3(container) {
  if (state.bootstrapLoadStatus !== "loaded") {
    const message = state.bootstrapLoadStatus === "error"
      ? "Không thể tải danh sách hồ sơ KYC. Vui lòng tải lại trang."
      : "Đang tải hồ sơ KYC…";
    container.innerHTML = `<div class="panel empty-state-card" role="status">${message}</div>`;
    return;
  }
  const db = window.GDX_DB;
  const workers = db.worker_profiles || [];
  const businesses = db.business_profiles || [];
  const pendingCount = businesses.filter(
    (c) => c.verification_status === "pending",
  ).length;

  const getKycPill = (status, isActive) => {
    if (isActive === false)
      return { cls: "is-cancelled", dot: "✕", text: "Đã khóa tài khoản" };
    if (status === "banned")
      return { cls: "is-cancelled", dot: "✕", text: "Hồ sơ bị cấm" };
    if (status === "verified")
      return { cls: "is-completed", dot: "✓", text: "Đã xác minh" };
    if (status === "pending")
      return { cls: "is-pending", dot: "●", text: "Chờ thẩm định" };
    return { cls: "is-cancelled", dot: "✕", text: "Đã từ chối" };
  };

  const getInitials = (name) => {
    const words = String(name || "DN")
      .trim()
      .split(/\s+/);
    return words
      .slice(-2)
      .map((w) => w[0])
      .join("")
      .toUpperCase();
  };

  const workersSelected = state.adminKycTab === "worker";
  const tabs = `
    <div class="v3-seg-tabs">
      <button type="button" class="v3-seg-tab ${workersSelected ? "" : "is-active"}" aria-pressed="${!workersSelected}" onclick="GDXApp.setAdminKycTab('business')">Công ty (${businesses.length})</button>
      <button type="button" class="v3-seg-tab ${workersSelected ? "is-active" : ""}" aria-pressed="${workersSelected}" onclick="GDXApp.setAdminKycTab('worker')">Nhân viên Thợ (${workers.length})</button>
    </div>`;
  if (workersSelected) {
    container.innerHTML = `
      <div class="v3-kyc-page">
        <div class="v3-kyc-header"><h1 class="v3-kyc-title">Hồ sơ xét duyệt Nhân viên Thợ</h1></div>
        ${tabs}
        <div class="v3-kyc-list">
          ${workers.map((worker) => {
            const user = (db.users || []).find((item) => sameId(item.user_id, worker.user_id));
            const business = businesses.find((item) => sameId(item.business_id, worker.business_id));
            const name = user?.full_name || `Thợ #${shortCode(worker.worker_id)}`;
            const pill = getKycPill(worker.verification_status, user?.is_active !== false);
            return `
              <article class="v3-kyc-row">
                <div class="v3-kyc-avatar" aria-hidden="true">${escapeHtml(getInitials(name))}</div>
                <div class="v3-kyc-info">
                  <div class="v3-kyc-name">${escapeHtml(name)}</div>
                  <div class="v3-kyc-meta">${escapeHtml(business?.business_name || "Thợ độc lập")}</div>
                </div>
                <span class="v3-booking-pill ${pill.cls}">
                  <span aria-hidden="true">${pill.dot}</span> ${pill.text}
                </span>
                <button type="button" class="v3-kyc-btn-light" onclick="GDXApp.openModal('3.8', {workerId: ${inlineIdentifier(worker.worker_id)}})">Xem hồ sơ</button>
              </article>`;
          }).join("") || '<div class="panel empty-state-card">Chưa có hồ sơ Nhân viên Thợ.</div>'}
        </div>
      </div>`;
    return;
  }

  container.innerHTML = `
  <div class="v3-kyc-page">
    <div class="v3-kyc-header">
      <h1 class="v3-kyc-title">Hồ sơ Công ty Đối tác (${pendingCount} chờ duyệt)</h1>
    </div>
    ${tabs}

    <div class="v3-kyc-list">
      ${businesses
        .map((c) => {
          const u = db.users.find(
            (x) => String(x.user_id) === String(c.user_id),
          );
          const staffCount = (db.worker_profiles || []).filter(
            (p) => sameId(p.business_id, c.business_id),
          ).length;
          const svcCount = (db.services || []).filter(
            (s) => sameId(s.business_id, c.business_id),
          ).length;
          const isActive = u?.is_active;
          const pill = getKycPill(c.verification_status, isActive);
          const key = kycKey("business", c.business_id);

          return `
          <article class="v3-kyc-row">
            <div class="v3-kyc-avatar" aria-hidden="true">${escapeHtml(getInitials(c.business_name))}</div>

            <div class="v3-kyc-info">
              <div class="v3-kyc-name">
                ${escapeHtml(c.business_name)} &middot; <span class="num">MST: ${escapeHtml(c.tax_code)}</span>
              </div>
              <div class="v3-kyc-meta">
                ${escapeHtml(c.address || "Chưa cập nhật địa chỉ")} &middot;
                SĐT: <span class="num">${escapeHtml(c.phone_number || u?.phone_number || "—")}</span> &middot;
                ${staffCount} thợ &middot; ${svcCount} dịch vụ
              </div>
            </div>

            <div>
              <span class="v3-booking-pill ${pill.cls}">
                <span class="v3-booking-pill-icon" aria-hidden="true">${pill.dot}</span>
                <span>${pill.text}</span>
              </span>
            </div>

            <form class="v3-kyc-actions" onsubmit="event.preventDefault()">
              <button type="button" class="v3-kyc-btn-light" onclick="GDXApp.openModal('3.8', {businessId: ${inlineIdentifier(c.business_id)}})">Xem hồ sơ</button>
              ${
                c.verification_status !== "verified"
                  ? `<button type="button" class="v3-kyc-btn-primary" data-admin-write data-pending-action="${escapeHtml(key)}" onclick="GDXApp.verifyBusinessKyc(${inlineIdentifier(c.business_id)}, 'verified', this.form)">Phê duyệt</button>`
                  : ""
              }
              ${
                c.verification_status !== "rejected"
                  ? `<button type="button" class="v3-kyc-btn-danger" data-admin-write data-pending-action="${escapeHtml(key)}" onclick="GDXApp.verifyBusinessKyc(${inlineIdentifier(c.business_id)}, 'rejected', this.form)">Từ chối</button>`
                  : ""
              }
              ${typeof isActive === "boolean"
                ? `<button type="button" class="v3-kyc-btn-light" data-admin-write data-pending-action="${escapeHtml(key)}" onclick="GDXApp.toggleBusinessActive(${inlineIdentifier(c.business_id)}, this.form)">${isActive ? "Khóa" : "Mở khóa"}</button>`
                : '<span class="field-hint">Thiếu tài khoản liên kết</span>'}
              ${adminFeedback(key)}
            </form>
          </article>`;
        })
        .join("") || '<div class="panel empty-state-card">Chưa có hồ sơ Công ty.</div>'}
    </div>
  </div>
`;
}

export function setAdminKycTab(tab) {
  state.adminKycTab = tab === "worker" ? "worker" : "business";
  go("3.3");
}


function adminSession() {
  return {
    token: state.authToken, user: state.currentUser, userId: state.activeUserId,
    version: state.authSessionVersion, mode: state.isProduction
  };
}

function isCurrentAdminSession(session) {
  return session.token && session.token === state.authToken && session.user === state.currentUser &&
    session.userId === state.activeUserId && session.version === state.authSessionVersion &&
    session.mode === state.isProduction && (state.currentUser?.role || state.userRole) === "admin";
}

function adminFeedback(key) {
  return `<p class="field-hint" data-admin-error role="alert"></p>
    <button type="button" class="btn btn-secondary btn-sm" data-admin-retry data-pending-action="${escapeHtml(key)}" hidden>Tải lại để xác nhận</button>`;
}

async function runAdminMutation({ key, form, path, method = "PATCH", payload, matchesWrite, confirm, afterConfirm, message }) {
  const session = adminSession();
  if (!isCurrentAdminSession(session) || !isCurrentForm(form) || form.dataset.confirmOnly) return;

  const feedback = form.querySelector("[data-admin-error]");
  return withPendingAction(key, "Đang xử lý…", async () => {
    setAccessibleError(feedback, "");
    const { response, data } = await apiRequestWithResponse(path, { method, body: JSON.stringify(payload) });
    if (!isCurrentAdminSession(session)) return;
    const validWrite = response?.ok && data?.ok === true;
    if (!validWrite && data?.write_applied !== true) {
      showRequestError(feedback, data?.error || "Không thể lưu thay đổi.");
      return;
    }

    // Any acknowledged write changes this form into a read-only retry.
    form.dataset.confirmOnly = "true";
    const retry = form.querySelector("[data-admin-retry]");
    const writeButtons = form.querySelectorAll("[data-admin-write]");
    const auditWarning = !validWrite ? data.error : "";
    const invalidReceipt = validWrite && !matchesWrite(data);
    const receiptWarning = invalidReceipt ? "Máy chủ trả biên nhận lưu không hợp lệ." : "";
    const readBack = async () => {
      const result = await confirm(data);
      if (!isCurrentAdminSession(session)) return;
      if (!result.ok) {
        if (isCurrentForm(form)) retry.hidden = false;
        showRequestError(feedback, [auditWarning || receiptWarning, "Máy chủ đã báo lưu nhưng chưa xác nhận được dữ liệu.", result.error].filter(Boolean).join(" "));
        return;
      }
      afterConfirm(result.data, Boolean(auditWarning || receiptWarning));
      if (auditWarning || receiptWarning) {
        if (isCurrentForm(form)) showRequestError(feedback, auditWarning || receiptWarning);
        else showToast(auditWarning || receiptWarning, { error: true });
      }
      else showToast(message);
    };
    retry.onclick = () => withPendingAction(key, "Đang xác nhận…", readBack);
    try {
      await readBack();
    } finally {
      // Pending guards restore previous disabled states in their finally block.
      for (const button of writeButtons) {
        button.hidden = true;
      }
    }
  });
}

function kycKey(kind, id) {
  return `admin-kyc:${state.authSessionVersion}:${kind}:${id}`;
}

function updateStoredRecord(table, key, data) {
  const rows = window.GDX_DB[table];
  const index = rows.findIndex((item) => sameId(item[key], data[key]));
  if (index < 0) rows.push(data);
  else rows[index] = data;
}

async function readAdminSnapshot() {
  const { response, data } = await apiRequestWithResponse("/api/bootstrap?scope=admin", { cache: "no-store" });
  return response?.ok && data?.ok === true && data.scope === "admin" && data.db
    ? { ok: true, data: data.db }
    : { ok: false, error: data?.error || "Không thể tải lại dữ liệu quản trị." };
}

function saveAdminListRecord(options) {
  const { table, idField, id, receipt, remove, matchReceipt, matches = () => true, screen, close, form } = options;
  const savedId = result => id ?? result[receipt]?.[idField];
  return runAdminMutation({
    ...options,
    matchesWrite: result => {
      if (matchReceipt) return matchReceipt(result);
      if (remove) return sameId(result[idField], id);
      const row = result[receipt];
      return row?.[idField] != null && sameId(row[idField], savedId(result)) && matches(row);
    },
    confirm: async result => {
      const snapshot = await readAdminSnapshot();
      if (!snapshot.ok) return snapshot;
      const target = savedId(result);
      const rows = snapshot.data[table];
      const row = rows?.find(candidate => sameId(candidate[idField], target));
      if (!Array.isArray(rows) || target == null || (remove ? row : !row || !matches(row))) {
        return { ok: false, error: "Dữ liệu đọc lại chưa khớp với thao tác." };
      }
      return { ok: true, data: { row, target, snapshot: snapshot.data } };
    },
    afterConfirm: ({ row, target, snapshot }, warning) => {
      const db = window.GDX_DB;
      if (remove) db[table] = db[table].filter(candidate => !sameId(candidate[idField], target));
      else updateStoredRecord(table, idField, row);
      if (Array.isArray(snapshot.audit_logs)) db.audit_logs = snapshot.audit_logs;
      if (["users", "reviews"].includes(table)) {
        if (Array.isArray(snapshot.worker_profiles)) db.worker_profiles = snapshot.worker_profiles;
        if (Array.isArray(snapshot.worker_public_profiles)) db.worker_public_profiles = snapshot.worker_public_profiles;
      }
      if (warning && isCurrentForm(form)) return;
      if (close && isCurrentForm(form)) void closeModal();
      if (state.currentScreen === screen) go(screen);
    }
  });
}


function runKycAction({ kind, id, form, newStatus, isActive }) {
  const db = window.GDX_DB;
  const idField = `${kind}_id`;
  const table = `${kind}_profiles`;
  const profile = db[table].find((row) => sameId(row[idField], id));
  if (!profile) return;
  const lock = typeof isActive === "boolean";
  const owner = db.users.find((row) => sameId(row.user_id, profile.user_id));
  if (lock && typeof owner?.is_active !== "boolean") return;
  const base = kind === "business" ? "/api/admin/businesses" : "/api/admin/kyc";
  const path = `${base}/${encodeURIComponent(id)}${lock ? "/toggle-active" : kind === "business" ? "/verify" : ""}`;
  const payload = lock
    ? { expected_is_active: owner.is_active, is_active: isActive }
    : { expected_status: profile.verification_status, verification_status: newStatus, reason: form?.elements.reason?.value || "" };
  const modal = form?.closest("#modalInnerContent");
  return runAdminMutation({
    key: kycKey(kind, id), form, path, payload,
    matchesWrite: (data) => {
      const updated = data[`${kind}_profile`];
      return sameId(updated?.[idField], id) && (lock ? data.is_active === isActive : updated.verification_status === newStatus);
    },
    confirm: async () => {
      const { response, data } = await apiRequestWithResponse("/api/bootstrap?scope=admin", { cache: "no-store" });
      const updated = data?.db?.[table]?.find((row) => sameId(row[idField], id));
      const account = data?.db?.users?.find((row) => sameId(row.user_id, updated?.user_id));
      const confirmed = response?.ok && data?.ok === true && data.scope === "admin" && updated &&
        (lock ? sameId(account?.user_id, owner.user_id) && account.is_active === isActive : updated.verification_status === newStatus);
      return confirmed
        ? { ok: true, data: { updated, account, publicWorkers: data.db.worker_public_profiles, audit: data.db.audit_logs } }
        : { ok: false, error: data?.error || "Hồ sơ đọc lại chưa khớp với thay đổi." };
    },
    afterConfirm: ({ updated, account, publicWorkers, audit }, warning) => {
      updateStoredRecord(table, idField, updated);
      if (account) updateStoredRecord("users", "user_id", account);
      if (Array.isArray(publicWorkers)) window.GDX_DB.worker_public_profiles = publicWorkers;
      if (Array.isArray(audit)) window.GDX_DB.audit_logs = audit;
      if (warning && isCurrentForm(form)) return;
      const reopen = modal && isCurrentForm(form);
      if (state.currentScreen === "3.3") go("3.3");
      if (reopen) openModal("3.8", kind === "worker" ? { workerId: id } : { businessId: id });
    },
    message: lock ? (isActive ? "Đã mở khóa tài khoản Công ty." : "Đã khóa tài khoản Công ty.")
      : "Đã xác nhận trạng thái KYC từ máy chủ."
  });
}

export function verifyBusinessKyc(businessId, newStatus, form) {
  return runKycAction({ kind: "business", id: businessId, form, newStatus });
}

export function toggleBusinessActive(businessId, form) {
  const profile = window.GDX_DB.business_profiles.find((row) => sameId(row.business_id, businessId));
  const owner = window.GDX_DB.users.find((row) => sameId(row.user_id, profile?.user_id));
  if (typeof owner?.is_active !== "boolean") return;
  return runKycAction({ kind: "business", id: businessId, form, isActive: !owner.is_active });
}

export function updateWorkerKyc(workerId, newStatus, form) {
  return runKycAction({ kind: "worker", id: workerId, form, newStatus });
}


// 3.4: Quản lý Người dùng, Khiếu nại & Đánh giá
const ticketStatuses = {
  open: "Mới tiếp nhận", in_progress: "Đang xử lý", waiting_customer: "Chờ khách phản hồi",
  resolved: "Đã giải quyết", closed: "Đã đóng"
};
const ticketPriorities = { low: "Thấp", medium: "Trung bình", high: "Cao", urgent: "Khẩn cấp" };
const adminUserRoles = { customer: "Customer", worker: "Worker", business: "Business", admin: "Admin" };

function filterControls(kind, label, filters, filterLabel, options) {
  const search = `${kind}Search`;
  return `<div class="form-row-2">
    <input type="search" class="input" aria-label="${label}" placeholder="${label}" value="${escapeHtml(state.adminListFilters[search])}" oninput="GDXApp.setAdminListFilter('${search}', this)">
    <select class="select" aria-label="${filterLabel}" onchange="GDXApp.setAdminListFilter('${filters}', this)">
      <option value="">Tất cả</option>
      ${selectOptions(options, state.adminListFilters[filters])}
    </select>
  </div>`;
}

function selectOptions(options, current) {
  return Object.entries(options).map(([value, label]) =>
    `<option value="${escapeHtml(value)}" ${value === current ? "selected" : ""}>${escapeHtml(label)}</option>`
  ).join("");
}

function renderTicketList(db) {
  const { ticketSearch, ticketStatus } = state.adminListFilters;
  const query = dispatchSearchValue(ticketSearch);
  return db.support_tickets.filter(ticket => !ticketStatus || ticket.status === ticketStatus).map(ticket => ({
    ticket, user: db.users.find(row => sameId(row.user_id, ticket.user_id))
  })).filter(({ ticket, user }) => [ticket.ticket_id, shortCode(ticket.ticket_id), ticket.subject, user?.full_name]
    .some(text => dispatchSearchValue(text).includes(query)))
    .map(({ ticket, user }) => `<article class="v3-ticket-admin-row">
      <div class="v3-ticket-admin-info">
        <div class="v3-ticket-admin-title">#${escapeHtml(shortCode(ticket.ticket_id))} · ${escapeHtml(ticket.subject)}</div>
        <div class="v3-ticket-admin-meta">${escapeHtml(user?.full_name || "Người dùng")}</div>
      </div>
      <div><span class="v3-booking-pill">${escapeHtml(ticketStatuses[ticket.status] || ticket.status)}</span> ${priorityBadge(ticket.priority)}</div>
      <div><button type="button" class="v3-ticket-admin-btn" onclick="GDXApp.openModal('3.9', {ticketId: ${inlineIdentifier(ticket.ticket_id)}})">Xử lý phiếu &rarr;</button></div>
    </article>`).join("") || '<div class="panel empty-state-card">Không có phiếu hỗ trợ phù hợp.</div>';
}

function renderUserList(db) {
  const { userSearch, userRole } = state.adminListFilters;
  const query = dispatchSearchValue(userSearch);
  return db.users.filter(row => !userRole || row.role === userRole)
    .filter(row => [row.user_id, shortCode(row.user_id), row.full_name, row.email, row.phone_number]
      .some(text => dispatchSearchValue(text).includes(query)))
    .map(row => {
      const key = managementKey("account", row.user_id);
      const self = sameId(row.user_id, state.currentUser?.user_id ?? state.activeUserId);
      return `<tr>
        <td class="num" title="${escapeHtml(row.user_id)}">#${escapeHtml(shortCode(row.user_id))}</td>
        <td><strong>${escapeHtml(row.full_name)}</strong><div class="field-hint">${escapeHtml(row.email)}</div></td>
        <td class="num">${escapeHtml(row.phone_number || "—")}</td>
        <td><span class="badge badge-info">${escapeHtml(adminUserRoles[row.role] || row.role)}</span></td>
        <td><form>
          <span class="field-hint">${row.is_active ? "Hoạt động" : "Đã khóa"}</span>
          ${self ? '<span class="field-hint"> · Phiên hiện tại</span>' : adminActionButton(key,
            row.is_active ? "Khóa" : "Mở khóa", `GDXApp.toggleUserActive(${inlineIdentifier(row.user_id)}, this.form)`)}
          ${adminFeedback(key)}
        </form></td>
      </tr>`;
    }).join("") || '<tr><td colspan="5" class="empty-cell">Không có tài khoản phù hợp.</td></tr>';
}

function renderReviews(db) {
  return `<div class="panel form-stack">
    <h2 class="panel-title">Kiểm duyệt đánh giá</h2>
    ${db.reviews.map(row => {
      const hidden = row.status === "hidden";
      const id = inlineIdentifier(row.review_id);
      const key = managementKey("review", row.review_id);
      return `<div class="panel-subtle" style="display:flex; flex-wrap:wrap; justify-content:space-between; gap:12px;">
        <div>
          ${Icons.starRow(row.rating)}
          <span class="field-hint num">Đơn #${escapeHtml(shortCode(row.booking_id))} · Thợ #${escapeHtml(shortCode(row.worker_id))}</span>
          <span class="badge ${hidden ? "badge-negative" : "badge-positive"}">${hidden ? "Đã ẩn" : "Đang hiển thị"}</span>
          <p style="white-space:pre-wrap">${escapeHtml(row.comment || "—")}</p>
          ${row.moderation_reason ? `<p class="field-hint">${escapeHtml(row.moderation_reason)}</p>` : ""}
        </div>
        ${hidden
          ? `<form>${adminActionButton(key, "Khôi phục", `GDXApp.moderateReview(${id}, 'published', this.form)`)}${adminFeedback(key)}</form>`
          : `<div>
              <button type="button" class="btn btn-secondary btn-sm" onclick="GDXApp.openModerateReviewDialog(${id})">Ẩn đánh giá</button>
              <button type="button" class="btn btn-danger btn-sm" onclick="GDXApp.deleteReview(${id})">Gỡ đánh giá</button>
            </div>`}
      </div>`;
    }).join("") || '<div class="field-hint">Chưa có đánh giá.</div>'}
  </div>`;
}

function renderAuditTable(db) {
  const audit = db.audit_logs || [];
  return `<div class="panel form-stack">
    <div style="display:flex;justify-content:space-between;align-items:center">
      <h2 class="panel-title">Nhật ký quản trị</h2>
      <button type="button" class="btn btn-ghost btn-sm" onclick="GDXApp.refreshAdminAudit()">Làm mới</button>
    </div>
    <div class="table-wrap"><table class="data-table">
      <thead><tr><th>Thời gian</th><th>Người thực hiện</th><th>Hành động</th><th>Đối tượng</th><th>Chi tiết</th></tr></thead>
      <tbody>${audit.slice(0, 15).map(row => {
        const actor = db.users.find(user => sameId(user.user_id, row.actor_id));
        const details = typeof row.details === "object" ? JSON.stringify(row.details) : row.details;
        return `<tr><td>${formatDateTime(row.created_at)}</td><td>${escapeHtml(actor?.full_name || shortCode(row.actor_id))}</td>
          <td><code>${escapeHtml(row.action)}</code></td>
          <td>${escapeHtml(row.target_entity)} ${escapeHtml(shortCode(row.target_id))}</td>
          <td>${escapeHtml(details)} ${escapeHtml(row.reason)}</td></tr>`;
      }).join("") || '<tr><td colspan="5" class="empty-cell">Chưa có nhật ký ghi nhận.</td></tr>'}</tbody>
    </table></div>
  </div>`;
}

export function renderScreen_3_4(container) {
  const db = window.GDX_DB;
  const tab = state.admin34Tab || "tickets";
  const tabs = {
    tickets: "Phiếu hỗ trợ", users: "Tài khoản", reviews: "Đánh giá và nhật ký",
    crashlytics: "Crashlytics", analytics: "Analytics"
  };
  let content;
  if (tab === "crashlytics") content = renderAdminCrashlyticsTab();
  else if (tab === "analytics") content = renderAdminAnalyticsTab();
  else if (state.bootstrapLoadStatus !== "loaded") content = adminLoadMessage("dữ liệu quản trị");
  else if (tab === "tickets") {
    content = `${filterControls("ticket", "Tìm phiếu hỗ trợ", "ticketStatus", "Lọc trạng thái phiếu", ticketStatuses)}
      <div class="v3-ticket-admin-list" data-admin-list="tickets">${renderTicketList(db)}</div>`;
  } else if (tab === "users") {
    content = `<div class="panel form-stack">
      ${filterControls("user", "Tìm tài khoản", "userRole", "Lọc vai trò", adminUserRoles)}
      <div class="table-wrap"><table class="data-table">
        <thead><tr><th>ID</th><th>Họ và tên</th><th>Số điện thoại</th><th>Vai trò</th><th>Quyền truy cập</th></tr></thead>
        <tbody data-admin-list="users">${renderUserList(db)}</tbody>
      </table></div></div>`;
  } else content = `<div class="form-stack">${renderReviews(db)}${renderAuditTable(db)}</div>`;
  container.innerHTML = `<div class="v3-admin-users-page" data-admin-list-panel>
    <div class="v3-admin-users-header">
      <h1 class="v3-admin-users-title">Quản lý người dùng và hỗ trợ</h1>
      <div class="v3-seg-tabs" aria-label="Phân mục quản trị">
        ${Object.entries(tabs).map(([id, label]) => `<button type="button" class="v3-seg-tab ${tab === id ? "is-active" : ""}"
          aria-pressed="${tab === id}" onclick="GDXApp.setAdmin34Tab('${id}')">${label}</button>`).join("")}
      </div>
    </div>
    ${content}
  </div>`;
}

export async function refreshAdminAudit() {
  const session = adminSession();
  if (!isCurrentAdminSession(session)) return;
  const { response, data } = await apiRequestWithResponse("/api/admin/audit-logs", { cache: "no-store" });
  if (!isCurrentAdminSession(session)) return;
  if (!response?.ok || data?.ok !== true || !Array.isArray(data.audit_logs)) {
    showToast(data?.error || "Không thể tải nhật ký quản trị.", { error: true });
    return;
  }
  window.GDX_DB.audit_logs = data.audit_logs;
  if (state.currentScreen === "3.4" && state.admin34Tab === "reviews") go("3.4");
}


export function setAdmin34Tab(tab) {
  state.admin34Tab = tab;
  if (tab === "crashlytics" || tab === "analytics") {
    refreshAdminTelemetry(tab);
  }
  go("3.4");
}

function telemetryPlaceholder(tab, label) {
  const status = state.adminTelemetryStatus?.[tab];
  return `<div class="panel empty-state-card">
    <p role="${status?.error ? "alert" : "status"}">${escapeHtml(status?.error || `Đang tải ${label}…`)}</p>
    <button type="button" class="btn btn-secondary btn-sm" onclick="GDXApp.refreshAdminTelemetry('${tab}')"
      ${status?.loading ? "disabled aria-busy=\"true\"" : ""}>Tải lại</button>
  </div>`;
}

function telemetrySource(data) {
  return data.source === "supabase" ? "Nguồn Supabase · Môi trường production" : "Nguồn Local Store cô lập";
}

function renderAdminCrashlyticsTab() {
  const remote = state.adminCrashlyticsData;
  if (!remote) return telemetryPlaceholder("crashlytics", "nhật ký lỗi");
  const { errors, summary } = remote;
  const demoKey = managementKey("demo-error");
  return `<div class="form-stack">
    <p class="field-hint">${telemetrySource(remote)} · KPI tính trên lỗi thu thập</p>
    <div class="v3-kpi-grid-4">
      <div class="v3-kpi-card"><div><div class="v3-kpi-label">Lỗi ghi nhận</div><div class="v3-kpi-value num">${summary.total}</div></div></div>
      <div class="v3-kpi-card"><div><div class="v3-kpi-label">Đang mở</div><div class="v3-kpi-value num">${summary.open}</div></div></div>
      <div class="v3-kpi-card"><div><div class="v3-kpi-label">Đã xử lý</div><div class="v3-kpi-value num">${summary.resolved}</div></div></div>
      <div class="v3-kpi-card"><div><div class="v3-kpi-label">Mức error/fatal</div><div class="v3-kpi-value num">${summary.fatal}</div></div></div>
    </div>

      <div class="v3-admin-table-card">
        <div class="v3-admin-table-header" style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
          <h3>Crashlytics &amp; Nhật ký lỗi hệ thống (${errors.length})</h3>
          <div style="display:flex; gap:8px;">
            ${state.isProduction ? "" : `<form>
              ${adminActionButton(demoKey, "+ Mô phỏng lỗi", "GDXApp.simulateCrashEvent(this.form)")}
              ${adminFeedback(demoKey)}
            </form>`}
            <button type="button" class="btn btn-ghost btn-sm" onclick="GDXApp.refreshAdminTelemetry('crashlytics')">Làm mới</button>
          </div>
        </div>
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Mức độ</th>
                <th>Nguồn / Môi trường</th>
                <th>Thông báo lỗi &amp; Stack</th>
                <th>Số lần</th>
                <th>Trạng thái</th>
                <th>Thao tác</th>
              </tr>
            </thead>
            <tbody>
              ${errors
                .map((err) => {
                  const isResolved = err.status === "resolved";
                  const kind = { demo: "Demo", simulated: "Mô phỏng", fixture: "Dữ liệu mẫu", collected: "Thu thập" }[err.record_kind];
                  const key = managementKey("monitoring", err.error_id);
                  const sevCls = err.severity === "fatal" || err.severity === "error" ? "badge-danger" : "badge-warning";
                  return `
                  <tr>
                    <td><span class="badge ${sevCls}">${escapeHtml(err.severity || "error")}</span></td>
                    <td style="font-size:12px;">
                      <strong>${escapeHtml(err.source || "frontend")}</strong><br>
                      <span class="badge badge-subtle">${escapeHtml(err.environment || "development")}</span>
                      <span class="badge badge-subtle">${escapeHtml(kind || "—")}</span>
                      ${err.screen ? `<span class="badge badge-subtle">UI ${escapeHtml(err.screen)}</span>` : ""}
                    </td>
                    <td style="max-width:360px;">
                      <div style="font-weight:600; font-size:13px;">${escapeHtml(err.message)}</div>
                      ${err.stack ? `<div style="font-size:11px; color:var(--color-muted); font-family:monospace; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;" title="${escapeHtml(err.stack)}">${escapeHtml(err.stack)}</div>` : ""}
                    </td>
                    <td class="num"><strong>${Number(err.occurrences || 1)}</strong></td>
                    <td><span class="v3-status-pill ${isResolved ? "is-completed" : "is-pending"}">${isResolved ? "Resolved" : "Open"}</span></td>
                    <td>
                      <form>
                        ${adminActionButton(key, isResolved ? "Mở lại" : "Đánh dấu đã xử lý",
                          `GDXApp.resolveMonitoringError(${inlineIdentifier(err.error_id)}, '${isResolved ? "open" : "resolved"}', this.form)`)}
                        ${adminFeedback(key)}
                      </form>
                    </td>
                  </tr>`;
                })
                .join("")}
              ${errors.length === 0 ? `<tr><td colspan="6" class="empty-cell">Chưa ghi nhận lỗi nào</td></tr>` : ""}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `;
}

function renderAdminAnalyticsTab() {
  const remote = state.adminAnalyticsData;
  if (!remote) return telemetryPlaceholder("analytics", "dữ liệu Analytics");
  const { summary } = remote;

  const lastStep = summary.funnel?.[summary.funnel.length - 1];
  const convRate = lastStep ? lastStep.rate : 0;

  return `
    <div style="display:flex; flex-direction:column; gap:18px;">
      <p class="field-hint">${telemetrySource(remote)} · Thống kê sự kiện thu thập trong tập đang đọc</p>
      <div class="v3-kpi-grid-4">
        <div class="v3-kpi-card">
          <div>
            <div class="v3-kpi-label">Tổng sự kiện hành vi</div>
            <div class="v3-kpi-value num">${summary.total_events}</div>
          </div>
        </div>
        <div class="v3-kpi-card">
          <div>
            <div class="v3-kpi-label">Phiên truy cập (Sessions)</div>
            <div class="v3-kpi-value num">${summary.unique_sessions}</div>
          </div>
        </div>
        <div class="v3-kpi-card">
          <div>
            <div class="v3-kpi-label">Người dùng hoạt động</div>
            <div class="v3-kpi-value num">${summary.active_users}</div>
            <div class="v3-kpi-sub">Đã đăng nhập hệ thống</div>
          </div>
        </div>
        <div class="v3-kpi-card">
          <div>
            <div class="v3-kpi-label">Tỉ lệ chuyển đổi thanh toán</div>
            <div class="v3-kpi-value num">${convRate}%</div>
            <div class="v3-kpi-sub">Phiên có đủ các bước từ truy cập đến thanh toán</div>
          </div>
        </div>
      </div>

      <div class="v3-admin-table-card" style="padding:18px 20px;">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:14px;">
          <h3 style="margin:0;">Phễu chuyển đổi hành vi đặt lịch (Conversion Funnel)</h3>
          <button type="button" class="btn btn-ghost btn-sm" onclick="GDXApp.refreshAdminTelemetry('analytics')">Làm mới</button>
        </div>
        <div class="v3-funnel-list">
          ${(summary.funnel || [])
            .map(
              (f) => `
            <div class="v3-funnel-row">
              <div><strong>${escapeHtml(f.label)}</strong></div>
              <div class="v3-funnel-track">
                <div class="v3-funnel-fill" style="width:${Math.min(100, Math.max(0, Number(f.rate) || 0))}%;"></div>
              </div>
              <div class="num" style="text-align:right;">${f.count} (${f.rate}%)</div>
            </div>`
            )
            .join("")}
        </div>
      </div>

      <div class="v3-admin-table-card">
        <div class="v3-admin-table-header">
          <h3>Luồng hành vi người dùng gần đây (${(summary.recent_events || []).length})</h3>
        </div>
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Thời gian</th>
                <th>Sự kiện</th>
                <th>Vai trò</th>
                <th>Màn hình / Đường dẫn</th>
                <th>Môi trường</th>
              </tr>
            </thead>
            <tbody>
              ${(summary.recent_events || [])
                .slice(0, 12)
                .map(
                  (ev) => `
                <tr>
                  <td class="num" style="font-size:12px;">${formatDateTime(ev.created_at)}</td>
                  <td><code>${escapeHtml(ev.event_name)}</code></td>
                  <td><span class="badge badge-subtle">${escapeHtml(ev.user_role || "guest")}</span></td>
                  <td style="font-size:12px;">${ev.screen ? `UI ${escapeHtml(ev.screen)}` : ""} ${escapeHtml(ev.path || "")}</td>
                  <td><span class="badge badge-subtle">${escapeHtml(ev.environment || "development")}</span></td>
                </tr>`
                )
                .join("")}
              ${!summary.recent_events || summary.recent_events.length === 0 ? `<tr><td colspan="5" class="empty-cell">Chưa có sự kiện nào</td></tr>` : ""}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `;
}

const telemetryEndpoints = {
  crashlytics: "/api/admin/monitoring/errors", analytics: "/api/admin/analytics/summary"
};

async function readAdminTelemetry(tab) {
  const { response, data } = await apiRequestWithResponse(telemetryEndpoints[tab], { cache: "no-store" });
  const valid = response?.ok && data?.ok === true && data.summary &&
    (tab === "crashlytics" ? Array.isArray(data.errors) : Array.isArray(data.summary.funnel));
  return valid ? { ok: true, data } : { ok: false, error: data?.error || "Không thể tải dữ liệu giám sát." };
}

function storeTelemetry(tab, data) {
  if (tab === "crashlytics") state.adminCrashlyticsData = data;
  else state.adminAnalyticsData = data;
}

function renderTelemetryTab(tab) {
  if (state.currentScreen === "3.4" && state.admin34Tab === tab) go("3.4");
}

export async function refreshAdminTelemetry(tab = state.admin34Tab) {
  const session = adminSession();
  const statuses = state.adminTelemetryStatus;
  if (!Object.hasOwn(telemetryEndpoints, tab) || !isCurrentAdminSession(session) || statuses[tab]?.loading) return;
  const request = { loading: true };
  statuses[tab] = request;
  storeTelemetry(tab, null);
  renderTelemetryTab(tab);
  const result = await readAdminTelemetry(tab);
  if (!isCurrentAdminSession(session) || statuses[tab] !== request) return;
  statuses[tab] = result.ok ? {} : { error: result.error };
  if (result.ok) storeTelemetry(tab, result.data);
  renderTelemetryTab(tab);
}

function changeTelemetry({ key, form, path, method, payload, matches, message }) {
  return runAdminMutation({
    key, form, path, method, payload, message, matchesWrite: data => data.error_log?.error_id != null,
    confirm: async receipt => {
      const result = await readAdminTelemetry("crashlytics");
      if (!result.ok) return result;
      return result.data.errors.some(row => matches(row, receipt))
        ? result : { ok: false, error: "Bản ghi đọc lại chưa khớp với thao tác." };
    },
    afterConfirm: (data, warning) => {
      state.adminTelemetryStatus.crashlytics = {};
      storeTelemetry("crashlytics", data);
      if (!warning || !isCurrentForm(form)) renderTelemetryTab("crashlytics");
    }
  });
}

export function resolveMonitoringError(errorId, status, form) {
  const current = state.adminCrashlyticsData?.errors.find(row => sameId(row.error_id, errorId));
  if (!current) return;
  return changeTelemetry({
    key: managementKey("monitoring", errorId), form,
    path: `/api/admin/monitoring/errors/${encodeURIComponent(errorId)}/resolve`,
    payload: { status, expected_status: current.status },
    matches: row => sameId(row.error_id, errorId) && row.status === status,
    message: status === "resolved" ? "Đã đánh dấu lỗi đã xử lý." : "Đã mở lại lỗi."
  });
}

export function simulateCrashEvent(form) {
  if (state.isProduction) return;
  return changeTelemetry({
    key: managementKey("demo-error"), form, method: "POST", path: "/api/monitoring/errors",
    payload: { severity: "error", message: "Lỗi kiểm thử từ Admin", screen: "3.4", metadata: { demo: true } },
    matches: (row, receipt) => sameId(row.error_id, receipt.error_log?.error_id) && row.record_kind === "demo",
    message: "Đã ghi nhận bản ghi mô phỏng."
  });
}


export function toggleUserActive(userId, form) {
  const user = window.GDX_DB.users.find(row => sameId(row.user_id, userId));
  if (!user) return;
  const active = !user.is_active;
  return saveAdminListRecord({
    table: "users", idField: "user_id", id: userId, form, key: managementKey("account", userId), screen: "3.4",
    path: `/api/admin/users/${encodeURIComponent(userId)}/toggle-active`,
    payload: { expected_is_active: user.is_active, is_active: active },
    matchReceipt: data => sameId(data.user_id, userId) && data.is_active === active,
    matches: row => row.is_active === active, message: active ? "Đã mở khóa tài khoản." : "Đã khóa tài khoản."
  });
}

export function openModerateReviewDialog(reviewId, remove = false) {
  openModal("ADMIN_REVIEW", { reviewId, remove });
}

export function deleteReview(reviewId) {
  openModerateReviewDialog(reviewId, true);
}

export function renderAdminReviewModal(el, { reviewId, remove = false } = {}) {
  const review = window.GDX_DB.reviews.find(row => sameId(row.review_id, reviewId));
  if (!review) return renderMissingAdminRecord(el);
  const key = managementKey("review", reviewId);
  el.innerHTML = `${adminEditHeading(remove ? "Gỡ đánh giá" : "Ẩn đánh giá")}
    <form onsubmit="event.preventDefault(); GDXApp.moderateReview(${inlineIdentifier(reviewId)}, 'hidden', this, ${remove});">
      <div class="modal-body form-stack">
        <p style="white-space:pre-wrap">${escapeHtml(review.comment)}</p>
        <label class="field-label">Lý do
          <textarea class="textarea" name="reason" maxlength="500" rows="3" required></textarea>
        </label>
        ${adminFeedback(key)}
      </div>
      <div class="modal-footer">
        <button type="button" class="btn btn-secondary" onclick="GDXApp.closeModal()">Hủy</button>
        <button type="submit" class="btn btn-danger" data-admin-write data-pending-action="${escapeHtml(key)}">${remove ? "Gỡ đánh giá" : "Ẩn đánh giá"}</button>
      </div>
    </form>`;
}

export function moderateReview(reviewId, status, form, remove = false) {
  const review = window.GDX_DB.reviews.find(row => sameId(row.review_id, reviewId));
  if (!review || !isCurrentForm(form)) return;
  const reason = form.elements.reason?.value.trim() || "";
  if (status === "hidden" && !reason) {
    setAccessibleError(form.querySelector("[data-admin-error]"), "Vui lòng nhập lý do kiểm duyệt.");
    return;
  }
  return saveAdminListRecord({
    table: "reviews", idField: "review_id", id: reviewId, receipt: "review", form,
    key: managementKey("review", reviewId), screen: "3.4", close: status === "hidden",
    method: remove ? "DELETE" : "PATCH",
    path: `/api/admin/reviews/${encodeURIComponent(reviewId)}${remove ? "" : "/moderate"}`,
    payload: { status, expected_status: review.status, moderation_reason: reason },
    matches: row => row.status === status && (row.moderation_reason || "") === reason,
    message: status === "published" ? "Đã khôi phục đánh giá." : remove ? "Đã gỡ đánh giá khỏi phần hiển thị." : "Đã ẩn đánh giá."
  });
}


// 3.5: Chi tiết Đơn hàng & Nhật ký trạng thái (Admin Drawer)
function renderMissingAdminRecord(el) {
  el.innerHTML = '<div class="modal-body"><p>Không tìm thấy bản ghi đã chọn.</p><button type="button" class="btn btn-secondary" onclick="GDXApp.closeModal()">Đóng</button></div>';
}

function bookingActionKey(id) {
  return `admin-booking-status:${state.authSessionVersion}:${id}`;
}

async function readAdminBooking(id) {
  const { response, data } = await apiRequestWithResponse(`/api/bookings/${encodeURIComponent(id)}`, { cache: "no-store" });
  const valid = response?.ok && data?.ok === true && sameId(data.booking?.booking_id, id) &&
    Array.isArray(data.history) && data.history.every((row) => sameId(row.booking_id, id)) &&
    Array.isArray(data.admin_actions?.transitions);
  return valid ? { ok: true, data } : { ok: false, error: data?.error || "Máy chủ trả chi tiết đơn hàng không hợp lệ." };
}

function adminBookingHeader(label) {
  return `<div class="v3-prov-drawer-head" style="align-items:center">
    <h2 class="v3-prov-name" id="appModalTitle" tabindex="-1" style="font-size:19px">${escapeHtml(label)}</h2>
    <button type="button" class="v3-prov-icon-btn" onclick="GDXApp.closeModal()" aria-label="Đóng">&times;</button>
  </div>`;
}

export async function renderModal_3_5(el, { bookingId } = {}) {
  if (bookingId == null) return renderMissingAdminRecord(el);
  const session = adminSession();
  if (!isCurrentAdminSession(session)) {
    el.innerHTML = `<div class="v3-prov-drawer">${adminBookingHeader("Chi tiết đơn hàng")}
      <div class="v3-prov-drawer-body" role="alert">Yêu cầu phiên đăng nhập Admin.</div></div>`;
    return;
  }
  el.innerHTML = `<div class="v3-prov-drawer">${adminBookingHeader("Chi tiết đơn hàng")}
    <div class="v3-prov-drawer-body" role="status">Đang tải chi tiết đơn hàng…</div></div>`;
  const loading = el.firstElementChild;
  const result = await readAdminBooking(bookingId);
  if (!isCurrentForm(loading) || !isCurrentAdminSession(session)) return;
  const focusTitle = document.activeElement === loading.querySelector("#appModalTitle");
  if (result.ok) {
    renderBookingDetail(el, result.data);
    applyPendingActions(el);
  } else {
    el.innerHTML = `<div class="v3-prov-drawer">${adminBookingHeader("Chi tiết đơn hàng")}
      <div class="v3-prov-drawer-body"><p role="alert">${escapeHtml(result.error)}</p>
      <button type="button" class="btn btn-secondary" onclick="GDXApp.openModal('3.5', {bookingId: ${inlineIdentifier(bookingId)}})">Tải lại chi tiết</button>
      </div></div>`;
  }
  if (focusTitle) el.querySelector("#appModalTitle")?.focus({ preventScroll: true });
}

function renderBookingDetail(el, { booking, history, admin_actions: actions }) {
  const db = window.GDX_DB;
  const parties = bookingParties(db, booking);
  const key = bookingActionKey(booking.booking_id);
  const options = actions.transitions.filter((row) => !row.blocked_reason);
  const describe = (status) => escapeHtml(status ? formatStatusLabel(status) : "—");

  el.innerHTML = `<div class="v3-prov-drawer">
    ${adminBookingHeader(`Chi tiết đơn #${booking.booking_id}`)}
    <div class="v3-prov-drawer-body" style="gap:20px">
      <div class="panel-subtle form-stack" style="gap:6px">
        <div><strong>Khách hàng</strong> ${escapeHtml(parties.customer)}</div>
        <div><strong>Worker</strong> ${escapeHtml(parties.worker)}</div>
        <div><strong>Business</strong> ${escapeHtml(parties.business)}</div>
        <div><strong>Dịch vụ</strong> ${escapeHtml(parties.service)}</div>
        <div><strong>Lịch hẹn</strong> ${escapeHtml(formatDateTime(booking.scheduled_time))}</div>
        <div><strong>Địa chỉ</strong> ${escapeHtml(booking.address || "—")}</div>
        <div><strong>Tổng thanh toán</strong> ${booking.total_amount == null ? "—" : formatMoney(booking.total_amount)}</div>
        <div><strong>Phát sinh</strong> ${formatMoney(booking.total_incidental)}</div>
        <div><strong>Thanh toán</strong> ${describe(booking.payment_status)}</div>
        <div><strong>Trạng thái đơn</strong> ${describe(booking.status)}</div>
        <div><strong>Ghi chú</strong> ${escapeHtml(booking.notes || "—")}</div>
      </div>
      ${actions.available ? "" : '<p class="field-hint">Kho dữ liệu này chưa hỗ trợ lưu điều chỉnh trạng thái cùng lịch sử và audit.</p>'}
      ${actions.transitions.filter((row) => row.blocked_reason).map((row) => `<p class="field-hint">${describe(row.status)} · ${escapeHtml(row.blocked_reason)}</p>`).join("")}
      ${options.length ? `
        <form class="form-stack" data-expected-status="${escapeHtml(booking.status)}" onsubmit="event.preventDefault(); GDXApp.adminForceStatus(${inlineIdentifier(booking.booking_id)}, this);">
          <div class="v3-profile-field">
            <label for="admStatusSelect">Trạng thái mới</label>
            <select id="admStatusSelect" name="status" class="v3-profile-input" style="background:var(--color-surface);" required>
              <option value="">Chọn trạng thái</option>
              ${options.map(({ status }) => `<option value="${escapeHtml(status)}">${describe(status)}</option>`).join("")}
            </select>
          </div>
          <div class="v3-profile-field">
            <label for="admReason">Lý do điều chỉnh</label>
            <input type="text" id="admReason" name="reason" class="v3-profile-input" style="background:var(--color-surface);" required maxlength="500">
          </div>
          <button type="submit" class="v3-prov-cta-btn" data-admin-write data-pending-action="${escapeHtml(key)}">Lưu &amp; Xác nhận</button>
          ${adminFeedback(key)}
        </form>` : ""}
      <section class="audit-timeline">
        <h3>Lịch sử trạng thái (${history.length})</h3>
        ${history.map((row) => {
          const actor = db.users.find((user) => sameId(user.user_id, row.changed_by));
          const actorLabel = actor?.full_name ? `${actor.full_name} (${actor.role})` : row.changed_by;
          return `<div class="audit-item">
            <div><strong>${describe(row.previous_status || row.old_status)} &rarr; ${describe(row.new_status)}</strong>
              <span class="field-hint num">${escapeHtml(formatDateTime(row.created_at || row.changed_at))}</span></div>
            <div class="field-hint">Người thực hiện ${escapeHtml(actorLabel || "—")}</div>
            <div class="field-hint">Lý do ${escapeHtml(row.reason || "—")}</div>
          </div>`;
        }).join("") || '<p class="field-hint">Chưa có lịch sử trạng thái.</p>'}
      </section>
    </div>
  </div>`;
}

export function adminForceStatus(bookingId, form) {
  if (!isCurrentForm(form) || form.dataset.confirmOnly) return;
  const reason = form.elements.reason.value.trim();
  if (!reason) {
    setAccessibleError(form.querySelector("[data-admin-error]"), "Vui lòng nhập lý do điều chỉnh.");
    form.elements.reason.focus();
    return;
  }
  const actor = state.currentUser?.user_id ?? state.activeUserId;
  const expected = form.dataset.expectedStatus;
  const next = form.elements.status.value;
  const modal = form.closest("#modalInnerContent");
  const matchesEntry = (entry) => sameId(entry?.booking_id, bookingId) && sameId(entry.changed_by, actor) &&
    entry.previous_status === expected && entry.new_status === next && entry.reason === reason;
  return runAdminMutation({
    key: bookingActionKey(bookingId), form,
    path: `/api/admin/bookings/${encodeURIComponent(bookingId)}/status`,
    payload: { expected_status: expected, new_status: next, reason },
    matchesWrite: (data) => sameId(data.booking?.booking_id, bookingId) && data.booking.status === next && matchesEntry(data.history_entry),
    confirm: async (receipt) => {
      const result = await readAdminBooking(bookingId);
      if (!result.ok) return result;
      const historyId = receipt.history_entry?.history_id;
      return result.data.booking.status === next &&
        result.data.history.some((entry) => matchesEntry(entry) && (historyId == null || sameId(entry.history_id, historyId)))
        ? result : { ok: false, error: "Trạng thái hoặc lịch sử đọc lại chưa khớp với thay đổi." };
    },
    afterConfirm: (data, warning) => {
      updateStoredRecord("bookings", "booking_id", data.booking);
      const db = window.GDX_DB;
      db.booking_status_history = [...data.history, ...db.booking_status_history.filter((row) => !sameId(row.booking_id, bookingId))];
      if (state.currentScreen === "3.1") go("3.1");
      if (!warning && modal && isCurrentForm(form)) {
        renderBookingDetail(modal, data);
        modal.querySelector("#appModalTitle")?.focus({ preventScroll: true });
      }
    },
    message: "Đã xác nhận trạng thái và lịch sử đơn hàng từ máy chủ."
  });
}


// 3.6: Thêm / Sửa Danh mục Dịch vụ
function adminEditHeading(label) {
  return `<div class="modal-header"><h2 class="modal-title" id="appModalTitle" tabindex="-1">${escapeHtml(label)}</h2>
    <button type="button" class="btn btn-ghost btn-sm" onclick="GDXApp.closeModal()" aria-label="Đóng">✕</button></div>`;
}

function categoryOptions(categories, selected) {
  return categories.map(row =>
    `<option value="${escapeHtml(row.category_id)}" ${sameId(row.category_id, selected) ? "selected" : ""}>${escapeHtml(categoryName(row))}</option>`
  ).join("");
}

export function renderModal_3_6(el, { categoryId } = {}) {
  const categories = window.GDX_DB.service_categories;
  const existing = categories.find(row => sameId(row.category_id, categoryId));
  if (categoryId != null && !existing) return renderMissingAdminRecord(el);
  const key = managementKey("category", categoryId);
  el.innerHTML = `${adminEditHeading(existing ? "Chỉnh sửa danh mục" : "Thêm danh mục dịch vụ")}
    <form onsubmit="event.preventDefault(); GDXApp.saveCategoryModal(this, ${inlineIdentifier(categoryId)});">
      <div class="modal-body form-stack">
        <label class="field-label">Tên danh mục
          <input type="text" name="category_name" class="input" required maxlength="160" value="${escapeHtml(existing?.category_name || existing?.name)}">
        </label>
        <label class="field-label">Danh mục cha
          <select name="parent_id" class="select">
            <option value="">Danh mục gốc</option>
            ${categoryOptions(categories.filter(row => !sameId(row.category_id, categoryId)), existing?.parent_id)}
          </select>
        </label>
        <label class="field-label">Mô tả
          <textarea name="description" class="textarea" rows="2">${escapeHtml(existing?.description)}</textarea>
        </label>
        <label><input type="checkbox" name="active" ${existing?.status === false ? "" : "checked"}> Hiển thị danh mục</label>
        ${adminFeedback(key)}
      </div>
      <div class="modal-footer">
        <button type="button" class="btn btn-secondary" onclick="GDXApp.closeModal()">Hủy</button>
        <button type="submit" class="btn btn-primary" data-admin-write data-pending-action="${escapeHtml(key)}">Lưu danh mục</button>
      </div>
    </form>`;
}

export function saveCategoryModal(form, id) {
  const elements = form.elements;
  const payload = {
    category_name: elements.category_name.value.trim(), description: elements.description.value.trim(),
    parent_id: elements.parent_id.value || null, status: elements.active.checked
  };
  return saveAdminListRecord({
    table: "service_categories", idField: "category_id", id, receipt: "category",
    form, key: managementKey("category", id ?? undefined), screen: "3.2", close: true,
    method: id == null ? "POST" : "PATCH", path: id == null ? "/api/admin/categories" : `/api/admin/categories/${encodeURIComponent(id)}`,
    payload, matches: row => categoryName(row) === payload.category_name &&
      (payload.parent_id == null ? row.parent_id == null : sameId(row.parent_id, payload.parent_id)) &&
      row.status === payload.status && (row.description || "") === payload.description,
    message: "Đã lưu danh mục."
  });
}

export function renderModal_3_7(el, { serviceId } = {}) {
  const db = window.GDX_DB;
  const existing = db.services.find(row => sameId(row.service_id, serviceId));
  if (serviceId != null && (!existing || existing.business_id != null)) return renderMissingAdminRecord(el);
  const key = managementKey("service", serviceId);
  el.innerHTML = `${adminEditHeading(existing ? "Chỉnh sửa dịch vụ và biểu giá" : "Thêm dịch vụ và biểu giá")}
    <form onsubmit="event.preventDefault(); GDXApp.saveServiceModal(this, ${inlineIdentifier(serviceId)});">
      <div class="modal-body form-stack">
        <label class="field-label">Tên dịch vụ
          <input type="text" name="title" class="input" required maxlength="200" value="${escapeHtml(existing?.title)}">
        </label>
        <label class="field-label">Mô tả
          <textarea name="description" class="textarea" rows="2">${escapeHtml(existing?.description)}</textarea>
        </label>
        <div class="form-row-2">
          <label class="field-label">Danh mục
            <select name="category_id" class="select" required>
              <option value="">Chọn danh mục</option>
              ${categoryOptions(db.service_categories, existing?.category_id)}
            </select>
          </label>
          <label class="field-label">Cách tính giá
            <select name="pricing_type" class="select">
              <option value="fixed">Trọn gói</option>
              <option value="hourly" ${existing?.pricing_type === "hourly" ? "selected" : ""}>Theo giờ</option>
            </select>
          </label>
        </div>
        <div class="form-row-2">
          <label class="field-label">Đơn giá (VNĐ)
            <input type="number" name="price" class="input num" min="0" step="0.01" required value="${escapeHtml(String(existing?.price ?? ""))}">
          </label>
          <label class="field-label">Thời lượng (phút)
            <input type="number" name="estimated_duration" class="input num" min="1" step="1" required value="${escapeHtml(existing?.estimated_duration ?? existing?.duration_minutes ?? "")}">
          </label>
        </div>
        ${adminFeedback(key)}
      </div>
      <div class="modal-footer">
        <button type="button" class="btn btn-secondary" onclick="GDXApp.closeModal()">Hủy</button>
        <button type="submit" class="btn btn-primary" data-admin-write data-pending-action="${escapeHtml(key)}">Lưu dịch vụ</button>
      </div>
    </form>`;
}

export function saveServiceModal(form, id) {
  const field = form.elements;
  const payload = { title: field.title.value.trim(), description: field.description.value.trim(),
    category_id: field.category_id.value, pricing_type: field.pricing_type.value,
    price: field.price.value, estimated_duration: field.estimated_duration.value };
  return saveAdminListRecord({
    table: "services", idField: "service_id", id, receipt: "service",
    form, key: managementKey("service", id ?? undefined), screen: "3.2", close: true,
    method: id == null ? "POST" : "PATCH", path: id == null ? "/api/admin/services" : `/api/admin/services/${encodeURIComponent(id)}`,
    payload, matches: row => row.title === payload.title && sameId(row.category_id, payload.category_id) &&
      row.pricing_type === payload.pricing_type && Number(row.price) === Number(payload.price) &&
      Number(row.estimated_duration) === Number(payload.estimated_duration) && row.description === payload.description,
    message: "Đã lưu dịch vụ."
  });
}


// 3.8: Chi tiết Hồ sơ KYC & Duyệt Thợ
export function renderModal_3_8(el, params = {}) {
  const db = window.GDX_DB;
  const worker = canViewManagementPortal(3) && (db.worker_profiles || []).find((item) => sameId(item.worker_id, params.workerId));
  const business = canViewManagementPortal(3) && (db.business_profiles || []).find((item) => sameId(item.business_id, params.businessId));
  const profile = business || worker;
  const u = (db.users || []).find((item) => sameId(item.user_id, profile?.user_id));
  if (!profile || state.bootstrapLoadStatus !== "loaded") {
    return renderMissingAdminRecord(el);
  }
  if (business) {
    el.innerHTML = `
      <div class="modal-header">
        <h2 class="modal-title">Hồ sơ Công ty Đối tác</h2>
        <button type="button" class="btn btn-ghost btn-sm" onclick="GDXApp.closeModal()" aria-label="Đóng">✕</button>
      </div>
      <div class="modal-body form-stack">
        <strong>${escapeHtml(business.business_name)}</strong>
        <div class="field-hint">Mã số thuế ${escapeHtml(business.tax_code || "—")}</div>
        <div class="field-hint">Địa chỉ ${escapeHtml(business.address || "—")}</div>
        <div class="field-hint">SĐT ${escapeHtml(business.phone_number || u?.phone_number || "—")}</div>
        <div class="field-hint">Trạng thái KYC ${escapeHtml(formatStatusLabel(business.verification_status) || "—")}</div>
        <div class="field-hint">Tài khoản ${u?.is_active === true ? "Đang hoạt động" : u?.is_active === false ? "Đã khóa" : "Thiếu tài khoản liên kết"}</div>
        <p>${escapeHtml(business.description || "")}</p>
      </div>
      ${kycReviewForm("business", business.business_id, business.verification_status)}`;
    return;
  }
  const p = worker;

  el.innerHTML = `
  <div class="modal-header">
    <div>
      <div class="modal-title">3.8. Đối chiếu Hồ sơ Pháp lý &amp; CCCD Đối tác #${shortCode(p.worker_id)}</div>
      <div class="field-hint">Bảng: worker_profiles (id_card_number, verification_status)</div>
    </div>
    <button type="button" class="btn btn-ghost btn-sm" onclick="GDXApp.closeModal()">✕</button>
  </div>
  <div class="modal-body form-stack">
    <div style="display:flex; align-items:center; gap:14px;">
      <img src="${escapeHtml(p.avatar_url || "/assets/worker-lan.jpg")}" alt="Avatar" class="worker-avatar-lg">
      <div>
        <strong style="font-size:17px;">${escapeHtml(u?.full_name || `Thợ #${shortCode(p.worker_id)}`)}</strong>
        <div class="field-hint num">Số CCCD: <strong>${escapeHtml(p.id_card_number || "—")}</strong> · SĐT: ${escapeHtml(u?.phone_number || "—")}</div>
        <div class="field-hint">Trạng thái KYC ${escapeHtml(formatStatusLabel(p.verification_status) || "—")}</div>
      </div>
    </div>
    <div class="panel-subtle">
      <strong>Kinh nghiệm chuyên môn khai báo:</strong>
      <p class="field-hint" style="margin-top:4px;">${escapeHtml(p.info || "Chưa khai báo.")}</p>
    </div>
  </div>
  ${kycReviewForm("worker", p.worker_id, p.verification_status)}
`;
}

function kycReviewForm(kind, id, status) {
  const key = kycKey(kind, id);
  const handler = kind === "worker" ? "updateWorkerKyc" : "verifyBusinessKyc";
  const button = (target, label, style) => target === status ? "" : `
    <button type="button" class="btn ${style}" data-admin-write data-pending-action="${escapeHtml(key)}" onclick="GDXApp.${handler}(${inlineIdentifier(id)}, '${target}', this.form)">${label}</button>`;
  return `<form onsubmit="event.preventDefault()">
    <div class="modal-body form-stack">
      <div class="v3-profile-field">
        <label for="adminKycReason">Lý do xét duyệt (không bắt buộc)</label>
        <input id="adminKycReason" name="reason" class="v3-profile-input" maxlength="500">
      </div>
      ${adminFeedback(key)}
    </div>
    <div class="modal-footer">
      ${button("rejected", "Từ chối hồ sơ", "btn-danger")}
      ${button("verified", "Phê duyệt hồ sơ", "btn-primary")}
    </div>
  </form>`;
}

// 3.9: Xử lý Phiếu Hỗ trợ (Support Ticket Detail)
function ticketPaths(ticketId, part = "messages") {
  return `/api/tickets/${encodeURIComponent(ticketId)}/${part}`;
}

async function readAdminTicket(ticketId) {
  const { response, data } = await apiRequestWithResponse(ticketPaths(ticketId), { cache: "no-store" });
  if (!response?.ok || data?.ok !== true || !sameId(data.ticket?.ticket_id, ticketId) ||
      !Array.isArray(data.messages) || !data.messages.every(row => sameId(row.ticket_id, ticketId))) {
    return { ok: false, error: data?.error || "Không thể đọc phiếu hỗ trợ." };
  }
  return { ok: true, data };
}

function storeAdminThread({ ticket, messages }) {
  updateStoredRecord("support_tickets", "ticket_id", ticket);
  const db = window.GDX_DB;
  db.ticket_messages = [...db.ticket_messages.filter(row => !sameId(row.ticket_id, ticket.ticket_id)), ...messages];
}

function currentTicketDraft(el) {
  const ticket = el.querySelector("[data-ticket-status]")?.elements;
  const reply = el.querySelector("[data-ticket-reply]")?.elements;
  return { status: ticket?.status.value, priority: ticket?.priority.value,
    content: reply?.reply_content.value, internal: reply?.is_internal.checked };
}

export async function renderModal_3_9(el, { ticketId, draft = {} } = {}) {
  const session = adminSession();
  if (ticketId == null || !isCurrentAdminSession(session)) return renderMissingAdminRecord(el);
  el.innerHTML = `<div>${adminEditHeading("Phiếu hỗ trợ")}<div class="modal-body" role="status">Đang tải phiếu hỗ trợ…</div></div>`;
  const loading = el.firstElementChild;
  const result = await readAdminTicket(ticketId);
  if (!isCurrentAdminSession(session) || !isCurrentForm(loading)) return;
  if (result.ok) {
    storeAdminThread(result.data);
    renderTicketThread(el, result.data, draft);
    return;
  }
  el.innerHTML = `${adminEditHeading("Phiếu hỗ trợ")}<div class="modal-body">
    <p role="alert">${escapeHtml(result.error)}</p>
    <button type="button" class="btn btn-secondary" onclick="GDXApp.openModal('3.9', {ticketId: ${inlineIdentifier(ticketId)}})">Tải lại phiếu</button>
  </div>`;
}

function renderTicketThread(el, { ticket, messages }, draft = {}) {
  const db = window.GDX_DB;
  const id = inlineIdentifier(ticket.ticket_id);
  const key = managementKey("ticket", ticket.ticket_id);
  const image = /^(?:https?:\/\/|\/(?!\/)|data:image\/(?:png|jpeg|webp|gif);base64,)/i.test(ticket.image_url || "")
    ? ticket.image_url : "";
  el.innerHTML = `${adminEditHeading(`Phiếu hỗ trợ #${shortCode(ticket.ticket_id)}`)}
    <div class="modal-body form-stack">
      <div class="panel-subtle">
        <strong>${escapeHtml(ticket.subject)}</strong> ${priorityBadge(ticket.priority)}
        <p style="white-space:pre-wrap">${escapeHtml(ticket.description || "—")}</p>
        ${image ? `<img src="${escapeHtml(image)}" alt="Ảnh phiếu hỗ trợ" style="max-width:100%;max-height:220px;">` : ""}
        <p class="field-hint">${escapeHtml(formatDateTime(ticket.created_at))}</p>
      </div>
      <form data-ticket-status data-status="${escapeHtml(ticket.status)}" data-priority="${escapeHtml(ticket.priority)}"
        onsubmit="event.preventDefault(); GDXApp.updateSupportTicket(${id}, this);">
        <div class="form-row-2">
          <label class="field-label">Trạng thái
            <select name="status" class="select">${selectOptions(ticketStatuses, draft.status || ticket.status)}</select>
          </label>
          <label class="field-label">Mức độ ưu tiên
            <select name="priority" class="select">${selectOptions(ticketPriorities, draft.priority || ticket.priority)}</select>
          </label>
        </div>
        <button type="submit" class="btn btn-secondary btn-sm" data-admin-write data-pending-action="${escapeHtml(key)}">Cập nhật trạng thái</button>
        ${adminFeedback(key)}
      </form>
      <section>
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <h3>Lịch sử trao đổi (${messages.length})</h3>
          <button type="button" class="btn btn-ghost btn-sm" data-pending-action="${escapeHtml(key)}" onclick="GDXApp.refreshAdminTicket(${id}, this)">Làm mới</button>
        </div>
        <div class="ticket-thread form-stack">
          ${messages.map(row => {
            const user = db.users.find(candidate => sameId(candidate.user_id, row.sender_id));
            const internal = row.visibility === "internal";
            return `<div class="ticket-msg-card panel-subtle ${internal ? "is-internal" : ""}">
              <div><strong>${escapeHtml(user?.full_name || row.sender_role || "Người dùng")}</strong>
                ${internal ? '<span class="badge badge-warning">Ghi chú nội bộ</span>' : ""}
                <span class="field-hint">${escapeHtml(formatDateTime(row.created_at))}</span>
              </div>
              <p style="white-space:pre-wrap;overflow-wrap:anywhere">${escapeHtml(row.content || row.message_body)}</p>
            </div>`;
          }).join("") || '<p class="field-hint">Chưa có tin nhắn.</p>'}
        </div>
      </section>
      <form class="panel-subtle form-stack" data-ticket-reply onsubmit="event.preventDefault(); GDXApp.sendAdminTicketReply(${id}, this);">
        <label class="field-label">Phản hồi hỗ trợ
          <textarea name="reply_content" class="textarea" rows="3" maxlength="5000" required>${escapeHtml(draft.content)}</textarea>
        </label>
        <label><input type="checkbox" name="is_internal" ${draft.internal ? "checked" : ""}> Ghi chú nội bộ</label>
        <button type="submit" class="btn btn-primary btn-sm" data-admin-write data-pending-action="${escapeHtml(key)}">Gửi phản hồi</button>
        ${adminFeedback(key)}
      </form>
    </div>
    <div class="modal-footer"><button type="button" class="btn btn-secondary" onclick="GDXApp.closeModal()">Đóng</button></div>`;
  applyPendingActions(el);
}

export function refreshAdminTicket(ticketId, button) {
  const el = button.closest("#modalInnerContent");
  if (!isCurrentForm(button) || !el) return;
  const session = adminSession();
  if (!isCurrentAdminSession(session)) return;
  const confirmationPending = el.querySelector("form[data-confirm-only]");
  if (confirmationPending) {
    showRequestError(confirmationPending.querySelector("[data-admin-error]"), "Dùng nút tải lại để xác nhận thay đổi đã lưu.");
    return;
  }
  return withPendingAction(managementKey("ticket", ticketId), "Đang tải trao đổi…", async () => {
    const result = await readAdminTicket(ticketId);
    if (!isCurrentAdminSession(session) || !isCurrentForm(button)) return;
    if (!result.ok) {
      showRequestError(el.querySelector("[data-ticket-reply] [data-admin-error]"), result.error);
      return;
    }
    storeAdminThread(result.data);
    renderTicketThread(el, result.data, currentTicketDraft(el));
  });
}

function saveTicketChange(ticketId, form, { part, method, payload, verified, confirmed, message, reply }) {
  const el = form?.closest("#modalInnerContent");
  return runAdminMutation({
    form, key: managementKey("ticket", ticketId), method, path: ticketPaths(ticketId, part),
    payload, matchesWrite: verified, message,
    confirm: async receipt => {
      const result = await readAdminTicket(ticketId);
      if (!result.ok) return result;
      return confirmed(result.data, receipt) ? result : { ok: false, error: "Nội dung phiếu đọc lại chưa khớp thay đổi." };
    },
    afterConfirm: (data, warning) => {
      storeAdminThread(data);
      if (warning && isCurrentForm(form)) return;
      if (state.currentScreen === "3.4") go("3.4");
      if (!el || !isCurrentForm(form)) return;
      const draft = currentTicketDraft(el);
      if (reply) {
        if (draft.content?.trim() === payload.content && draft.internal === (payload.visibility === "internal")) {
          draft.content = "";
          draft.internal = false;
        }
      } else {
        draft.status = undefined;
        draft.priority = undefined;
      }
      renderTicketThread(el, data, draft);
    }
  });
}

export function updateSupportTicket(ticketId, form) {
  const { elements, dataset } = form;
  const payload = { status: elements.status.value, priority: elements.priority.value,
    expected_status: dataset.status, expected_priority: dataset.priority };
  const matches = ticket => sameId(ticket?.ticket_id, ticketId) && ticket.status === payload.status && ticket.priority === payload.priority;
  return saveTicketChange(ticketId, form, {
    part: "status", method: "PATCH", payload, verified: data => matches(data.ticket),
    confirmed: data => matches(data.ticket), message: "Đã cập nhật phiếu hỗ trợ."
  });
}

export function sendAdminTicketReply(ticketId, form) {
  const content = form.elements.reply_content.value.trim();
  if (!content) {
    setAccessibleError(form.querySelector("[data-admin-error]"), "Vui lòng nhập nội dung phản hồi.");
    return;
  }
  const visibility = form.elements.is_internal.checked ? "internal" : "public";
  const actor = state.currentUser?.user_id ?? state.activeUserId;
  const matches = row => row?.message_id != null && sameId(row.ticket_id, ticketId) &&
    sameId(row.sender_id, actor) && row.content === content && row.visibility === visibility;
  return saveTicketChange(ticketId, form, {
    part: "messages", method: "POST", payload: { content, visibility },
    verified: data => matches(data.message),
    confirmed: (data, receipt) => data.messages.some(row => matches(row) && sameId(row.message_id, receipt.message?.message_id)),
    message: visibility === "internal" ? "Đã lưu ghi chú nội bộ." : "Đã gửi phản hồi.", reply: true
  });
}
