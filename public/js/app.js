/**
 * =====================================================================
 * GIA ĐÌNH XANH - FRONTEND ENTRYPOINT (MODULAR ES MODULES)
 * Điểm khởi động duy nhất và giữ tương thích API toàn cục window.GDXApp
 * =====================================================================
 */

import { RPC, refreshCustomerServices, syncWithBackend } from "./core/api.js";
import { go, goHomeByRole, handleUserRoleSwitch, pushScreenUrl, registerScreenRenderers, resolveRouteFromLocation, setViewMode, switchPortal } from "./core/router.js";
import { SCREENS, state } from "./core/state.js";
import { adminForceStatus, deleteAdminService, deleteReview, moderateReview, openModerateReviewDialog, refreshAdminAudit, refreshAdminTelemetry, refreshAdminTicket, renderAdminReviewModal, renderModal_3_5, renderModal_3_6, renderModal_3_7, renderModal_3_8, renderModal_3_9, renderScreen_3_1, renderScreen_3_2, renderScreen_3_3, renderScreen_3_4, resolveMonitoringError, saveCategoryModal, saveServiceModal, sendAdminTicketReply, setAdmin34Tab, setAdminDispatchFilter, setAdminDispatchSearch, setAdminKycTab, setAdminListFilter, simulateCrashEvent, toggleAdminServiceActive, toggleBusinessActive, toggleServiceActive, toggleUserActive, updateWorkerKyc, updateSupportTicket, verifyBusinessKyc } from "./portals/admin.js";
import { changeCustomerPassword, handleBusinessOnboarding, handleCustomerOnboarding, handleForgot, handleLogin, handleLogout, handleWorkerOnboarding, handleRegister, quickPersonaLogin, renderModalCustomerPassword, renderScreen_0_1, renderScreen_0_2, renderScreen_0_3, renderScreen_0_4, renderScreen_0_5, selectOnboardingAvatar, setAuthTab, setAuthView, togglePasswordVisibility } from "./portals/auth.js";
import { businessAddWorker, businessSaveService, businessToggleWorkerBan, businessToggleService, businessUpdateWorkerServices, refreshBusinessBookings, renderModal_4_4, renderModal_4_5, renderScreen_4_1, renderScreen_4_2, renderScreen_4_3, setBusinessServiceFilter, setBusinessStaffFilter, setBusinessStaffStatus } from "./portals/business.js";
import { cancelQrPayment, confirmBookingPayment, confirmCancelBooking, executeQrPaymentSuccess, handleSupportImageSelect, renderModal_1_10, renderModal_1_11, renderModal_1_7, renderModal_1_8, renderModal_1_9, renderScreen_1_8, selectScheduleSlotInModal, setCheckoutPayMethod, setReviewStars, submitBookingReview, submitInvoicePayment, submitSupportTicket } from "./portals/customer-modals.js";
import { addCustomerAddress, closeTrackingDetailsDrawer, deleteCustomerAddress, handleOmniSearchSubmit, openAddAddressModal, pickSavedAddress, renderScreen_1_1, renderScreen_1_2, renderScreen_1_3, renderScreen_1_4, renderScreen_1_5, renderScreen_1_6, resetCatalogFilters, saveCustomerProfile, setBookingHours, setBookingListFilter, setCatalogCategory, setCatalogPricingType, setCatalogSearch, setDefaultCustomerAddress, setWizardCategory, submitNewBooking, toggleFavorite, toggleWorkerFavorite, updateBookingDraftField } from "./portals/customer.js";
import { acceptJob, addExceptionSchedule, addWeeklySchedule, completeJobShift, dismissJob, refreshWorkerAssignedServices, refreshWorkerGPS, renderModal_2_5, renderModal_2_6, renderModal_2_7, renderModal_2_8, renderModal_2_9, renderScreen_2_1, renderScreen_2_2, renderScreen_2_3, renderScreen_2_4, saveIncidentalCost, saveWorkerConfig, saveWorkerOnlineGps, setInboxTab, setJobBoardWard, simulateJobExpired, startShiftWork, submitWorkerIncident, toggleWorkerOnline, toggleShiftTimer } from "./portals/worker.js";
import { bookRecommendedService, closeAiDrawer, sendAiChatMessage, sendAiPromptChip, toggleAiDrawer } from "./shared/ai-chat.js";
import { closeModal, initModal, openModal, registerModalRenderers, sendTicketReply } from "./shared/modal.js";
import { closeNotificationsDrawer, fetchNotifications, handleNotificationClick, markAllNotificationsRead, markNotificationRead, toggleNotificationsDrawer } from "./shared/notifications.js";
import { initTelemetry, trackEvent } from "./shared/telemetry.js";
import { UserInvalidFallback, copyText, handleProvinceChange, initCustomerLocationPicker, locateUserGPS, showToast } from "./shared/ui-utils.js";

