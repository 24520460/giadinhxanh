import { formatMoney } from "./formatters.js";
import { go, pushScreenUrl, renderWorkerHeader } from "./router.js";
import { getCurrentBusinessProfile, getCurrentWorkerProfile, isCurrentWorkerSession, normalizeRole, state } from "./state.js";
import { fetchNotifications } from "../shared/notifications.js";
import { initExternalAnalytics } from "../shared/telemetry.js";
import { showToast } from "../shared/ui-utils.js";

// --- BACKEND API & SUPABASE (.env.local) CLIENT HELPER ---
export async function apiRequest(endpoint, options = {}) {
  const { data } = await apiRequestWithResponse(endpoint, options);
  return data;
}

export async function apiRequestWithResponse(endpoint, options = {}) {
  let response;
  try {
    const sep = endpoint.includes("?") ? "&" : "?";
    const modeParam = state.isProduction ? `${sep}mode=production` : "";
    const headers = {
      "Content-Type": "application/json",
      ...(state.isProduction ? { "x-gdx-mode": "production" } : {}),
      ...(state.authToken
        ? { Authorization: `Bearer ${state.authToken}` }
        : {}),
      ...options.headers,
    };
    response = await fetch(endpoint + modeParam, {
      headers,
      ...options,
    });
    const data = await response.json().catch((error) => {
      if (error instanceof SyntaxError) return null;
      throw error;
    });
    if (!response.ok) {
      return {
        response,
        data: { ...data, ok: false, error: data?.error || `Máy chủ trả lỗi HTTP ${response.status}. Vui lòng thử lại.` },
      };
    }
    return {
      response,
      data: data ?? { ok: false, error: "Máy chủ trả phản hồi không hợp lệ. Vui lòng thử lại." },
    };
  } catch (_) {
    return {
      response,
      data: { ok: false, error: "Không thể kết nối máy chủ. Vui lòng kiểm tra mạng và thử lại." },
    };
  }
}

let bootstrapVersion = 0;
let latestBackendSync = 0;
// Mutex để tránh race condition khi gọi requestBootstrap đồng thời
let bootstrapRequest = null;

export async function requestBootstrap() {
  const { authToken, currentUser, isProduction, isDemoSession, userRole } = state;
  const role = currentUser?.role || (isDemoSession ? userRole : null);
  const scope = ["business", "admin"].includes(role) ? role : null;
  if (bootstrapRequest?.token === authToken && bootstrapRequest.user === currentUser &&
      bootstrapRequest.isProduction === isProduction && bootstrapRequest.scope === scope) {
    return bootstrapRequest.promise;
  }
  const version = ++bootstrapVersion;
  const request = { token: authToken, user: currentUser, isProduction, scope };
  bootstrapRequest = request;
  request.promise = (async () => {
    try {
      const endpoint = scope ? `/api/bootstrap?scope=${scope}` : "/api/bootstrap";
      const { response, data } = await apiRequestWithResponse(endpoint, { cache: "no-store" });
      if (response?.ok) return { version, data };
      const error = data?.ok === false && data.error;
      return {
        version,
        data: {
          ok: false,
          isProduction: data?.isProduction,
          catalog: data?.catalog,
          error: error || (response ? `Không thể tải dữ liệu (HTTP ${response.status}).` : "Không thể kết nối với máy chủ."),
        },
      };
    } finally {
      if (bootstrapRequest === request) bootstrapRequest = null;
    }
  })();

  return request.promise;
}

export function applyWorkerProfile(profile, version) {
  if (version < state.workerProfileVersion) return false;
  state.workerProfileVersion = version;
  state.currentWorkerProfile = profile;
  const profiles = window.GDX_DB.worker_profiles ??= [];
  const index = profiles.findIndex((item) => String(item.user_id) === String(profile.user_id));
  if (index === -1) profiles.push(profile);
  else profiles[index] = profile;
  return true;
}

