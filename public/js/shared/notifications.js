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

const notificationIconPaths = {
  default: '<path d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9"/><path d="M10 21h4"/>',
  booking: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/>',
  completed: '<path d="m12 3 2.7 5.5 6.1.9-4.4 4.3 1 6.1-5.4-2.9-5.4 2.9 1-6.1-4.4-4.3 6.1-.9L12 3Z"/>',
  cancelled: '<circle cx="12" cy="12" r="9"/><path d="m9 9 6 6m0-6-6 6"/>',
  ticket: '<path d="M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.4 8.4 0 0 1 3.8-.9h.5a8.5 8.5 0 0 1 8 8v.5Z"/>',
  kyc: '<path d="M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11Z"/><path d="m9 12 2 2 4-4"/>',
};

function getNotificationIcon(type) {
  const key = type === "booking_created" || type === "booking_confirmed"
    ? "booking"
    : type === "booking_completed"
      ? "completed"
      : type === "booking_cancelled"
        ? "cancelled"
        : type === "ticket_reply"
          ? "ticket"
          : type === "kyc_update"
            ? "kyc"
            : "default";
  return `<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${notificationIconPaths[key]}</svg>`;
}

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
      <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="margin:0 auto 6px; color:var(--color-muted);"><path d="M4 4h16v14H4z"/><path d="m4 12 4 4h8l4-4M9 10h6"/></svg>
      <div>Bạn chưa có thông báo mới nào</div>
    </div>
  `;
    return;
  }

  listEl.innerHTML = notifs
    .map((n) => {
      const icon = getNotificationIcon(n.type);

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

