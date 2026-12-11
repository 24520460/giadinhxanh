import { apiRequest } from "../core/api.js";
import {
  calcDistanceKm,
  escapeHtml,
  escapeQuotes,
  formatDateTime,
  formatMoney,
  getDefaultUpcomingTimeLocal,
  getLocalDateTimeOffset,
  getMinDateTimeLocal,
  getServiceImage,
  inlineIdentifier,
  isCookingService,
  shortCode,
} from "../core/formatters.js";
import { go, switchPortal } from "../core/router.js";
import { sameId, state } from "../core/state.js";
import {
  Icons,
  applyPendingActions,
  applyUserModeCleanups,
  handleProvinceChange,
  initCustomerLocationPicker,
  isActionPending,
  isCurrentForm,
  restoreFocus,
  setAccessibleError,
  showRequestError,
  showToast,
  withPendingAction,
} from "../shared/ui-utils.js";

let trackingPollTimer = null;
let trackingPollInFlight = false;

const newBookingAction = () => `new-booking:${state.activeUserId}`;
const profileAction = () => `customer-profile:${state.activeUserId}`;
const addressAction = () => `customer-address:${state.activeUserId}`;
export const favoriteAction = (type, id) =>
  `favorite:${state.activeCustomerId}:${type}:${id}`;
const updateProfileLocationButtons = new WeakMap();
const bookingWorkerRequests = new WeakMap();

const bookingStatuses = {
  pending: { pillClass: "is-pending", label: "Chờ xác nhận", headline: "Đang tìm thợ phù hợp gần bạn" },
  confirmed: { pillClass: "is-confirmed", label: "Đã nhận lịch", headline: "Thợ đã xác nhận lịch hẹn" },
  in_progress: { pillClass: "is-progress", label: "Đang thực hiện", headline: "Thợ đang thực hiện ca dịch vụ" },
  completed: { pillClass: "is-completed", label: "Hoàn thành", headline: "Ca dịch vụ đã hoàn tất" },
  cancelled: { pillClass: "is-cancelled", label: "Đã hủy", headline: "Lịch hẹn đã được hủy" },
  auto_cancelled: { pillClass: "is-expired", label: "Hết hạn", headline: "Lịch hẹn hết hạn xác nhận" },
  rejected: { pillClass: "is-rejected", label: "Bị từ chối", headline: "Yêu cầu đặt lịch đã bị từ chối" },
};
const unknownBookingStatus = { pillClass: "is-unknown", label: "Chưa rõ trạng thái", headline: "Chưa rõ trạng thái lịch hẹn" };

export function canReviewBooking(booking, reviews = []) {
  return booking?.status === "completed" &&
    booking.worker_id != null &&
    state.activeCustomerId != null &&
    String(booking.customer_id) === String(state.activeCustomerId) &&
    !reviews.some((review) => String(review.booking_id) === String(booking.booking_id));
}
const addressDrafts = new Map();

// =====================================================================
// SAVED ADDRESSES MODULE (FR-CUST-003)
// =====================================================================
export function pickSavedAddress(street, wardId, lat, lng) {
  const addrInput = document.getElementById("wizAddress");
  const wardSelect = document.getElementById("wizWardSelect");
  const provinceSelect = document.getElementById("wizProvSelect");
  const latInput = document.getElementById("wizLat");
  const lngInput = document.getElementById("wizLng");

  if (!addrInput && !wardSelect && !provinceSelect && !latInput && !lngInput) {
    return;
  }

  if (addrInput) addrInput.value = street;

  const db = window.GDX_DB;
  if (!db) return;

  const wards = db.ward || db.wards || [];
  const ward = wards.find((item) => String(item.ward_id) === String(wardId));

  if (
    ward &&
    provinceSelect &&
    String(provinceSelect.value) !== String(ward.provinceId)
  ) {
    provinceSelect.value = ward.provinceId;
    handleProvinceChange("wizProvSelect", "wizWardSelect");
  }
  if (wardSelect) wardSelect.value = wardId;
  if (latInput) latInput.value = lat;
  if (lngInput) lngInput.value = lng;

  state.wizardDraft.address = street;
  state.wizardDraft.ward_id = wardId;
  state.wizardDraft.latitude = lat;
  state.wizardDraft.longitude = lng;
  state.bookingAddressSelection = {
    customerId: String(state.activeCustomerId),
    street,
    wardId: String(wardId),
    latitude: Number(lat),
    longitude: Number(lng),
  };
  updateBookingAddressSummary();

  showToast(`Đã áp dụng địa chỉ: ${street.slice(0, 35)}`);
}

export function updateBookingAddressSummary() {
  const summary = document.getElementById("bookingAddressSummary");
  const address = document.getElementById("wizAddress");
  const wardSelect = document.getElementById("wizWardSelect");
  const provinceSelect = document.getElementById("wizProvSelect");
  if (!summary || !address) return;

  const wardName =
    wardSelect && wardSelect.selectedOptions[0]
      ? wardSelect.selectedOptions[0].textContent
      : "";
  const provinceName =
    provinceSelect && provinceSelect.selectedOptions[0]
      ? provinceSelect.selectedOptions[0].textContent
      : "";
  summary.querySelector(".booking-address-street").textContent =
    address.value || "Chưa có địa chỉ mặc định";
  summary.querySelector(".booking-address-location").textContent = [
    wardName,
    provinceName,
  ]
    .filter(Boolean)
    .join(", ");
  const bookingSummaryLocation = document.getElementById(
    "bookingSummaryLocation",
  );
  const scheduledTime = document.getElementById("wizScheduledTime");
  if (bookingSummaryLocation) {
    bookingSummaryLocation.textContent = `${scheduledTime ? formatDateTime(scheduledTime.value) : ""} · ${wardName}`;
  }
  if (address.value && wardSelect && wardSelect.value) {
    state.bookingAddressSelection = {
      customerId: String(state.activeCustomerId),
      street: address.value,
      wardId: String(wardSelect.value),
      latitude: Number(document.getElementById("wizLat")?.value) || null,
      longitude: Number(document.getElementById("wizLng")?.value) || null,
    };
  }
  refreshBookingWorkerOptions();
}

export function addCustomerAddress(
  tag,
  streetAddress,
  wardId,
  isDefault = false,
) {
  return withPendingAction(addressAction(), "Đang lưu địa chỉ…", async () => {
    const customerId = state.activeCustomerId;
    const res = await apiRequest("/api/customer/addresses", {
      method: "POST",
      body: JSON.stringify({
        customer_id: customerId,
        tag,
        street_address: streetAddress,
        ward_id: wardId,
        is_default: isDefault,
      }),
    });
    if (!res?.ok || !res.address) {
      showToast(res?.error || "Lỗi khi lưu địa chỉ", { error: true });
      return false;
    }
    if (!Array.isArray(window.GDX_DB.customer_addresses))
      window.GDX_DB.customer_addresses = [];
    if (isDefault) {
      window.GDX_DB.customer_addresses.forEach((a) => {
        if (String(a.customer_id) === String(customerId)) a.is_default = false;
      });
    }
    window.GDX_DB.customer_addresses.push(res.address);
    showToast(`Đã lưu địa chỉ "${tag}" vào Sổ địa chỉ`);
    if (state.currentScreen === "1.5") go("1.5");
    return true;
  });
}

export function deleteCustomerAddress(addressId) {
  if (isActionPending(addressAction())) return;
  if (!confirm("Bạn có chắc chắn muốn xóa địa chỉ này?")) return;
  return withPendingAction(addressAction(), "Đang xóa địa chỉ…", async () => {
    const res = await apiRequest(`/api/customer/addresses/${addressId}`, {
      method: "DELETE",
    });
    if (!res?.ok) {
      showToast(res?.error || "Không thể xóa địa chỉ.", { error: true });
      return;
    }
    window.GDX_DB.customer_addresses = (
      window.GDX_DB.customer_addresses || []
    ).filter((a) => String(a.address_id) !== String(addressId));
    showToast("Đã xóa địa chỉ thành công");
    if (state.currentScreen === "1.5") go("1.5");
  });
}

export function setDefaultCustomerAddress(addressId) {
  return withPendingAction(
    addressAction(),
    "Đang đổi địa chỉ mặc định…",
    async () => {
      const customerId = state.activeCustomerId;
      const res = await apiRequest(`/api/customer/addresses/${addressId}`, {
        method: "PUT",
        body: JSON.stringify({ is_default: true }),
      });
      if (!res?.ok) {
        showToast(res?.error || "Không thể đặt địa chỉ mặc định.", {
          error: true,
        });
        return;
      }
      (window.GDX_DB.customer_addresses || []).forEach((a) => {
        if (String(a.customer_id) === String(customerId)) {
          a.is_default = String(a.address_id) === String(addressId);
        }
      });
      showToast("Đã đặt làm địa chỉ mặc định");
      if (state.currentScreen === "1.5") go("1.5");
    },
  );
}