export function syncActiveIdentityWithDb() {
  if (state.isProduction || state.currentUser) return;
  const db = window.GDX_DB;
  if (!db) return;

  if (Array.isArray(db.services) && db.services.length > 0) {
    const hasSel = db.services.some(
      (s) => String(s.service_id) === String(state.selectedServiceId),
    );
    if (!hasSel) {
      state.selectedServiceId = db.services[0].service_id;
    }
  }

  if (
    Array.isArray(db.customer_profiles) &&
    db.customer_profiles.length > 0
  ) {
    const matchCp = db.customer_profiles.find(
      (c) => String(c.customer_id) === String(state.activeCustomerId),
    );
    if (!matchCp) {
      state.activeCustomerId = db.customer_profiles[0].customer_id;
      if (state.currentPortal === 1 && db.customer_profiles[0].user_id) {
        state.activeUserId = db.customer_profiles[0].user_id;
      }
    }
  }

}

export async function refreshDemoToken(role) {
  if (state.isProduction || (state.currentUser && state.viewMode !== "dev")) return;
  if (getCurrentWorkerProfile()) return;
  const { authToken, currentUser, currentPortal } = state;
  const res = await apiRequest("/api/auth/demo-session", {
    method: "POST",
    body: JSON.stringify({ role }),
  });
  if (state.authToken !== authToken || state.currentUser !== currentUser || state.currentPortal !== currentPortal || state.isProduction) return;
  if (res && res.ok && res.token) {
    state.authToken = res.token;
    state.isDemoSession = true;
    if (res.user) {
      state.activeUserId = res.user.user_id;
      state.userRole = res.user.role;
    }
    const managementRoles = ["business", "admin"];
    if (managementRoles.includes(role) || managementRoles.includes(state.bootstrapScope)) {
      await syncWithBackend();
    }
    if (
      state.viewMode === "dev" &&
      (state.currentScreen === "2.1" || state.currentScreen === "2.2") &&
      state.userRole === "worker"
    ) {
      go(state.currentScreen, state.currentRouteParams || {}, { skipHistory: true });
    }
  }
}