registerScreenRenderers({
  "0.1": renderScreen_0_1,
  "0.2": renderScreen_0_2,
  "0.3": renderScreen_0_3,
  "0.4": renderScreen_0_4,
  "0.5": renderScreen_0_5,
  "1.1": renderScreen_1_1,
  "1.2": renderScreen_1_2,
  "1.3": renderScreen_1_3,
  "1.4": renderScreen_1_4,
  "1.5": renderScreen_1_5,
  "1.6": renderScreen_1_6,
  "1.8": renderScreen_1_8,
  "2.1": renderScreen_2_1,
  "2.2": renderScreen_2_2,
  "2.3": renderScreen_2_3,
  "2.4": renderScreen_2_4,
  "3.1": renderScreen_3_1,
  "3.2": renderScreen_3_2,
  "3.3": renderScreen_3_3,
  "3.4": renderScreen_3_4,
  "4.1": renderScreen_4_1,
  "4.2": renderScreen_4_2,
  "4.3": renderScreen_4_3,
});

registerModalRenderers({
  CUSTOMER_PASSWORD: renderModalCustomerPassword,
  ADMIN_REVIEW: renderAdminReviewModal,
  "1.10": renderModal_1_10,
  "1.11": renderModal_1_11,
  "1.7": renderModal_1_7,
  "1.8": renderModal_1_8,
  "1.9": renderModal_1_9,
  "2.5": renderModal_2_5,
  "2.6": renderModal_2_6,
  "2.7": renderModal_2_7,
  "2.8": renderModal_2_8,
  "2.9": renderModal_2_9,
  "3.5": renderModal_3_5,
  "3.6": renderModal_3_6,
  "3.7": renderModal_3_7,
  "3.8": renderModal_3_8,
  "3.9": renderModal_3_9,
  "4.4": renderModal_4_4,
  "4.5": renderModal_4_5,
});

// INITIALIZATION
// =====================================================================
async function init() {
  initTelemetry();
  UserInvalidFallback.init(document);

  const dialog = document.getElementById("appModal");
  if (dialog) initModal(dialog);

  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || event.defaultPrevented || event.repeat || dialog?.open) return;

    // Match the visual stacking order beneath the native dialog.
    if (document.getElementById("notificationsDrawer")?.hidden === false) {
      toggleNotificationsDrawer(false);
    } else if (document.getElementById("aiChatDrawer")?.hidden === false) {
      toggleAiDrawer(false);
    } else if (!closeTrackingDetailsDrawer()) {
      return;
    }
    event.preventDefault();
  });

  document.addEventListener("click", (event) => {
    if (dialog?.open || !(event.target instanceof Element)) return;
    const notifDrawer = document.getElementById("notificationsDrawer");
    if (notifDrawer?.hidden !== false || event.target.closest(
      "#appModal, #notificationsDrawer, #notifBellBtn, #aiChatDrawer, #aiFabBtn, #v3TrackDetailsDrawer, #v3TrackDetailsToggle",
    )) return;

    const active = document.activeElement;
    toggleNotificationsDrawer(false, { restore: active === document.body || notifDrawer.contains(active) });
  });

  const params = new URLSearchParams(window.location.search);
  const modeParam = params.get("mode") || params.get("env");
  if (
    modeParam === "dev" ||
    modeParam === "user" ||
    modeParam === "production"
  ) {
    state.viewMode = modeParam;
    if (modeParam === "production") {
      state.isProduction = true;
    }
  }

  const initialRoute = resolveRouteFromLocation();
  state.currentScreen = initialRoute.screenId;
  state.currentRouteParams = initialRoute.params || {};
  if (initialRoute.screenId === "0.1" && initialRoute.params?.view) {
    state.authView = initialRoute.params.view;
  }
  const initialMeta = SCREENS[initialRoute.screenId];
  if (initialMeta) {
    state.currentPortal = initialMeta.portal;
  }
  pushScreenUrl(initialRoute.screenId, initialRoute.params, true);

  window.addEventListener("popstate", () => {
    const resolved = resolveRouteFromLocation();
    if (resolved.screenId === "0.1" && resolved.params?.view) {
      state.authView = resolved.params.view;
    }
    go(resolved.screenId, resolved.params, { skipHistory: true });
  });

  await syncWithBackend();
  setViewMode(state.viewMode, true, { skipHistory: true });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init, { once: true });
} else {
  init();
}