// =====================================================================
// WORKER FAVORITES MODULE (FR-FAV-001)
// =====================================================================
function toggleCustomerFavorite(type, id, onConfirmed) {
  const customerId = state.activeCustomerId;
  const key = favoriteAction(type, id);
  const field = type === "worker" ? "worker_id" : "service_id";
  return withPendingAction(key, "Đang cập nhật yêu thích…", async () => {
    const payload = { customer_id: customerId, [field]: id };
    const res = await apiRequest("/api/favorites/toggle", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    if (!res?.ok || typeof res.added !== "boolean") {
      showToast(res?.error || "Không thể cập nhật danh sách yêu thích.", {
        error: true,
      });
      return;
    }
    const favorites = (window.GDX_DB.favorites ??= []);
    const matches = (f) =>
      String(f.customer_id) === String(customerId) &&
      String(f[field]) === String(id);
    const index = favorites.findIndex(matches);
    if (res.added && index === -1) {
      favorites.push(
        res.favorites?.find(matches) || {
          ...payload,
          created_at: new Date().toISOString(),
        },
      );
    } else if (!res.added && index !== -1) {
      favorites.splice(index, 1);
    }
    if (state.activeCustomerId === customerId) onConfirmed(res.added);
  });
}

export function toggleWorkerFavorite(workerId) {
  const key = favoriteAction("worker", workerId);
  return toggleCustomerFavorite("worker", workerId, (added) => {
    const button = document.querySelector(
      "#appModal .v3-prov-icon-btn[data-pending-action]",
    );
    if (button?.dataset.pendingAction === key) {
      button.classList.toggle("is-active", added);
      button.setAttribute("aria-pressed", String(added));
      button.title = added ? "Bỏ lưu thợ" : "Lưu thợ yêu thích";
      button.querySelector('[aria-hidden="true"]').textContent = added
        ? "♥"
        : "♡";
    }
    const pp = (window.GDX_DB.worker_public_profiles || []).find(
      (p) => String(p.worker_id) === String(workerId),
    );
    showToast(
      added
        ? `Đã thêm thợ ${pp?.full_name || ""} vào danh sách yêu thích!`
        : "Đã bỏ lưu thợ khỏi danh sách yêu thích.",
    );
    if (state.currentScreen === "1.6") rerenderCustomerScreen("1.6");
  });
}

// =====================================================================
// SCREEN RENDERERS: PHÂN HỆ 1 (CUSTOMER PORTAL: 1.1 – 1.6)
// =====================================================================

function canSelectCustomerService(service) {
  return service.is_active === true && (service.business_id != null ||
    !/(repair|sửa|appliance)/i.test(service.title || ""));
}

// 1.1: Trang chủ & Khám phá dịch vụ (Warm Minimalism — Reference Layout)
export function renderScreen_1_1(container) {
  const db = window.GDX_DB;
  const activeServices =
    state.customerServiceLoadStatus === "loaded"
      ? (db.services || []).filter((s, index, services) => {
          if (!canSelectCustomerService(s)) return false;
          if (s.business_id != null) {
            return services.findIndex(candidate => sameId(candidate.service_id, s.service_id) &&
              canSelectCustomerService(candidate)) === index;
          }
          const t = (s.title || "").toLowerCase();
          const serviceKey = `${s.category_id}:${t
            .normalize("NFD")
            .replace(/[\u0300-\u036f]/g, "")
            .replace(/\s+/g, " ")
            .trim()}`;
          return (
            services.findIndex((candidate) => {
              const candidateTitle = (candidate.title || "")
                .toLowerCase()
                .normalize("NFD")
                .replace(/[\u0300-\u036f]/g, "")
                .replace(/\s+/g, " ")
                .trim();
              return (
                candidate.business_id == null && canSelectCustomerService(candidate) &&
                String(candidate.category_id) === String(s.category_id) &&
                candidateTitle === serviceKey.slice(serviceKey.indexOf(":") + 1)
              );
            }) === index
          );
        })
      : [];
  const publicWorkers = db.worker_public_profiles;
  const wards = db.ward;
  const favCount = db.favorites.filter(
    (f) => f.customer_id === state.activeCustomerId,
  ).length;
  const activeBooking = db.bookings.find(
    (b) =>
      b.customer_id === state.activeCustomerId &&
      (b.status === "in_progress" || b.status === "confirmed"),
  );

  const filteredServices = activeServices.filter((s) => {
    if (state.catalogFilter.categoryId !== "all") {
      const catId = String(state.catalogFilter.categoryId);
      const isCooking = isCookingService(s);
      if (catId === "1" && isCooking) return false;
      if (catId === "2" && !isCooking) return false;
    }
    if (
      state.catalogFilter.pricingType !== "all" &&
      s.pricing_type !== state.catalogFilter.pricingType
    ) {
      return false;
    }
    if (state.catalogFilter.searchQuery.trim() !== "") {
      const q = state.catalogFilter.searchQuery.trim().toLowerCase();
      if (!s.title.toLowerCase().includes(q)) return false;
    }
    return true;
  });

  const activeBookingSvc = activeBooking
    ? db.services.find(
        (s) => String(s.service_id) === String(activeBooking.service_id),
      )
    : null;
  const activeBookingProv = activeBooking
    ? publicWorkers.find((p) => p.worker_id === activeBooking.worker_id)
    : null;

  const omniTimes = [
    {
      label: "Sáng mai (08:00 – 12:00)",
      value: getLocalDateTimeOffset(1, 8, 0),
    },
    {
      label: "Chiều mai (13:30 – 17:30)",
      value: getLocalDateTimeOffset(1, 13, 30),
    },
    {
      label: "Tối mai (18:00 – 21:00)",
      value: getLocalDateTimeOffset(1, 18, 0),
    },
    { label: "Ngày kia (08:30)", value: getLocalDateTimeOffset(2, 8, 30) },
  ];

  container.innerHTML = `
  ${
    activeBooking
      ? `
    <div class="site-container active-booking-strip-wrap">
      <div class="active-booking-banner">
        <div class="active-booking-banner-info">
          <span class="status-dot is-online"></span>
          <div>
            <div style="font-family:var(--font-heading); font-weight:700; font-size:0.9375rem; color:var(--color-primary);">
              Ca dịch vụ #${shortCode(activeBooking.booking_id)}: ${activeBookingSvc ? activeBookingSvc.title : "Dịch vụ gia đình"} đang thực hiện
            </div>
            <div class="field-hint">
              Đối tác: <strong>${activeBookingProv ? activeBookingProv.full_name : "Đặng Thị Mai Lan"}</strong> · Địa chỉ: ${activeBooking.address} · Tổng tạm tính: <strong class="num">${formatMoney(activeBooking.total_amount + activeBooking.total_incidental)}</strong>
            </div>
          </div>
        </div>
        <div style="display:flex; gap:10px; flex-wrap:wrap;">
          <button type="button" class="primary-btn btn-sm" onclick="GDXApp.go('1.3', {bookingId: ${activeBooking.booking_id}})">
            Theo dõi tiến độ ca làm &rarr;
          </button>
          ${
            activeBooking.payment_status === "unpaid"
              ? `<button type="button" class="ghost-btn btn-sm" onclick="GDXApp.openModal('1.8', {bookingId: ${activeBooking.booking_id}})">Thanh toán hóa đơn</button>`
              : ""
          }
        </div>
      </div>
    </div>`
      : ""
  }

  <!-- 1. HERO SECTION & OMNI-SEARCH (Home Cleaning & Home Cooking) -->
  <section class="hero-section">
    <div class="site-container hero-grid">
      <!-- Left Column: Value Proposition + Omni-Search + Quick Chips + Wizard Prompt + Stats -->
      <div class="hero-content">

        <h1 class="hero-headline">
          Dọn nhà và nấu ăn tại TP.HCM
        </h1>
        <p class="hero-subtitle">
          Đặt lịch dọn dẹp hoặc nấu ăn tại nhà. Chọn dịch vụ, khu vực và thời gian phù hợp với gia đình bạn.
        </p>

        <!-- Omni-Search Bar (Bound to services, ward, and scheduled_time) -->
        <div class="omni-search" id="omniSearchBox">
          <form class="omni-form" onsubmit="event.preventDefault(); GDXApp.handleOmniSearchSubmit(this);">
            <div class="omni-field">
              <label for="omniServiceSelect" class="omni-label">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                  <path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/>
                </svg>
                Dịch vụ cần đặt
              </label>
              <select id="omniServiceSelect" name="service_id" class="omni-input" ${activeServices.length === 0 ? "disabled" : ""}>
                ${
                  activeServices.length === 0
                    ? `<option value="">${state.customerServiceLoadStatus === "loading" ? "Đang tải dịch vụ..." : state.customerServiceLoadStatus === "error" ? "Không tải được dịch vụ" : "Chưa có dịch vụ khả dụng"}</option>`
                    : activeServices
                        .map(
                          (s) =>
                            `<option value="${escapeHtml(s.service_id)}">${escapeHtml(s.title)} (${formatMoney(s.price)}${s.pricing_type === "hourly" ? "/giờ" : "/lần"})</option>`,
                        )
                        .join("")
                }
              </select>
            </div>

            <div class="omni-field">
              <label for="omniWardSelect" class="omni-label">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                  <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/>
                </svg>
                Khu vực Phường/Xã
              </label>
              <select id="omniWardSelect" name="ward_id" class="omni-input">
                ${wards
                  .map((w) => `<option value="${w.ward_id}">${w.name}</option>`)
                  .join("")}
              </select>
            </div>

            <div class="omni-field">
              <label for="omniTimeSelect" class="omni-label">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                  <rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>
                </svg>
                Khung giờ hẹn
              </label>
              <select id="omniTimeSelect" name="scheduled_time" class="omni-input">
                ${omniTimes.map((slot) => `<option value="${slot.value}">${slot.label}</option>`).join("")}
              </select>
            </div>

            <div class="omni-action">
              <button type="submit" class="primary-btn search-submit-btn" ${activeServices.length === 0 ? "disabled" : ""}>
                Tìm &amp; Đặt lịch
              </button>
            </div>
          </form>
        </div>

        <!-- Quick Filter Chips -->
        <div class="quick-chips" aria-label="Gợi ý tìm kiếm nhanh">
          <span class="chips-label">Dịch vụ:</span>
          <button type="button" id="quickCategoryAll" aria-pressed="${state.catalogFilter.categoryId === "all"}" class="quick-chip ${state.catalogFilter.categoryId === "all" ? "is-active" : ""}" onclick="GDXApp.setCatalogCategory('all'); document.getElementById('dich-vu')?.scrollIntoView({behavior:'smooth'});">
            Tất cả (${activeServices.length})
          </button>
          <button type="button" id="quickCategoryCleaning" aria-pressed="${state.catalogFilter.categoryId === "1"}" class="quick-chip ${state.catalogFilter.categoryId === "1" ? "is-active" : ""}" onclick="GDXApp.setCatalogCategory('1'); document.getElementById('dich-vu')?.scrollIntoView({behavior:'smooth'});">
            Dọn dẹp nhà cửa
          </button>
          <button type="button" id="quickCategoryCooking" aria-pressed="${state.catalogFilter.categoryId === "2"}" class="quick-chip ${state.catalogFilter.categoryId === "2" ? "is-active" : ""}" onclick="GDXApp.setCatalogCategory('2'); document.getElementById('dich-vu')?.scrollIntoView({behavior:'smooth'});">
            Nấu ăn tại nhà
          </button>
          <button type="button" class="quick-chip" onclick="GDXApp.go('1.6')">
            Đã lưu (${favCount})
          </button>
        </div>

        <!-- Hero Wizard Callout Prompt -->
        <div class="hero-wizard-prompt">
          <div class="wizard-prompt-text">
            <span class="wizard-prompt-tag">Trình đặt lịch 4 bước</span>
            <h2 class="wizard-prompt-title">Chọn gói dịch vụ và thời gian</h2>
            <p class="wizard-prompt-desc">Cho Gia Đình Xanh biết nhu cầu và khung giờ phù hợp. Hệ thống sẽ tìm đối tác trong khu vực.</p>
          </div>
          <button type="button" class="wizard-cta-btn" ${activeServices.length === 0 ? "disabled" : ""} onclick="GDXApp.go('1.2', {serviceId: ${activeServices[0] ? inlineIdentifier(activeServices[0].service_id) : "null"}})">
            Xem chi tiết đặt lịch
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
              <path d="M5 12h14M12 5l7 7-7 7"/>
            </svg>
          </button>
        </div>

        <!-- Hero Stats Row -->
        <div class="hero-stats-row">
          <div class="stat-item">
            <strong class="stat-number num">${activeServices.length} gói dịch vụ</strong>
            <span class="stat-desc">Dọn dẹp và nấu ăn tại nhà</span>
          </div>
          <div class="stat-item">
            <strong class="stat-number num">${publicWorkers.length} đối tác</strong>
            <span class="stat-desc">Hồ sơ được công khai trên hệ thống</span>
          </div>
          <div class="stat-item">
            <strong class="stat-number num">3 bước</strong>
            <span class="stat-desc">Chọn dịch vụ, khu vực và thời gian</span>
          </div>
        </div>
      </div>

      <!-- Right Column: Warm Documentary Photography -->
      <div class="hero-media-wrapper">
        <div class="hero-media-frame">
          <img src="/assets/home-kitchen-clean.jpg" alt="Đầu bếp đang chuẩn bị bữa ăn trong gian bếp gia đình" class="hero-image" loading="eager">
        </div>
      </div>
    </div>
  </section>

  <!-- Service catalog -->
  <section id="dich-vu" class="section-services">
    <div class="site-container">
      <div class="section-header">
        <h2 class="section-title">Khám phá dịch vụ</h2>
      </div>
      ${state.customerBookingUnavailable && state.customerServiceLoadStatus === "loaded" ? `
        <div class="customer-api-state" role="status">
          <p>Bạn vẫn có thể xem dịch vụ. Tính năng đặt lịch đang tạm gián đoạn.</p>
          <button type="button" class="ghost-btn btn-sm" onclick="GDXApp.refreshCustomerServices()">Thử tải lại</button>
        </div>` : ""}

      <div class="filter-toolbar">
        <div class="filter-chips" role="group" aria-label="Lọc theo danh mục">
          <button type="button" id="catalogCategoryAll" class="filter-chip" aria-pressed="${state.catalogFilter.categoryId === "all"}" onclick="GDXApp.setCatalogCategory('all')">
            Tất cả (${activeServices.length})
          </button>
          <button type="button" id="catalogCategoryCleaning" class="filter-chip" aria-pressed="${state.catalogFilter.categoryId === "1"}" onclick="GDXApp.setCatalogCategory('1')">
            Dọn dẹp nhà cửa
          </button>
          <button type="button" id="catalogCategoryCooking" class="filter-chip" aria-pressed="${state.catalogFilter.categoryId === "2"}" onclick="GDXApp.setCatalogCategory('2')">
            Nấu ăn tại nhà
          </button>
        </div>

        <div style="display:flex; gap:10px; align-items:center; flex-wrap:wrap;">
          <select id="catalogPricingType" class="select" style="min-height:42px; width:auto; border-radius:var(--radius-pill); padding:0 18px;" onchange="GDXApp.setCatalogPricingType(this.value)" aria-label="Cách tính phí">
            <option value="all" ${state.catalogFilter.pricingType === "all" ? "selected" : ""}>Mọi hình thức tính phí</option>
            <option value="hourly" ${state.catalogFilter.pricingType === "hourly" ? "selected" : ""}>Tính theo giờ</option>
            <option value="fixed" ${state.catalogFilter.pricingType === "fixed" ? "selected" : ""}>Trọn gói</option>
          </select>
          <div class="search-input-wrap">
            <input type="search" class="input" style="min-height:42px; border-radius:var(--radius-pill);" placeholder="Tìm dịch vụ (dọn dẹp, tổng vệ sinh, nấu ăn, đầu bếp)..." value="${state.catalogFilter.searchQuery}" oninput="GDXApp.setCatalogSearch(this.value)" aria-label="Tìm kiếm dịch vụ">
          </div>
        </div>
      </div>

      <div class="services-grid">
        ${
          state.customerServiceLoadStatus === "loading"
            ? `<div class="customer-api-state" style="grid-column:1 / -1;" role="status">Đang tải danh sách dịch vụ...</div>`
            : state.customerServiceLoadStatus === "error"
              ? `<div class="customer-api-state is-error" style="grid-column:1 / -1;" role="alert">
                <div class="customer-api-state-title">Không thể tải dịch vụ</div>
                <p>Không thể kết nối để tải danh sách dịch vụ. Vui lòng thử lại.</p>
                <button type="button" class="ghost-btn btn-sm" onclick="GDXApp.refreshCustomerServices()">Thử tải lại</button>
              </div>`
              : filteredServices.length === 0
                ? `<div class="panel" style="grid-column:1 / -1; text-align:center; padding:36px;">
                <div style="font-family:var(--font-heading); font-weight:700; font-size:1.125rem; margin-bottom:6px;">${activeServices.length ? "Không tìm thấy gói dịch vụ phù hợp" : "Hiện chưa có dịch vụ khả dụng"}</div>
                <p class="field-hint" style="margin-bottom:16px;">${activeServices.length ? 'Hãy thử xóa từ khóa tìm kiếm hoặc chọn lại danh mục "Tất cả".' : "Danh mục sẽ được cập nhật khi có dịch vụ mới."}</p>
                ${activeServices.length ? '<button type="button" class="ghost-btn btn-sm" onclick="GDXApp.resetCatalogFilters()">Xem tất cả dịch vụ</button>' : ""}
              </div>`
                : filteredServices
                    .map((s) => {
                      const isFav = db.favorites.some(
                        (f) =>
                          String(f.customer_id) ===
                            String(state.activeCustomerId) &&
                          String(f.service_id) === String(s.service_id),
                      );
                      const desc = String(s.description || "").trim();

                      return `
                  <article class="service-card">
                    <div class="service-card-media">
                      <img src="${getServiceImage(s)}" alt="" loading="lazy">
                      <button type="button" id="catalogFavorite-${escapeHtml(String(s.service_id))}" class="fav-icon-btn ${isFav ? "is-favorited" : ""}" data-pending-action="${escapeHtml(favoriteAction("service", s.service_id))}" data-pending-label="…" onclick="GDXApp.toggleFavorite(${inlineIdentifier(s.service_id)})" aria-label="Yêu thích dịch vụ ${escapeHtml(s.title)}" aria-pressed="${isFav}" title="${isFav ? "Đã lưu yêu thích" : "Lưu vào yêu thích"}">
                        ${Icons.heart(isFav)}
                      </button>
                    </div>
                    <div class="service-card-body">
                      <h3 class="service-title">${escapeHtml(s.title)}</h3>
                      ${desc ? `<p class="service-desc">${escapeHtml(desc)}</p>` : ""}
                      <div class="service-card-footer">
                        <div class="service-price-box">
                          <strong class="price-value num">${formatMoney(s.price)}<span class="price-unit">${s.pricing_type === "hourly" ? "/giờ" : "/lần"}</span></strong>
                        </div>
                        <button type="button" class="primary-btn btn-sm" onclick="GDXApp.go('1.2', {serviceId: ${inlineIdentifier(s.service_id)}})">
                          Chọn dịch vụ
                        </button>
                      </div>
                    </div>
                  </article>`;
                    })
                    .join("")
        }
      </div>

      <div class="services-wizard-callout">
        <div class="callout-info">
          <h3 class="callout-title">Cần tùy chỉnh thời lượng hoặc chọn thợ quen?</h3>
          <p class="callout-desc">Sử dụng trình cấu hình để chọn khung giờ hẹn, kiểm tra khoảng cách của thợ và nhận báo giá chi tiết.</p>
        </div>
        <button type="button" class="wizard-cta-btn" ${activeServices.length === 0 ? "disabled" : ""} onclick="GDXApp.go('1.2', {serviceId: ${activeServices[0] ? inlineIdentifier(activeServices[0].service_id) : "null"}})">
          Mở trình cấu hình chi tiết &rarr;
        </button>
      </div>
    </div>
  </section>

  <!-- 2.5. VISUAL GALLERY SHOWCASE (TẬP TRUNG 2 DỊCH VỤ CỐT LÕI VỚI HÌNH ẢNH ĐA DẠNG) -->
  <section class="section-gallery-showcase">
    <div class="site-container">
      <div class="section-header" style="text-align:center; max-width:680px; margin:0 auto 36px;">
        <span class="auth-badge-pill" style="margin-bottom:8px;">Không gian sống &amp; Bữa cơm ấm</span>
        <h2 class="section-title">Hai giải pháp trọn vẹn cho tổ ấm hiện đại</h2>
        <p class="section-subtitle">
          Không dàn trải, Gia Đình Xanh tập trung hoàn thiện tối đa chất lượng phục vụ ở 2 nhu cầu thiết yếu nhất của mỗi gia đình.
        </p>
      </div>

      <div class="gallery-grid-2col">
        <!-- Card 1: Home Cleaning Showcase -->
        <article class="gallery-service-card">
          <div class="gallery-photo-strip">
            <img src="/assets/cleaning-livingroom.jpg" alt="Dọn dẹp phòng khách tinh tươm" loading="lazy">
            <img src="/assets/cleaning-detail.jpg" alt="Chăm chút từng góc nhỏ ngăn nắp" loading="lazy">
          </div>
          <div class="gallery-card-body">
            <div>
              <span class="gallery-tag-pill">
                ${Icons.shield()} Phân hệ Dọn dẹp nhà cửa (Home Cleaning)
              </span>
              <h3 class="gallery-title">Không gian sống sáng trong, tinh tươm &amp; khử khuẩn</h3>
              <p class="gallery-desc">
                Lau dọn phòng khách, phòng ngủ, hút bụi sofa, lau kính mặt trong và cọ rửa nhà tắm sạch sẽ. Sử dụng dung dịch tẩy rửa sinh học an toàn cho trẻ nhỏ.
              </p>
              <ul class="gallery-highlights">
                <li>
                  ${Icons.check()}
                  <span>Lau sàn, hút bụi chuyên sâu và lau chùi bàn ghế, đồ đạc</span>
                </li>
                <li>
                  ${Icons.check()}
                  <span>Tẩy sạch dầu mỡ khu vực bếp và khử khuẩn nhà vệ sinh</span>
                </li>
                <li>
                  ${Icons.check()}
                  <span>Tùy chọn theo giờ linh hoạt (từ 2 giờ) hoặc tổng vệ sinh trọn gói</span>
                </li>
              </ul>
            </div>
            <button type="button" class="primary-btn btn-sm" style="width:100%;" onclick="GDXApp.setCatalogCategory('1'); document.getElementById('dich-vu')?.scrollIntoView({behavior:'smooth'});">
              Xem các gói Dọn dẹp nhà cửa &rarr;
            </button>
          </div>
        </article>

        <!-- Card 2: Home Cooking Showcase -->
        <article class="gallery-service-card">
          <div class="gallery-photo-strip">
            <img src="/assets/cooking-family-meal.jpg" alt="Mâm cơm gia đình ấm cúng" loading="lazy">
            <img src="/assets/cooking-pot-stew.jpg" alt="Món ăn nóng hổi đượm vị" loading="lazy">
          </div>
          <div class="gallery-card-body">
            <div>
              <span class="gallery-tag-pill" style="background:#fef3c7; color:#92400e;">
                ${Icons.check()} Phân hệ Nấu ăn tại nhà (Home Cooking)
              </span>
              <h3 class="gallery-title">Bữa cơm nóng hổi, chuẩn vị ngon mẹ nấu</h3>
              <p class="gallery-desc">
                Đầu bếp gia đình đến tận nhà sơ chế nguyên liệu tươi sạch, nấu 3–4 món ăn tròn vị theo khẩu vị riêng của gia đình bạn và dọn rửa sạch khu bếp sau khi nấu.
              </p>
              <ul class="gallery-highlights">
                <li>
                  ${Icons.check()}
                  <span>Sơ chế rau củ, thịt cá tươi sống đảm bảo vệ sinh an toàn thực phẩm</span>
                </li>
                <li>
                  ${Icons.check()}
                  <span>Nấu đa dạng món canh, mặn, xào theo yêu cầu dinh dưỡng gia đình</span>
                </li>
                <li>
                  ${Icons.check()}
                  <span>Rửa sạch chén bát xoong nồi và lau sạch gian bếp sau bữa nấu</span>
                </li>
              </ul>
            </div>
            <button type="button" class="primary-btn btn-sm" style="width:100%;" onclick="GDXApp.setCatalogCategory('2'); document.getElementById('dich-vu')?.scrollIntoView({behavior:'smooth'});">
              Xem các gói Nấu ăn tại nhà &rarr;
            </button>
          </div>
        </article>
      </div>
    </div>
  </section>

  <!-- 3. VERIFIED WORKERS SECTION (CONDITIONAL RENDERING: ẨN KHI CHƯA CÓ THỢ VERIFIED) -->
  ${
    publicWorkers && publicWorkers.length > 0
      ? `
      <section id="doi-tac" class="section-workers">
        <div class="site-container">
          <div class="section-header">
            <h2 class="section-title">Đội ngũ Đối tác tiêu biểu</h2>
            <p class="section-subtitle">
              Bạn có quyền xem trước hồ sơ công khai, các gói kỹ năng đăng ký, lịch rảnh trong tuần và nhận xét thực tế từ các gia đình trước khi đặt lịch.
            </p>
            <p class="screen-finding">Dữ liệu trích xuất từ View worker_public_profiles (ẩn số CCCD, chỉ hiển thị thợ đã verified).</p>
          </div>

          <div class="workers-grid">
            ${publicWorkers
              .map((p) => {
                const skillIds = (db.worker_services || [])
                  .filter((ps) => ps.worker_id === p.worker_id)
                  .map((ps) => ps.service_id);
                const skillNames = (db.services || [])
                  .filter((s) => skillIds.includes(s.service_id))
                  .map((s) => s.title);
                const bookingService = activeServices.find((s) =>
                  skillIds.some((id) => String(id) === String(s.service_id)),
                );
                const areaWards = (db.worker_areas || [])
                  .filter((pa) => pa.worker_id === p.worker_id)
                  .map((pa) => {
                    const w = (db.ward || []).find(
                      (x) => x.ward_id === pa.ward_id,
                    );
                    return w ? w.name.replace("Phường ", "P. ") : pa.ward_id;
                  });

                return `
                <article class="worker-card">
                  <div class="worker-card-top">
                    <img src="${p.avatar_url || "/assets/worker-lan.jpg"}" alt="${p.full_name}" class="worker-avatar" loading="lazy">
                    <div class="worker-meta">
                      <div class="worker-name-row">
                        <h3 class="worker-name">${p.full_name}</h3>
                        <span class="badge badge-positive">Đã xác minh</span>
                      </div>
                      <span class="worker-Exp">Khu vực: ${areaWards.join(", ") || "TP.HCM"}</span>
                      <div class="worker-rating">
                        <span class="star-rating num">${Icons.star(true)} ${Number(p.average_rating || 5).toFixed(2)}</span>
                        <span class="rating-count">(${p.total_reviews || 0} đánh giá)</span>
                      </div>
                    </div>
                  </div>
                  <div class="worker-specialty">
                    <span class="specialty-label">Chuyên môn &amp; Kinh nghiệm:</span>
                    <p class="specialty-text">${p.info || "Đối tác thợ kỹ thuật tiêu chuẩn Gia Đình Xanh"}</p>
                    <div style="display:flex; gap:6px; flex-wrap:wrap; margin-top:10px;">
                      ${skillNames
                        .slice(0, 3)
                        .map(
                          (name) =>
                            `<span class="badge badge-positive">${name}</span>`,
                        )
                        .join("")}
                    </div>
                  </div>
                  <div class="worker-card-footer">
                    <span class="worker-rate">${p.is_available_online ? "Đang nhận việc" : "Theo lịch hẹn"}</span>
                    <div style="display:flex; gap:8px;">
                      <button type="button" class="ghost-btn btn-sm" onclick="GDXApp.openModal('1.7', {workerId: ${inlineIdentifier(p.worker_id)}})">
                        Xem lịch rảnh
                      </button>
                      ${bookingService ? `<button type="button" class="primary-btn btn-sm" onclick="GDXApp.go('1.2', {serviceId: ${inlineIdentifier(bookingService.service_id)}})">Đặt lịch</button>` : ""}
                    </div>
                  </div>
                </article>`;
              })
              .join("")}
          </div>
        </div>
      </section>`
      : ""
  }

  <!-- 4. TRUST & TRANSPARENCY SECTION (DB-Compliant) -->
  <section id="an-toan" class="section-trust">
    <div class="site-container">
      <div class="trust-split-layout">
        <div class="trust-intro">
          <h2 class="section-title">Vì sao các gia đình yên tâm đặt lịch?</h2>
          <p class="trust-lead">
            Sự an tâm của gia đình bạn được xây dựng trên quy trình đối chiếu danh tính rõ ràng, biểu giá minh bạch và hệ thống đánh giá thực tế sau từng ca làm việc.
          </p>
          <div class="trust-cta-box">
            <button type="button" class="primary-btn" onclick="GDXApp.openModal('CATALOG')">
              Xem bảng giá niêm yết &amp; Quy trình
            </button>
          </div>
        </div>

        <div class="trust-pillars">
          <div class="trust-pillar-card">
            <div class="pillar-body">
              <h3 class="pillar-title">Xác minh Căn cước công dân &amp; Kỹ năng hành nghề</h3>
              <p class="pillar-desc">
                Mọi đối tác thợ đều bắt buộc khai báo số CCCD duy nhất, đăng ký chuyên môn và khu vực Phường/Xã hoạt động, được Quản trị viên xét duyệt trước khi mở hồ sơ công khai.
              </p>
            </div>
          </div>

          <div class="trust-pillar-card">
            <div class="pillar-body">
              <h3 class="pillar-title">Minh bạch đơn giá &amp; Kiểm soát chi phí phát sinh</h3>
              <p class="pillar-desc">
                Hệ thống báo giá tự động theo giờ hoặc trọn gói cố định. Nếu có nhờ mua hộ vật tư phụ, đối tác phải kê khai lý do và lưu vết vào nhật ký đơn hàng để chủ nhà nghiệm thu.
              </p>
            </div>
          </div>

          <div class="trust-pillar-card">
            <div class="pillar-body">
              <h3 class="pillar-title">Đánh giá thực tế 1-1 từ đơn hàng đã hoàn tất</h3>
              <p class="pillar-desc">
                Mỗi lượt chấm sao và nhận xét đều gắn trực tiếp với một mã đơn đặt lịch đã hoàn thành, tự động cập nhật điểm uy tín trung bình của đối tác thợ.
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  </section>

  <!-- 5. FAMILY STORY & CUSTOMER REVIEWS SECTION -->
  <section class="section-testimonial">
    <div class="site-container">
      <div class="testimonial-grid">
        <div class="testimonial-media">
          <img src="/assets/family-story.jpg" alt="Không gian gia đình ấm cúng sạch sẽ sau ca dịch vụ" class="testimonial-image" loading="lazy">
        </div>
        <div class="testimonial-content">
          <h2 class="section-title">Thời gian thảnh thơi bên gia đình</h2>
          <blockquote class="testimonial-quote">
            "${db.reviews[0] ? db.reviews[0].comment : "Chị Lan đến đúng giờ, mang đầy đủ khăn lau phân màu theo từng khu vực bếp và phòng tắm, làm việc rất kỹ lưỡng."}"
          </blockquote>
          <div class="testimonial-author">
            <strong>Gia đình chị Nguyễn Minh Thảo</strong>
            <span>Khách hàng tại Khu đô thị Phú Mỹ Hưng, Quận 7, TP.HCM</span>
          </div>
          <div style="display:flex; gap:12px; flex-wrap:wrap;">
            <button type="button" class="primary-btn" ${activeServices.length === 0 ? "disabled" : ""} onclick="GDXApp.go('1.2', {serviceId: ${activeServices[0] ? inlineIdentifier(activeServices[0].service_id) : "null"}})">
              Đặt lịch chăm sóc tổ ấm ngay &rarr;
            </button>
            <button type="button" class="ghost-btn" onclick="GDXApp.go('1.4')">
              Xem lịch sử đơn hàng
            </button>
          </div>
        </div>
      </div>

      <div class="reviews-feed-grid">
        ${db.reviews
          .slice(0, 3)
          .map((r) => {
            const bk = db.bookings.find((b) => b.booking_id === r.booking_id);
            const svc = bk
              ? db.services.find((s) => s.service_id === bk.service_id)
              : null;
            const prov = publicWorkers.find(
              (p) => p.worker_id === r.worker_id,
            );
            return `
            <article class="review-quote-card">
              <p class="review-quote-text">"${r.comment}"</p>
              <div style="margin-top:auto; padding-top:8px; display:flex; justify-content:space-between; align-items:center; font-size:0.875rem;">
                <span>Đối tác: <strong>${prov ? prov.full_name : "Thợ Gia Đình Xanh"}</strong></span>
                <span class="badge badge-positive num">Điểm ${r.rating}.0 / 5.0 · Đơn #${shortCode(r.booking_id)}</span>
              </div>
              <div class="field-hint">${svc ? svc.title : ""}</div>
            </article>`;
          })
          .join("")}
      </div>
    </div>
  </section>

  <!-- 6. MINIMALIST SITE FOOTER -->
  <footer class="site-footer">
    <div class="site-container">
      <div class="footer-content">
        <div class="footer-brand-col">
          <div class="brand-logo">
            <span class="logo-mark" aria-hidden="true">
              <svg width="26" height="26" viewBox="0 0 28 28" fill="none">
                <rect width="28" height="28" rx="8" fill="#1B4332"/>
                <path d="M8 14.5L14 9.5L20 14.5V20.5C20 21.0523 19.5523 21.5 19 21.5H9C8.44772 21.5 8 21.0523 8 20.5V14.5Z" stroke="#F8F9FA" stroke-width="1.75" stroke-linejoin="round"/>
                <path d="M14 17.5C15.3807 17.5 16.5 16.3807 16.5 15C16.5 13.6193 14 11.5 14 11.5C14 11.5 11.5 13.6193 11.5 15C11.5 16.3807 12.6193 17.5 14 17.5Z" fill="#E07A5F"/>
              </svg>
            </span>
            <span class="logo-text">Gia Đình Xanh</span>
          </div>
          <p class="footer-desc">
            Nền tảng kết nối các gia đình Việt với đội ngũ đối tác chăm sóc nhà cửa, vệ sinh và nấu ăn gia đình chuyên nghiệp, minh bạch đơn giá tại TP.HCM.
          </p>
        </div>

        <div class="footer-links-col">
          <h3 class="footer-heading">Dịch vụ Gia đình</h3>
          <ul class="footer-nav">
            ${
              activeServices.length
                ? activeServices
                    .map(
                      (s) =>
                        `<li><button type="button" onclick="GDXApp.go('1.2', {serviceId: ${inlineIdentifier(s.service_id)}})">${escapeHtml(s.title)}</button></li>`,
                    )
                    .join("")
                : `<li><span class="field-hint">${state.customerServiceLoadStatus === "loading" ? "Đang tải dịch vụ..." : "Chưa có dịch vụ khả dụng"}</span></li>`
            }
          </ul>
        </div>

        <div class="footer-links-col">
          <h3 class="footer-heading">Tiện ích &amp; Hỗ trợ</h3>
          <ul class="footer-nav">
            <li><button type="button" onclick="GDXApp.openModal('CATALOG')">Tra cứu biểu giá niêm yết</button></li>
            <li><button type="button" onclick="GDXApp.openModal('1.11')">Trung tâm hỗ trợ &amp; Khiếu nại</button></li>
            <li><button type="button" onclick="GDXApp.go('0.3')">Đăng ký Công ty Đối tác</button></li>
          </ul>
        </div>
      </div>

      <div class="footer-bottom">
        <span>&copy; 2026 Gia Đình Xanh. Hệ thống Đặt lịch Dịch vụ Gia đình.</span>
        <span>Minh bạch đơn giá · Đối tác đã xác minh CCCD</span>
      </div>
    </div>
  </footer>
`;
}

export function handleOmniSearchSubmit(form) {
  const svcId = form.service_id ? form.service_id.value : "";
  const service = (window.GDX_DB.services || []).find(
    (s) => String(s.service_id) === String(svcId),
  );
  if (!service) {
    showToast(
      state.customerServiceLoadError ||
        "Vui lòng chọn một dịch vụ đang được cung cấp.",
      { error: true },
    );
    return;
  }
  const wardId = form.ward_id ? form.ward_id.value : "27472";
  const schedTime = form.scheduled_time
    ? form.scheduled_time.value
    : getDefaultUpcomingTimeLocal();
  state.selectedServiceId = service.service_id;
  state.wizardDraft.service_id = service.service_id;
  state.wizardDraft.ward_id = wardId;
  state.wizardDraft.scheduled_time = schedTime;
  go("1.2", {
    serviceId: service.service_id,
    wardId,
    scheduledTime: schedTime,
  });
}

function rerenderCustomerScreen(screenId, params) {
  const active = document.activeElement;
  go(screenId, params);
  if (active && active !== document.body && !active.isConnected)
    restoreFocus(active);
}

export function setCatalogCategory(catId) {
  state.catalogFilter.categoryId = catId;
  rerenderCustomerScreen("1.1");
}

export function setCatalogPricingType(pricingType) {
  state.catalogFilter.pricingType = pricingType;
  rerenderCustomerScreen("1.1");
}

export function setCatalogSearch(q) {
  state.catalogFilter.searchQuery = q;
  const viewport = document.getElementById("mainViewport");
  if (viewport && state.currentScreen === "1.1") {
    renderScreen_1_1(viewport);
    applyUserModeCleanups(viewport, "1.1");
    applyPendingActions(viewport);
    const searchInput = viewport.querySelector('input[type="search"]');
    if (searchInput) {
      searchInput.focus();
      searchInput.setSelectionRange(q.length, q.length);
    }
  }
}

export function resetCatalogFilters() {
  state.catalogFilter = {
    categoryId: "all",
    pricingType: "all",
    searchQuery: "",
  };
  rerenderCustomerScreen("1.1");
}

export function toggleFavorite(serviceId) {
  const screen = state.currentScreen;
  return toggleCustomerFavorite("service", serviceId, (added) => {
    showToast(
      added
        ? "Đã lưu dịch vụ vào danh sách yêu thích"
        : "Đã xóa dịch vụ khỏi danh sách yêu thích",
    );
    if (state.currentScreen === screen) rerenderCustomerScreen(screen);
  });
}

// Helper tra cứu hồ sơ khách hàng hoạt động (Active Customer Profile)
export function getActiveCustomerProfile() {
  const db = window.GDX_DB;
  if (!db || !db.customer_profiles) return null;

  // 1. Tìm theo state.activeCustomerId (chấp nhận cả string lẫn number)
  if (state.activeCustomerId) {
    const byCid = db.customer_profiles.find(
      (c) => String(c.customer_id) === String(state.activeCustomerId),
    );
    if (byCid) return byCid;
  }

  // 2. Tìm theo state.activeUserId (UUID)
  if (state.activeUserId) {
    const byUid = db.customer_profiles.find(
      (c) => String(c.user_id) === String(state.activeUserId),
    );
    if (byUid) {
      state.activeCustomerId = byUid.customer_id;
      return byUid;
    }
  }

  // 3. Tìm theo currentUser nếu có
  if (state.currentUser && state.currentUser.user_id) {
    const byCur = db.customer_profiles.find(
      (c) => String(c.user_id) === String(state.currentUser.user_id),
    );
    if (byCur) {
      state.activeCustomerId = byCur.customer_id;
      return byCur;
    }
  }

  // 4. Fallback ở chế độ dev/mock không phải production
  if (!state.isProduction && db.customer_profiles.length > 0) {
    state.activeCustomerId = db.customer_profiles[0].customer_id;
    return db.customer_profiles[0];
  }

  return null;
}

// 1.2: Cấu hình dịch vụ trước khi đặt (Booking Wizard — Reference Layout)
export function renderScreen_1_2(container, params = {}) {
  if (params.serviceId) {
    state.selectedServiceId = isNaN(Number(params.serviceId))
      ? String(params.serviceId)
      : Number(params.serviceId);
  }
  if (params.workerId != null) {
    state.wizardWorkerMode = "direct";
    state.selectedWorkerId = String(params.workerId);
  }
  if (params.wardId) state.wizardDraft.ward_id = params.wardId;
  if (params.scheduledTime)
    state.wizardDraft.scheduled_time = params.scheduledTime;

  const db = window.GDX_DB;
  const activeServices = (db.services || []).filter(canSelectCustomerService);

  if (
    state.customerBookingUnavailable ||
    state.customerServiceLoadStatus !== "loaded" ||
    activeServices.length === 0
  ) {
    const isLoading = state.customerServiceLoadStatus === "loading";
    const isError = state.customerServiceLoadStatus === "error" || state.customerBookingUnavailable;
    const message = isLoading
      ? "Đang tải danh sách dịch vụ..."
      : state.customerBookingUnavailable && state.customerServiceLoadStatus === "loaded"
        ? "Tính năng đặt lịch đang tạm gián đoạn. Bạn vẫn có thể xem danh mục dịch vụ."
        : isError
        ? "Không thể kết nối để tải danh sách dịch vụ. Vui lòng thử lại."
        : "Hiện chưa có dịch vụ nào khả dụng.";
    container.innerHTML = `
    <div class="v3-wiz-page">
      <div class="panel" style="max-width:680px; margin:40px auto; text-align:center; padding:32px;" role="${isLoading ? "status" : "alert"}">
        <h1 class="screen-title">${isLoading ? "Đang tải dịch vụ" : "Chưa thể đặt lịch"}</h1>
        <p class="field-hint" style="margin:12px 0 20px;">${message}</p>
        <div style="display:flex; justify-content:center; gap:10px; flex-wrap:wrap;">
          <button type="button" class="ghost-btn btn-sm" onclick="GDXApp.go('1.1')">Quay lại danh sách dịch vụ</button>
          ${isError ? '<button type="button" class="primary-btn btn-sm" onclick="GDXApp.refreshCustomerServices()">Thử tải lại</button>' : ""}
        </div>
      </div>
    </div>`;
    return;
  }

  const selectedService = activeServices.find(
    (s) => String(s.service_id) === String(state.selectedServiceId),
  );
  const svc = selectedService || activeServices[0];
  if (params.serviceId || !selectedService) {
    state.wizardCategory = isCookingService(svc) ? "2" : "1";
  }
  state.selectedServiceId = svc.service_id;
  state.wizardDraft.service_id = svc.service_id;

  if (!state.wizardCategory) {
    state.wizardCategory = isCookingService(svc) ? "2" : "1";
  }

  const categoryServices = activeServices.filter((s) => {
    const isCooking = isCookingService(s);
    return state.wizardCategory === "2" ? isCooking : !isCooking;
  });
  const cust = getActiveCustomerProfile();
  const savedBookingAddress =
    state.bookingAddressSelection &&
    String(state.bookingAddressSelection.customerId) ===
      String(state.activeCustomerId)
      ? state.bookingAddressSelection
      : null;
  const customerAddresses = (db.customer_addresses || []).filter(
    (a) => String(a.customer_id) === String(state.activeCustomerId),
  );
  const provinces = db.province || db.provinces || [];
  const allWards = db.ward || db.wards || [];

  // Use the explicitly selected saved address, otherwise the profile default.
  const selectedWardId =
    params.wardId ||
    (savedBookingAddress && savedBookingAddress.wardId) ||
    (cust && cust.ward_id) ||
    "";
  const currentBookingWard = allWards.find(
    (w) => String(w.ward_id) === String(selectedWardId),
  );
  const currentBookingProvId = currentBookingWard
    ? String(currentBookingWard.provinceId)
    : provinces.find((p) => p.provinceId === "29" || p.provinceId === "79")
        ?.provinceId || "29";
  const bookingWards = allWards.filter(
    (w) =>
      !w.provinceId || String(w.provinceId) === String(currentBookingProvId),
  );
  const wardsToRender =
    bookingWards.length > 0 ? bookingWards : allWards.slice(0, 100);

  // Keep the street, ward and coordinates together when the search opens a specific ward.
  const storedAddress = savedBookingAddress && String(savedBookingAddress.wardId) === String(selectedWardId)
    ? savedBookingAddress
    : String(cust?.ward_id) === String(selectedWardId) && cust?.default_address
      ? { street: cust.default_address, latitude: cust.latitude, longitude: cust.longitude }
      : customerAddresses.find((a) => String(a.ward_id) === String(selectedWardId));
  const defaultAddressValue = params.address ?? storedAddress?.street ?? storedAddress?.street_address ?? "";
  const bookingLatitude = storedAddress?.latitude ?? "";
  const bookingLongitude = storedAddress?.longitude ?? "";
  if (params.wardId) {
    state.bookingAddressSelection = {
      customerId: String(state.activeCustomerId), street: defaultAddressValue, wardId: String(selectedWardId),
      latitude: bookingLatitude, longitude: bookingLongitude,
    };
  }

  const upcomingDefault = getDefaultUpcomingTimeLocal();
  const draftTimeMs = state.wizardDraft.scheduled_time
    ? Date.parse(state.wizardDraft.scheduled_time)
    : 0;
  const validDraftTime =
    draftTimeMs && draftTimeMs > Date.now()
      ? state.wizardDraft.scheduled_time
      : upcomingDefault;
  const selectedTime = params.scheduledTime || validDraftTime;
  const minBookingTime = getMinDateTimeLocal();

  const totalAmount =
    svc.pricing_type === "hourly" ? svc.price * state.bookingHours : svc.price;

  const savedAddrs = customerAddresses.filter((a) =>
    String(a.ward_id) !== String(selectedWardId) || a.street_address !== defaultAddressValue,
  );

  container.innerHTML = `
  <div class="v3-wiz-page">
    <div class="v3-wiz-header">
      <h1 class="v3-wiz-title">Đặt lịch dịch vụ</h1>
      <button type="button" class="v3-track-chip-btn" onclick="GDXApp.go('1.1')">&larr; Trang chủ</button>
    </div>

    <div class="v3-wiz-layout">
      <!-- Left Main Card (Figma 1.2 1:1 + Direct Worker Selection) -->
      <div class="v3-wiz-card">
        <!-- 1. Chọn gói dịch vụ -->
        <div class="v3-wiz-section">
          <div class="v3-wiz-sec-head">
            <h2 class="v3-wiz-sec-title">1. Chọn gói dịch vụ</h2>
            <div class="v3-seg-tabs" style="padding:3px;">
              <button type="button" id="wizardCategoryCleaning" aria-pressed="${state.wizardCategory === "1"}" class="v3-seg-tab ${state.wizardCategory === "1" ? "is-active" : ""}" style="padding:5px 12px; font-size:12.5px;" onclick="GDXApp.setWizardCategory('1')">
                Dọn dẹp nhà cửa
              </button>
              <button type="button" id="wizardCategoryCooking" aria-pressed="${state.wizardCategory === "2"}" class="v3-seg-tab ${state.wizardCategory === "2" ? "is-active" : ""}" style="padding:5px 12px; font-size:12.5px;" onclick="GDXApp.setWizardCategory('2')">
                Nấu ăn tại nhà
              </button>
            </div>
          </div>

          <div class="v3-wiz-svc-grid">
            ${
              categoryServices.length > 0
                ? categoryServices
                    .map((s) => {
                      const isSel =
                        String(s.service_id) === String(svc.service_id);
                      const unit = s.pricing_type === "hourly" ? "/giờ" : "/lần";
                      return `
                <button type="button" id="wizardService-${escapeHtml(String(s.service_id))}" aria-pressed="${isSel}" class="v3-wiz-svc-item ${isSel ? "is-selected" : ""}" onclick="GDXApp.go('1.2', {serviceId: ${inlineIdentifier(s.service_id)}}); document.getElementById(this.id)?.focus({preventScroll:true});">
                  <img src="${getServiceImage(s)}" alt="" class="v3-wiz-svc-img">
                  <div class="v3-wiz-svc-name">${escapeHtml(s.title)}</div>
                  <div class="v3-wiz-svc-price num">${formatMoney(s.price)}${unit}</div>
                </button>`;
                    })
                    .join("")
                : '<div class="panel-subtle" style="grid-column:1 / -1; text-align:center; padding:20px;">Chưa có gói dịch vụ trong danh mục này.</div>'
            }
          </div>

          ${
            svc.pricing_type === "hourly"
              ? `
            <div class="v3-wiz-hours-row">
              <span class="v3-wiz-hours-label">Thời lượng:</span>
              ${[2, 3, 4]
                .map(
                  (h) => `
                <button type="button" id="wizardHours-${h}" aria-pressed="${state.bookingHours === h}" class="v3-appt-filter-pill ${state.bookingHours === h ? "is-active" : ""}" onclick="GDXApp.setBookingHours(${h})">
                  ${h} giờ
                </button>`,
                )
                .join("")}
            </div>`
              : ""
          }
        </div>

        <!-- 2. Ngày phục vụ, Giờ bắt đầu & Địa chỉ -->
        <div class="v3-wiz-section">
          <div class="v3-wiz-row-2">
            <div class="v3-profile-field">
              <label for="wizScheduledTime">2. Ngày &amp; giờ phục vụ</label>
              <input type="datetime-local" id="wizScheduledTime" class="v3-profile-input" value="${selectedTime}" min="${minBookingTime}" required oninput="GDXApp.updateBookingDraftField('scheduled_time', this.value)">
              <p id="wizScheduledTimeError" class="accessible-error" role="alert"></p>
            </div>
            <div class="booking-address-panel">
              <div class="booking-address-heading">
                <div>
                  <strong>Địa chỉ thực hiện</strong>
                </div>
                <button type="button" class="btn btn-secondary btn-sm" onclick="GDXApp.go('1.5')">Sửa hồ sơ</button>
              </div>
              <div id="bookingAddressSummary" class="booking-address-summary">
                <span class="booking-address-street">${escapeHtml(defaultAddressValue || "Chưa có địa chỉ mặc định")}</span>
                <span class="booking-address-location">${escapeHtml([currentBookingWard && currentBookingWard.name, provinces.find((p) => String(p.provinceId) === String(currentBookingProvId))?.name].filter(Boolean).join(", "))}</span>
              </div>
              ${
                defaultAddressValue
                  ? `<button type="button" class="booking-address-gps" onclick="GDXApp.locateUserGPS('wizLat', 'wizLng', null, 'wizAddress', 'wizProvSelect', 'wizWardSelect')">&#128205; Chọn vị trí GPS cho đơn này</button>`
                  : `<div class="booking-address-missing" role="alert">Chưa có địa chỉ cho khu vực này. Chọn địa chỉ đã lưu hoặc <button type="button" onclick="GDXApp.go('1.5')">cập nhật hồ sơ</button>.</div>`
              }
              <input type="hidden" id="wizAddress" value="${escapeHtml(defaultAddressValue)}">
              <select id="wizProvSelect" class="booking-address-hidden" aria-hidden="true" tabindex="-1" onchange="GDXApp.handleProvinceChange('wizProvSelect', 'wizWardSelect')">
                ${provinces.map((p) => `<option value="${escapeHtml(p.provinceId)}" ${String(p.provinceId) === String(currentBookingProvId) ? "selected" : ""}>${escapeHtml(p.name)}</option>`).join("")}
              </select>
              <select id="wizWardSelect" class="booking-address-hidden" aria-hidden="true" tabindex="-1">
                ${selectedWardId ? "" : '<option value="" selected disabled>Chưa có phường/xã trong hồ sơ</option>'}
                ${wardsToRender.map((w) => `<option value="${escapeHtml(w.ward_id)}" ${String(selectedWardId) === String(w.ward_id) ? "selected" : ""}>${escapeHtml(w.name)}</option>`).join("")}
              </select>
            </div>
          </div>

          ${
            savedAddrs.length > 0
              ? `
            <div class="wizard-address-chips">
              <span class="booking-address-saved-label">Địa chỉ khác đã lưu:</span>
              ${savedAddrs
                .map(
                  (a) => `
                <button type="button" class="wizard-addr-chip" onclick="GDXApp.pickSavedAddress('${escapeQuotes(a.street_address)}', '${escapeQuotes(a.ward_id)}', ${a.latitude || 10.741}, ${a.longitude || 106.702})">
                  &#128205; <strong>${escapeQuotes(a.tag || a.label || "Địa chỉ")}</strong>: ${escapeQuotes(a.street_address.slice(0, 28))}${a.street_address.length > 28 ? "..." : ""}
                </button>`,
                )
                .join("")}
            </div>`
              : ""
          }

          <input type="hidden" id="wizLat" value="${escapeHtml(String(bookingLatitude))}">
          <input type="hidden" id="wizLng" value="${escapeHtml(String(bookingLongitude))}">

          <div class="v3-profile-field">
            <label for="wizNotes">Ghi chú cho nhân viên (tùy chọn)</label>
            <input type="text" id="wizNotes" class="v3-profile-input" value="${escapeHtml(state.wizardDraft.notes || "")}" placeholder="Ví dụ: Mang theo thang chữ A, gọi chuông cửa..." oninput="GDXApp.updateBookingDraftField('notes', this.value)">
          </div>
        </div>

        <div class="v3-wiz-section" id="wizWorkerSection">
          <div class="v3-wiz-sec-head">
            <h2 class="v3-wiz-sec-title">3. Tìm thợ phù hợp</h2>
            <div class="v3-seg-tabs" role="group" aria-label="Cách tìm thợ">
              <button type="button" class="v3-seg-tab" data-worker-mode="broadcast">Tự động tìm thợ</button>
              <button type="button" class="v3-seg-tab" data-worker-mode="direct">Chọn thợ</button>
            </div>
          </div>
          <p id="wizWorkerAutoHint" class="field-hint">Đơn được gửi đến các thợ phù hợp tại phường/xã của địa chỉ hẹn. Thợ nhận trước sẽ được giao ca.</p>
          <div id="wizWorkerDirectFields" class="field-group" hidden>
            <label class="field-label" for="wizWorkerSelect">Thợ phục vụ tại phường/xã đã chọn</label>
            <select id="wizWorkerSelect" class="select" aria-describedby="wizWorkerStatus" disabled>
              <option value="">Chọn thợ</option>
            </select>
            <p id="wizWorkerStatus" class="field-hint" role="status"></p>
            <button type="button" id="wizWorkerRetry" class="btn btn-secondary btn-sm" hidden>Thử tải lại</button>
          </div>
        </div>
      </div>

      <!-- Right Sticky Summary Card (Figma 1.2 1:1) -->
      <aside class="v3-wiz-summary">
        <h2 class="v3-wiz-sum-title">Tóm tắt đơn đặt lịch</h2>

        <div class="v3-wiz-sum-detail">
          <div class="v3-wiz-sum-svc">
            ${escapeHtml(svc.title)}${svc.pricing_type === "hourly" ? ` (${state.bookingHours} giờ)` : ""}
          </div>
          <div id="bookingSummaryLocation" class="v3-wiz-sum-line num">
            ${formatDateTime(selectedTime)} &middot; ${currentBookingWard ? currentBookingWard.name : ""}
          </div>
          <div id="wizWorkerSummary" class="v3-wiz-sum-line"></div>
        </div>

        <div class="v3-wiz-sum-total num">${formatMoney(totalAmount)}</div>

        <button type="button" class="v3-wiz-submit-btn" data-pending-action="${escapeHtml(newBookingAction())}" onclick="GDXApp.submitNewBooking()">
          Hoàn tất &amp; Đặt lịch hẹn &rarr;
        </button>
        <p id="bookingSubmitStatus" class="booking-submit-status" role="status">${isActionPending(newBookingAction()) ? "Đang gửi yêu cầu đặt lịch…" : ""}</p>
        <p id="bookingSubmitError" class="booking-submit-status" data-status="error" role="alert"></p>
      </aside>
    </div>
  </div>
`;
  const workerSection = container.querySelector("#wizWorkerSection");
  workerSection.querySelectorAll("[data-worker-mode]").forEach((button) => {
    button.addEventListener("click", () => {
      state.wizardWorkerMode = button.dataset.workerMode;
      refreshBookingWorkerOptions();
    });
  });
  workerSection.querySelector("#wizWorkerSelect").addEventListener("change", (event) => {
    state.selectedWorkerId = event.target.value || null;
    workerSection.querySelector("#wizWorkerStatus").textContent = state.selectedWorkerId
      ? "Đơn sẽ được gửi riêng cho thợ bạn chọn để xác nhận."
      : "Chọn một thợ trong danh sách để tiếp tục.";
    updateBookingWorkerSummary();
  });
  workerSection.querySelector("#wizWorkerRetry").addEventListener("click", () => {
    refreshBookingWorkerOptions({ force: true });
  });
  refreshBookingWorkerOptions();
}

function updateBookingWorkerSummary() {
  const summary = document.getElementById("wizWorkerSummary");
  if (!summary) return;
  const selection = document.getElementById("wizWorkerSelect");
  summary.textContent = state.wizardWorkerMode === "broadcast"
    ? "Thợ: Điều phối tự động"
    : selection?.value ? `Thợ: ${selection.selectedOptions[0].textContent}` : "Thợ: Chưa chọn";
}

async function refreshBookingWorkerOptions({ force = false } = {}) {
  const section = document.getElementById("wizWorkerSection");
  if (!section) return;
  const direct = state.wizardWorkerMode === "direct";
  section.querySelectorAll("[data-worker-mode]").forEach((button) => {
    const active = button.dataset.workerMode === state.wizardWorkerMode;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-pressed", String(active));
  });
  section.querySelector("#wizWorkerAutoHint").hidden = direct;
  section.querySelector("#wizWorkerDirectFields").hidden = !direct;
  updateBookingWorkerSummary();
  if (!direct) return;

  const select = section.querySelector("#wizWorkerSelect");
  const status = section.querySelector("#wizWorkerStatus");
  const retry = section.querySelector("#wizWorkerRetry");
  const ward = document.getElementById("wizWardSelect")?.value;
  const schedule = Date.parse(document.getElementById("wizScheduledTime")?.value);
  const service = state.selectedServiceId;
  const token = state.authToken;
  const hasAddress = Boolean(document.getElementById("wizAddress")?.value.trim());
  const pending = bookingWorkerRequests.get(section);
  const key = JSON.stringify([ward, schedule, service, token, hasAddress]);
  if (!force && pending?.key === key) return;

  const request = { key };
  bookingWorkerRequests.set(section, request);
  select.replaceChildren(new Option("Chọn thợ", ""));
  select.disabled = true;
  retry.hidden = true;
  updateBookingWorkerSummary();
  if (!token || !ward || !service || !hasAddress ||
      !Number.isFinite(schedule) || schedule < Date.now() - 5 * 60 * 1000) {
    status.textContent = !token ? "Đăng nhập để xem thợ phù hợp." : "Chọn địa chỉ và thời gian phục vụ để xem danh sách thợ.";
    return;
  }

  status.textContent = "Đang tìm thợ phù hợp…";
  const params = new URLSearchParams({ ward_id: ward, service_id: service, scheduled_time: new Date(schedule).toISOString() });
  const result = await apiRequest(`/api/bookings/eligible-workers?${params}`).catch(() => null);
  if (!section.isConnected || state.authToken !== token || bookingWorkerRequests.get(section) !== request) return;
  if (!result?.ok || !Array.isArray(result.workers)) {
    status.textContent = result?.error || "Không tải được danh sách thợ phù hợp.";
    retry.hidden = false;
    return;
  }

  const selectedId = state.selectedWorkerId;
  for (const worker of result.workers) {
    const name = worker.full_name || "Thợ Gia Đình Xanh";
    select.add(new Option(name, String(worker.worker_id)));
  }
  select.value = selectedId || "";
  if (!select.value) {
    select.value = "";
    state.selectedWorkerId = null;
  }
  select.disabled = result.workers.length === 0;
  status.textContent = select.disabled ? "Chưa có thợ phù hợp. Bạn có thể đổi giờ hẹn hoặc chọn tự động tìm thợ."
    : selectedId && !select.value ? "Thợ đã chọn trước đó không phù hợp với lịch hẹn này. Vui lòng chọn lại."
    : "Đơn sẽ được gửi riêng cho thợ bạn chọn để xác nhận.";
  updateBookingWorkerSummary();
}

export function setWizardCategory(catId) {
  state.wizardCategory = catId;
  const db = window.GDX_DB;
  const activeServices = (db.services || []).filter(canSelectCustomerService);
  const match = activeServices.find((s) =>
    catId === "2" ? isCookingService(s) : !isCookingService(s),
  );
  if (match) {
    state.selectedServiceId = match.service_id;
  }
  rerenderCustomerScreen("1.2");
}

export function setBookingHours(h) {
  state.bookingHours = h;
  rerenderCustomerScreen("1.2");
}

export function updateBookingDraftField(field, value) {
  if (field === "scheduled_time" || field === "notes") {
    state.wizardDraft[field] = value;
  }
  if (field === "scheduled_time") updateBookingAddressSummary();
}

export function updateBookingSubmitStatus(message, status) {
  const statusEl = document.getElementById("bookingSubmitStatus");
  if (statusEl) statusEl.textContent = status === "error" ? "" : message;
  setAccessibleError(
    document.getElementById("bookingSubmitError"),
    status === "error" ? message : "",
  );
}

export async function submitNewBooking() {
  const key = newBookingAction();
  if (isActionPending(key)) return;
  if (state.customerBookingUnavailable) {
    updateBookingSubmitStatus("Tính năng đặt lịch đang tạm gián đoạn. Vui lòng thử lại sau.", "error");
    return;
  }
  const db = window.GDX_DB;

  // Check auth in Cold Start / Production mode
  if (!state.activeUserId) {
    showToast("Vui lòng đăng ký hoặc đăng nhập để tiếp tục đặt lịch.", {
      error: true,
    });
    switchPortal(0, "0.1");
    return;
  }
  let cust = getActiveCustomerProfile();
  if (!state.activeCustomerId && cust) {
    state.activeCustomerId = cust.customer_id;
  }
  if (!state.activeCustomerId) {
    showToast("Vui lòng hoàn tất thông tin hồ sơ khách hàng trước.", {
      error: true,
    });
    go("0.2");
    return;
  }

  const svc = (db.services || []).find(
    (s) =>
      String(s.service_id) === String(state.selectedServiceId) && s.is_active,
  );
  if (!svc) {
    updateBookingSubmitStatus("Vui lòng chọn một dịch vụ hợp lệ.", "error");
    return;
  }
  if (!cust || cust.customer_id == null) {
    showToast("Vui lòng hoàn tất thông tin hồ sơ khách hàng trước.", {
      error: true,
    });
    go("0.2");
    return;
  }

  const schedEl = document.getElementById("wizScheduledTime");
  const wardEl = document.getElementById("wizWardSelect");
  const addrEl = document.getElementById("wizAddress");
  const notesEl = document.getElementById("wizNotes");
  const latEl = document.getElementById("wizLat");
  const lngEl = document.getElementById("wizLng");

  const addressVal = addrEl ? addrEl.value.trim() : "";
  if (!addressVal) {
    showToast("Vui lòng lưu địa chỉ mặc định trong hồ sơ trước khi đặt lịch.", {
      error: true,
    });
    go("1.5");
    return;
  }

  const schedRaw = schedEl && schedEl.value ? schedEl.value : "";
  const schedMs = schedRaw ? Date.parse(schedRaw) : NaN;
  const scheduleError = document.getElementById("wizScheduledTimeError");
  setAccessibleError(scheduleError, "");
  if (!Number.isFinite(schedMs) || schedMs < Date.now() - 5 * 60 * 1000) {
    updateBookingSubmitStatus("", "");
    setAccessibleError(
      scheduleError,
      "Vui lòng chọn thời gian hẹn từ hiện tại trở đi.",
      schedEl,
    );
    if (schedEl) schedEl.focus();
    return;
  }

  const totalAmount = Number(
    svc.pricing_type === "hourly" ? svc.price * state.bookingHours : svc.price,
  );
  if (!Number.isFinite(totalAmount) || totalAmount < 0) {
    updateBookingSubmitStatus(
      "Giá dịch vụ hiện không hợp lệ. Vui lòng chọn dịch vụ khác.",
      "error",
    );
    return;
  }

  const chosenLat =
    latEl && latEl.value
      ? Number(latEl.value)
      : cust && cust.latitude
        ? Number(cust.latitude)
        : 10.741205;
  const chosenLng =
    lngEl && lngEl.value
      ? Number(lngEl.value)
      : cust && cust.longitude
        ? Number(cust.longitude)
        : 106.70211;

  const wardVal = wardEl && wardEl.value ? String(wardEl.value).trim() : "";
  if (!wardVal) {
    showToast("Vui lòng chọn phường/xã trong hồ sơ trước khi đặt lịch.", {
      error: true,
    });
    go("1.5");
    return;
  }

  const direct = state.wizardWorkerMode === "direct";
  const workerSelect = document.getElementById("wizWorkerSelect");
  const chosenWorkerId = direct && !workerSelect?.disabled ? workerSelect?.value || null : null;
  if (direct && (!chosenWorkerId || String(chosenWorkerId) !== String(state.selectedWorkerId))) {
    updateBookingSubmitStatus("Vui lòng chọn một thợ phù hợp hoặc chuyển sang tự động tìm thợ.", "error");
    workerSelect?.focus();
    return;
  }

  const newBooking = {
    customer_id: cust.customer_id,
    worker_id: chosenWorkerId,
    service_id: svc.service_id,
    scheduled_time: new Date(schedMs).toISOString(),
    total_amount: totalAmount,
    address: addressVal,
    ward_id: wardVal,
    latitude: chosenLat,
    longitude: chosenLng,
    notes: notesEl ? notesEl.value.trim() : "",
    changed_by: state.activeUserId || null,
  };

  const isCurrentWizard = () =>
    state.currentScreen === "1.2" && newBookingAction() === key;
  return withPendingAction(
    key,
    "Đang gửi yêu cầu đặt lịch…",
    async () => {
      updateBookingSubmitStatus("Đang gửi yêu cầu đặt lịch…", "loading");
      let res;
      try {
        res = await apiRequest("/api/bookings", {
          method: "POST",
          body: JSON.stringify(newBooking),
        });
      } catch (error) {
        const message =
          error instanceof Error
            ? error.message
            : "Không thể kết nối máy chủ để tạo đơn.";
        if (isCurrentWizard()) updateBookingSubmitStatus(message, "error");
        else showToast(message, { error: true });
        return;
      }

      const booking = res?.booking;
      const bookingId = booking?.booking_id;
      const validBookingId =
        (typeof bookingId === "number" &&
          Number.isSafeInteger(bookingId) &&
          bookingId > 0) ||
        (typeof bookingId === "string" &&
          (/^[1-9]\d*$/.test(bookingId) ||
            /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
              bookingId,
            )));
      const dispatchTypeValid = booking?.dispatch_type === (direct ? "direct" : "broadcast");
      const assignmentValid = direct
        ? String(booking?.worker_id) === String(chosenWorkerId)
        : booking?.worker_id == null;

      const responseMatchesRequest =
        booking &&
        (booking.service_id == null ||
          String(booking.service_id) === String(newBooking.service_id)) &&
        (booking.address == null || booking.address === newBooking.address) &&
        (booking.scheduled_time == null ||
          Date.parse(booking.scheduled_time) === schedMs) &&
        (booking.ward_id == null || String(booking.ward_id) === String(wardVal)) &&
        (booking.total_amount == null ||
          Number(booking.total_amount) === totalAmount) &&
        (booking.status == null || booking.status === "pending") &&
        dispatchTypeValid && assignmentValid;
      if (res?.ok !== true || !validBookingId || !responseMatchesRequest) {
        const message =
          (res && res.error) ||
          "Phản hồi máy chủ không khớp với thông tin đặt lịch. Vui lòng kiểm tra và thử lại.";
        if (isCurrentWizard()) {
          updateBookingSubmitStatus(message, "error");
          if (res?.code === "WORKER_UNAVAILABLE") {
            state.selectedWorkerId = null;
            refreshBookingWorkerOptions({ force: true });
          }
        }
        else showToast(message, { error: true });
        return;
      }

      const realBooking = res.booking;
      db.bookings = db.bookings || [];
      db.bookings.unshift(realBooking);

      db.booking_status_history = db.booking_status_history || [];
      if (
        res.history &&
        String(res.history.booking_id) === String(realBooking.booking_id)
      ) {
        db.booking_status_history.unshift(res.history);
      }

      const confirmation = direct ? "Đang chờ thợ bạn chọn xác nhận."
        : res.eligible_worker_count === 0 ? "Hiện chưa có thợ phù hợp trong khu vực. Đơn đang chờ nhận."
        : "Thợ phù hợp nhận trước sẽ được giao ca.";
      showToast(`Đã tạo đơn #${realBooking.booking_id}. ${confirmation}`);
      if (isCurrentWizard()) {
        state.wizardWorkerMode = "broadcast";
        state.selectedWorkerId = null;
        state.selectedBookingId = realBooking.booking_id;
        go("1.3", { bookingId: realBooking.booking_id });
      }
    },
    { announce: false },
  );
}