export async function syncWithBackend() {
  const sync = ++latestBackendSync;
  const { authToken, currentUser } = state;
  state.bootstrapLoadStatus = "loading";
  state.customerServiceLoadStatus = "loading";

  const [statusRes, { version, data: bootRes }] = await Promise.all([
    apiRequest("/api/status"),
    requestBootstrap(),
  ]);

  if (sync !== latestBackendSync || state.authToken !== authToken || state.currentUser !== currentUser) return;

  const applyProfiles = version >= state.workerProfileVersion;
  const applyAreas = version >= state.workerAreasVersion;

  const availability = bootRes?.ok === true ? bootRes.db : null;
  state.workerAvailability = {
    weekly: Array.isArray(availability?.availability_schedules) ? availability.availability_schedules : null,
    exceptions: Array.isArray(availability?.availability_exceptions) ? availability.availability_exceptions : null,
  };

  if (statusRes && statusRes.ok) {
    state.backendStatus = statusRes;
    state.environment = statusRes.environment || "development";
    state.telemetry = statusRes.telemetry || {};
    if (statusRes.telemetry?.gaMeasurementId) {
      initExternalAnalytics(statusRes.telemetry.gaMeasurementId);
    }
    const envBanner = document.getElementById("envBanner");
    if (envBanner) {
      if (state.environment === "staging") {
        const shortSha = statusRes.commitSha ? ` · Commit ${String(statusRes.commitSha).slice(0, 7)}` : "";
        envBanner.textContent = `STAGING ENVIRONMENT · Môi trường kiểm thử nội bộ trước khi phát hành Production${shortSha}`;
        envBanner.hidden = false;
      } else {
        envBanner.hidden = true;
      }
    }
    if (statusRes.isProduction) {
      state.isProduction = true;
      if (state.viewMode !== "dev") {
        state.viewMode = "production";
      }
    }
    const dot = document.getElementById("backendConnDot");
    const label = document.getElementById("backendConnLabel");
    if (dot && label) {
      dot.className = "status-dot is-online";
      if (state.isProduction) {
        label.textContent = statusRes.supabaseReachable
          ? "Production · Supabase Live"
          : "Production · Cold Start";
      } else {
        label.textContent = statusRes.supabaseReachable
          ? "Supabase · Connected"
          : "API · .env.local";
      }
    }
  }

  if (bootRes?.isProduction) state.isProduction = true;

  const role = currentUser?.role || (state.isDemoSession ? state.userRole : null);
  const hasServiceData = Boolean(
    bootRes &&
    bootRes.ok &&
    bootRes.db &&
    Array.isArray(bootRes.db.services) &&
    (!["business", "admin"].includes(role) || bootRes.scope === role),
  );
  state.bootstrapLoadStatus = hasServiceData ? "loaded" : "error";
  state.bootstrapScope = hasServiceData ? bootRes.scope ?? null : null;
  const publicCatalog = state.isProduction && !hasServiceData && Array.isArray(bootRes?.catalog?.services)
    ? bootRes.catalog
    : null;
  state.customerBookingUnavailable = state.isProduction && !hasServiceData;
  state.customerServiceLoadError = hasServiceData || publicCatalog
    ? null
    : (bootRes && bootRes.error) ||
      "Không thể tải danh sách dịch vụ từ máy chủ.";
  state.customerServiceLoadStatus = hasServiceData || publicCatalog ? "loaded" : "error";

  if (hasServiceData) {
    const db = window.GDX_DB;
    const remote = bootRes.db;
    if (state.bootstrapScope === "business") {
      for (const [table, rows] of Object.entries(db)) {
        if (Array.isArray(rows) && !Array.isArray(remote[table])) db[table] = [];
      }
    }
    if (applyAreas) {
      state.workerAreasVersion = version;
      state.workerAreasLoaded = Array.isArray(remote.worker_areas);
    }

    if (state.isProduction) {
      // Zero Mock Data: Dọn sạch mọi dữ liệu mẫu giả định
      const mockTables = [
        "users",
        "customer_profiles",
        "business_profiles",
        "worker_profiles",
        "worker_services",
        "worker_areas",
        "availability_schedules",
        "availability_exceptions",
        "bookings",
        "booking_status_history",
        "reviews",
        "favorites",
        "support_tickets",
      ];
      mockTables.forEach((t) => {
        if ((t === "worker_profiles" && !applyProfiles) || (t === "worker_areas" && !applyAreas)) return;
        db[t] = [];
      });
      db.worker_public_profiles = [];
    }

    const tables = [
      "province",
      "provinces",
      "ward",
      "wards",
      "users",
      "customer_profiles",
      "business_profiles",
      "worker_profiles",
      "service_categories",
      "services",
      "worker_services",
      "worker_areas",
      "availability_schedules",
      "availability_exceptions",
      "bookings",
      "booking_status_history",
      "reviews",
      "favorites",
      "support_tickets",
      "customer_addresses",
      "ticket_messages",
      "notifications",
      "audit_logs",
      "ai_conversations",
      "ai_messages",
    ];
    tables.forEach((t) => {
      if ((t === "worker_profiles" && !applyProfiles) || (t === "worker_areas" && !applyAreas)) return;
      if (Array.isArray(remote[t])) {
        if (t === "service_categories") {
          db[t] = remote[t]
            .filter((c) => {
              if (["business", "admin"].includes(state.bootstrapScope)) return true;
              const n = (c.category_name || c.name || "").toLowerCase();
              const slug = (c.slug || "").toLowerCase();
              return (
                !n.includes("repair") &&
                !n.includes("sửa") &&
                !slug.includes("repair") &&
                !n.includes("archived")
              );
            })
            .map((c) => ({ ...c, name: c.category_name || c.name }));
        } else if (t === "services") {
          db[t] = remote[t]
            .filter((s) => {
              const title = (s.title || "").toLowerCase();
              return ["business", "admin"].includes(state.bootstrapScope) || s.business_id != null || (
                !title.includes("repair") &&
                !title.includes("sửa") &&
                !title.includes("appliance")
              );
            })
            .map((s) => {
              const title = (s.title || "").toLowerCase();
              let img = s.image_url;
              if (!img) {
                if (title.includes("nấu") || title.includes("cơm"))
                  img = "/assets/cooking-family-meal.jpg";
                else if (
                  title.includes("đầu bếp") ||
                  title.includes("tiệc")
                )
                  img = "/assets/cooking-chef-prep.jpg";
                else if (
                  title.includes("deep") ||
                  title.includes("sâu") ||
                  title.includes("tổng vệ sinh")
                )
                  img = "/assets/cleaning-deep.jpg";
                else img = "/assets/cleaning-livingroom.jpg";
              }
              return { ...s, image_url: img };
            });
        } else if (t === "bookings") {
          db[t] = remote[t].map((b) => {
            if (
              !b.dispatch_type &&
              b.notes &&
              b.notes.includes("[BROADCAST_POOL]") &&
              b.status === "pending"
            ) {
              return {
                ...b,
                worker_id: null,
                dispatch_type: "broadcast",
              };
            }
            return b;
          });
        } else {
          db[t] = remote[t];
        }
      }
    });

    // Đồng bộ alias 2 chiều giữa province / provinces và ward / wards
    if (Array.isArray(remote.provinces) && remote.provinces.length > 0) {
      db.province = remote.provinces;
      db.provinces = remote.provinces;
    } else if (
      Array.isArray(remote.province) &&
      remote.province.length > 0
    ) {
      db.provinces = remote.province;
    }
    if (Array.isArray(remote.wards) && remote.wards.length > 0) {
      db.ward = remote.wards;
      db.wards = remote.wards;
    } else if (Array.isArray(remote.ward) && remote.ward.length > 0) {
      db.wards = remote.ward;
    }

    if (Array.isArray(remote.worker_public_profiles)) {
      db.worker_public_profiles = remote.worker_public_profiles;
    }

    // Khôi phục phiên đăng nhập thực tế từ localStorage nếu có
    try {
      const savedUserRaw = localStorage.getItem("gdx_auth_user");
      const savedToken = localStorage.getItem("gdx_auth_token");
      if (savedToken && savedToken === state.authToken && savedUserRaw) {
        const savedUser = JSON.parse(savedUserRaw);
        savedUser.role = normalizeRole(savedUser.role);
        const found = (db.users || []).find(
          (u) => u.user_id === savedUser.user_id,
        );
        const restoredUser = found || savedUser;
        restoredUser.role = normalizeRole(restoredUser.role);
        state.currentUser = restoredUser;
        state.isDemoSession = false;
        state.activeUserId = restoredUser.user_id;
        state.userRole = restoredUser.role;
        const roleHome = {
          customer: { portal: 1, screen: "1.1" },
          worker: { portal: 2, screen: "2.1" },
          admin: { portal: 3, screen: "3.1" },
          business: { portal: 4, screen: "4.1" },
        }[restoredUser.role];
        const businessOnboarding = restoredUser.role === "business" &&
          (state.currentScreen === "0.3" || state.currentScreen === "0.4");
        if (roleHome && state.currentPortal !== roleHome.portal && !businessOnboarding) {
          state.currentPortal = roleHome.portal;
          state.currentScreen = roleHome.screen;
          state.currentRouteParams = {};
          pushScreenUrl(roleHome.screen, {}, true);
        }
        const cp = (db.customer_profiles || []).find(
          (c) => String(c.user_id) === String(state.activeUserId),
        );
        if (cp) {
          state.activeCustomerId = cp.customer_id;
          state.wizardDraft.ward_id = cp.ward_id;
          state.wizardDraft.address = cp.default_address;
          state.wizardDraft.latitude = cp.latitude;
          state.wizardDraft.longitude = cp.longitude;
        }
      }
    } catch (_) {}

    if (applyProfiles && Array.isArray(remote.worker_profiles)) {
      state.workerProfileVersion = version;
      state.currentWorkerProfile = getCurrentWorkerProfile(remote.worker_profiles);
      if (state.currentUser?.role === "worker" && !state.isDemoSession) {
        state.activeWorkerId = state.currentWorkerProfile?.worker_id ?? null;
      }
    }
    syncActiveIdentityWithDb();
    state.activeBusinessId = getCurrentBusinessProfile(db.business_profiles || [])?.business_id ?? null;
    if (state.isProduction && state.currentUser?.role === "customer") {
      await refreshCustomerBookings();
    }
    fetchNotifications();
  } else {
    const db = window.GDX_DB;
    if (state.isProduction) {
      // A failed production bootstrap must never display the browser's demo data.
      for (const [key, value] of Object.entries(db)) {
        if (Array.isArray(value)) db[key] = [];
      }
    }
    db.services = publicCatalog?.services || [];
    db.service_categories = publicCatalog?.service_categories || [];
    if (applyAreas) state.workerAreasLoaded = false;
  }
  if (state.currentScreen === "2.4" && isCurrentWorkerSession(state.workerRequest) &&
    document.getElementById("v3WorkerConfigPanel")) {
    renderWorkerHeader();
    return;
  }
  go(state.currentScreen, state.currentRouteParams || {}, {
    skipHistory: true,
  });
}

