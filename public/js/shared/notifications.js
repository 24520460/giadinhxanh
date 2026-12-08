import { apiRequest } from "../core/api.js";
import { escapeHtml, formatDateTime } from "../core/formatters.js";
import { go } from "../core/router.js";
import { state } from "../core/state.js";
import { applyPendingActions, isActionPending, restoreFocus, showToast, withPendingAction } from "./ui-utils.js";

// =====================================================================
// IN-APP NOTIFICATIONS MODULE (FR-NOTIF-001)
// =====================================================================
const readAction = "notifications-read";
let latestFetch = 0;
let drawerVersion = 0;

function updateNotificationBadge() {
  const unread = (state.notifications || []).filter((n) => !n.is_read).length;
  state.unreadNotifCount = unread;
  const badge = document.getElementById("notifBadgeCount");
  if (!badge) return;
  badge.textContent = unread > 9 ? "9+" : String(unread);
  badge.style.display = unread > 0 ? "inline-flex" : "none";
}

export async function fetchNotifications() {
  const userId = state.activeUserId;
  if (!userId) return;
  const fetchId = ++latestFetch;
  const res = await apiRequest(
    `/api/notifications?user_id=${encodeURIComponent(userId)}`,
  );
  if (fetchId === latestFetch && state.activeUserId === userId &&
      res?.ok && Array.isArray(res.notifications)) {
    state.notifications = res.notifications;
    updateNotificationBadge();
  }
}

export function toggleNotificationsDrawer(forceState, { restore = true } = {}) {
  const drawer = document.getElementById("notificationsDrawer");
  if (!drawer) return;
  const isCurrentlyOpen = !drawer.hidden;
  const shouldOpen =
    typeof forceState === "boolean" ? forceState : !isCurrentlyOpen;
  if (shouldOpen === isCurrentlyOpen) return;

  drawerVersion++;
  const opener = document.getElementById("notifBellBtn");
  drawer.hidden = !shouldOpen;
  drawer.style.display = shouldOpen ? "flex" : "none";
  drawer.classList.toggle("is-hidden", !shouldOpen);
  opener?.setAttribute("aria-expanded", String(shouldOpen));

  if (shouldOpen) {
    renderNotificationsList();
    document.getElementById("closeNotificationsBtn")?.focus();
  } else if (restore) {
    restoreFocus(opener);
  }
}

export function closeNotificationsDrawer() {
  toggleNotificationsDrawer(false);
}

export function renderNotificationsList() {
  const listEl = document.getElementById("notificationsList");
  if (!listEl) return;
  const focusedId = listEl.contains(document.activeElement)
    ? document.activeElement.dataset.notificationId
    : undefined;
  const notifs = state.notifications || [];
  if (notifs.length === 0) {
    listEl.innerHTML = `
    <div class="notif-empty">
      <div style="font-size:24px; margin-bottom:6px;">📭</div>
      <div>Bạn chưa có thông báo mới nào</div>
    </div>
  `;
    return;
  }

  listEl.innerHTML = notifs
    .map((n) => {
      let icon = "🔔";
      if (n.type === "booking_created" || n.type === "booking_confirmed")
        icon = "📅";
      else if (n.type === "booking_completed") icon = "⭐";
      else if (n.type === "booking_cancelled") icon = "❌";
      else if (n.type === "ticket_reply") icon = "💬";
      else if (n.type === "kyc_update") icon = "🛡️";

      return `
    <button type="button" class="notif-item ${n.is_read ? "" : "is-unread"}" data-pending-action="${readAction}" data-pending-label="" data-notification-id="${escapeHtml(String(n.notification_id))}" data-notification-link="${escapeHtml(n.link || "")}">
      <span class="notif-icon-wrap" aria-hidden="true">${icon}</span>
      <span class="notif-content">
        <span class="notif-title">${escapeHtml(n.title)}</span>
        <span class="notif-body">${escapeHtml(n.body)}</span>
        <span class="notif-time">${formatDateTime(n.created_at)}</span>
      </span>
      ${!n.is_read ? `<span class="status-dot is-online" aria-hidden="true" style="width:8px; height:8px; margin-top:6px; flex-shrink:0;"></span><span class="sr-only">Chưa đọc</span>` : ""}
    </button>
  `;
    })
    .join("");
  listEl.querySelectorAll("[data-notification-id]").forEach((button) => {
    button.addEventListener("click", () => handleNotificationClick(button.dataset.notificationId, button.dataset.notificationLink));
    if (button.dataset.notificationId === focusedId && !isActionPending(readAction)) {
      button.focus({ preventScroll: true });
    }
  });
  applyPendingActions(listEl);
}

export async function handleNotificationClick(notifId, link) {
  const version = drawerVersion;
  if (!(await markNotificationRead(notifId)) || version !== drawerVersion) return;
  toggleNotificationsDrawer(false);
  if (link && link.startsWith("#")) {
    const screenId = link.slice(1);
    go(screenId);
  }
}

async function updateReadStatus(endpoint, body, matches, successMessage) {
  const userId = state.activeUserId;
  if (!userId || isActionPending(readAction)) return false;

  const updated = await withPendingAction(readAction, "Đang đánh dấu đã đọc…", async () => {
    const res = await apiRequest(endpoint, { method: "POST", body });
    if (state.activeUserId !== userId) return false;
    if (!res?.ok) {
      showToast(res?.error || "Không thể đánh dấu thông báo đã đọc. Vui lòng thử lại.", { error: true });
      return false;
    }

    (state.notifications || []).filter(matches).forEach((notification) => {
      notification.is_read = true;
    });
    updateNotificationBadge();
    await fetchNotifications();
    return state.activeUserId === userId;
  });

  if (!updated) return false;
  renderNotificationsList();
  if (successMessage) showToast(successMessage);
  return true;
}

export function markNotificationRead(notifId) {
  return updateReadStatus(
    `/api/notifications/${encodeURIComponent(notifId)}/read`,
    undefined,
    (notification) => String(notification.notification_id) === String(notifId),
  );
}

export function markAllNotificationsRead() {
  return updateReadStatus(
    "/api/notifications/read-all",
    JSON.stringify({ user_id: state.activeUserId }),
    () => true,
    "Đã đánh dấu tất cả thông báo là đã đọc",
  );
}