// 1.3: Theo dõi đơn hàng trực tiếp (Live Tracking)

export function closeTrackingDetailsDrawer() {
  const drawer = document.getElementById("v3TrackDetailsDrawer");
  if (!drawer?.classList.contains("is-open")) return false;
  const opener = document.getElementById("v3TrackDetailsToggle");
  drawer.classList.remove("is-open");
  opener?.setAttribute("aria-expanded", "false");
  restoreFocus(opener);
  return true;
}
async function pollTrackingBooking(container, bookingId) {
  if (state.currentScreen !== "1.3" || !container.isConnected) {
    if (trackingPollTimer !== null) clearInterval(trackingPollTimer);
    trackingPollTimer = null;
    return;
  }
  if (document.hidden || trackingPollInFlight) return;

  trackingPollInFlight = true;
  try {
    const result = await apiRequest(
      "/api/bookings/" + encodeURIComponent(bookingId),
    );
    if (
      !result ||
      !result.ok ||
      !result.booking ||
      state.currentScreen !== "1.3" ||
      String(state.selectedBookingId) !== String(bookingId) ||
      !container.isConnected
    )
      return;

    const db = window.GDX_DB;
    db.bookings = db.bookings || [];
    db.booking_status_history = db.booking_status_history || [];
    const bookingIndex = db.bookings.findIndex(
      (item) => String(item.booking_id) === String(bookingId),
    );
    const previousBooking =
      bookingIndex >= 0 ? db.bookings[bookingIndex] : null;
    const previousHistory = db.booking_status_history.filter(
      (item) => String(item.booking_id) === String(bookingId),
    );
    const nextHistory = Array.isArray(result.history) ? result.history : [];
    const historyKey = (rows) =>
      rows
        .map((item) =>
          [item.new_status, item.changed_at || item.created_at || ""].join("|"),
        )
        .sort()
        .join(";");
    const changed =
      !previousBooking ||
      previousBooking.status !== result.booking.status ||
      previousBooking.updated_at !== result.booking.updated_at ||
      previousBooking.payment_status !== result.booking.payment_status ||
      historyKey(previousHistory) !== historyKey(nextHistory);

    if (bookingIndex >= 0) db.bookings[bookingIndex] = result.booking;
    else db.bookings.unshift(result.booking);
    db.booking_status_history = db.booking_status_history
      .filter((item) => String(item.booking_id) !== String(bookingId))
      .concat(nextHistory);

    if (changed)
      renderScreen_1_3(container, { bookingId }, { preserveDrawer: true });
  } catch (_) {
    // Keep the current tracking view if a temporary refresh fails.
  } finally {
    trackingPollInFlight = false;
  }
}