window.GDXApp = {
  go,
  goHomeByRole,
  switchPortal,
  setViewMode,
  handleUserRoleSwitch,
  openModal,
  openSupabaseStatusModal: () => openModal("SUPABASE_STATUS"),
  openScreenCatalogModal: () => openModal("CATALOG"),
  closeModal,
  showToast,
  toggleWorkerOnline,
  refreshWorkerGPS,
  refreshWorkerAssignedServices,
  togglePasswordVisibility,
  quickPersonaLogin,
  setAuthTab,
  setAuthView,
  handleForgot,
  handleLogin,
  handleRegister,
  handleLogout,
  changeCustomerPassword,
  handleCustomerOnboarding,
  handleBusinessOnboarding,
  handleProvinceChange,
  selectOnboardingAvatar,
  handleWorkerOnboarding,
  handleOmniSearchSubmit,
  selectScheduleSlotInModal,
  setCatalogCategory,
  setCatalogPricingType,
  setCatalogSearch,
  resetCatalogFilters,
  refreshCustomerServices,
  toggleFavorite,
  setWizardCategory,
  setBookingHours,
  updateBookingDraftField,
  submitNewBooking,
  setBookingListFilter,
  saveCustomerProfile,
  setJobBoardWard,
  setInboxTab,
  dismissJob,
  simulateJobExpired,
  acceptJob,
  toggleShiftTimer,
  startShiftWork,
  saveWorkerConfig,
  setAdminDispatchFilter,
  setAdminDispatchSearch,
  toggleServiceActive,
  toggleAdminServiceActive,
  deleteAdminService,
  updateWorkerKyc,
  verifyBusinessKyc,
  toggleBusinessActive,
  setBusinessStaffFilter,
  setBusinessStaffStatus,
  businessAddWorker,
  businessToggleWorkerBan,
  businessUpdateWorkerServices,
  businessSaveService,
  businessToggleService,
  refreshBusinessBookings,
  setBusinessServiceFilter,
  toggleUserActive,
  deleteReview,
  confirmBookingPayment,
  setCheckoutPayMethod,
  submitInvoicePayment,
  executeQrPaymentSuccess,
  cancelQrPayment,
  copyText,
  setReviewStars,
  submitBookingReview,
  confirmCancelBooking,
  handleSupportImageSelect,
  submitSupportTicket,
  saveWorkerOnlineGps,
  saveIncidentalCost,
  completeJobShift,
  addWeeklySchedule,
  addExceptionSchedule,
  submitWorkerIncident,
  adminForceStatus,
  setAdmin34Tab,
  setAdminKycTab,
  refreshAdminTelemetry,
  resolveMonitoringError,
  simulateCrashEvent,
  trackEvent,
  saveCategoryModal,
  saveServiceModal,
  updateSupportTicket,
  sendAdminTicketReply,
  refreshAdminTicket,
  refreshAdminAudit,
  setAdminListFilter,
  initCustomerLocationPicker,
  locateUserGPS,
  toggleNotificationsDrawer,
  closeNotificationsDrawer,
  fetchNotifications,
  markNotificationRead,
  markAllNotificationsRead,
  handleNotificationClick,
  toggleAiDrawer,
  closeAiDrawer,
  sendAiChatMessage,
  sendAiPromptChip,
  bookRecommendedService,
  pickSavedAddress,
  addCustomerAddress,
  deleteCustomerAddress,
  setDefaultCustomerAddress,
  openAddAddressModal,
  toggleWorkerFavorite,
  moderateReview,
  openModerateReviewDialog,
  sendTicketReply,
  rpc: RPC,
  RPC,
};