export async function refreshCustomerServices() {
  state.customerServiceLoadStatus = "loading";
  state.customerServiceLoadError = null;
  window.GDX_DB.services = [];
  go(state.currentScreen, state.currentRouteParams || {});
  await syncWithBackend();
  if (state.customerServiceLoadError) {
    showToast(state.customerServiceLoadError);
  }
}

export async function refreshCustomerBookings() {
  const db = window.GDX_DB;
  if (!db) return;
  if (!state.currentUser || state.currentUser.role !== "customer") {
    db.bookings = [];
    db.booking_status_history = [];
    return;
  }
  const sessionUserId = String(state.currentUser.user_id);
  const sessionToken = state.authToken;
  const result = await apiRequest("/api/bookings", { cache: "no-store" });
  if (String(state.currentUser?.user_id) !== sessionUserId || state.authToken !== sessionToken) return;
  // Fail closed: never leave another session's cached bookings visible.
  db.bookings = result?.ok && Array.isArray(result.bookings) ? result.bookings : [];
  const ownedBookingIds = new Set(db.bookings.map((booking) => String(booking.booking_id)));
  db.booking_status_history = (db.booking_status_history || []).filter((row) => ownedBookingIds.has(String(row.booking_id)));
}


// --- SUPABASE RPC EXECUTION ---
export const RPC = {
  transitionBookingStatus(bookingId, newStatus, reason) {
    const db = window.GDX_DB;
    const b = db.bookings.find(
      (item) => item.booking_id === Number(bookingId),
    );
    if (!b)
      return {
        success: false,
        message: `Không tìm thấy đơn hàng #${bookingId}`,
      };
    const prevStatus = b.status;
    b.status = newStatus;
    b.updated_at = new Date().toISOString();

    db.booking_status_history.unshift({
      history_id: Date.now(),
      booking_id: b.booking_id,
      previous_status: prevStatus,
      new_status: newStatus,
      changed_by: state.activeUserId,
      reason: reason || "Chuyển trạng thái theo quy trình tác nghiệp",
      created_at: new Date().toISOString(),
    });

    apiRequest("/api/rpc/transition-status", {
      method: "POST",
      body: JSON.stringify({
        booking_id: b.booking_id,
        new_status: newStatus,
        reason: reason || "Chuyển trạng thái theo quy trình tác nghiệp",
        changed_by: state.activeUserId,
      }),
    });

    return { success: true, booking: b, prevStatus, newStatus };
  },

  updateIncidentalCost(bookingId, incidentalCost, note) {
    const db = window.GDX_DB;
    const b = db.bookings.find(
      (item) => item.booking_id === Number(bookingId),
    );
    if (!b)
      return {
        success: false,
        message: `Không tìm thấy đơn hàng #${bookingId}`,
      };

    const cost = Number(incidentalCost) || 0;
    const basePrice = Math.max(0, b.total_amount - b.total_incidental);
    const newTotal = basePrice + cost;

    b.total_incidental = cost;
    b.total_amount = newTotal;
    b.updated_at = new Date().toISOString();
    if (note) {
      b.notes =
        (b.notes ? b.notes + "\n" : "") +
        `[Phát sinh: ${formatMoney(cost)}] ${note}`;
    }

    db.booking_status_history.unshift({
      history_id: Date.now(),
      booking_id: b.booking_id,
      previous_status: b.status,
      new_status: b.status,
      changed_by: state.activeUserId,
      reason: `Cập nhật chi phí phát sinh: ${formatMoney(cost)} -> Tổng mới: ${formatMoney(newTotal)}. Lý do: ${note || "Vật tư bổ sung"}`,
      created_at: new Date().toISOString(),
    });

    apiRequest("/api/rpc/update-incidental", {
      method: "POST",
      body: JSON.stringify({
        booking_id: b.booking_id,
        total_incidental: cost,
        notes: note,
        changed_by: state.activeUserId,
      }),
    });

    return {
      success: true,
      total_incidental: cost,
      total_amount: newTotal,
    };
  },

  confirmPayment(bookingId, method = "DIRECT_CONFIRM") {
    const db = window.GDX_DB;
    const b = db.bookings.find(
      (item) => item.booking_id === Number(bookingId),
    );
    if (!b)
      return {
        success: false,
        message: `Không tìm thấy đơn hàng #${bookingId}`,
      };

    b.payment_status = "paid";
    b.updated_at = new Date().toISOString();

    db.booking_status_history.unshift({
      history_id: Date.now(),
      booking_id: b.booking_id,
      previous_status: b.status,
      new_status: b.status,
      changed_by: state.activeUserId,
      reason: `Khách hàng xác nhận đã thanh toán ${formatMoney(b.total_amount)} (${method})`,
      created_at: new Date().toISOString(),
    });

    apiRequest("/api/rpc/confirm-payment", {
      method: "POST",
      body: JSON.stringify({
        booking_id: b.booking_id,
        changed_by: state.activeUserId,
      }),
    });

    return { success: true, booking: b };
  },

  adminAdjustPaymentAndRefund(
    bookingId,
    incidental,
    total,
    paymentStatus,
    bookingStatus,
    reason,
    newWorkerId,
  ) {
    const db = window.GDX_DB;
    const b = db.bookings.find(
      (item) => item.booking_id === Number(bookingId),
    );
    if (!b)
      return {
        success: false,
        message: `Không tìm thấy đơn hàng #${bookingId}`,
      };

    const prevStatus = b.status;
    const prevPay = b.payment_status;

    if (incidental !== undefined && incidental !== "")
      b.total_incidental = Number(incidental);
    if (total !== undefined && total !== "") b.total_amount = Number(total);
    if (paymentStatus) b.payment_status = paymentStatus;
    if (bookingStatus) b.status = bookingStatus;
    if (newWorkerId) b.worker_id = Number(newWorkerId);
    b.updated_at = new Date().toISOString();

    db.booking_status_history.unshift({
      history_id: Date.now(),
      booking_id: b.booking_id,
      previous_status: prevStatus,
      new_status: b.status,
      changed_by: state.activeUserId,
      reason: `[ADMIN ADJUSTMENT] TT Thanh toán: ${prevPay} -> ${b.payment_status} | Tổng tiền: ${formatMoney(b.total_amount)} | Lý do: ${reason}`,
      created_at: new Date().toISOString(),
    });

    apiRequest("/api/rpc/admin-adjust", {
      method: "POST",
      body: JSON.stringify({
        booking_id: b.booking_id,
        total_incidental: b.total_incidental,
        total_amount: b.total_amount,
        payment_status: b.payment_status,
        status: b.status,
        worker_id: b.worker_id,
        reason,
      }),
    });

    return { success: true, booking: b };
  },
};