function startTrackingBookingRefresh(container, bookingId) {
  if (trackingPollTimer !== null) clearInterval(trackingPollTimer);
  if (!state.authToken) {
    trackingPollTimer = null;
    return;
  }
  trackingPollTimer = setInterval(() => {
    pollTrackingBooking(container, bookingId);
  }, 5000);
}

let activeTrackingMap = null;

function mountTrackingLeafletMap(container, bk, fullProv, provName) {
  if (activeTrackingMap) {
    try {
      activeTrackingMap.remove();
    } catch (_) {
      // ignore cleanup error
    }
    activeTrackingMap = null;
  }
  const mapEl = container.querySelector("#v3TrackingLeafletMap");
  if (!mapEl || typeof window.L === "undefined") return;

  const custLat = Number(bk.latitude) || 10.7295;
  const custLng = Number(bk.longitude) || 106.7055;
  const map = window.L.map(mapEl, {
    center: [custLat, custLng],
    zoom: 15,
    zoomControl: false,
    scrollWheelZoom: true,
  });
  window.L.control.zoom({ position: "bottomright", zoomInTitle: "Phóng to", zoomOutTitle: "Thu nhỏ" }).addTo(map);
  window.L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>',
  }).addTo(map);

  const custIcon = window.L.divIcon({
    className: "custom-map-pin",
    html: `<div class="pin-marker-wrapper"><div class="pin-pulse"></div><div class="pin-svg-icon"><svg width="32" height="40" viewBox="0 0 34 42" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M17 0C7.61 0 0 7.61 0 17C0 29.75 17 42 17 42C17 42 34 29.75 34 17C34 7.61 26.39 0 17 0Z" fill="#1B4332"/><circle cx="17" cy="17" r="7.5" fill="#FFFFFF"/><circle cx="17" cy="17" r="4.5" fill="#1F7A5C"/></svg></div></div>`,
    iconSize: [32, 40],
    iconAnchor: [16, 40],
    popupAnchor: [0, -38],
  });
  window.L.marker([custLat, custLng], { icon: custIcon })
    .addTo(map)
    .bindPopup(`<strong>Điểm hẹn</strong><br/>${escapeHtml(bk.address || "")}`);

  const provLat = fullProv && Number(fullProv.lattitude);
  const provLng = fullProv && Number(fullProv.longtitude);
  if (Number.isFinite(provLat) && Number.isFinite(provLng) && provLat !== 0 && provLng !== 0) {
    const workerIcon = window.L.divIcon({
      className: "custom-map-pin",
      html: `<div class="pin-marker-wrapper"><div class="pin-svg-icon"><svg width="30" height="38" viewBox="0 0 34 42" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M17 0C7.61 0 0 7.61 0 17C0 29.75 17 42 17 42C17 42 34 29.75 34 17C34 7.61 26.39 0 17 0Z" fill="#B04610"/><circle cx="17" cy="17" r="7.5" fill="#FFFFFF"/><circle cx="17" cy="17" r="4.5" fill="#B04610"/></svg></div></div>`,
      iconSize: [30, 38],
      iconAnchor: [15, 38],
      popupAnchor: [0, -36],
    });
    window.L.marker([provLat, provLng], { icon: workerIcon })
      .addTo(map)
      .bindPopup(`<strong>${escapeHtml(provName)}</strong>`);
    window.L.polyline([[provLat, provLng], [custLat, custLng]], {
      color: "#1F7A5C",
      weight: 3,
      dashArray: "6 8",
      opacity: 0.85,
    }).addTo(map);
    map.fitBounds(
      window.L.latLngBounds([[custLat, custLng], [provLat, provLng]]),
      window.innerWidth > 900
        ? { paddingTopLeft: [440, 70], paddingBottomRight: [50, 70], maxZoom: 16 }
        : { padding: [50, 50], maxZoom: 16 },
    );
  } else if (window.innerWidth > 900) {
    map.panBy([-190, 0], { animate: false });
  }

  activeTrackingMap = map;
  setTimeout(() => {
    try {
      activeTrackingMap?.invalidateSize();
    } catch (_) {
      // ignore
    }
  }, 150);
}

export function renderScreen_1_3(
  container,
  params = {},
  { preserveDrawer = false } = {},
) {
  if (trackingPollTimer !== null) {
    clearInterval(trackingPollTimer);
    trackingPollTimer = null;
  }
  const db = window.GDX_DB;
  if (params.bookingId) state.selectedBookingId = params.bookingId;

  const custBookings = (db.bookings || []).filter(
    (b) => String(b.customer_id) === String(state.activeCustomerId),
  );
  const bk =
    custBookings.find(
      (b) => String(b.booking_id) === String(state.selectedBookingId),
    ) || custBookings[0];

  if (!bk) {
    container.innerHTML = `
    <div class="screen-header">
      <div>
        <h1 class="screen-title">Theo dõi lịch hẹn</h1>
      </div>
    </div>
    <div class="empty-state-card" style="padding: 48px 24px;">
      <h2 class="panel-title" style="margin-bottom: 8px;">Bạn chưa có đơn đặt lịch nào</h2>
      <p class="field-hint" style="max-width: 480px; margin: 0 auto 20px auto;">
        Tiến độ và vị trí của Đối tác Thợ sẽ được hiển thị trực tiếp tại đây sau khi bạn hoàn tất tạo đơn đặt lịch đầu tiên.
      </p>
      <button type="button" class="primary-btn" onclick="GDXApp.go('1.2')">
        Đặt lịch dịch vụ ngay &rarr;
      </button>
    </div>
  `;
    return;
  }

  state.selectedBookingId = bk.booking_id;
  const svc = (db.services || []).find((s) => String(s.service_id) === String(bk.service_id));
  const prov = (db.worker_public_profiles || []).find(
    (p) => String(p.worker_id) === String(bk.worker_id),
  );
  const fullProv = (db.worker_profiles || []).find(
    (p) => String(p.worker_id) === String(bk.worker_id),
  );
  const history = (db.booking_status_history || []).filter(
    (h) => String(h.booking_id) === String(bk.booking_id),
  );
  const distKm =
    fullProv && bk.latitude
      ? calcDistanceKm(
          bk.latitude,
          bk.longitude,
          fullProv.lattitude,
          fullProv.longtitude,
        )
      : "0";

  const statusOrder = ["pending", "confirmed", "in_progress", "completed"];
  const currentStepIdx = statusOrder.indexOf(bk.status);

  const awaitingSelectedWorker = bk.status === "pending" && bk.dispatch_type === "direct" && bk.worker_id != null;
  const statusMeta = awaitingSelectedWorker
    ? { ...bookingStatuses.pending, headline: "Đang chờ thợ bạn chọn xác nhận" }
    : bookingStatuses[bk.status] || unknownBookingStatus;

  const getStepFullTime = (targetStatus) => {
    const match = history.find((h) => h.new_status === targetStatus);
    const raw = match && (match.changed_at || match.created_at);
    if (!raw) return "";
    const date = new Date(raw);
    if (Number.isNaN(date.getTime())) return "";
    return formatDateTime(raw);
  };

  let timelineSteps = statusOrder.map((status, index) => {
    const time = getStepFullTime(status);
    const done = currentStepIdx > index || (currentStepIdx < 0 && Boolean(time)) ||
      (bk.status === "completed" && status === "completed");
    return {
      title: status === "pending" ? "Đã đặt lịch" : bookingStatuses[status].label,
      time,
      state: done ? "is-done" : currentStepIdx === index ? "is-current" : "is-upcoming",
    };
  });
  if (currentStepIdx < 0) {
    timelineSteps = timelineSteps.filter((step) => step.state === "is-done");
    timelineSteps.push({ title: statusMeta.label, time: getStepFullTime(bk.status), state: "is-current" });
  }

  const stepIcon = (st) => {
    if (st === "is-done") return "&#10003;";
    if (st === "is-current") return "&#9679;";
    return "&#9675;";
  };

  const distNum = parseFloat(distKm);
  const distLabel = !prov
    ? bk.status === "pending" ? "Đang định vị thợ gần bạn" : "Chưa có thợ được phân công"
    : Number.isFinite(distNum) && distNum <= 0.05
      ? "Cách 0m (Tại nhà)"
      : `Cách ${distKm} km`;

  const provName = prov?.full_name || (bk.status === "pending" ? "Đang điều phối thợ" : "Chưa có thông tin thợ");
  const workerCardTag = prov ? "button" : "div";
  const provPhone =
    (prov && prov.phone) || (fullProv && fullProv.phone) || "0912 345 678";
  const totalPay = (bk.total_amount || 0) + (bk.total_incidental || 0);
  const showPayPrimary =
    bk.payment_status === "unpaid" &&
    currentStepIdx >= 0 && bk.status !== "completed";
  const showReview = canReviewBooking(bk, db.reviews);

  const previousDrawer = preserveDrawer
    ? container.querySelector("#v3TrackDetailsDrawer")
    : null;
  const drawerWasOpen = previousDrawer?.classList.contains("is-open") ?? false;
  const drawerHadFocus = previousDrawer?.contains(document.activeElement);
  const openerHadFocus =
    preserveDrawer && document.activeElement?.id === "v3TrackDetailsToggle";

  container.innerHTML = `
  <div class="v3-tracking-stage">
    <!-- Subtle Map Roads & Grid Layer -->
    <div class="v3-tracking-map-grid" aria-hidden="true"></div>
    <div id="v3TrackingLeafletMap" class="v3-tracking-map-canvas" aria-label="Bản đồ vị trí ca dịch vụ"></div>

    <div class="v3-track-controls">
      <div class="v3-track-top-controls">
        ${
          custBookings.length > 1
            ? `<select class="v3-track-select" onchange="GDXApp.go('1.3', {bookingId: this.value})" aria-label="Chọn đơn hàng cần xem">
                ${custBookings
                  .map((b) => {
                    const s = db.services.find(
                      (x) => x.service_id === b.service_id,
                    );
                    return `<option value="${b.booking_id}" ${b.booking_id === bk.booking_id ? "selected" : ""}>#${shortCode(b.booking_id)} · ${s ? s.title : ""}</option>`;
                  })
                  .join("")}
              </select>`
            : ""
        }
        <button type="button" id="v3TrackDetailsToggle" class="v3-track-chip-btn" aria-controls="v3TrackDetailsDrawer" aria-expanded="${drawerWasOpen}">
          Chi tiết đơn &amp; Hóa đơn
        </button>
        <button type="button" class="v3-track-chip-btn" onclick="GDXApp.go('1.4')">
          Lịch hẹn
        </button>
      </div>

      <!-- Collapsible Invoice & Status History Drawer -->
      <section id="v3TrackDetailsDrawer" class="v3-track-details-drawer${drawerWasOpen ? " is-open" : ""}" aria-labelledby="v3TrackDetailsTitle">
        <div class="v3-track-drawer-head">
          <strong id="v3TrackDetailsTitle">Chi tiết hóa đơn &amp; Nhật ký (#${shortCode(bk.booking_id)})</strong>
          <button type="button" class="v3-track-drawer-close" aria-label="Đóng chi tiết đơn và hóa đơn">&times;</button>
        </div>
        <div class="v3-track-drawer-body">
          <div class="slip-row">
            <span class="field-hint">Gói dịch vụ</span>
            <span class="slip-dots"></span>
            <strong>${svc ? svc.title : ""}</strong>
          </div>
          <div class="slip-row">
            <span class="field-hint">Phí cơ bản</span>
            <span class="slip-dots"></span>
            <strong class="num">${formatMoney(bk.total_amount)}</strong>
          </div>
          <div class="slip-row">
            <span class="field-hint">Phát sinh</span>
            <span class="slip-dots"></span>
            <strong class="num">${formatMoney(bk.total_incidental)}</strong>
          </div>
          <div class="slip-total" style="margin-top:8px;">
            <strong>Tổng thanh toán</strong>
            <span class="slip-total-price num">${formatMoney(totalPay)}</span>
          </div>
          <div style="margin-top:14px; font-weight:600; font-size:13px;">Nhật ký trạng thái</div>
          <div class="audit-timeline" style="margin-top:8px; max-height:180px; overflow:auto;">
            ${history
              .map(
                (h) => `
              <div class="audit-item">
                <div style="display:flex; justify-content:space-between; gap:8px;">
                  <strong>${h.old_status || h.previous_status ? `${h.old_status || h.previous_status} &rarr; ${h.new_status}` : `Khởi tạo (${h.new_status})`}</strong>
                  <span class="field-hint num">${formatDateTime(h.changed_at || h.created_at)}</span>
                </div>
                <div class="field-hint">${h.reason || "Cập nhật trạng thái lịch hẹn"}</div>
              </div>`,
              )
              .join("")}
          </div>
        </div>
      </section>
    </div>

    <!-- Left Floating White Card (Figma 1.3 1:1) -->
    <aside class="v3-tracking-card" aria-label="Tiến độ ca dịch vụ">
      <div class="v3-track-status-pill ${statusMeta.pillClass}">
        <span class="v3-track-status-dot"></span>
        <span>${statusMeta.label} &middot; #${shortCode(bk.booking_id)}</span>
      </div>

      <h1 class="v3-track-headline">${statusMeta.headline}</h1>

      <div class="v3-track-steps" role="list">
        ${timelineSteps
          .map(
            (step) => `
          <div class="v3-track-step ${step.state}" role="listitem">
            <span class="v3-track-step-icon" aria-hidden="true">${stepIcon(step.state)}</span>
            <span class="v3-track-step-text">
              ${step.title}
              ${step.time ? `<span class="v3-track-step-time">${escapeHtml(step.time)}</span>` : ""}
            </span>
          </div>`,
          )
          .join("")}
      </div>

      <${workerCardTag} class="v3-track-worker-card" ${prov ? `type="button" aria-label="Xem hồ sơ ${escapeHtml(provName)}" aria-describedby="trackingWorkerMeta" onclick="GDXApp.openModal('1.7', {workerId: ${inlineIdentifier(prov.worker_id)}})"` : ""}>
        <span class="v3-track-worker-info">
          <span class="v3-track-worker-name">${provName}</span>
          <span class="v3-track-worker-meta" id="trackingWorkerMeta">
            ${
              prov
                ? `<span class="v3-track-star">&#9733;</span> <span class="num">${prov.average_rating}</span> &middot; <span class="num">${provPhone}</span>`
                : bk.status === "pending" && !awaitingSelectedWorker ? "Hệ thống đang gửi thông báo tới thợ trong khu vực" : ""
            }
          </span>
        </span>
      </${workerCardTag}>

      <div class="v3-track-actions">
        ${
          showPayPrimary
            ? `<button type="button" class="v3-track-btn-primary" onclick="GDXApp.openModal('1.8', {bookingId: ${inlineIdentifier(bk.booking_id)}})">
                Thanh toán (${formatMoney(totalPay)})
              </button>`
            : showReview
              ? `<button type="button" class="v3-track-btn-primary" onclick="GDXApp.openModal('1.9', {bookingId: ${inlineIdentifier(bk.booking_id)}})">
                  Đánh giá thợ
                </button>`
              : ""
        }
        <button type="button" class="v3-track-btn-danger" onclick="GDXApp.openModal('1.11', {bookingId: ${inlineIdentifier(bk.booking_id)}})">
          Hỗ trợ / Sự cố
        </button>
      </div>

      ${
        bk.status === "pending" || bk.status === "confirmed"
          ? `<button type="button" class="v3-track-cancel-link" onclick="GDXApp.openModal('1.10', {bookingId: ${inlineIdentifier(bk.booking_id)}})">
              Yêu cầu hủy lịch hẹn này
            </button>`
          : ""
      }
    </aside>

    <!-- Map Floating Worker Pin -->
    <div class="v3-track-map-pin-wrap">
      <div class="v3-track-map-pulse" aria-hidden="true"></div>
      <div class="v3-track-map-pin">
        <span class="v3-track-pin-dot" aria-hidden="true">&#128205;</span>
        <span>${provName} &middot; ${distLabel}</span>
      </div>
      <div class="v3-track-map-address">${bk.address}</div>
    </div>
  </div>