export function refreshClientPublicWorkers() {
  const db = window.GDX_DB;
  if (!db) return;
  const users = db.users || [];
  const businesses = db.business_profiles || [];
  db.worker_public_profiles = (db.worker_profiles || [])
    .filter((p) => p.verification_status === "verified")
    .filter((p) => {
      const u = users.find((x) => String(x.user_id) === String(p.user_id));
      if (u && u.is_active === false) return false;
      if (p.business_id != null) {
        const comp = businesses.find(
          (c) => Number(c.business_id) === Number(p.business_id),
        );
        if (!comp || comp.verification_status !== "verified") return false;
        const compUser = users.find(
          (x) => String(x.user_id) === String(comp.user_id),
        );
        if (compUser && compUser.is_active === false) return false;
      }
      return true;
    })
    .map((p) => {
      const u = users.find((x) => String(x.user_id) === String(p.user_id));
      const comp = businesses.find(
        (c) => Number(c.business_id) === Number(p.business_id),
      );
      return {
        worker_id: p.worker_id,
        user_id: p.user_id,
        business_id: p.business_id || null,
        business_name: comp ? comp.business_name : null,
        full_name: u ? u.full_name : "Đối tác",
        avatar_url: p.avatar_url,
        info: p.info,
        average_rating: p.average_rating,
        total_reviews: p.total_reviews,
        is_available_online: p.is_available_online,
        verification_status: p.verification_status,
      };
    });
}