`;
  const opener = container.querySelector("#v3TrackDetailsToggle");
  const drawer = container.querySelector("#v3TrackDetailsDrawer");
  const closeButton = drawer.querySelector(".v3-track-drawer-close");
  opener.addEventListener("click", () => {
    if (closeTrackingDetailsDrawer()) return;
    drawer.classList.add("is-open");
    opener.setAttribute("aria-expanded", "true");
    closeButton.focus();
  });
  closeButton.addEventListener("click", closeTrackingDetailsDrawer);
  if (drawerHadFocus) closeButton.focus({ preventScroll: true });
  else if (openerHadFocus) opener.focus({ preventScroll: true });

  mountTrackingLeafletMap(container, bk, fullProv, provName);
  startTrackingBookingRefresh(container, bk.booking_id);
}

// 1.4: Quản lý lịch hẹn dịch vụ
export function renderScreen_1_4(container) {
  const db = window.GDX_DB;
  const allBookings = (db.bookings || []).filter(
    (b) => String(b.customer_id) === String(state.activeCustomerId),
  );
  const statusCounts = new Map();
  for (const booking of allBookings) {
    statusCounts.set(booking.status, (statusCounts.get(booking.status) || 0) + 1);
  }
  const filters = [
    ["all", "Tất cả", allBookings.length],
    ...Object.entries(bookingStatuses).map(([status, { label }]) => [status, label, statusCounts.get(status) || 0]),
  ];
  const filtered = state.bookingListFilter === "all"
    ? allBookings
    : allBookings.filter((booking) => booking.status === state.bookingListFilter);

  const getPrimaryAction = (b) => {
    if (b.status === "in_progress" || b.status === "confirmed") {
      return {
        label: "Theo dõi ca &rarr;",
        onclick: `GDXApp.go('1.3', {bookingId: ${inlineIdentifier(b.booking_id)}})`,
      };
    }
    if (b.status === "pending") {
      if (b.payment_status === "unpaid") {
        return {
          label: "Thanh toán &rarr;",
          onclick: `GDXApp.openModal('1.8', {bookingId: ${inlineIdentifier(b.booking_id)}})`,
        };
      }
      return {
        label: "Hủy lịch",
        onclick: `GDXApp.openModal('1.10', {bookingId: ${inlineIdentifier(b.booking_id)}})`,
      };
    }
    if (canReviewBooking(b, db.reviews)) {
      return {
        label: "Đánh giá &#9733;",
        onclick: `GDXApp.openModal('1.9', {bookingId: ${inlineIdentifier(b.booking_id)}})`,
      };
    }
    return {
      label: "Đặt lại",
      onclick: `GDXApp.go('1.2', {serviceId: ${inlineIdentifier(b.service_id)}})`,
    };
  };

  container.innerHTML = `
  <div class="v3-appointments-page">
    <div class="v3-appointments-header">
      <h1 class="v3-appointments-title">Lịch hẹn dịch vụ của bạn</h1>
      <button type="button" class="v3-appointments-new-btn" onclick="GDXApp.go('1.2')">
        + Đặt lịch mới
      </button>
    </div>

    <div class="v3-appointments-filters" role="group" aria-label="Lọc lịch hẹn">
      ${filters.map(([status, label, count]) => {
        const active = state.bookingListFilter === status;
        return `<button type="button" id="appointmentFilter-${status}" aria-pressed="${active}" class="v3-appt-filter-pill ${active ? "is-active" : ""}" onclick="GDXApp.setBookingListFilter('${status}')">
          ${label} <span class="num">${count}</span>
        </button>`;
      }).join("")}
    </div>

    <div class="v3-appointments-list">
      ${
        filtered.length === 0
          ? `
          <div class="panel empty-state-card" style="text-align:center; padding:48px 24px; border-radius:20px;">
            <h3 style="margin-bottom:8px;">${allBookings.length === 0 ? "Bạn chưa có lịch hẹn dịch vụ nào" : "Không có lịch hẹn phù hợp bộ lọc"}</h3>
            <p class="field-hint" style="max-width:440px; margin:0 auto 20px;">
              ${
                allBookings.length === 0
                  ? "Hãy khám phá danh mục dịch vụ Gia Đình Xanh và đặt lịch hẹn đầu tiên của bạn."
                  : 'Thử chuyển sang bộ lọc "Tất cả" để xem toàn bộ lịch hẹn.'
              }
            </p>
            <button type="button" class="v3-appointments-new-btn" onclick="GDXApp.go('1.1')">
              Khám phá dịch vụ ngay
            </button>
          </div>
          `
          : filtered
              .map((b) => {
                const svc = (db.services || []).find((s) => String(s.service_id) === String(b.service_id));
                const prov = (db.worker_public_profiles || []).find(
                  (p) => String(p.worker_id) === String(b.worker_id),
                );
                const pill = bookingStatuses[b.status] || unknownBookingStatus;
                const action = getPrimaryAction(b);

                return `
          <article class="v3-booking-row">
            <button type="button" class="v3-booking-open" onclick="GDXApp.go('1.3', {bookingId: ${inlineIdentifier(b.booking_id)}})">
              <img src="${getServiceImage(svc)}" alt="" class="v3-booking-thumb">
              <span class="v3-booking-info">
                <span class="v3-booking-title">
                  <span class="sr-only">Xem lịch hẹn </span><span class="num">#${shortCode(b.booking_id)}</span> &middot; ${svc ? svc.title : "Dịch vụ"}
                </span>
                <span class="v3-booking-meta">
                  <span class="num">${formatDateTime(b.scheduled_time)}</span> &middot;
                  Thợ: ${prov ? escapeHtml(prov.full_name) : b.status === "pending" ? "Đang tìm thợ" : "Chưa có thông tin"}
                </span>
              </span>
            </button>

            <div class="v3-booking-status-col">
              <span class="v3-booking-pill ${pill.pillClass}">
                <span class="v3-booking-pill-icon" aria-hidden="true">${b.status === "completed" ? "✓" : "●"}</span>
                <span>${pill.label}</span>
              </span>
            </div>

            <div class="v3-booking-action-col">
              <button type="button" class="v3-booking-action-btn" onclick="${action.onclick}">
                ${action.label}
              </button>
            </div>
          </article>`;
              })
              .join("")
      }
    </div>
  </div>
`;
}

export function setBookingListFilter(filter) {
  state.bookingListFilter = filter;
  rerenderCustomerScreen("1.4");
}

// 1.5: Hồ sơ cá nhân & Sổ địa chỉ
export function renderScreen_1_5(container) {
  const db = window.GDX_DB;
  const u = (db.users || []).find((user) => String(user.user_id) === String(state.activeUserId)) || state.currentUser || {};
  const cust = getActiveCustomerProfile() || {};
  const latitude = cust.latitude ?? 10.7769;
  const longitude = cust.longitude ?? 106.7009;
  const fullName = u.full_name?.trim() || "Khách hàng";
  const initials = fullName.split(/\s+/).slice(-2).map((part) => part[0]).join("").toLocaleUpperCase("vi");
  const provinces = db.province || db.provinces || [];
  const allWards = db.ward || db.wards || [];
  const currentWard = allWards.find(
    (w) => String(w.ward_id) === String(cust.ward_id),
  );
  const currentProvId = currentWard
    ? String(currentWard.provinceId)
    : provinces.find((p) => p.provinceId === "29" || p.provinceId === "79")
        ?.provinceId || "29";
  const wardsForProv = allWards.filter(
    (w) => !w.provinceId || String(w.provinceId) === String(currentProvId),
  );
  const wardsToRender =
    wardsForProv.length > 0 ? wardsForProv : allWards.slice(0, 100);
  const savedAddrs = (db.customer_addresses || []).filter(
    (a) => String(a.customer_id) === String(cust.customer_id),
  );
  const hasSavedDefault = savedAddrs.some((a) => a.is_default && a.street_address === cust.default_address &&
    String(a.ward_id) === String(cust.ward_id));

  container.innerHTML = `
  <div class="v3-profile-page">
    <header class="customer-profile-header">
      <h1 class="v3-profile-page-title">Hồ sơ khách hàng</h1>
      <p>Quản lý thông tin liên hệ và địa chỉ dùng khi đặt lịch.</p>
    </header>

    <form id="customerProfileForm" class="v3-profile-grid" onsubmit="event.preventDefault(); GDXApp.saveCustomerProfile(this, event.submitter);">
      <section class="v3-profile-card" aria-labelledby="customerContactTitle">
        <h2 class="v3-address-card-title" id="customerContactTitle">Thông tin liên hệ</h2>
        <div class="v3-profile-identity">
          ${u.avatar_url
            ? `<img src="${escapeHtml(u.avatar_url)}" alt="" class="v3-profile-avatar">`
            : `<span class="v3-profile-avatar customer-profile-initials" aria-hidden="true">${escapeHtml(initials)}</span>`}
          <div class="v3-profile-name">${escapeHtml(fullName)}</div>
        </div>

        <div class="v3-profile-fields">
          <div class="v3-profile-field">
            <label for="profFullName">Họ và tên</label>
            <input type="text" id="profFullName" name="full_name" class="v3-profile-input" value="${escapeHtml(u.full_name || "")}" autocomplete="name" required>
          </div>
          <div class="v3-profile-field">
            <label for="profPhone">Số điện thoại</label>
            <input type="tel" id="profPhone" name="phone_number" class="v3-profile-input num" value="${escapeHtml(u.phone_number || "")}" autocomplete="tel" required pattern="0[0-9]{9,10}" data-validation-message="Số điện thoại cần có 10 hoặc 11 chữ số và bắt đầu bằng 0.">
          </div>
          <div class="v3-profile-field">
            <label for="profEmail">Email</label>
            <input type="email" id="profEmail" name="email" class="v3-profile-input" value="${escapeHtml(u.email || "")}" readonly>
          </div>
        </div>

        <p id="customerProfileError" class="accessible-error" role="alert" data-validation-error></p>
        <button type="submit" class="v3-profile-save-btn" data-pending-action="${escapeHtml(profileAction())}">
          Lưu thông tin cá nhân
        </button>
        <div class="customer-profile-security">
          <h3>Mật khẩu</h3>
          <button type="button" class="v3-profile-secondary-btn" onclick="GDXApp.openModal('CUSTOMER_PASSWORD')">Đổi mật khẩu</button>
        </div>
      </section>

      <section class="v3-address-card" aria-labelledby="customerAddressTitle">
        <div class="v3-address-card-head">
          <h2 class="v3-address-card-title" id="customerAddressTitle">Sổ địa chỉ</h2>
          <button type="button" class="v3-address-add-btn" data-pending-action="${escapeHtml(addressAction())}" onclick="GDXApp.openAddAddressModal()">
            + Thêm địa chỉ
          </button>
        </div>

        <div class="v3-address-pill-list">
          ${hasSavedDefault ? "" : `<div class="v3-address-pill is-default">
            <span class="customer-address-icon" aria-hidden="true">${Icons.pin()}</span>
            <div class="customer-address-copy">
              <strong>Địa chỉ mặc định</strong>
              <span>${escapeHtml(cust.default_address || "Chưa lưu địa chỉ")}</span>
            </div>
          </div>`}
          ${savedAddrs
            .map(
              (a) => `
            <div class="v3-address-pill ${a.is_default ? "is-default" : ""}">
               <span class="customer-address-icon" aria-hidden="true">${Icons.pin()}</span>
               <div class="customer-address-copy">
                 <strong>${escapeHtml(a.tag || a.label || "Địa chỉ")}${a.is_default ? ' <span class="customer-address-default">Mặc định</span>' : ""}</strong>
                 <span>${escapeHtml(a.street_address || "")}</span>
               </div>
               <span class="v3-address-pill-actions">
                 <button type="button" class="v3-addr-mini-btn" data-pending-action="${escapeHtml(addressAction())}" data-pending-label="…" aria-label="Sửa địa chỉ ${escapeHtml(a.street_address || a.tag || "đã lưu")}" onclick="GDXApp.openAddAddressModal(${inlineIdentifier(a.address_id)})">S&#7917;a</button>
                 ${!a.is_default ? `<button type="button" class="v3-addr-mini-btn" data-pending-action="${escapeHtml(addressAction())}" data-pending-label="…" aria-label="Đặt mặc định địa chỉ ${escapeHtml(a.street_address || a.tag || "đã lưu")}" onclick="GDXApp.setDefaultCustomerAddress(${inlineIdentifier(a.address_id)})">Mặc định</button>` : ""}
                 <button type="button" class="v3-addr-mini-btn is-del" data-pending-action="${escapeHtml(addressAction())}" data-pending-label="…" aria-label="Xóa địa chỉ ${escapeHtml(a.street_address || a.tag || "đã lưu")}" onclick="GDXApp.deleteCustomerAddress(${inlineIdentifier(a.address_id)})">Xóa</button>
              </span>
            </div>`,
            )
            .join("")}
        </div>

        <div class="customer-address-editor">
          <h3>Vị trí mặc định cho lịch hẹn</h3>
          <div class="form-row-2">
            <div class="field-group">
              <label class="field-label" for="profProv">Tỉnh / Thành phố</label>
              <select id="profProv" class="select" onchange="GDXApp.handleProvinceChange('profProv', 'profWard')">
                ${provinces.map((p) => `<option value="${escapeHtml(p.provinceId)}" ${String(p.provinceId) === String(currentProvId) ? "selected" : ""}>${escapeHtml(p.name)}</option>`).join("")}
              </select>
            </div>
            <div class="field-group">
              <label class="field-label" for="profWard">Phường / Xã mặc định</label>
              <select id="profWard" name="ward_id" class="select" required>
                ${cust.ward_id ? "" : '<option value="" selected disabled>Chọn phường / xã</option>'}
                ${wardsToRender.map((w) => `<option value="${escapeHtml(w.ward_id)}" ${String(w.ward_id) === String(cust.ward_id) ? "selected" : ""}>${escapeHtml(w.name)}</option>`).join("")}
              </select>
            </div>
          </div>
          <div class="field-group">
            <label class="field-label" for="profAddress">Địa chỉ mặc định</label>
            <input type="text" id="profAddress" name="default_address" class="input" value="${escapeHtml(cust.default_address || "")}" autocomplete="street-address" required>
          </div>
          <div class="geo-map-card">
            <div id="customerProfileMap" class="geo-map-container" tabindex="0" role="region" aria-label="Bản đồ vị trí khách hàng"></div>
            <div class="geo-map-footer">
              <div>
                <span>Tọa độ:</span>
                <span id="profCoordText" class="geo-coords-tag">${escapeHtml(String(latitude))}, ${escapeHtml(String(longitude))}</span>
              </div>
              <button type="button" class="btn btn-secondary btn-sm" onclick="GDXApp.locateUserGPS('profLat', 'profLng', 'profCoordText', 'profAddress', 'profProv', 'profWard')">
                ${Icons.pin()} Định vị GPS
              </button>
            </div>
          </div>
          <div class="form-row-2">
            <div class="field-group">
              <label class="field-label" for="profLat">Vĩ độ</label>
              <input type="number" step="any" min="-90" max="90" id="profLat" name="latitude" class="input num" value="${escapeHtml(String(latitude))}" required>
            </div>
            <div class="field-group">
              <label class="field-label" for="profLng">Kinh độ</label>
              <input type="number" step="any" min="-180" max="180" id="profLng" name="longitude" class="input num" value="${escapeHtml(String(longitude))}" required>
            </div>
          </div>
          <p id="customerLocationError" class="accessible-error" role="alert" data-validation-error></p>
          <button type="submit" id="updateProfileLocationBtn" class="v3-profile-save-btn" data-pending-action="${escapeHtml(profileAction())}" disabled>
            Lưu vị trí mặc định
          </button>
        </div>
      </section>
    </form>
  </div>
`;

  // Khởi tạo bản đồ tương tác cho màn hình hồ sơ
  initCustomerLocationPicker({
    containerId: "customerProfileMap",
    lat: Number(latitude),
    lng: Number(longitude),
    zoom: 15,
    latInputId: "profLat",
    lngInputId: "profLng",
    coordTextId: "profCoordText",
    addrInputId: "profAddress",
    provSelectId: "profProv",
    wardSelectId: "profWard",
  });

  const locationButton = document.getElementById("updateProfileLocationBtn");
  const locationInputs = [
    document.getElementById("profLat"),
    document.getElementById("profLng"),
    document.getElementById("profAddress"),
    document.getElementById("profProv"),
    document.getElementById("profWard"),
  ];
  const originalLocation = [
    String(latitude),
    String(longitude),
    String(cust.default_address || ""),
    String(currentProvId),
    String(cust.ward_id || ""),
  ];
  const updateLocationButtonState = () => {
    if (!locationButton || isActionPending(profileAction())) return;
    const changed = locationInputs.some(
      (input, index) =>
        input && String(input.value) !== originalLocation[index],
    );
    locationButton.disabled = !changed;
  };
  updateProfileLocationButtons.set(
    container.querySelector("#customerProfileForm"),
    updateLocationButtonState,
  );
  locationInputs.forEach((input) => {
    input?.addEventListener("input", updateLocationButtonState);
    input?.addEventListener("change", updateLocationButtonState);
  });
}

export async function saveCustomerProfile(form, submitter) {
  const userId = state.activeUserId;
  const key = profileAction();
  if (isActionPending(key)) return;
  if (!isCurrentForm(form) || !form.reportValidity()) return;
  const feedback = form.querySelector(submitter?.id === "updateProfileLocationBtn" ? "#customerLocationError" : "#customerProfileError");
  form.querySelectorAll("[data-validation-error]").forEach((region) => setAccessibleError(region, ""));
  const db = window.GDX_DB || {};
  const fullName = form.full_name.value.trim();
  const phoneNumber = form.phone_number.value.trim();
  const cust = getActiveCustomerProfile();
  const wardId = form.ward_id.value;
  const defaultAddress = form.default_address.value.trim();
  const lat = Number(form.latitude.value);
  const lng = Number(form.longitude.value);

  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    Math.abs(lat) > 90 ||
    Math.abs(lng) > 180
  ) {
    const invalidCoordinate =
      !Number.isFinite(lat) || Math.abs(lat) > 90
        ? form.latitude
        : form.longitude;
    setAccessibleError(
      feedback,
      "Vui lòng chọn tọa độ hợp lệ trên bản đồ.",
      invalidCoordinate,
    );
    invalidCoordinate.focus();
    return;
  }

  try {
    await withPendingAction(key, "Đang lưu hồ sơ…", async () => {
      const res = await apiRequest("/api/customer/profile", {
        method: "PUT",
        body: JSON.stringify({
          user_id: userId,
          customer_id: state.activeCustomerId || (cust && cust.customer_id),
          full_name: fullName,
          phone_number: phoneNumber,
          ward_id: wardId,
          default_address: defaultAddress,
          latitude: lat,
          longitude: lng,
        }),
      });

      if (!res?.ok || !res.customer_profile) {
        showRequestError(
          feedback,
          res?.error || "Không thể cập nhật hồ sơ khách hàng.",
        );
        return;
      }

      if (cust) Object.assign(cust, res.customer_profile);
      else (db.customer_profiles ??= []).push(res.customer_profile);
      const user = (db.users || []).find(
        (item) => String(item.user_id) === String(userId),
      );
      if (user) {
        user.full_name = fullName;
        user.phone_number = phoneNumber;
      }
      if (state.activeUserId !== userId) return;
      if (state.currentUser) {
        state.currentUser.full_name = fullName;
        state.currentUser.phone_number = phoneNumber;
      }
      state.activeCustomerId = res.customer_profile.customer_id;
      state.bookingAddressSelection = null;
      state.wizardDraft.ward_id = wardId;
      state.wizardDraft.address = defaultAddress;
      state.wizardDraft.latitude = lat;
      state.wizardDraft.longitude = lng;

      showToast("Đã cập nhật hồ sơ và vị trí khách hàng.");
      if (state.currentScreen === "1.5") go("1.5");
    });
  } finally {
    updateProfileLocationButtons.get(
      document.getElementById("customerProfileForm"),
    )?.();
  }
}

export async function openAddAddressModal(addressId = null) {
  const key = addressAction();
  if (isActionPending(key)) return;
  const draftKey = `${key}:${addressId ?? "new"}`;
  const draft = addressDrafts.get(draftKey);
  const db = window.GDX_DB || {};
  const current = (db.customer_addresses || []).find(
    (item) => String(item.address_id) === String(addressId),
  );
  const tag = prompt(
    "\u0054\u00ean g\u1ee3i \u0111\u1ecba ch\u1ec9 (VD: Nh\u00e0 ri\u00eang, V\u0103n ph\u00f2ng):",
    draft?.tag ?? (current?.tag || "V\u0103n ph\u00f2ng"),
  );
  if (!tag || !tag.trim()) return;
  const streetAddress = prompt(
    "\u0110\u1ecba ch\u1ec9 chi ti\u1ebft (s\u1ed1 nh\u00e0, t\u00ean \u0111\u01b0\u1eddng):",
    draft?.street_address ?? (current?.street_address || ""),
  );
  if (!streetAddress || !streetAddress.trim()) return;
  const input = { tag: tag.trim(), street_address: streetAddress.trim() };
  addressDrafts.set(draftKey, input);

  if (!current) {
    const profile = getActiveCustomerProfile();
    const saved = await addCustomerAddress(
      input.tag,
      input.street_address,
      profile ? profile.ward_id : "27403",
      false,
    );
    if (saved) addressDrafts.delete(draftKey);
    return;
  }

  return withPendingAction(key, "Đang cập nhật địa chỉ…", async () => {
    const result = await apiRequest(
      "/api/customer/addresses/" + encodeURIComponent(current.address_id),
      {
        method: "PUT",
        body: JSON.stringify({ ...input, ward_id: current.ward_id }),
      },
    );
    if (!result?.ok || !result.address) {
      showToast(result?.error || "Không thể cập nhật địa chỉ.", {
        error: true,
      });
      return;
    }
    addressDrafts.delete(draftKey);
    Object.assign(current, result.address);
    showToast("Đã cập nhật địa chỉ.");
    if (state.currentScreen === "1.5") go("1.5");
  });
}

// 1.6: Danh sách Dịch vụ & Thợ yêu thích (FR-FAV-001)
export function renderScreen_1_6(container) {
  const db = window.GDX_DB;
  const favs = (db.favorites || []).filter(
    (f) => String(f.customer_id) === String(state.activeCustomerId),
  );
  const serviceFavs = favs.filter((f) => f.service_id);
  const workerFavs = favs.filter((f) => f.worker_id);

  container.innerHTML = `
  <div class="v3-fav-page">
    <div class="v3-fav-header">
      <h1 class="v3-fav-page-title">Dịch vụ yêu thích của bạn</h1>
      ${
        serviceFavs.length === 0
          ? `<button type="button" class="v3-fav-explore-btn" onclick="GDXApp.go('1.1')">Khám phá dịch vụ &rarr;</button>`
          : ""
      }
    </div>

    ${
      serviceFavs.length === 0 && workerFavs.length === 0
        ? `
      <div class="panel empty-state-card" style="text-align:center; padding:52px 24px; border-radius:20px;">
        <h3 style="margin-bottom:8px;">Bạn chưa lưu dịch vụ yêu thích nào</h3>
        <p class="field-hint" style="max-width:420px; margin:0 auto 20px;">
          Hãy bấm biểu tượng trái tim trên các gói dịch vụ ở trang Khám phá để lưu lại và đặt lại nhanh chóng.
        </p>
        <button type="button" class="v3-fav-rebook-btn" onclick="GDXApp.go('1.1')">
          Khám phá dịch vụ ngay &rarr;
        </button>
      </div>`
        : ""
    }

    ${
      serviceFavs.length > 0
        ? `
      <div class="v3-fav-grid">
        ${serviceFavs
          .map((f) => {
            const s = (db.services || []).find(
              (x) => String(x.service_id) === String(f.service_id),
            );
            if (!s) return "";
            const unitLabel =
              s.pricing_type === "hourly"
                ? "/giờ"
                : s.unit_label
                  ? `/${s.unit_label}`
                  : "/lần";
            return `
              <article class="v3-fav-card">
                <div class="v3-fav-card-media">
                  <img src="${escapeHtml(s.image_url || "/assets/service-cleaning.jpg")}" alt="${escapeHtml(s.title)}">
                  <button type="button" class="v3-fav-saved-pill" data-pending-action="${escapeHtml(favoriteAction("service", s.service_id))}" data-pending-label="Đang cập nhật…" aria-label="Bỏ lưu dịch vụ ${escapeHtml(s.title)}" onclick="GDXApp.toggleFavorite(${inlineIdentifier(s.service_id)})" title="Bỏ lưu khỏi yêu thích">
                    <span class="v3-fav-heart" aria-hidden="true">&#10084;</span>
                    <span>Đã lưu</span>
                  </button>
                </div>
                <div class="v3-fav-card-body">
                  <h2 class="v3-fav-card-title">${escapeHtml(s.title)}</h2>
                  <div class="v3-fav-card-footer">
                    <div class="v3-fav-card-price num">${formatMoney(s.price)}<span>${unitLabel}</span></div>
                    <button type="button" class="v3-fav-rebook-btn" onclick="GDXApp.go('1.2', {serviceId: ${inlineIdentifier(s.service_id)}})">
                      Đặt lại &rarr;
                    </button>
                  </div>
                </div>
              </article>
            `;
          })
          .join("")}
      </div>`
        : ""
    }

    ${
      workerFavs.length > 0
        ? `
      <div class="v3-fav-workers-section">
        <h2 class="v3-fav-section-subtitle">Đối tác thợ yêu thích (${workerFavs.length})</h2>
        <div class="v3-fav-grid">
          ${workerFavs
            .map((f) => {
              const p = (db.worker_public_profiles || []).find(
                (x) => String(x.worker_id) === String(f.worker_id),
              );
              if (!p) return "";
              return `
                <article class="v3-fav-card">
                  <div style="display:flex; gap:12px; align-items:center; padding:8px 4px;">
                    <img src="${p.avatar_url}" alt="${p.full_name}" class="v3-profile-avatar" style="width:52px; height:52px;">
                    <div>
                      <div class="v3-fav-card-title" style="margin:0;">${p.full_name}</div>
                      <div class="field-hint">&#9733; ${Number(p.average_rating).toFixed(2)} (${p.total_reviews} đánh giá)</div>
                    </div>
                  </div>
                  <div class="v3-fav-card-footer" style="padding:10px 4px 4px;">
                    <button type="button" class="v3-addr-mini-btn is-del" data-pending-action="${escapeHtml(favoriteAction("worker", p.worker_id))}" data-pending-label="Đang cập nhật…" aria-label="Bỏ lưu thợ ${escapeHtml(p.full_name)}" onclick="GDXApp.toggleWorkerFavorite(${inlineIdentifier(p.worker_id)})">Bỏ lưu</button>
                    <button type="button" class="v3-fav-rebook-btn" onclick="GDXApp.go('1.2')">Đặt lịch &rarr;</button>
                  </div>
                </article>
              `;
            })
            .join("")}
        </div>
      </div>`
        : ""
    }
  </div>
`;
}
